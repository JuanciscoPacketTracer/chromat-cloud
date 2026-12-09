import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { toMysqlTimestamp } from "./time.js";
import { databaseConfig } from "./database.js";

function argumentValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : null;
}

const name = argumentValue("--name");
const crop = argumentValue("--crop") ?? "unknown";
if (!name || !crop) {
  console.error(
    "Usage: npm run create-source -- --name <name> [--crop <crop>]",
  );
  process.exit(2);
}

const sourceId = crypto.randomUUID();
const apiKey = `chm_${crypto.randomBytes(32).toString("base64url")}`;
const apiKeyPrefix = apiKey.slice(0, 20);
const apiKeyHash = crypto.createHash("sha256").update(apiKey).digest();
const mysqlTimestamp = toMysqlTimestamp(new Date());

const connection = await mysql.createConnection(databaseConfig());

try {
  await connection.execute(
    `INSERT INTO monitoring_sources
      (source_id, name, api_key_prefix, api_key_hash, crop, is_test, created_at)
     VALUES (?, ?, ?, ?, ?, FALSE, ?)`,
    [sourceId, name, apiKeyPrefix, apiKeyHash, crop, mysqlTimestamp],
  );
  await connection.execute(
    `INSERT INTO monitoring_source_keys
      (key_id, source_id, api_key_prefix, api_key_hash, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [crypto.randomUUID(), sourceId, apiKeyPrefix, apiKeyHash, mysqlTimestamp],
  );
  console.log(JSON.stringify({
    source_id: sourceId,
    name,
    crop,
    is_test: false,
    api_key: apiKey,
  }));
} finally {
  await connection.end();
}
