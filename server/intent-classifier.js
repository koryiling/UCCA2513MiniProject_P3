// Intent classifier for the Campus Facilities & Student Life module (report section 2.2A).
// Multinomial naive Bayes with Laplace smoothing, trained on database/sl-intent-utterances.json when the server starts.
// Features: lowercase words (plural -s removed) and word pairs for English/Malay, single characters and character pairs
// for Chinese. The chatbot uses it only when no keyword matches (server/chatbot.js), so it fills gaps in the keyword list
// without changing how the other modules' questions are routed.
// crossValidate() gives the accuracy figures used in the evaluation (npm run eval).
const fs = require("fs");
const path = require("path");

const DATA_FILE = path.join(__dirname, "..", "database", "sl-intent-utterances.json");
const MIN_CONFIDENCE = 0.6; // below this the guess is not used
const ALPHA = 0.2;          // Laplace smoothing, chosen by 5-fold cross-validation (0.05-1 tried)

const STOP = new Set("a an the is are am to of in on at for i me my it do does can what how".split(" "));

function tokenize(text) {
  const s = String(text || "").toLowerCase();
  const words = (s.match(/[a-z0-9][a-z0-9'-]*/g) || [])
    .map(w => w.replace(/'s$/, ""))
    .map(w => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  const feats = words.filter(w => !STOP.has(w));
  // the first 5 letters as well, so "counsellor" / "counselling" or "accommodation" / "accommodations" share a feature
  for (const w of words) if (w.length > 5 && !STOP.has(w)) feats.push(`${w.slice(0, 5)}~`);
  for (let i = 0; i + 1 < words.length; i++) feats.push(`${words[i]}_${words[i + 1]}`);
  for (const run of s.match(/[一-鿿]+/g) || []) {
    for (let i = 0; i < run.length; i++) {
      feats.push(run[i]);
      if (i + 1 < run.length) feats.push(run.slice(i, i + 2));
    }
  }
  return feats;
}

// examples: [{ text, intent, weight? }] -> model. weight (default 1) lets the database knowledge count less than
// the labelled questions. The class prior is uniform, so an intent with more training text is not favoured.
function train(examples, alpha = ALPHA) {
  const counts = new Map();   // intent -> Map(feature -> weighted count)
  const totals = new Map();   // intent -> total weighted feature count
  const vocab = new Set();
  for (const { text, intent, weight = 1 } of examples) {
    if (!counts.has(intent)) { counts.set(intent, new Map()); totals.set(intent, 0); }
    const c = counts.get(intent);
    for (const f of tokenize(text)) {
      c.set(f, (c.get(f) || 0) + weight);
      totals.set(intent, totals.get(intent) + weight);
      vocab.add(f);
    }
  }
  return { counts, totals, vocabSize: vocab.size, alpha };
}

// -> { intent, confidence, ranked: [{ intent, p }] } (p is the posterior probability)
function predict(model, text) {
  const feats = tokenize(text);
  const logs = [];
  for (const [intent, c] of model.counts) {
    let lp = 0;
    const denom = model.totals.get(intent) + model.alpha * model.vocabSize;
    for (const f of feats) lp += Math.log(((c.get(f) || 0) + model.alpha) / denom);
    logs.push({ intent, lp });
  }
  const max = Math.max(...logs.map(l => l.lp));
  const sum = logs.reduce((s, l) => s + Math.exp(l.lp - max), 0);
  const ranked = logs.map(l => ({ intent: l.intent, p: Math.exp(l.lp - max) / sum })).sort((a, b) => b.p - a.p);
  return { intent: ranked[0].intent, confidence: ranked[0].p, ranked, known: feats.length > 0 };
}

function loadExamples(file = DATA_FILE) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  return Object.entries(data).filter(([k]) => !k.startsWith("_")).flatMap(([intent, list]) => list.map(text => ({ text, intent })));
}

// Rows of every "INSERT INTO <table> (...) VALUES (...), (...);" in a SQL text, as arrays of values (strings or raw tokens)
function sqlRows(sql, table) {
  const rows = [];
  let at = 0;
  const head = `INSERT INTO ${table} (`;
  while ((at = sql.indexOf(head, at)) !== -1) {
    let p = sql.indexOf("VALUES", at) + 6;
    let depth = 0, row = null, cur = "", inStr = false;
    for (; p < sql.length; p++) {
      const c = sql[p];
      if (inStr) {
        if (c === "'" && sql[p + 1] === "'") { cur += "'"; p++; } else if (c === "'") inStr = false; else cur += c;
        continue;
      }
      if (c === "-" && sql[p + 1] === "-" && depth === 0) { p = sql.indexOf("\n", p); continue; }
      if (c === "'") { inStr = true; continue; }
      if (c === "(") { if (depth === 0) { row = []; cur = ""; } else cur += c; depth++; continue; }
      if (c === ")") { depth--; if (depth === 0) { row.push(cur.trim()); rows.push(row); } else cur += c; continue; }
      if (c === "," && depth === 1) { row.push(cur.trim()); cur = ""; continue; }
      if (c === ";" && depth === 0) break;
      if (depth > 0) cur += c;
    }
    at = p;
  }
  return rows;
}

// Extra training text from the module's own database file: every FAQ question (3 languages) and its keyword list,
// labelled by the chatbot intent of its category, and the chatbot keywords of intents 101-109.
const FAQ_INTENT = { "Accommodation": "sl_faq_accommodation", "Campus Safety": "sl_faq_safety", "International Support": "sl_intl", "Student Services": "sl_faq_services" };
const KNOWLEDGE_WEIGHT = 0.5; // chosen by 5-fold cross-validation (0.1-1 tried)
function loadKnowledge(file = path.join(__dirname, "..", "database", "studentlife.sql"), weight = KNOWLEDGE_WEIGHT) {
  const sql = fs.readFileSync(file, "utf8");
  const out = [];
  const add = (text, intent) => { if (text && text !== "NULL") out.push({ text, intent, weight }); };
  for (const r of sqlRows(sql, "sl_faqs")) {
    const intent = FAQ_INTENT[r[2]];
    if (intent) for (const text of [r[3], r[5], r[7], r[9]]) add(text, intent);
  }
  const codes = new Map(sqlRows(sql, "chat_intents").map(r => [r[0], r[1]]));
  for (const r of sqlRows(sql, "chat_keywords")) if (codes.has(r[0])) add(r[2], codes.get(r[0]));
  // facility and hostel names (e.g. "Meadow Park") and club names (e.g. "Toastmasters")
  for (const r of sqlRows(sql, "sl_facilities")) add(r[2].replace(/ - DSA listing$/, ""), r[3] === "Hostel" ? "sl_hostel" : "sl_facility");
  for (const r of sqlRows(sql, "sl_clubs")) add(r[2], "sl_clubs");
  return out;
}

// k-fold cross-validation over the labelled questions (deterministic fold split). The database knowledge is added to
// every training fold but never used as a test question.
function crossValidate(examples, k = 5, knowledge = []) {
  const order = examples.map((e, i) => ({ e, key: (i * 7919) % 10007 })).sort((a, b) => a.key - b.key).map(x => x.e);
  const results = [];
  for (let fold = 0; fold < k; fold++) {
    const test = order.filter((_, i) => i % k === fold);
    const model = train([...order.filter((_, i) => i % k !== fold), ...knowledge]);
    for (const ex of test) results.push({ ...ex, predicted: predict(model, ex.text).intent });
  }
  const intents = [...new Set(examples.map(e => e.intent))];
  const perIntent = intents.map(intent => {
    const tp = results.filter(r => r.intent === intent && r.predicted === intent).length;
    const fp = results.filter(r => r.intent !== intent && r.predicted === intent).length;
    const fn = results.filter(r => r.intent === intent && r.predicted !== intent).length;
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    return { intent, n: tp + fn, precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 };
  });
  const accuracy = results.filter(r => r.intent === r.predicted).length / results.length;
  return { k, accuracy, perIntent, errors: results.filter(r => r.intent !== r.predicted) };
}

let shared = null;
function model() {
  if (!shared) {
    let knowledge = [];
    try { knowledge = loadKnowledge(); } catch (err) { console.error("Classifier: database file not read:", err.message); }
    shared = train([...loadExamples(), ...knowledge]);
  }
  return shared;
}

// For the chatbot: a student-life intent code, or null when the guess is "other" or not confident enough
function classify(text) {
  const r = predict(model(), text);
  return r.known && r.intent !== "other" && r.confidence >= MIN_CONFIDENCE ? { intent: r.intent, confidence: r.confidence } : null;
}

module.exports = { tokenize, train, predict, loadExamples, loadKnowledge, sqlRows, crossValidate, classify, MIN_CONFIDENCE };
