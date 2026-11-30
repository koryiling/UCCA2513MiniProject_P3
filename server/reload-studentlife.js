// Reloads only the Student Life tables (sl_*) from database/studentlife.sql:  npm run db:life
// Use it after editing studentlife.sql. It does not touch students, applications, fees or the administrator account
// (npm run db:setup reloads everything).
// WARNING: it replaces the Student Life data with the file, so changes made on the admin page are lost. To keep them,
// a copy of every sl_* table is saved first to database/backups/studentlife-<time>.json (pass --no-backup to skip it).
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
const mysql = require("mysql2/promise");

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || "utar_admission",
    charset: "utf8mb4",
    multipleStatements: true,
    dateStrings: true,
  });

  if (!process.argv.includes("--no-backup")) {
    const [tables] = await conn.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'sl\\_%'");
    if (tables.length) {
      const backup = {};
      for (const { t } of tables) backup[t] = (await conn.query(`SELECT * FROM \`${t}\``))[0];
      const dir = path.join(__dirname, "..", "database", "backups");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `studentlife-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`);
      fs.writeFileSync(file, JSON.stringify(backup));
      console.log(`Backup of ${tables.length} tables saved: ${path.relative(path.join(__dirname, ".."), file)}`);
    }
  }

  await conn.query(fs.readFileSync(path.join(__dirname, "..", "database", "studentlife.sql"), "utf8"));
  const [[c]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM sl_facilities) AS facilities, (SELECT COUNT(*) FROM sl_clubs) AS clubs, (SELECT COUNT(*) FROM sl_events) AS events,
            (SELECT COUNT(*) FROM sl_faqs) AS faqs, (SELECT COUNT(*) FROM sl_photos) AS photos`);
  console.log(`Student Life reloaded: ${c.facilities} facilities and hostels, ${c.clubs} clubs, ${c.events} events, ${c.faqs} FAQs, ${c.photos} photos.`);
  await conn.end();
}

main().catch(err => {
  console.error("Reload failed:", err.code || "", err.message);
  process.exit(1);
});
