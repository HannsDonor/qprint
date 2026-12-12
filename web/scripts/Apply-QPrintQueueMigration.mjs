import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import mysql from "mysql2/promise";

const { loadEnvConfig } = nextEnv;
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const columnsForTable = `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`;
const migrations = ["009_print_order_hold.sql", "010_print_shop_automation.sql", "011_customer_order_updates.sql", "012_order_edits_and_shop_settings.sql", "013_mixed_paper_orders.sql", "013_paper_size_prices.sql", "014_print_cancellation.sql", "015_priority_printing.sql", "016_shop_storefronts.sql", "017_storefront_studio.sql"];

async function applyMigration(db, filename) {
    const sql = fs.readFileSync(path.join(web, "migrations", filename), "utf8");
    let applied = false;
    for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
        const createTable = /^CREATE TABLE IF NOT EXISTS (\w+)/i.exec(statement)?.[1];
        if (createTable) {
            const [columns] = await db.query(columnsForTable, [createTable]);
            await db.query(statement);
            applied ||= !columns.length;
            continue;
        }
        const match = /^ALTER TABLE (\w+) ADD COLUMN (\w+)/i.exec(statement);
        if (!match) throw new Error(`Unexpected SQL in ${filename}.`);
        const [, table, column] = match;
        const [columns] = await db.query(columnsForTable, [table]);
        if (!columns.length) throw new Error(`The ${table} table is missing. Apply the earlier printer migrations first.`);
        if (columns.some(({ COLUMN_NAME }) => COLUMN_NAME === column)) continue;
        try {
            await db.query(statement);
        } catch (error) {
            if (error.code !== "ER_DUP_FIELDNAME") throw error;
        }
        const [updated] = await db.query(columnsForTable, [table]);
        if (!updated.some(({ COLUMN_NAME }) => COLUMN_NAME === column)) {
            throw new Error(`Could not verify ${table}.${column}.`);
        }
        applied = true;
    }
    console.log(`Migration ${filename.slice(0, 3)} ${applied ? "applied." : "is already applied."}`);
}

async function applyQueueMigration() {
    loadEnvConfig(web, true);
    const host = process.env.MYSQL_HOST ?? "127.0.0.1";
    if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
        throw new Error("The launcher is for the QPrint database on this PC.");
    }

    const db = await mysql.createConnection({
        host,
        port: Number(process.env.MYSQL_PORT ?? 3306),
        user: process.env.MYSQL_USER ?? "root",
        password: process.env.MYSQL_PASSWORD ?? "",
        database: process.env.MYSQL_DATABASE ?? "qprint_db",
        connectTimeout: 4_000,
    });

    try {
        for (const filename of migrations) await applyMigration(db, filename);
        console.log("Refresh QPrint to use the updated printing and tracking features.");
    } finally {
        await db.end();
    }
}

applyQueueMigration().catch((error) => {
    const hint = ["ECONNREFUSED", "ETIMEDOUT"].includes(error.code) ? "Start MySQL in Laragon and try again."
        : error.code === "EACCES" ? "This session cannot connect to the local MySQL server."
        : error.code ? `MySQL returned ${error.code}.` : error.message;
    console.error(`QPrint queue update: ${hint}`);
    process.exitCode = 1;
});
