// Rule-based chatbot: finds the best-matching intent for a message using the keywords
// stored in MySQL, then returns that intent's response in the requested language.
const pool = require("./db");
const ai = require("./ai");
const finance = require("./finance");
const studentlife = require("./studentlife");
const classifier = require("./intent-classifier");
const guided = require("./guided");

const LANGS = ["en", "zh", "ms"];

// Short English keywords (e.g. "hi", "ic", "pay") must match a whole word,
// otherwise "hi" would match "this". Other keywords match anywhere in the message.
function keywordMatches(message, keyword) {
  if (keyword.length <= 3 && /^[a-z]+$/.test(keyword)) {
    return new RegExp(`\\b${keyword}\\b`).test(message);
  }
  return message.includes(keyword);
}

// Pick the intent with the highest priority among those that matched;
// on a tie, the one with more matching keywords wins.
// Also counts which language the matching keywords are in, to reply in the user's language.
async function findIntent(message) {
  const text = message.toLowerCase();
  const [rows] = await pool.query(
    `SELECT i.intent_code, i.priority, k.keyword, k.lang
       FROM chat_keywords k
       JOIN chat_intents i ON i.intent_id = k.intent_id`
  );

  const scores = new Map();
  const langCounts = { en: 0, zh: 0, ms: 0 };
  for (const row of rows) {
    if (!keywordMatches(text, row.keyword.toLowerCase())) continue;
    const s = scores.get(row.intent_code) || { priority: row.priority, matches: 0 };
    s.matches += 1;
    scores.set(row.intent_code, s);
    langCounts[row.lang] += 1;
  }

  let best = "fallback";
  let bestScore = null;
  for (const [code, s] of scores) {
    if (!bestScore || s.priority > bestScore.priority ||
        (s.priority === bestScore.priority && s.matches > bestScore.matches)) {
      best = code;
      bestScore = s;
    }
  }
  return { intent: best, langCounts };
}

// Reply in the language the user typed in:
// Chinese characters -> Chinese; otherwise the language with the most matching keywords;
// if that is unclear (no match or a tie), use the language selected on the website.
// sure = false means the language was guessed from the website setting.
function detectLang(message, langCounts, pageLang) {
  if (/[一-鿿]/.test(message)) return { lang: "zh", sure: true };
  const ranked = ["en", "ms"].sort((a, b) => langCounts[b] - langCounts[a]);
  if (langCounts[ranked[0]] > langCounts[ranked[1]]) return { lang: ranked[0], sure: true };
  return { lang: pageLang, sure: false };
}

async function getResponse(intentCode, lang) {
  const [rows] = await pool.query(
    `SELECT r.response_text
       FROM chat_responses r
       JOIN chat_intents i ON i.intent_id = r.intent_id
      WHERE i.intent_code = ? AND r.lang = ?`,
    [intentCode, lang]
  );
  return rows.length ? rows[0].response_text : null;
}

