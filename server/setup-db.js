// Creates the tables and loads the chatbot and programme data:  npm run db:setup
// Runs database/schema.sql, seed.sql, programmes.sql, application.sql, finance.sql and studentlife.sql using the settings in server/.env,
// and creates the administrator account for admin.html from ADMIN_USERNAME / ADMIN_PASSWORD.
// The database and the utar_app user must already exist (see README.md).
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env"), quiet: true });
const mysql = require("mysql2/promise");
const { hashPassword } = require("./auth");

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || "utar_admission",
    charset: "utf8mb4",
    multipleStatements: true,
  });

  // studentlife.sql must run after seed.sql: it adds its own chatbot intents (ids 101-108) to the tables seed.sql reloads
  for (const file of ["schema.sql", "seed.sql", "programmes.sql", "application.sql", "finance.sql", "studentlife.sql"]) {
    const sql = fs.readFileSync(path.join(__dirname, "..", "database", file), "utf8");
    await conn.query(sql);
    console.log(`Ran database/${file}`);
  }

  // Upgrade older databases: chat_logs.source was added later
  const [cols] = await conn.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_logs' AND COLUMN_NAME = 'source'"
  );
  if (!cols.length) {
    await conn.query("ALTER TABLE chat_logs ADD COLUMN source ENUM('ai', 'rules') NOT NULL DEFAULT 'rules' AFTER intent_code");
    console.log("Added chat_logs.source column");
  }
  // Upgrade older databases: 👍/👎 feedback on chatbot answers was added later
  const [fb] = await conn.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'chat_logs' AND COLUMN_NAME = 'feedback'"
  );
  if (!fb.length) {
    await conn.query("ALTER TABLE chat_logs ADD COLUMN feedback TINYINT NULL AFTER source, " +
      "ADD COLUMN feedback_reason ENUM('wrong', 'not_asked', 'missing') NULL AFTER feedback");
    console.log("Added chat_logs.feedback columns");
  }

  const [[counts]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM chat_intents)   AS intents,
            (SELECT COUNT(*) FROM chat_keywords)  AS keywords,
            (SELECT COUNT(*) FROM chat_responses) AS responses`
  );
  console.log(`Chatbot data loaded: ${counts.intents} intents, ${counts.keywords} keywords, ${counts.responses} responses`);
  const [[programmes]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM programmes) AS programmes, (SELECT COUNT(*) FROM entry_requirements) AS requirements`
  );
  console.log(`Programme data loaded: ${programmes.programmes} programmes, ${programmes.requirements} entry requirements`);
  const [[app]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM checklist_items) AS items, (SELECT COUNT(*) FROM journey_stages) AS stages,
            (SELECT COUNT(*) FROM important_dates) AS dates`
  );
  console.log(`Application tools data loaded: ${app.items} checklist items, ${app.stages} journey stages, ${app.dates} dates`);
  const [[finance]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM programme_fees) AS fees, (SELECT COUNT(*) FROM scholarship_tiers) AS tiers,
            (SELECT COUNT(*) FROM scholarships) AS scholarships`
  );
  console.log(`Fees and scholarships loaded: ${finance.fees} programme fees, ${finance.tiers} scholarship tiers, ${finance.scholarships} other scholarships`);
  const [[life]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM sl_facilities) AS facilities, (SELECT COUNT(*) FROM sl_clubs) AS clubs,
            (SELECT COUNT(*) FROM sl_events) AS events, (SELECT COUNT(*) FROM sl_faqs) AS faqs,
            (SELECT COUNT(*) FROM sl_quiz_questions) AS questions, (SELECT COUNT(*) FROM sl_interest_synonyms) AS synonyms`);
  console.log(`Student life loaded: ${life.facilities} facilities and hostels, ${life.clubs} clubs, ${life.events} events, ${life.faqs} FAQs, ${life.questions} quiz questions, ${life.synonyms} interest words`);

  // Administrator account for admin.html (separate from student accounts). Set in server/.env; run db:setup again to change the password.
  const adminName = (process.env.ADMIN_USERNAME || "").trim();
  const adminPassword = process.env.ADMIN_PASSWORD || "";
  if (adminName && adminPassword.length >= 8) {
    await conn.query(
      "INSERT INTO admins (username, password_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)",
      [adminName, hashPassword(adminPassword)]);
    await conn.query("DELETE FROM admin_sessions");
    console.log(`Administrator account ready: ${adminName} (log in at /admin.html)`);
  } else {
    const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM admins");
    console.log(n ? `Administrator accounts kept (${n}).` : "No administrator account yet: set ADMIN_USERNAME and ADMIN_PASSWORD (at least 8 characters) in server/.env, then run npm run db:setup again.");
  }
  await conn.end();
}

main().catch(err => {
  console.error("Database setup failed:", err.code || "", err.message);
  process.exit(1);
});
