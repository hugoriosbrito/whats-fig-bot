import test from "node:test";
import assert from "node:assert/strict";
import { initAuthCreds, BufferJSON } from "@whiskeysockets/baileys";
import { keyStore, keyOf } from "../auth-store.js";

const mem = new Map();
const db = {
  read: async (id) => mem.get(id) || null,
  write: async (rows) => {
    for (const { key, data } of rows) mem.set(key, data);
    return rows.length;
  },
  remove: async (ids) => {
    let n = 0;
    for (const id of ids) n += mem.delete(id) ? 1 : 0;
    return n;
  },
  stale: async () => 0,
};

test("a chave nova não tem ':' nem '=' e cabe em VARCHAR(191)", () => {
  assert.equal(keyOf("creds", "creds"), "a");
  assert.match(keyOf("session", "5511999998888:0.0"), /^s\./);
  const long = keyOf("lid-mapping", `${"9".repeat(60)}_reverse`);
  assert.doesNotMatch(long, /[:=]/);
  assert.ok(long.length <= 191);
});

test("gravar a mesma chave duas vezes não cria outra linha", async () => {
  mem.clear();
  const store = keyStore(db);
  const key = "session";
  const keyPair = { registrationId: 1, noiseKey: Buffer.alloc(32, 1) };
  await store.set({ [key]: { "user:1": keyPair } });
  await store.set({ [key]: { "user:1": keyPair } });
  assert.equal(mem.size, 1);
  assert.ok(mem.has("s.user:1"));
});

test("apagar uma chave (valor nulo) tira a linha do banco", async () => {
  mem.clear();
  const store = keyStore(db);
  await store.set({ session: { "user:2": { registrationId: 2 } } });
  await store.set({ session: { "user:2": null } });
  assert.equal(mem.size, 0);
});

test("o que o WhatsApp nunca relê fica só na memória", async () => {
  mem.clear();
  const store = keyStore(db);
  await store.set({ "sender-key-memory": { grupo: { tentativas: 1 } } });
  await store.set({ "device-list": { "5511999998888": ["0"] } });
  assert.equal(mem.size, 0);
});

test("valor simples é guardado como objeto, nunca como '{}'", async () => {
  mem.clear();
  const store = keyStore(db);
  await store.set({ "lid-mapping": { "5511999998888": true } });
  assert.equal(mem.get("l.5511999998888"), '{"value":true}');
});

test("o que foi gravado volta como o Baileys espera", async () => {
  mem.clear();
  const store = keyStore(db);
  await store.set({ "pre-key": { "8": { registrationId: 7, public: Buffer.from("abc") } } });
  const back = await store.get("pre-key", ["8"]);
  assert.equal(back["8"].registrationId, 7);
  assert.deepEqual(back["8"].public, Buffer.from("abc"));
});

test("chave guardada antes (na memória) vem do banco na próxima conexão", async () => {
  mem.clear();
  const first = keyStore(db);
  await first.set({ tctoken: { "jid@s.whatsapp.net": { token: Buffer.from("xyz") } } });
  const second = keyStore(db);
  const back = await second.get("tctoken", ["jid@s.whatsapp.net"]);
  assert.deepEqual(back["jid@s.whatsapp.net"].token, Buffer.from("xyz"));
});

test("creds salvo fica com as chaves originais do Baileys", async () => {
  const creds = initAuthCreds();
  const raw = JSON.stringify(creds, BufferJSON.replacer);
  const back = JSON.parse(raw, BufferJSON.reviver);
  assert.equal(back.registrationId, creds.registrationId);
  assert.deepEqual(back.noiseKey.private, creds.noiseKey.private);
  assert.equal(back.myAppStateKeyId, creds.myAppStateKeyId);
});