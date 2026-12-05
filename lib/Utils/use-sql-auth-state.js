"use strict";
const { initAuthCreds } = require("./auth-utils");
const { BufferJSON } = require("./generics");

const useSQLAuthState = async ({ driver = "sqlite", config, tablePrefix = "baileys" }) => {
    let db;
    if (driver === "sqlite") {
        const Database = require("better-sqlite3");
        db = new Database(config.database);
        db.pragma("journal_mode = WAL");
    } else if (driver === "pg") {
        const { Pool } = require("pg");
        db = new Pool(config);
    } else if (driver === "mysql") {
        db = require("mysql2/promise").createPool(config);
    } else {
        throw new Error("Unsupported driver. Use sqlite, pg, or mysql.");
    }

    const credsTable = `${tablePrefix}_creds`;
    const keysTable = `${tablePrefix}_keys`;

    // --- Table Initialization ---
    const initQuery = `
        CREATE TABLE IF NOT EXISTS ${credsTable} (
            key TEXT PRIMARY KEY,
            value TEXT
        );
        CREATE TABLE IF NOT EXISTS ${keysTable} (
            type TEXT,
            id TEXT,
            value TEXT,
            PRIMARY KEY (type, id)
        );
    `;
    
    if (driver === "sqlite") {
        db.exec(initQuery);
    } else {
        await db.query(initQuery);
    }

    const readData = async (table, condition = "", params = []) => {
        const query = `SELECT * FROM ${table} ${condition}`;
        const result = driver === "sqlite" ? db.prepare(query).all(...params) : (await db.query(query, params)).rows;
        return result;
    };

    const writeData = async (table, data, isDelete = false) => {
        if (isDelete) {
            const query = `DELETE FROM ${table} WHERE key = ? OR (type = ? AND id = ?)`;
            if (driver === "sqlite") db.prepare(query).run(data.key, data.type, data.id);
            else await db.query(query, [data.key, data.type, data.id]);
            return;
        }

        const query = table === credsTable
            ? `INSERT INTO ${credsTable} (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`
            : `INSERT INTO ${keysTable} (type, id, value) VALUES (?, ?, ?) ON CONFLICT(type, id) DO UPDATE SET value = EXCLUDED.value`;

        const params = table === credsTable ? [data.key, data.value] : [data.type, data.id, data.value];
        
        if (driver === "sqlite") db.prepare(query).run(...params);
        else await db.query(query, params);
    };

    const credsRow = await readData(credsTable);
    const creds = credsRow.length ? JSON.parse(credsRow[0].value, BufferJSON.reviver) : initAuthCreds();

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    if (!ids.length) return {};
                    const placeholders = ids.map(() => "?").join(",");
                    const query = `SELECT id, value FROM ${keysTable} WHERE type = ? AND id IN (${placeholders})`;
                    const rows = driver === "sqlite" ? db.prepare(query).all(type, ...ids) : (await db.query(query, [type, ...ids])).rows;
                    
                    const data = {};
                    for (const row of rows) {
                        let value = JSON.parse(row.value, BufferJSON.reviver);
                        if (type === "app-state-sync-key") value = require("../../WAProto").proto.Message.AppStateSyncKeyData.fromObject(value);
                        data[row.id] = value;
                    }
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id];
                            const valStr = value ? JSON.stringify(value, BufferJSON.replacer) : null;
                            if (valStr) tasks.push(writeData(keysTable, { type: category, id, value: valStr }));
                            else tasks.push(writeData(keysTable, { type: category, id }, true));
                        }
                    }
                    await Promise.all(tasks);
                },
            },
        },
        saveCreds: async () => {
            await writeData(credsTable, { key: "creds", value: JSON.stringify(creds, BufferJSON.replacer) });
        },
    };
};

module.exports = { useSQLAuthState };