// Answer one message and record it in chat_logs.
// The AI answers first (main AI, then backup AI, as set in .env); the rule-based answer is the last backup.
// pageLang is the language selected on the website, used when the message's language is unclear.
// history holds earlier turns [{ role, content }] so the AI can follow up on them.
// page is the page the student is on (e.g. "fees.html").
// guidedInput: the state of a guided-question button the student tapped (server/guided.js), or null for typed text.
// pageCampus: the campus chosen on the page ("Kampar" / "Sungai Long"), used when the question names no campus.
async function reply(message, pageLang, history = [], page = null, guidedInput = null, pageCampus = null) {
  if (!LANGS.includes(pageLang)) pageLang = "en";
  const tapped = guided.clean(guidedInput); // checked value by value; null when not a valid state
  let { intent, langCounts } = await findIntent(message);
  // No keyword matched, or only a general one ("student_life", or "international", which any message with
  // "visa" or "international" matches): ask the trained student-life classifier, which may find a specific question type
  if (!tapped && ["fallback", "student_life", "international"].includes(intent)) {
    try {
      const guess = classifier.classify(message);
      if (guess) intent = guess.intent;
    } catch (err) {
      console.error("Intent classifier not available:", err.message);
    }
  }
  // a tapped button answers in the language of the question it belonged to
  const { lang, sure } = tapped?.lang ? { lang: tapped.lang, sure: true } : detectLang(message, langCounts, pageLang);

  // Fees and scholarships: figures calculated by server/finance.js (using details from earlier in the chat),
  // given to the AI and used by the rule-based answer (not for a tapped Student Life button such as "Below RM500")
  let financeResult = null;
  if (!tapped) {
    try {
      financeResult = await finance.forChat(message, intent, history);
    } catch (err) {
      console.error("Fees and scholarship data not available:", err.message);
    }
  }

  // Campus facilities and student life: facts read from MySQL by server/studentlife.js (hostel filters with earlier
  // messages merged, FAQ search, club recommendations), given to the AI and used by the rule-based answer.
  // A broad question starts a guided question (e.g. "Single or double room?"); a tapped button continues it.
  let lifeResult = null;
  let choice = null;
  let prompt = null;
  try {
    if (tapped) {
      lifeResult = await studentlife.forChat(message, null, history, await guided.overrides(tapped));
      if (lifeResult) { lifeResult.flow = tapped; intent = lifeResult.kind; }
    } else {
      lifeResult = await studentlife.forChat(message, intent, history, null, pageCampus);
      if (lifeResult) lifeResult.flow = guided.start(lifeResult, message);
    }
    if (lifeResult?.flow) {
      choice = await guided.choiceFor(lifeResult.flow, lang);
      prompt = await guided.promptText(lifeResult.flow, lang); // a quiz question: no answer text is needed from the AI
    }
  } catch (err) {
    console.error("Student life data not available:", err.message);
  }
  const extraContext = [financeResult?.context, lifeResult?.context, guided.contextNote(choice)].filter(Boolean).join("\n\n");

  let source = "rules";
  let model = null;
  let text;
  let html;
  if (ai.isConfigured() && !prompt) {
    try {
      ({ text, model } = await ai.ask(message, history, lang, sure, page, intent, extraContext));
      html = ai.toSafeHtml(text);
      source = "ai";
    } catch (err) {
      console.error("All AI providers failed, using rule-based answer:", err.message);
    }
  }
  // Cards (photos, facilities, clubs, recommendations), follow-up suggestions and a campus question for Student Life answers.
  // They come from the database, so they are the same whether the AI or the rules wrote the text.
  const extras = studentlife.chatExtras(lifeResult, lang, message);
  if (source === "rules") {
    html = studentlife.ruleReply(lifeResult, lang) ?? finance.ruleReply(financeResult, lang) ??
      (await getResponse(intent, lang)) ?? (await getResponse("fallback", lang));
    text = html.replace(/<[^>]+>/g, "");
    // with cards, show a short lead text instead of listing every detail twice (the full text stays in the history)
    if (extras?.summary) html = extras.summary;
    if (prompt) { html = prompt; text = prompt; }
  }
  // names of facilities, clubs, events and FAQs in the answer become links to that record on the Student Life page
  html = studentlife.linkAnswer(html, lifeResult, lang);

  const [log] = await pool.query(
    "INSERT INTO chat_logs (lang, user_message, intent_code, source) VALUES (?, ?, ?, ?)",
    [lang, message, intent, source]
  );
  // reply: HTML to show; text: plain version the browser keeps as conversation history;
  // cards / suggestions: optional extras the chat window draws; logId: for the 👍/👎 feedback;
  // choice: a guided question with answer buttons; it replaces the campus question and the suggestions (one set of buttons)
  return {
    source, model, intent, lang, reply: html, text, logId: log.insertId,
    cards: extras?.cards || [],
    suggestions: choice ? [] : extras?.suggestions || [],
    // the campus question is an optional narrowing, so it is shown as small buttons, not as a step
    choice: choice || (extras?.clarify ? { ...extras.clarify, primary: false, layout: "chips" } : null),
  };
}

// 👍 (1) or 👎 (-1) on an answer, with an optional reason for 👎 ("wrong", "not_asked", "missing").
// Only answers from the last 24 hours can be rated. Returns false when there is no such answer.
const FEEDBACK_REASONS = ["wrong", "not_asked", "missing"];
async function saveFeedback(logId, value, reason = null) {
  const [r] = await pool.query(
    "UPDATE chat_logs SET feedback = ?, feedback_reason = ? WHERE log_id = ? AND created_at >= NOW() - INTERVAL 1 DAY",
    [value, value < 0 && FEEDBACK_REASONS.includes(reason) ? reason : null, logId]);
  return r.affectedRows > 0;
}

module.exports = { reply, findIntent, saveFeedback };
