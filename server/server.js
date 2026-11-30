// Backend for the UTAR Admission Assistant.
// - Serves the website in ../site
// - POST /api/chat: chatbot answers from the MySQL database
// - GET /api/admission-data, POST /api/eligibility, POST /api/pathways: admission tools
// - /api/auth/...: sign up, log in, log out (server/auth.js)
// - /api/app/...: application tools for logged-in students (server/application.js)
// - GET /api/finance-data: fee and scholarship tables (server/finance.js; the chatbot does the calculations)
// - /api/studentlife-data, /api/studentlife/...: campus facilities, clubs, FAQs, recommendations (server/studentlife.js)
// - /api/admin/...: administrator login and Student Life data editing (server/admin.js)
//
// Start with:  npm start   then open http://localhost:3000
const path = require("path");
const express = require("express");
const pool = require("./db");
const chatbot = require("./chatbot");
const eligibility = require("./eligibility");
const auth = require("./auth");
const applicationTools = require("./application");
const finance = require("./finance");
const studentlife = require("./studentlife");
const admin = require("./admin");

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "..", "site")));
app.use("/api", auth.loadUser); // sets req.user for logged-in students

// Chatbot: { "message": "How do I apply?", "lang": "en", "history": [...], "page": "application.html", "guided": {...} (optional) }
//   -> { "source": "ai" | "rules", "intent": "apply_steps", "lang": "en", "reply": "<html>", "text": "...",
//        "cards": [...], "suggestions": [...], "choice": { question, stepLabel, options: [{ label, send, guided }] } | null }
app.post("/api/chat", async (req, res) => {
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  const lang = typeof req.body?.lang === "string" ? req.body.lang : "en";
  // Earlier turns of the conversation (kept by the browser), so the AI can answer follow-up questions
  const history = (Array.isArray(req.body?.history) ? req.body.history : [])
    .filter(m => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-10)
    .map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (history.length && history[0].role !== "user") history.shift();
  // The page the student is asking from, e.g. "fees.html" (only plain page names are accepted)
  const page = /^[\w-]+\.html$/.test(req.body?.page || "") ? req.body.page : null;

  if (!message || message.length > 500) {
    return res.status(400).json({ error: "Message must be between 1 and 500 characters." });
  }
  // the state of a guided-question button the student tapped (checked value by value in server/guided.js)
  const guided = req.body?.guided && typeof req.body.guided === "object" ? req.body.guided : null;
  // the campus chosen on the page (Student Life tabs), used when the question names no campus
  const pageCampus = studentlife.CAMPUSES.includes(req.body?.campus) ? req.body.campus : null;
  try {
    res.json(await chatbot.reply(message, lang, history, page, guided, pageCampus));
  } catch (err) {
    console.error("Chatbot error:", err.message);
    res.status(500).json({ error: "The assistant is not available right now." });
  }
});

// 👍/👎 on a chatbot answer: { "logId": 12, "value": 1 | -1, "reason": "wrong" | "not_asked" | "missing" (optional, for 👎) }
app.post("/api/chat/feedback", async (req, res) => {
  const logId = Number(req.body?.logId);
  const value = Number(req.body?.value);
  if (!Number.isInteger(logId) || logId < 1 || ![1, -1].includes(value)) {
    return res.status(400).json({ error: "Send logId and value 1 or -1." });
  }
  try {
    const saved = await chatbot.saveFeedback(logId, value, typeof req.body?.reason === "string" ? req.body.reason : null);
    if (!saved) return res.status(404).json({ error: "That answer cannot be rated." });
    res.json({ ok: true });
  } catch (err) {
    console.error("Chat feedback error:", err.message);
    res.status(500).json({ error: "Feedback could not be saved." });
  }
});

// Admission tools (see server/eligibility.js). Bad input gets a 400 with the reason.
const toolRoute = handler => async (req, res) => {
  try {
    res.json(await handler(req.body));
  } catch (err) {
    if (err.code) {
      console.error("Admission tools error:", err.message);
      return res.status(500).json({ error: "The admission tools are not available right now." });
    }
    res.status(400).json({ error: err.message });
  }
};
// Programmes, requirements, grade scales and questions for the Explainer, Checker and Pathway pages
app.get("/api/admission-data", toolRoute(() => eligibility.publicData()));
// { programmeId, qualification, results: [{ subject, grade }] | cgpa, answers: {...} } -> { verdict, items, ... }
app.post("/api/eligibility", toolRoute(body => eligibility.check(body)));
// { qualification, results | cgpa, answers, programmeId? } -> { target, options }
app.post("/api/pathways", toolRoute(body => eligibility.pathways(body)));

