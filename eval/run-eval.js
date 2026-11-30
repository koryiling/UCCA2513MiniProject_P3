// Evaluation of the Campus Facilities & Student Life module (report section 4, Table 8).
// Start the website first (npm start), then run: npm run eval
// Writes eval/results.md (tables for the report) and eval/results.json (every answer, for checking).
//   1. Functional accuracy: 100 chatbot questions (eval/chat-cases.json), 20 per innovation, with response time
//   2. Precision@3 and fallback rate of the club recommendations (eval/precision-profiles.json)
//   3. Intent classifier: 5-fold cross-validation on database/sl-intent-utterances.json
//   4. Virtual tour links and photo files
const fs = require("fs");
const path = require("path");
const classifier = require("../server/intent-classifier");

// Settings (environment variables), for running the questions against an AI model with free-tier limits:
//   EVAL_DELAY_MS  pause after every chatbot call (default 0), e.g. 6000
//   EVAL_TAG       writes results-<tag>.md / .json instead of results.md / .json, e.g. "ai"
const BASE = process.env.EVAL_URL || "http://localhost:3000";
const DELAY = Number(process.env.EVAL_DELAY_MS) || 0;
const TAG = (process.env.EVAL_TAG || "").replace(/[^\w-]/g, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const here = f => path.join(__dirname, f);
const pct = x => `${(x * 100).toFixed(1)}%`;
const INNOVATIONS = { 1: "Virtual tour & photos", 2: "Facilities & hostels", 3: "Clubs, events & international", 4: "Accommodation, safety & services FAQ", 5: "Club recommendation" };

async function post(url, body) {
  const res = await fetch(BASE + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const has = (html, expected) => expected.split("|").some(alt => html.toLowerCase().includes(alt.toLowerCase()));

// What the student sees: the reply text plus the cards the chat window draws under it (titles, details, photo captions, links)
const shown = r => [r.reply, ...(r.cards || []).flatMap(c => [c.title, c.subtitle, c.badge, ...(c.lines || []), c.link?.href, c.link?.label,
  ...(c.photos || []).map(p => p.caption)])].filter(Boolean).join("\n");

async function chatCases() {
  const { cases } = JSON.parse(fs.readFileSync(here("chat-cases.json"), "utf8"));
  const out = [];
  for (const c of cases) {
    const history = [];
    for (const earlier of c.history || []) { // earlier messages of the conversation, answered by the chatbot as usual
      const r = await post("/api/chat", { message: earlier, lang: "en", history: [...history] });
      history.push({ role: "user", content: earlier }, { role: "assistant", content: r.text });
      if (DELAY) await sleep(DELAY);
    }
    const t0 = performance.now();
    const r = await post("/api/chat", { message: c.message, lang: "en", history, page: "student-life.html" });
    const ms = performance.now() - t0;
    const seen = shown(r);
    const missing = (c.contains || []).filter(e => !has(seen, e));
    const unwanted = (c.notContains || []).filter(e => has(seen, e));
    out.push({ ...c, pass: !missing.length && !unwanted.length, missing, unwanted, intent: r.intent, source: r.source, model: r.model || null, ms, reply: seen });
    if (DELAY) await sleep(DELAY);
  }
  return out;
}

async function precisionAt3() {
  const { campus, profiles } = JSON.parse(fs.readFileSync(here("precision-profiles.json"), "utf8"));
  const out = [];
  for (const p of profiles) {
    const r = await post("/api/studentlife/recommend", { text: p.text, campus });
    const top = r.clubs.slice(0, 3);
    const hits = top.filter(c => p.relevant.includes(c.id)).length;
    out.push({ id: p.id, text: p.text, tags: r.tags, top3: top.map(c => `${c.id} ${c.name}${c.popular ? " (fallback)" : ""}`), hits, p3: hits / 3, coldStart: r.coldStart, fallbackUsed: top.some(c => c.popular) });
  }
  return out;
}

async function linkCheck() {
  const res = await fetch(BASE + "/api/studentlife-data");
  const data = await res.json();
  const tours = [];
  for (const t of data.generalTours) {
    let status = "unreachable";
    try {
      const r = await fetch(t.url, { redirect: "follow", signal: AbortSignal.timeout(15000) });
      status = r.status;
    } catch (err) { status = `unreachable (${err.name})`; }
    tours.push({ campus: t.campus, url: t.url, status, ok: typeof status === "number" && status < 400 });
  }
  const photos = data.facilities.flatMap(f => f.photos.map(p => ({ facility: f.name, caption: p.caption.en, url: p.url })));
  const withFile = [];
  for (const p of photos.filter(p => p.url)) {
    let ok = false;
    try { ok = (await fetch(new URL(p.url, BASE + "/"))).ok; } catch { ok = false; }
    withFile.push({ ...p, ok });
  }
  return { tours, photos: photos.length, photosWithFile: withFile.length, photosLoading: withFile.filter(p => p.ok).length };
}

function markdown({ cases, prec, cv, links, when }) {
  const L = [];
  const passed = cases.filter(c => c.pass).length;
  const times = cases.map(c => c.ms).sort((a, b) => a - b);
  const mean = times.reduce((s, x) => s + x, 0) / times.length;
  const p95 = times[Math.floor(times.length * 0.95) - 1];
  const sources = [...new Set(cases.map(c => c.source))].join(", ");
  L.push(`# Evaluation results: Campus Facilities & Student Life module`, "", `Run on ${when} against ${BASE} (answer source: ${sources}).`, "");
  if (cases.some(c => c.source === "ai")) {
    // which model wrote each answer, and the accuracy of each group (free AI plans limit requests, so some answers come from the backup or the rules)
    const group = c => (c.source === "ai" ? c.model : "rules (AI unavailable)");
    const names = [...new Set(cases.map(group))];
    L.push(`| Answered by | Questions | Correct | Accuracy |`, `|---|---|---|---|`);
    for (const n of names) {
      const list = cases.filter(c => group(c) === n);
      L.push(`| ${n} | ${list.length} | ${list.filter(c => c.pass).length} | ${pct(list.filter(c => c.pass).length / list.length)} |`);
    }
    L.push("");
  }
  L.push(`## 1. Functional accuracy (100 questions, report §4.1)`, "");
  L.push(`| Innovation | Questions | Correct | Accuracy |`, `|---|---|---|---|`);
  for (const [n, name] of Object.entries(INNOVATIONS)) {
    const list = cases.filter(c => String(c.innovation) === n);
    L.push(`| ${n}. ${name} | ${list.length} | ${list.filter(c => c.pass).length} | ${pct(list.filter(c => c.pass).length / list.length)} |`);
  }
  L.push(`| **Overall** | **${cases.length}** | **${passed}** | **${pct(passed / cases.length)}** |`, "");
  L.push(`Target: ≥ 90% (Objective 2). An answer is correct when it shows every expected fact from the official UTAR sources.`, "");
  L.push(`**Response time:** mean ${mean.toFixed(0)} ms, 95th percentile ${p95.toFixed(0)} ms, slowest ${times[times.length - 1].toFixed(0)} ms (target: mean < 1,500 ms).`, "");
  const failed = cases.filter(c => !c.pass);
  if (failed.length) {
    L.push(`### Questions answered wrongly`, "", `| Id | Question | Intent used | Missing |`, `|---|---|---|---|`);
    for (const c of failed) L.push(`| ${c.id} | ${c.message} | ${c.intent} | ${[...c.missing, ...c.unwanted.map(u => `should not show "${u}"`)].join("; ")} |`);
    L.push("");
  }
  const p3 = prec.reduce((s, p) => s + p.p3, 0) / prec.length;
  L.push(`## 2. Club recommendations: Precision@3 (report Table 8, Objective 3)`, "");
  L.push(`| Profile | Student text | Tags found | Top 3 | Relevant in top 3 |`, `|---|---|---|---|---|`);
  for (const p of prec) L.push(`| ${p.id} | ${p.text} | ${p.tags.join(", ") || "-"} | ${p.top3.join("<br>")} | ${p.hits}/3 |`);
  L.push("", `**Mean Precision@3: ${pct(p3)}** (target ≥ 80%). Fallback used in ${prec.filter(p => p.fallbackUsed).length} of ${prec.length} profiles; cold start in ${prec.filter(p => p.coldStart).length}.`, "");
  L.push(`The relevant clubs for each profile were labelled by the module author; replace them with UAT participants' choices for the final report.`, "");
  L.push(`## 3. Intent classifier (report §2.2A)`, "");
  L.push(`5-fold cross-validation on ${cv.n} labelled questions (${cv.intents} intents incl. "other"), naive Bayes trained on the other folds plus the module's FAQ text and keywords.`, "");
  L.push(`**Accuracy: ${pct(cv.accuracy)}**`, "", `| Intent | Questions | Precision | Recall | F1 |`, `|---|---|---|---|---|`);
  for (const p of cv.perIntent) L.push(`| ${p.intent} | ${p.n} | ${pct(p.precision)} | ${pct(p.recall)} | ${pct(p.f1)} |`);
  L.push("", `The chatbot uses the classifier only when no keyword matches, and only when it is at least ${classifier.MIN_CONFIDENCE * 100}% confident.`, "");
  L.push(`## 4. Virtual tour links and photos (Objective 1)`, "");
  L.push(`| Campus | Tour | HTTP status | Loads |`, `|---|---|---|---|`);
  for (const t of links.tours) L.push(`| ${t.campus} | ${t.url} | ${t.status} | ${t.ok ? "yes" : typeof t.status === "number" ? "no" : "not checked: the site could not be reached from this network; open the link in a browser"} |`);
  L.push("", `Photos: ${links.photos} captioned photo records, ${links.photosWithFile} with an image file, ${links.photosLoading} loading.`, "");
  return L.join("\n");
}

(async () => {
  try {
    const health = await (await fetch(BASE + "/api/health")).json();
    if (health.database !== "connected") throw new Error("the server cannot reach the database");
  } catch (err) {
    console.error(`The website is not running at ${BASE} (${err.message}). Start it with: npm start`);
    process.exit(1);
  }
  console.log("Running 100 chatbot questions...");
  const cases = await chatCases();
  console.log("Measuring Precision@3...");
  const prec = await precisionAt3();
  console.log("Cross-validating the intent classifier...");
  const examples = classifier.loadExamples();
  const cvr = classifier.crossValidate(examples, 5, classifier.loadKnowledge());
  const cv = { ...cvr, n: examples.length, intents: new Set(examples.map(e => e.intent)).size };
  console.log("Checking tour links and photos...");
  const links = await linkCheck();
  const when = new Date().toISOString().slice(0, 16).replace("T", " ");
  const suffix = TAG ? `-${TAG}` : "";
  fs.writeFileSync(here(`results${suffix}.md`), markdown({ cases, prec, cv, links, when }));
  fs.writeFileSync(here(`results${suffix}.json`), JSON.stringify({ when, cases, prec, cv: { accuracy: cv.accuracy, perIntent: cv.perIntent, errors: cv.errors }, links }, null, 2));
  const passed = cases.filter(c => c.pass).length;
  console.log(`Functional accuracy ${passed}/${cases.length}; Precision@3 ${pct(prec.reduce((s, p) => s + p.p3, 0) / prec.length)}; classifier ${pct(cv.accuracy)}.`);
  console.log(`Results written to eval/results${suffix}.md and eval/results${suffix}.json`);
})();
