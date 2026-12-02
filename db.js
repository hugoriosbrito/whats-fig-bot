import mysql from "mysql2/promise";
import { config } from "./config.js";

let pool;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

function database() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL não está configurada.");
  }
  if (!pool) {
    pool = mysql.createPool({
      uri: process.env.DATABASE_URL,
      waitForConnections: true,
      connectionLimit: 1,
      connectTimeout: 10000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      maxIdle: 1,
      idleTimeout: 20000,
    });
    pool.on("error", () => {});
  }
  return pool;
}

async function queryWithRetry(sql, params = []) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await database().query(sql, params);
    } catch (error) {
      lastError = error;
      if (!["ECONNRESET", "ECONNREFUSED", "PROTOCOL_CONNECTION_LOST", "ETIMEDOUT"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

export async function closeDatabase() {
  if (pool) await pool.end();
}

export async function setupDatabase() {
  const db = database();
  await db.query(`
    CREATE TABLE IF NOT EXISTS wa_auth (
      id VARCHAR(191) PRIMARY KEY,
      data MEDIUMTEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS usage_daily (
      phone VARCHAR(32) PRIMARY KEY,
      day CHAR(10) NOT NULL,
      count INT NOT NULL,
      last_at BIGINT NOT NULL
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS vips (
      phone VARCHAR(32) PRIMARY KEY,
      sticker_limit INT NOT NULL,
      tts_limit INT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
}

export async function readAuth(id) {
  const [rows] = await queryWithRetry("SELECT data FROM wa_auth WHERE id = ?", [id]);
  return rows[0]?.data || null;
}

export async function writeAuth(id, data) {
  return writeAuthBatch([{ key: id, data }]);
}

// Uma consulta para todas as chaves da conexão, em vez de uma por chave.
// O IF evita reescrever a linha (e reiniciar o LIMIT do painel) quando o dado
// é o mesmo.
export async function writeAuthBatch(rows) {
  if (!rows.length) return 0;
  const params = rows.flatMap(({ key, data }) => [key, data]);
  const [result] = await queryWithRetry(
    `INSERT INTO wa_auth (id, data) VALUES ${rows.map(() => "(?, ?)").join(", ")}
     ON DUPLICATE KEY UPDATE data = IF(CAST(data AS BINARY) = CAST(VALUES(data) AS BINARY), data, VALUES(data))`,
    params
  );
  return result.affectedRows;
}

export async function deleteAuth(id) {
  return deleteAuthBatch([id]);
}

export async function deleteAuthBatch(ids) {
  if (!ids.length) return 0;
  const [result] = await queryWithRetry(
    `DELETE FROM wa_auth WHERE id IN (${ids.map(() => "?").join(", ")})`,
    ids
  );
  return result.affectedRows;
}

const STALE = [
  // Formato antigo (`device-list-...`, `session-...`) e chaves que só ficavam
  // na memória. Não têm mais uso: o Baileys busca as chaves novas.
  "(id LIKE 'device-list-%' OR id LIKE 'sender-key-memory-%' OR id LIKE 'pre-key-%'",
  " OR id LIKE 'session-%' OR id LIKE 'sender-key-%' OR id LIKE 'identity-key-%'",
  " OR id LIKE 'app-state-sync-key-%' OR id LIKE 'app-state-sync-version-%'",
  " OR id LIKE 'lid-mapping-%' OR id LIKE 'tctoken-%'",
  // Chaves novas com "{}", nada ou o texto "object Object" (o que o bot antigo
  // gravava quando o valor não era objeto).
  " OR data IN ('', '{}', 'null', 'object Object'))",
].join("");

// Apaga o excesso sem precisar de acesso ao SQL: o painel limita a 50 por vez.
// Devolve quantas linhas saíram.
export async function deleteAuthStale(max = 5000) {
  let removed = 0;
  while (removed < max) {
    const [result] = await queryWithRetry(`DELETE FROM wa_auth WHERE ${STALE} LIMIT 200`);
    removed += result.affectedRows;
    if (result.affectedRows < 200) break;
  }
  return removed;
}

// Apaga a sessão toda, inclusive as chaves atuais. É o que faz o bot pedir o
// QR de novo: na próxima conexão ele cria outro creds e outro par de chaves.
export async function clearAuth() {
  let removed = 0;
  while (removed < 50000) {
    const [result] = await queryWithRetry("DELETE FROM wa_auth LIMIT 500");
    removed += result.affectedRows;
    if (result.affectedRows < 500) break;
  }
  return removed;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export async function readUsage(phone) {
  const [rows] = await queryWithRetry(
    "SELECT day, count, last_at AS lastAt FROM usage_daily WHERE phone = ?",
    [phone]
  );
  return rows[0] || null;
}

export async function writeUsage(phone, count, lastAt) {
  await queryWithRetry(
    `INSERT INTO usage_daily (phone, day, count, last_at) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE day = VALUES(day), count = VALUES(count), last_at = VALUES(last_at)`,
    [phone, today(), count, lastAt]
  );
}

export async function listVips() {
  const [rows] = await queryWithRetry(
    "SELECT phone, sticker_limit AS stickerLimit, tts_limit AS ttsLimit FROM vips ORDER BY phone"
  );
  return rows;
}

export async function readVip(phone) {
  const [rows] = await queryWithRetry(
    "SELECT phone, sticker_limit AS stickerLimit, tts_limit AS ttsLimit FROM vips WHERE phone = ?",
    [phone]
  );
  return rows[0] || null;
}

export async function writeVip(phone, stickerLimit, ttsLimit) {
  await queryWithRetry(
    `INSERT INTO vips (phone, sticker_limit, tts_limit) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE sticker_limit = VALUES(sticker_limit), tts_limit = VALUES(tts_limit)`,
    [phone, stickerLimit, ttsLimit]
  );
}

export async function deleteVip(phone) {
  const [result] = await queryWithRetry("DELETE FROM vips WHERE phone = ?", [phone]);
  return result.affectedRows > 0;
}

export { today, config };