// Fees and scholarships (Module 3, see server/finance.js). Scholarship and cost questions are answered
// by the chatbot; this only gives the fee table and scholarship tiers shown on fees.html and scholarship.html.
app.get("/api/finance-data", toolRoute(() => finance.publicData()));

// Campus Facilities & Student Life (Module 4, see server/studentlife.js). The page loads everything once, then uses the
// filter, FAQ and recommendation routes below (each one is a parameterised query or a pure calculation).
app.get("/api/studentlife-data", toolRoute(() => studentlife.publicData()));

// ?campus=Kampar&category=Hostel&room=Single&maxRent=500&maxDistance=5&q=westlake -> matching facilities (bad values are ignored)
app.get("/api/studentlife/facilities", async (req, res, next) => {
  try {
    const q = req.query;
    const filters = {};
    if (studentlife.CAMPUSES.includes(q.campus)) filters.campus = q.campus;
    if (["Library", "Laboratory", "SportsComplex", "Hostel"].includes(q.category)) filters.category = q.category;
    if (["Single", "Double"].includes(q.room)) filters.room = q.room;
    if (q.maxRent !== undefined && q.maxRent !== "" && Number.isFinite(Number(q.maxRent))) filters.maxRent = Math.min(Math.max(Number(q.maxRent), 0), 100000);
    if (q.maxDistance !== undefined && q.maxDistance !== "" && Number.isFinite(Number(q.maxDistance))) filters.maxDistance = Math.min(Math.max(Number(q.maxDistance), 0), 99);
    if (typeof q.q === "string" && q.q.trim()) filters.q = q.q.trim().slice(0, 60);
    res.json({ filters, facilities: await studentlife.filterFacilities(filters) });
  } catch (err) {
    next(err);
  }
});

// ?q=where to stay&category=Accommodation -> { matches: [{ faq, score }], confident }
app.get("/api/studentlife/faq", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").slice(0, 200);
    const cats = ["Accommodation", "Campus Safety", "International Support", "Student Services"].filter(c => c === req.query.category);
    res.json(await studentlife.searchFAQ(q, cats, 3, req.query.campus));
  } catch (err) {
    next(err);
  }
});

// { "answers": { "1": "A", "2": "B" } } (the interest quiz) or { "text": "I like photography" }, optional "campus": "Kampar" | "Sungai Long"
//   -> { tags, clubs, events, coldStart }
app.post("/api/studentlife/recommend", async (req, res, next) => {
  try {
    let tags = [];
    if (req.body?.answers && typeof req.body.answers === "object") tags = await studentlife.profileFromQuiz(req.body.answers);
    else if (typeof req.body?.text === "string") tags = studentlife.extractTags(req.body.text.slice(0, 500), await studentlife.loadVocab());
    res.json(await studentlife.recommend(tags, { campus: req.body?.campus }));
  } catch (err) {
    next(err);
  }
});

// Administrator login and data editing for the Student Life module (separate from student accounts)
app.use("/api/admin", admin.router);

// Accounts and the application tools
app.use("/api/auth", auth.router);
app.use("/api/app", applicationTools);

// Quick check that the server can reach the database: http://localhost:3000/api/health
app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected", ai: require("./ai").isConfigured() ? require("./ai").describe() : "not configured (rule-based only)" });
  } catch (err) {
    res.status(500).json({ status: "error", database: err.code || "not connected" });
  }
});

// Unexpected errors (e.g. database down) in the account and application routes
app.use("/api", (err, req, res, next) => {
  console.error("API error:", err.message);
  res.status(500).json({ error: "Something went wrong. Please try again later." });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, err => {
  // Express 5 passes a start-up error (e.g. the port is already in use) to this function instead of throwing it
  if (err) {
    console.error(err.code === "EADDRINUSE"
      ? `Port ${port} is already in use: another copy of the server is still running. Close it (or run: Get-NetTCPConnection -LocalPort ${port}) and start again.`
      : `The server could not start: ${err.message}`);
    process.exit(1);
  }
  console.log(`UTAR Admission Assistant running at http://localhost:${port}`);
});
