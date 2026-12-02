import { initAuthCreds, BufferJSON, proto } from "@whiskeysockets/baileys";
import { config } from "./config.js";
import { readAuth, writeAuthBatch, deleteAuthBatch, deleteAuthStale } from "./db.js";

// Formato compacto do wa_auth: chave = letra do tipo + "." + id. A letra sai de
// uma lista fechada, então nenhum id tem ":" nem "=" (o que antes quebrava o
// LIMIT do painel). O "creds" ocupa a chave "a".
//
// A UPSERT não cria linha quando a chave existe: cada chave tem uma linha só e
// ela é sobrescrita. O que cresce é a quantidade de chaves que o WhatsApp cria
// (uma por contato), não uma linha por reconexão.
const PREFIX = {
  "creds": "a",
  "pre-key": "p",
  "session": "s",
  "sender-key": "k",
  "app-state-sync-key": "b",
  "app-state-sync-version": "v",
  "identity-key": "i",
  "lid-mapping": "l",
  "tctoken": "t",
};

// Categorias que só o bot usa e o WhatsApp nunca pede de volta. Ficam na
// memória do processo (elas já somem quando o processo reinicia).
const CACHE_ONLY = new Set(["sender-key-memory", "device-list"]);

export function keyOf(type, id) {
  if (type === "creds") return "a";
  if (type === "lid-mapping") {
    // O nome completo da chave não cabe em VARCHAR(191): o reverso
    // (`<lid>_reverse`) deixava a gravação falhar.
    return `${PREFIX[type]}.${id}`.slice(0, 191);
  }
  return PREFIX[type] ? `${PREFIX[type]}.${id}` : type;
}

// Conexões coladas relendo a mesma chave geram outro Buffer no BufferJSON.
// Sem isso a UPSERT "afeta 0 linhas" e o painel (que só apaga 50 por 50)
// nunca consegue esvaziar o excedente.
const saved = new Map();
function remember(key, data) {
  if (saved.size >= 5000) saved.delete(saved.keys().next().value);
  saved.set(key, data);
}
function sameData(key, data) {
  return saved.get(key) === data;
}

// Só o que é objeto vai para o banco. Valor simples (texto, número, booleano)
// vira "{}" e a linha fica inútil no painel, então ele é desembrulhado em
// { value } e volta a ser o valor simples na leitura.
function asObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value)) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return { value };
  }
  return null;
}

function fromStored(value) {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, "value")) return value;
  return Object.keys(value).length === 1 ? value.value : value;
}

export function keyStore(backend = { read: readAuth, write: writeAuthBatch, remove: deleteAuthBatch }) {
  const cache = new Map();
  let sweeping = null;

  // Apaga, uma vez por conexão, o que sobra de sessões antigas. Roda em
  // segundo plano para não atrasar a primeira leitura.
  function sweep() {
    if (!sweeping) {
      sweeping = deleteAuthStale(config.authCleanLimit)
        .then((removed) => {
          if (removed) console.log(`Limpeza da sessão: ${removed} linha(s) antigas removidas.`);
        })
        .catch(() => {});
    }
    return sweeping;
  }

  return {
    async get(type, ids) {
      const data = {};
      await Promise.all(ids.map(async (id) => {
        const key = keyOf(type, id);
        let raw = cache.has(key) ? cache.get(key) : await backend.read(key);
        if (raw && !cache.has(key)) cache.set(key, raw);
        let value = raw ? JSON.parse(raw, BufferJSON.reviver) : null;
        if (type !== "lid-mapping") value = fromStored(value);
        if (type === "app-state-sync-key" && value) {
          value = proto.Message.AppStateSyncKeyData.fromObject(value);
        }
        data[id] = value;
      }));
      if (type === "session") void sweep();
      return data;
    },
    async set(data) {
      const writes = [];
      const removals = [];
      for (const type in data) {
        for (const id in data[type]) {
          const key = keyOf(type, id);
          const value = asObject(data[type][id]);
          if (CACHE_ONLY.has(type)) continue;
          if (!value) {
            removals.push(key);
            cache.delete(key);
            continue;
          }
          const raw = JSON.stringify(value, BufferJSON.replacer);
          cache.set(key, raw);
          if (sameData(key, raw)) continue;
          remember(key, raw);
          writes.push({ key, data: raw });
        }
      }
      if (writes.length) await backend.write(writes);
      if (removals.length) {
        for (const key of removals) saved.delete(key);
        await backend.remove(removals);
      }
    },
    async clear() {
      cache.clear();
      saved.clear();
    },
  };
}

export async function useMysqlAuthState() {
  const stored = await readAuth("a");
  const creds = (stored && JSON.parse(stored, BufferJSON.reviver)) || initAuthCreds();
  const state = { creds, keys: keyStore() };
  return {
    state,
    saveCreds: () => writeAuthBatch([{ key: "a", data: JSON.stringify(creds, BufferJSON.replacer) }]),
  };
}

export function useMemoryAuthState() {
  const state = { creds: initAuthCreds(), keys: keyStore() };
  return { state, saveCreds: async () => {} };
}