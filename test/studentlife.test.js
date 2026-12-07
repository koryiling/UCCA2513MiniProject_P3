// Tests for the Campus Facilities & Student Life logic (server/studentlife.js, server/admin.js): npm test
// They need no MySQL. The Jaccard cases reproduce Table 7 of the Assignment 2 report using the quiz data in
// database/studentlife.sql, so the tests also check that the database file matches the report.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

// studentlife.js and admin.js load server/db.js (MySQL); the pure functions do not need it, so a stand-in is used.
require.cache[require.resolve("../server/db")] = { exports: { query: async () => [[]] } };
const sl = require("../server/studentlife");
const admin = require("../server/admin");

const sql = fs.readFileSync(path.join(__dirname, "..", "database", "studentlife.sql"), "utf8");

// ---------- the report's example (Table 7) ----------
const quizOptions = [...sql.matchAll(/\((\d), '([A-E])', '(?:[^']|'')*', '(?:[^']|'')*', '(?:[^']|'')*', '([a-z,-]+)'\)/g)]
  .map(m => ({ question: Number(m[1]), code: m[2], tags: sl.splitTags(m[3]) }));
const option = (q, code) => quizOptions.find(o => o.question === q && o.code === code);

const CLUBS = {
  "CLB-101": { id: "CLB-101", tags: sl.splitTags("photography,creative,media,arts"), popularity: 80 },
  "CLB-102": { id: "CLB-102", tags: sl.splitTags("film,creative,media,arts,drama"), popularity: 70 },
  "CLB-103": { id: "CLB-103", tags: sl.splitTags("sports,badminton,fitness,tournament"), popularity: 90 },
  "EVT-201": { id: "EVT-201", tags: sl.splitTags("sports,badminton,tournament,fitness"), popularity: 0 },
  "EVT-202": { id: "EVT-202", tags: sl.splitTags("culture,international,social,food"), popularity: 0 },
};
// Q1 option A and Q2 option B, as in the report
const profile = [...new Set([...option(1, "A").tags, ...option(2, "B").tags])];

test("the quiz has 5 questions with 4-5 options each and 25-30 distinct interest tags", () => {
  assert.equal(new Set(quizOptions.map(o => o.question)).size, 5);
  for (let q = 1; q <= 5; q++) {
    const n = quizOptions.filter(o => o.question === q).length;
    assert.ok(n >= 4 && n <= 5, `question ${q} has ${n} options`);
  }
  const tags = new Set(quizOptions.flatMap(o => o.tags));
  assert.ok(tags.size >= 25 && tags.size <= 30, `${tags.size} tags`);
});

test("every interest word in the synonym table maps to a tag the quiz uses", () => {
  const block = sql.slice(sql.indexOf("INSERT INTO sl_interest_synonyms"), sql.indexOf("ON DUPLICATE KEY UPDATE tag"));
  const pairs = [...block.matchAll(/\('((?:[^']|'')+)', '([a-z-]+)'\)/g)].map(m => m[2]);
  assert.ok(pairs.length > 100);
  const known = new Set(quizOptions.flatMap(o => o.tags));
  for (const tag of pairs) assert.ok(known.has(tag), `unknown tag ${tag}`);
});

test("Jaccard similarity reproduces the report's Table 7", () => {
  assert.equal(profile.length, 8);
  assert.deepEqual([...profile].sort(), ["badminton", "creative", "film", "fitness", "martial-arts", "media", "photography", "sports"].sort());
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(sl.jaccard(profile, CLUBS["CLB-101"].tags), 3 / 9);
  near(sl.jaccard(profile, CLUBS["CLB-103"].tags), 3 / 9);
  near(sl.jaccard(profile, CLUBS["EVT-201"].tags), 3 / 9);
  near(sl.jaccard(profile, CLUBS["CLB-102"].tags), 3 / 10);
  assert.equal(sl.jaccard(profile, CLUBS["EVT-202"].tags), 0);
});

test("jaccard handles empty and identical sets", () => {
  assert.equal(sl.jaccard([], []), 0);
  assert.equal(sl.jaccard(["a"], []), 0);
  assert.equal(sl.jaccard(["a", "b"], ["b", "a"]), 1);
});

test("ranking keeps scores >= 0.20, drops EVT-202, and orders ties by popularity then id", () => {
  const ranked = sl.rankByJaccard(profile, Object.values(CLUBS), { tau: 0.2, topN: 5 });
  assert.deepEqual(ranked.map(r => r.id), ["CLB-103", "CLB-101", "EVT-201", "CLB-102"]);
  assert.deepEqual(ranked[0].shared.sort(), ["badminton", "fitness", "sports"]);
  assert.ok(!ranked.some(r => r.id === "EVT-202"));
});

test("ranking equal scores and popularity are ordered by id", () => {
  const items = [{ id: "B", tags: ["x"], popularity: 5 }, { id: "A", tags: ["x"], popularity: 5 }];
  assert.deepEqual(sl.rankByJaccard(["x"], items).map(r => r.id), ["A", "B"]);
});

test("top-N keeps only the N best of many candidates, best first", () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ id: `I${String(i).padStart(2, "0")}`, tags: ["t", ...Array.from({ length: i % 7 }, (_, k) => `o${k}`)] }));
  const top = sl.rankByJaccard(["t"], items, { tau: 0.01, topN: 3 });
  assert.equal(top.length, 3);
  assert.ok(top.every(r => r.score === 1));           // items with no extra tags have score 1
  assert.ok(top[0].score >= top[1].score && top[1].score >= top[2].score);
  const few = sl.rankByJaccard(["t"], items, { tau: 0.01, topN: 20 });
  for (let i = 1; i < few.length; i++) assert.ok(few[i - 1].score >= few[i].score);
});

test("an empty profile or no match gives no ranked items (the caller uses the popular-clubs fallback)", () => {
  assert.deepEqual(sl.rankByJaccard([], Object.values(CLUBS)), []);
  assert.deepEqual(sl.rankByJaccard(["knitting"], Object.values(CLUBS)), []);
});

test("bounded min-heap never grows past its capacity", () => {
  const h = new sl.BoundedMinHeap(3);
  for (const s of [0.1, 0.9, 0.5, 0.7, 0.3, 0.8]) h.push({ id: String(s), score: s });
  assert.equal(h.size, 3);
  assert.deepEqual([h.pop().score, h.pop().score, h.pop().score], [0.7, 0.8, 0.9]); // worst first
});

// ---------- interests from chat text ----------
const vocab = new Map([
  ["photography", "photography"], ["badminton", "badminton"], ["sports", "sports"], ["fitness", "fitness"], ["games", "games"], ["martial-arts", "martial-arts"],
  ["photo", "photography"], ["photos", "photography"], ["gym", "fitness"], ["board games", "games"], ["martial arts", "martial-arts"],
  ["摄影", "photography"], ["羽毛球", "badminton"], ["fotografi", "photography"], ["sukan", "sports"],
]);

test("interest tags are found in English, Chinese and Malay chat text", () => {
  assert.deepEqual(sl.extractTags("I like taking photos and playing badminton", vocab).sort(), ["badminton", "photography"]);
  assert.deepEqual(sl.extractTags("我喜欢摄影和羽毛球", vocab).sort(), ["badminton", "photography"]);
  assert.deepEqual(sl.extractTags("Saya suka fotografi dan sukan", vocab).sort(), ["photography", "sports"]);
});

test("related words use the synonym map, phrases and plurals work, unrelated words are ignored", () => {
  assert.deepEqual(sl.extractTags("I go to the gym", vocab), ["fitness"]);
  assert.deepEqual(sl.extractTags("I enjoy board games and martial arts", vocab).sort(), ["games", "martial-arts"]);
  assert.deepEqual(sl.extractTags("I like games", vocab), ["games"]);
  assert.deepEqual(sl.extractTags("how much is the tuition fee", vocab), []);
  assert.deepEqual(sl.extractTags("photographer", vocab), []); // not a whole word of the vocabulary
});

// ---------- facility filters ----------
test("filters are read from English, Chinese and Malay messages", () => {
  assert.deepEqual(sl.parseFilters("Single room hostel below RM400"), { category: "Hostel", room: "Single", maxRent: 400 });
  assert.deepEqual(sl.parseFilters("RM400以下的单人房宿舍"), { category: "Hostel", room: "Single", maxRent: 400 });
  assert.deepEqual(sl.parseFilters("asrama bilik bujang kurang daripada RM500"), { category: "Hostel", room: "Single", maxRent: 500 });
  assert.deepEqual(sl.parseFilters("double room RM500-RM900"), { category: "Hostel", room: "Double", maxRent: 900 });
  assert.deepEqual(sl.parseFilters("hostel within 3 km"), { category: "Hostel", maxDistance: 3 });
  assert.deepEqual(sl.parseFilters("When does the library open?"), { category: "Library" });
  assert.deepEqual(sl.parseFilters("tell me about the gym"), { category: "SportsComplex" });
  assert.deepEqual(sl.parseFilters("hello"), {});
});

test("a room or rent limit alone means a hostel search", () => {
  assert.equal(sl.parseFilters("cheaper than RM500").category, "Hostel");
  assert.equal(sl.parseFilters("what about double rooms?").room, "Double");
});

test("follow-up messages are merged: new values replace old ones, other filters stay, a new category starts over", () => {
  const a = sl.parseFilters("single room hostel");
  const b = sl.parseFilters("below RM500");
  assert.deepEqual(sl.mergeFilters([a, b]), { category: "Hostel", room: "Single", maxRent: 500 });
  assert.deepEqual(sl.mergeFilters([a, b, sl.parseFilters("make it RM350 or less")]), { category: "Hostel", room: "Single", maxRent: 350 });
  assert.deepEqual(sl.mergeFilters([a, b, sl.parseFilters("and the library?")]), { category: "Library" });
});

test("facility SQL uses bound parameters only, so user text cannot change the query", () => {
  const { sql: query, params } = sl.buildFacilityQuery({ category: "Hostel", room: "Single", maxRent: 400, maxDistance: 5 });
  assert.deepEqual(params, ["Hostel", "Single", 400, 5]);
  assert.match(query, /f\.category = \?/);
  assert.match(query, /EXISTS \(SELECT 1 FROM sl_hostel_rooms r/);
  assert.match(query, /r\.rent_min <= \?/);
  const evil = "'; DROP TABLE sl_facilities; --";
  const attack = sl.buildFacilityQuery({ q: evil });
  assert.ok(!attack.sql.includes("DROP"));
  assert.deepEqual(attack.params, [`%${evil}%`, `%${evil}%`]);
  assert.deepEqual(sl.buildFacilityQuery({}).params, []);
  assert.ok(!sl.buildFacilityQuery({ maxRent: "abc" }).sql.includes("rent_min")); // not a number: ignored
});

// ---------- FAQ search text ----------
test("FAQ search removes stopwords, lowercases, and splits Chinese into pairs", () => {
  assert.deepEqual(sl.cleanQuery("Where can I stay near the campus?"), ["stay", "near", "campus"]);
  assert.deepEqual(sl.cleanQuery("住宿在哪里"), ["住宿", "宿在", "在哪", "哪里"]);
  assert.deepEqual(sl.cleanQuery("the and of"), []);
  assert.equal(sl.overlapScore(["stay", "campus"], "Where to stay near the CAMPUS"), 1);
  assert.equal(sl.overlapScore(["stay", "visa"], "Where to stay"), 0.5);
  assert.equal(sl.overlapScore([], "anything"), 0);
});

// ---------- rule-based answers ----------
test("the recommendation answer explains why each club was chosen, in each language", () => {
  const result = {
    kind: "sl_recommend",
    data: {
      tags: ["photography", "badminton"], coldStart: false,
      clubs: [{ rank: 1, id: "CLB-101", name: "Photography Society", score: 0.5, shared: ["photography"], popular: false }],
      events: [{ rank: 1, id: "EVT-206", name: "Campus Photography Walk", score: 0.4, shared: ["photography"], date: "2027-01-10", venue: "UTAR Kampar Campus" }],
    },
  };
  assert.match(sl.ruleReply(result, "en"), /Photography Society.*Recommended because you share interests in: photography/s);
  assert.match(sl.ruleReply(result, "zh"), /Photography Society.*推荐原因/s);
  assert.match(sl.ruleReply(result, "ms"), /Photography Society.*Disyorkan kerana/s);
});

test("with no interests the chatbot asks for them and points to the quiz; a weak FAQ match offers human contact", () => {
  assert.match(sl.ruleReply({ kind: "sl_recommend", data: { tags: [], clubs: [], events: [], coldStart: true } }, "en"), /interest quiz/);
  assert.match(sl.ruleReply({ kind: "sl_faq_safety", data: { faqs: [], confident: false } }, "en"), /contact UTAR directly/);
  assert.match(sl.ruleReply({ kind: "sl_faq_safety", data: { faqs: [], confident: false } }, "zh"), /联络 UTAR/);
  assert.equal(sl.ruleReply(null, "en"), null);
});

test("a hostel answer shows rent per room type and says when the distance is not published", () => {
  const hostel = { id: "FAC-005", name: "Particular Danish House @ Kampar (off-campus)", category: "Hostel", rooms: [{ type: "Single", min: 310, max: 495 }],
    equipment: [], transport: "Shuttle bus/van to UTAR", distanceKm: null, hours: null, seats: null, digital: null, labType: null, sportsType: null, contact: null };
  const html = sl.ruleReply({ kind: "sl_hostel", data: { filters: { category: "Hostel" }, facilities: [hostel] } }, "en");
  assert.match(html, /Single RM310–495 per month/);
  assert.match(html, /distance to campus not published/);
  assert.match(sl.ruleReply({ kind: "sl_hostel", data: { filters: { category: "Hostel" }, facilities: [] } }, "en"), /No facility matches/);
});

// ---------- admin input checks ----------
const F = name => admin.ENTITIES.clubs.fields.find(f => f.name === name);
test("admin forms reject bad tags, dates, web addresses, numbers and choices", () => {
  assert.equal(admin.cleanValue(F("interest_tags"), "Sports, Badminton"), "sports,badminton");
  assert.throws(() => admin.cleanValue(F("interest_tags"), "Sports!, 123"), /lowercase words/);
  assert.throws(() => admin.cleanValue(F("interest_tags"), ""), /required/);
  assert.throws(() => admin.cleanValue(F("source_url"), "javascript:alert(1)"), /web address/);
  assert.equal(admin.cleanValue(F("source_url"), "https://dsa.kpr.utar.edu.my/"), "https://dsa.kpr.utar.edu.my/");
  assert.throws(() => admin.cleanValue(F("popularity"), "-5"), /between/);
  assert.throws(() => admin.cleanValue(F("popularity"), "1.5"), /number/);
  const date = admin.ENTITIES.events.fields.find(f => f.name === "event_date");
  assert.equal(admin.cleanValue(date, "2027-02-03"), "2027-02-03");
  assert.throws(() => admin.cleanValue(date, "03/02/2027"), /YYYY-MM-DD/);
  const category = admin.ENTITIES.faqs.fields.find(f => f.name === "category");
  assert.throws(() => admin.cleanValue(category, "Parking"), /choose one of/);
  assert.equal(admin.cleanValue(admin.ENTITIES.facilities.fields.find(f => f.name === "is_sample"), "true"), 1);
  const photo = admin.ENTITIES.photos.fields.find(f => f.name === "image_url");
  assert.equal(admin.cleanValue(photo, "images/life/library.jpg"), "images/life/library.jpg");
  assert.throws(() => admin.cleanValue(photo, "../secret.jpg"), /web address/);
});

test("the three updates named in the design report exist", () => {
  assert.equal(typeof admin.updateFacility, "function");
  assert.equal(typeof admin.updateEvent, "function");
  assert.equal(typeof admin.updateFAQ, "function");
});

// ---------- the database file ----------
test("studentlife.sql holds the report's data and Sungai Long data: facilities, tours, photos, clubs, events, FAQs and 9 chatbot intents", () => {
  const ids = ["FAC-001", "FAC-002", "FAC-003", "FAC-004", "FAC-005", "FAC-006", "TOUR-01", "IMG-05", "CLB-101", "CLB-102", "CLB-103", "EVT-201", "EVT-202", "FAQ-301", "FAQ-302", "FAQ-303",
    // Sungai Long
    "FAC-101", "FAC-102", "FAC-103", "FAC-104", "TOUR-02", "IMG-07", "CLB-108", "CLB-109", "EVT-203", "FAQ-311", "FAQ-313", "FAQ-314", "FAQ-317"];
  for (const id of ids) assert.ok(sql.includes(`'${id}'`), `${id} is missing`);
  for (const code of ["sl_tour", "sl_facility", "sl_hostel", "sl_clubs", "sl_intl", "sl_faq_accommodation", "sl_faq_safety", "sl_faq_services", "sl_recommend"]) {
    assert.ok(sql.includes(`'${code}'`), `${code} is missing`);
  }
  assert.match(sql, /FULLTEXT KEY ft_faq/);
  assert.ok(sql.includes("RM550") && sql.includes("05-4652222") && sql.includes("Gym Room C108") && sql.includes("ext. 2281"));
  assert.ok(sql.includes("016-210 0861") && sql.includes("03-9086 0288") && sql.includes("Mary Kuok Pick Hoo"));
});

// ---------- rich chat answers (cards, suggestions, campus question) ----------
test("chat cards: a hostel answer becomes facility cards with the rent, plus a short lead text and a campus question", () => {
  const hostel = { id: "FAC-004", campus: "Kampar", name: "Westlake Villa", category: "Hostel", rooms: [{ type: "Single", min: 550, max: 650 }],
    rentNote: null, distanceKm: 2.5, transport: "Shuttle", photos: [], equipment: [] };
  const x = sl.chatExtras({ kind: "sl_hostel", campus: null, data: { filters: { category: "Hostel" }, facilities: [hostel], total: 1 } }, "en", "single room hostel");
  assert.equal(x.cards.length, 1);
  assert.equal(x.cards[0].title, "Westlake Villa");
  assert.ok(x.cards[0].lines.some(l => l.includes("RM550") && l.includes("per month")));
  assert.equal(x.cards[0].link.href, "student-life.html#fac-FAC-004", "the card opens this hostel on the page");
  assert.match(x.summary, /1 hostel\(s\) match/);
  assert.equal(x.clarify, null, "every hostel is in Kampar: asking for the campus would repeat the same answer");
  const both = sl.chatExtras({ kind: "sl_hostel", campus: null, data: { filters: { category: "Hostel" },
    facilities: [hostel, { ...hostel, id: "FAC-104", campus: "Sungai Long" }], total: 2 } }, "en", "single room hostel");
  assert.deepEqual(both.clarify.options.map(o => o.send), ["single room hostel (Kampar)", "single room hostel (Sungai Long)"]);
  assert.equal(sl.parseCampus(both.clarify.options[1].send), "Sungai Long", "the campus button is understood");
  assert.ok(x.suggestions.some(s => /single/i.test(s.send)));
  // a suggestion never repeats the question just asked
  const faq = sl.chatExtras({ kind: "sl_faq_safety", campus: null, data: { faqs: [] } }, "en", "Is there counselling support?");
  assert.ok(faq.suggestions.length >= 2 && !faq.suggestions.some(s => /counselling/i.test(s.send)));
  // the card text holds the same facts as the full text answer
  assert.match(sl.ruleReply({ kind: "sl_hostel", data: { filters: { category: "Hostel" }, facilities: [hostel], total: 1 } }, "en"), /RM550/);
});

test("chat cards: a tour answer is a photo gallery of that campus with credits; no interests -> interest suggestions", () => {
  const photo = { url: "images/life/x.jpg", caption: { en: "Hall", zh: "礼堂", ms: "Dewan" }, credit: "A, CC BY 4.0", creditUrl: "https://commons.wikimedia.org/x", campus: "Kampar" };
  const tour = sl.chatExtras({ kind: "sl_tour", campus: "Kampar", data: { facility: null, photos: [],
    tours: [{ campus: "Kampar", url: "https://about.utar.edu.my/t", title: "Kampar tour", general: true }],
    campusPhotos: [photo, { ...photo, campus: "Sungai Long" }] } }, "zh");
  assert.equal(tour.cards[0].type, "gallery");
  assert.equal(tour.cards[0].photos.length, 1, "only photos of the tour's campus");
  assert.equal(tour.cards[0].photos[0].caption, "礼堂");
  assert.equal(tour.cards[0].photos[0].credit, "A, CC BY 4.0");
  assert.equal(tour.clarify, null);
  const none = sl.chatExtras({ kind: "sl_recommend", campus: null, data: { tags: [], clubs: [], events: [] } }, "en", "recommend a club");
  assert.equal(none.cards.length, 0);
  assert.equal(none.summary, null, "without cards the full text answer is shown");
  assert.deepEqual(none.suggestions.map(s => s.send), ["I like photography", "I like badminton", "I like volunteering"]);
  const noTags = sl.chatExtras({ kind: "sl_recommend", campus: null, data: { tags: [], events: [],
    clubs: [{ id: "A", campus: "Kampar", popular: true }, { id: "B", campus: "Sungai Long", popular: true }] } }, "en", "recommend a club");
  assert.equal(noTags.clarify, null, "no interests yet: no campus question");
  assert.equal(sl.chatExtras(null, "en"), null);
});

test("names in an answer (AI or rules) become links to the record on the Student Life page, once each, never inside a link", () => {
  const result = { kind: "sl_hostel", data: {
    facilities: [{ id: "FAC-004", name: "Westlake Villa @ Kampar (off-campus)" }, { id: "FAC-012", name: "Westlake Villas Condominium - DSA listing" }],
    clubs: [{ id: "CLB-101", name: "Photography Society" }] } };
  const html = "The cheapest is <b>Westlake Villas Condominium</b>; Westlake Villa has single rooms. Westlake Villa again. " +
    'See <a href="student-life.html#facilities">Westlake Villa</a>. Join the photography society!';
  const out = sl.linkAnswer(html, result, "en");
  assert.match(out, /<b><a class="chat-jump" href="student-life\.html#fac-FAC-012">Westlake Villas Condominium<\/a><\/b>/);
  assert.match(out, /; <a class="chat-jump" href="student-life\.html#fac-FAC-004">Westlake Villa<\/a> has single rooms/);
  assert.equal((out.match(/#fac-FAC-004/g) || []).length, 1, "each record is linked once");
  assert.match(out, /<a href="student-life\.html#facilities">Westlake Villa<\/a>/, "an existing link is left alone");
  assert.match(out, /the <a class="chat-jump" href="student-life\.html#club-CLB-101">photography society<\/a>!/, "case does not matter");
  // escaped text and Chinese: the name is matched as it appears in the safe HTML
  assert.match(sl.linkAnswer("Try Tom &amp; Jerry Club.", { data: { clubs: [{ id: "CLB-9", name: "Tom & Jerry Club" }] } }),
    /<a class="chat-jump" href="student-life\.html#club-CLB-9">Tom &amp; Jerry Club<\/a>/);
  assert.match(sl.linkAnswer("遇到紧急情况怎么办？请联络保安。", { data: { faqs: [{ id: "FAQ-302", question: { en: "What should I do?", zh: "遇到紧急情况怎么办？" } }] } }, "zh"),
    /<a class="chat-jump" href="student-life\.html#faq-FAQ-302">遇到紧急情况怎么办？<\/a>/);
  assert.equal(sl.linkAnswer("No names here.", result), "No names here.");
  assert.equal(sl.linkAnswer("x", null), "x");
});

// ---------- AI answers ----------
test("AI answers: typographic hyphens and spaces become plain ones (phone numbers, links and searching keep working)", () => {
  const ai = require("../server/ai");
  assert.equal(ai.plainText("Call 05‑4652222, see student‑life.html; ≥ 80 % within 7 days"), "Call 05-4652222, see student-life.html; ≥ 80 % within 7 days");
  assert.match(ai.toSafeHtml(ai.plainText("[FAQ](student‑life.html#faqs)")), /<a href="student-life\.html#faqs">FAQ<\/a>/, "the page link works again");
});

// ---------- guided questions with answer buttons (server/guided.js) ----------
const guided = require("../server/guided");
// The buttons count matching hostels with studentlife.filterFacilities (MySQL). Here a small stand-in list is filtered instead.
const FAKE_HOSTELS = [
  { id: "H1", campus: "Kampar", room: "Single", rent: 310, km: 3 }, { id: "H2", campus: "Kampar", room: "Double", rent: 750, km: 2.5 },
  { id: "H3", campus: "Kampar", room: null, rent: 170, km: 1.6 }, { id: "H4", campus: "Kampar", room: null, rent: 350, km: 4 }];
async function withFakeHostels(fn) {
  const real = sl.filterFacilities;
  sl.filterFacilities = async f => FAKE_HOSTELS.filter(h => (!f.campus || h.campus === f.campus) && (!f.room || h.room === f.room) &&
    (f.maxRent == null || h.rent <= f.maxRent) && (f.maxDistance == null || h.km <= f.maxDistance));
  try { await fn(); } finally { sl.filterFacilities = real; }
}

test("guided questions: the state from the browser is checked value by value", () => {
  assert.equal(guided.clean(null), null);
  assert.equal(guided.clean({ flow: "admin" }), null);
  assert.deepEqual(guided.clean({ flow: "hostel", slots: { room: "Single", budget: "500; DROP TABLE", distance: 2, campus: "Mars", evil: 1 }, lang: "zh" }),
    { flow: "hostel", slots: { room: "Single", distance: 2 }, lang: "zh" });
  assert.deepEqual(guided.clean({ flow: "quiz", slots: { answers: { 1: "A", 2: "Z", x: "B" }, quizDone: "yes" } }).slots, { answers: { 1: "A" } });
  assert.deepEqual(guided.clean({ flow: "safety", slots: { topic: "constructor" } }).slots, {}, "only the flow's own topics");
});

test("guided questions: a hostel request asks room type, then budget, then distance; each answer narrows the hostels", () => withFakeHostels(async () => {
  const st = guided.start({ kind: "sl_hostel", campus: null, data: { filters: { category: "Hostel" }, total: 4 } }, "recommend me a hostel");
  assert.deepEqual(st, { flow: "hostel", slots: {} });
  const q1 = await guided.choiceFor(st, "en");
  assert.equal(q1.question, "Do you prefer a single or a double room?");
  assert.equal(q1.stepLabel, "Step 1 of 3");
  assert.deepEqual(q1.options.map(o => `${o.label} ${o.count}`), ["Single room 1", "Double room 1", "No preference 4"], "each button shows how many hostels it leaves");
  assert.ok(q1.options[2].skip);
  const q2 = await guided.choiceFor(guided.clean(q1.options[0].guided), "en"); // the browser sends the button's state back
  assert.equal(q2.stepLabel, "Step 2 of 3");
  assert.deepEqual(q2.options.map(o => o.label), ["Below RM500", "Below RM800", "Any budget"], "Below RM300 leaves no single room, so it is not offered");
  assert.deepEqual(await guided.overrides(guided.clean(q2.options[0].guided)),
    { kind: "sl_hostel", campus: null, filters: { category: "Hostel", room: "Single", maxRent: 500 } });
  // what the student already said is not asked again; when everything is given there is no question
  const typed = guided.start({ kind: "sl_hostel", data: { filters: { room: "Single", maxRent: 600 }, total: 1 } }, "single room below RM600");
  assert.equal((await guided.choiceFor(typed, "en")).stepLabel, "Step 3 of 3");
  assert.equal(guided.start({ kind: "sl_hostel", data: { filters: { room: "Single", maxRent: 400, maxDistance: 5 }, total: 1 } }, "x"), null);
  assert.equal(await guided.choiceFor(guided.clean({ flow: "hostel", slots: { room: "any", budget: "any", distance: 5 } }), "en"), null, "all three answered");
  // no hostel left (typed "double room below RM400"): ask which choice to relax, with what each would show
  const none = guided.start({ kind: "sl_hostel", data: { filters: { room: "Double", maxRent: 400 }, total: 0 } }, "double room below RM400");
  const relax = await guided.choiceFor(none, "en");
  assert.match(relax.question, /No hostel matches/);
  assert.deepEqual(relax.options.map(o => `${o.label} ${o.count}`), ["Any room type 3", "Any budget 1"]);
}));

test("guided questions for every innovation: tour, facilities, clubs, international, FAQ topics", () => withFakeHostels(async () => {
  assert.equal((await guided.choiceFor(guided.start({ kind: "sl_tour", data: {} }, "campus tour"), "en")).question, "Which campus would you like to see?");
  assert.equal((await guided.choiceFor(guided.start({ kind: "sl_tour", campus: "Kampar", data: {} }, "Kampar tour"), "en")).question, "What would you like to see there?");
  assert.equal(guided.start({ kind: "sl_tour", data: { facility: { id: "FAC-001" } } }, "photos of the library"), null);
  // facilities: "Hostels" moves on to the hostel questions, in the language of the conversation
  const fac = await guided.choiceFor(guided.start({ kind: "sl_facility", data: { filters: {}, total: 30 } }, "facilities"), "ms");
  assert.equal(fac.options.find(o => o.label === "Asrama").guided.flow, "hostel");
  assert.ok(fac.options.every(o => o.guided.lang === "ms"));
  // clubs: interest areas map to tags of the vocabulary; the last button starts the quiz
  const clubs = await guided.choiceFor(guided.start({ kind: "sl_clubs", data: { clubs: [] } }, "What clubs are there?"), "en");
  assert.equal(clubs.options.at(-1).guided.flow, "quiz");
  assert.deepEqual(await guided.overrides(guided.clean(clubs.options[0].guided)), { kind: "sl_recommend", campus: null, tags: ["sports", "fitness", "tournament"] });
  for (const tags of Object.values(guided.INTERESTS)) for (const tag of tags) assert.ok(sql.includes(tag), `${tag} is not a tag of the data`);
  assert.equal(guided.start({ kind: "sl_clubs", data: { clubs: [{ id: "C1", name: "Toastmasters Club" }, { id: "C2", name: "Music Club" }] } }, "Is there a Toastmasters club?"), null);
  assert.equal(guided.start({ kind: "sl_clubs", data: { clubs: [] } }, "upcoming events"), null);
  // FAQs: a broad question asks for the topic; a clear answer offers the other topics
  const broad = await guided.choiceFor(guided.start({ kind: "sl_intl", data: { confident: true } }, "International student support"), "en");
  assert.equal(broad.question, "What do you need help with?");
  assert.equal(broad.primary, true);
  const specific = await guided.choiceFor(guided.start({ kind: "sl_faq_safety", data: { confident: true } }, "Kampar police phone number"), "en");
  assert.equal(specific.primary, false);
  assert.match(specific.question, /Other safety topics/);
  const accommodation = await guided.choiceFor(guided.start({ kind: "sl_faq_accommodation", data: { confident: false } }, "where to live"), "en");
  assert.equal(accommodation.options.find(o => o.label === "Hostels near campus").guided.flow, "hostel");
  for (const topics of Object.values(guided.TOPICS)) for (const ids of Object.values(topics)) for (const id of ids || []) assert.ok(sql.includes(`('${id}'`), `${id} is not in the data`);
  // every label exists in the three languages
  for (const lang of ["zh", "ms"]) for (const flow of Object.keys(guided.TOPICS)) {
    assert.deepEqual(Object.keys(guided.TEXT[lang].topics[flow]), Object.keys(guided.TEXT.en.topics[flow]), `${lang} ${flow}`);
  }
  for (const lang of ["zh", "ms"]) assert.deepEqual(Object.keys(guided.TEXT[lang]).sort(), Object.keys(guided.TEXT.en).sort(), `${lang} has every text`);
}));

test("facilities added from official pages on 26 Nov 2026: Sungai Long hostels, Kampar courts, FEGT and LKC FES labs", () => {
  const rowsOf = (campus, category) => [...sql.matchAll(new RegExp(`\\('(FAC-\\d+)', '${campus}', '([^']*)', '${category}',`, "g"))];
  const slHostels = rowsOf("Sungai Long", "Hostel").filter(r => r[2].endsWith("- DSA listing"));
  assert.equal(slHostels.length, 19, "the DSA Sungai Long list has 19 properties");
  for (const name of ["Flora Green Condo", "Pangsapuri Azalea", "Glen Court", "Camellia Residence"]) assert.ok(slHostels.some(r => r[2].startsWith(name)), name);
  assert.ok(sql.includes("'Room rental: RM350-RM500', 350, 0.2,"), "Flora Green: rent as written, lowest figure for the filter, 160 m");
  assert.ok(sql.includes("'Room rental: RM300-RM400', 300, 0.8,"), "Glen Court: 750 m");
  assert.equal(rowsOf("Kampar", "SportsComplex").length, 10);
  assert.ok(sql.includes("RM4.00 per hour per court") && sql.includes("RM8.00 per hour per court") && sql.includes("Mon-Fri 9.00 am-11.30 pm"));
  assert.ok(sql.includes("'Particle Size Analyzer (PSA)|Total Organic Carbon Analyzer (TOC)|"), "FEGT E014B equipment as published");
  for (const room of ["KBS01", "KB509", "KB613", "KB733", "KB902"]) assert.ok(sql.includes(`room ${room}'`), room);
  assert.equal(rowsOf("Sungai Long", "Laboratory").length, 36, "34 engineering labs, the computer labs and the studios");
  // all ids are unique
  const ids = [...sql.matchAll(/^\s*\('(FAC-\d+)', '(?:Kampar|Sungai Long)'/gm)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, "duplicate facility id");
});

test("laboratories of several faculties: listed one faculty at a time, and the chatbot asks which faculty", async () => {
  const lab = (id, host) => ({ id, sourceUrl: `https://${host}/x.php` });
  assert.equal(sl.facultyOf(lab("a", "fict.utar.edu.my")), "FICT");
  assert.equal(sl.facultyOf(lab("b", "lkcfes.utar.edu.my")), "LKC FES");
  assert.equal(sl.facultyOf(lab("c", "fict.utar.edu.my.evil.com")), "Other");
  const mixed = sl.roundRobin([lab("F1", "fict.utar.edu.my"), lab("F2", "fict.utar.edu.my"), lab("F3", "fict.utar.edu.my"), lab("E1", "fegt.utar.edu.my")], sl.facultyOf);
  assert.deepEqual(mixed.map(x => x.id), ["F1", "E1", "F2", "F3"]);
  const st = guided.start({ kind: "sl_facility", campus: "Kampar", data: { filters: { category: "Laboratory" }, faculties: { FICT: 12, FEGT: 11 } } }, "laboratories at Kampar");
  assert.deepEqual(st, { flow: "facility", slots: { campus: "Kampar", category: "Laboratory" } });
  const real = sl.filterFacilities;
  sl.filterFacilities = async () => [lab("F1", "fict.utar.edu.my"), lab("F2", "fict.utar.edu.my"), lab("E1", "fegt.utar.edu.my")];
  try {
    const c = await guided.choiceFor(st, "en");
    assert.equal(c.question, "Which faculty's laboratories would you like to see?");
    assert.deepEqual(c.options.map(o => `${o.label} ${o.count}`), ["Information & Communication Technology (FICT) 2", "Engineering & Green Technology (FEGT) 1"]);
    assert.equal((await guided.overrides(guided.clean(c.options[1].guided))).faculty, "FEGT");
    assert.equal(guided.clean({ flow: "facility", slots: { faculty: "Hacker U" } }).slots.faculty, undefined);
  } finally { sl.filterFacilities = real; }
});

test("campus photos for the virtual tour section: each file exists and each photo has a campus and a credit", () => {
  const rows = [...sql.matchAll(/\('(IMG-\d+)', NULL, '(Kampar|Sungai Long)', '(images\/life\/[^']+)',[\s\S]*?'([^']*CC[^']*)', '(https:\/\/commons\.wikimedia\.org\/[^']+)', \d+\)/g)];
  assert.ok(rows.filter(r => r[2] === "Kampar").length >= 3, "Kampar has campus photos");
  assert.ok(rows.filter(r => r[2] === "Sungai Long").length >= 2, "Sungai Long has campus photos");
  for (const r of rows) assert.ok(fs.existsSync(path.join(__dirname, "..", "site", r[3])), `${r[1]}: ${r[3]} is missing`);
  assert.match(sql, /facility_id {2}VARCHAR\(12\) {2}NULL,/, "a campus photo has no facility");
  const photoFields = admin.ENTITIES.photos.fields.map(f => f.name);
  for (const f of ["campus", "credit", "credit_url"]) assert.ok(photoFields.includes(f), `admin can edit ${f}`);
});

test("Kampar data: all 71 clubs of the DSA list, the DSA hostel listing with distances, and the new FAQs", () => {
  const kamparClubs = [...sql.matchAll(/\('CLB-\d+', 'Kampar'/g)].length;
  assert.equal(kamparClubs, 71, "the DSA Kampar Clubs & Societies List has 71 clubs");
  // every DSA-listed hostel has a published distance; its rent stays as written (per pax), never as a monthly room price
  const listed = [...sql.matchAll(/\('(FAC-0(?:09|1\d))', 'Kampar', '[^']*- DSA listing', 'Hostel',[\s\S]*?(?:'[^']*\/pax'|NULL), (\d+\.\d),\s/g)];
  assert.equal(listed.length, 11);
  assert.ok(!/'FAC-0(09|1\d)', '(Single|Double)'/.test(sql), "DSA-listed hostels must not get monthly room prices");
  for (const id of ["FAC-007", "FAC-008", "FAQ-322", "FAQ-325", "FAQ-331", "FAQ-332", "FAQ-338", "FAQ-344", "EVT-210"]) assert.ok(sql.includes(`'${id}'`), `${id} is missing`);
  assert.ok(sql.includes("016-210 0863") && sql.includes("ext. 2283") && sql.includes("RM35.00"));
});

test("the 12 FICT laboratories of the FICT Lab Facilities page are in the data, each with its own FICT page as source", () => {
  const codes = ["N008A", "N008B", "N009", "N010", "N011A", "N104", "N108", "N109A", "N109B", "N110", "N111", "N112"];
  // the FICT labs are the Kampar labs whose source is a FICT page (FEGT labs were added later)
  const labs = [...sql.matchAll(/\('(FAC-\d+)', 'Kampar', '([^']*)', 'Laboratory',(?:(?!\n {2}\(')[\s\S])*?'https:\/\/fict\.utar\.edu\.my\//g)];
  assert.equal(labs.length, 12, "FICT lists 10 teaching labs and 2 special-purpose labs");
  for (const code of codes) assert.ok(labs.some(l => l[2].includes(code)), `lab ${code} is missing`);
  assert.equal([...sql.matchAll(/'https:\/\/fict\.utar\.edu\.my\/[^']+\.php', '2026-11-26'\)/g)].length, 12);
  assert.ok(sql.includes("44 PCs (22 per room)") && !sql.includes("42 PCs in two rooms"), "N010 is 22 + 22 PCs on Windows 11 now");
});

test("a hostel with a per-person rent shows it as listed, not as a monthly price", () => {
  const f = { name: "WeStay Coliving - DSA listing", campus: "Kampar", category: "Hostel", rooms: [], rentNote: "RM170 - RM340/pax", distanceKm: 1.6, equipment: [] };
  const html = sl.ruleReply({ kind: "sl_hostel", data: { filters: { category: "Hostel" }, facilities: [f] } }, "en");
  assert.match(html, /RM170 - RM340\/pax/);
  assert.match(html, /period not stated/);
  assert.match(html, /1\.6 km/);
});

// ---------- improvements of 26 Nov 2026 ----------
test("without a room type, a rent limit also matches DSA hostels by their lowest per-person rent (bound parameter)", () => {
  const { sql: query, params } = sl.buildFacilityQuery({ category: "Hostel", maxRent: 300 });
  assert.match(query, /OR f\.rent_pax_min <= \?/);
  assert.deepEqual(params, ["Hostel", 300, 300]);
  assert.ok(!sl.buildFacilityQuery({ category: "Hostel", room: "Single", maxRent: 300 }).sql.includes("rent_pax_min")); // room type: monthly rooms only
});

test("clubs to explore: course-based societies are left out, and without popularity data each group takes a turn", () => {
  const clubs = [
    { id: "CLB-101", group: "Performing and Creative Group", popularity: 0 }, { id: "CLB-102", group: "Performing and Creative Group", popularity: 0 },
    { id: "CLB-103", group: "Recreation, Sports & Games Group", popularity: 0 }, { id: "CLB-152", group: "Course-Based Group", popularity: 0 },
    { id: "CLB-141", group: "Voluntary Group", popularity: 0 }];
  assert.deepEqual(sl.exploreOrder(clubs, 4).map(c => c.id), ["CLB-101", "CLB-103", "CLB-141", "CLB-102"]);
  clubs[3].popularity = 50; clubs[1].popularity = 9;
  assert.deepEqual(sl.exploreOrder(clubs, 2).map(c => c.id), ["CLB-102", "CLB-101"]); // popularity first, course-based still out
});

test("a facility named in a message is found by the words only its name has", () => {
  const list = [{ id: "FAC-004", name: "Westlake Villa @ Kampar (off-campus)" }, { id: "FAC-010", name: "Meadow Park - DSA listing" },
    { id: "FAC-012", name: "Westlake Villas Condominium - DSA listing" }, { id: "FAC-001", name: "UTAR Library, Kampar Campus (Reading Corner)" },
    { id: "FAC-007", name: "Main Library, Kampar Campus" }];
  assert.deepEqual(sl.namedFacilities("How far is Meadow Park from campus?", list), ["FAC-010"]);
  assert.deepEqual(sl.namedFacilities("Tunjukkan lawatan maya kampus", [...list, { id: "FAC-020", name: "Kampus West City Condominium - DSA listing" }]), [],
    "the Malay word for campus does not name a facility");
  assert.deepEqual(sl.namedFacilities("photos of Westlake Villa", list), ["FAC-004"]); // "westlake" alone is shared, "villa" is not
  assert.deepEqual(sl.namedFacilities("is the library open?", list), []);              // "library" is in two names
  const sports = [{ id: "S1", name: "Futsal Court (Sports Complex)" }, { id: "S2", name: "Tennis Courts 1 and 2 (Sports Complex)" },
    { id: "S3", name: "Indoor Badminton and Tennis Courts (Dewan Tun Dr Ling Liong Sik)" }, { id: "S4", name: "TAR UMT Club House: swimming pool and squash courts (external)" }];
  assert.deepEqual(sl.namedFacilities("tennis court at Kampar", sports), [], "'court' is generic and 'tennis' is in two names");
  assert.deepEqual(sl.namedFacilities("Can I swim at Kampar?", sports), ["S4"], "'swim' matches the start of 'swimming'");
});

test("a phrase uses up its words: 'martial arts' gives martial-arts, not also arts", () => {
  const vocab = new Map([["martial arts", "martial-arts"], ["arts", "arts"], ["art", "arts"], ["self defence", "self-defence"]]);
  assert.deepEqual(sl.extractTags("I enjoy martial arts and self defence", vocab).sort(), ["martial-arts", "self-defence"]);
  assert.deepEqual(sl.extractTags("I like art and martial arts", vocab).sort(), ["arts", "martial-arts"]);
});

test("known limitation (report Conclusion): a short typed profile scores low against a club with many tags", () => {
  // "photography and film" vs the Film Club: 1 shared tag / 6 in the union < 0.20. Widening typed tags with related quiz
  // tags was tried on 26 Nov 2026 and lowered Precision@3 (75.6% -> 66.7%), so plain Jaccard is kept as designed.
  assert.ok(sl.jaccard(["photography", "film"], CLUBS["CLB-102"].tags) < sl.TAU);
});

test("intent classifier: features, SQL knowledge, and cross-validated accuracy well above chance", () => {
  const clf = require("../server/intent-classifier");
  assert.ok(clf.tokenize("Counselling sessions").includes("couns~"));
  assert.ok(clf.tokenize("校园导览").includes("导览"));
  const rows = clf.sqlRows("INSERT INTO t (a, b) VALUES ('x''y', 1), ('z', NULL);", "t");
  assert.deepEqual(rows, [["x'y", "1"], ["z", "NULL"]]);
  const examples = clf.loadExamples();
  assert.ok(examples.length >= 280, `${examples.length} labelled questions`);
  const cv = clf.crossValidate(examples, 5, clf.loadKnowledge());
  assert.ok(cv.accuracy > 0.6, `accuracy ${cv.accuracy}`); // 10 classes: chance is about 0.1
  const model = clf.train([...examples, ...clf.loadKnowledge()]);
  assert.equal(clf.predict(model, "how much is the monthly bus pass").intent, "sl_faq_services");
  assert.equal(clf.predict(model, "I like photography, which club should I join").intent, "sl_recommend");
});

test("every record belongs to a campus and no invented sample records are left in the data", () => {
  assert.ok((sql.match(/'Kampar'/g) || []).length > 20);
  assert.ok((sql.match(/'Sungai Long'/g) || []).length > 10);
  assert.ok(!/\(sample\)/i.test(sql), "a '(sample)' record is still in the SQL");
});

test("the interest tags of every club and event are tags the quiz and chat vocabulary understand", () => {
  const known = new Set(quizOptions.flatMap(o => o.tags));
  const clubTags = [...sql.matchAll(/'([a-z][a-z-]*(?:,[a-z][a-z-]*)*)', 0, 'https?:/g)].map(m => m[1]);
  const eventTags = [...sql.matchAll(/'([a-z][a-z-]*(?:,[a-z][a-z-]*)*)', 'https?:/g)].map(m => m[1]);
  assert.ok(clubTags.length >= 9, `${clubTags.length} club tag sets found`);
  assert.ok(eventTags.length >= 4, `${eventTags.length} event tag sets found`);
  for (const tag of [...clubTags, ...eventTags].flatMap(sl.splitTags)) assert.ok(known.has(tag), `unknown tag ${tag}`);
});

// ---------- campuses ----------
test("the campus is read from English, Chinese and Malay messages; the one named last wins", () => {
  assert.equal(sl.parseCampus("Is there a gym at Sungai Long?"), "Sungai Long");
  assert.equal(sl.parseCampus("双溪龙校区的图书馆"), "Sungai Long");
  assert.equal(sl.parseCampus("Asrama berhampiran Kampar"), "Kampar");
  assert.equal(sl.parseCampus("金宝校区有哪些社团"), "Kampar");
  assert.equal(sl.parseCampus("Kampar or Sungai Long?"), "Sungai Long");
  assert.equal(sl.parseCampus("How much is the library fee?"), null);
});

test("the facility query adds the campus as a bound parameter", () => {
  const { sql: query, params } = sl.buildFacilityQuery({ campus: "Sungai Long", category: "SportsComplex" });
  assert.match(query, /f\.campus = \?/);
  assert.deepEqual(params, ["Sungai Long", "SportsComplex"]);
  assert.ok(!sl.buildFacilityQuery({ campus: "Mars" }).sql.includes("campus")); // not a campus: ignored
});

test("a tour answer lists the tour of each campus asked about, and says when a facility uses the general tour", () => {
  const both = sl.ruleReply({ kind: "sl_tour", data: { facility: null, photos: [], tours: [
    { campus: "Kampar", url: "https://about.utar.edu.my/virtual-tour/utar-kampar-campus/", title: "Kampar tour" },
    { campus: "Sungai Long", url: "https://about.utar.edu.my/virtual-tour/utar-sungai-long-campus/", title: "Sungai Long page" }] } }, "en");
  assert.match(both, /Kampar: <a href="https:\/\/about\.utar\.edu\.my/);
  assert.match(both, /Sungai Long: <a href="https:\/\/about\.utar\.edu\.my/);
  assert.match(sl.ruleReply({ kind: "sl_tour", data: { facility: { name: "Gym" }, photos: [], tours: [{ campus: "Sungai Long", url: "https://x.y/", title: "T", general: true }] } }, "en"), /no tour of its own/);
});

test("services, safety and international questions are answered from the FAQ of the right category", () => {
  const faq = { question: { en: "Is there free counselling for students?", zh: "", ms: "" }, answer: { en: "Yes. Counselling is free.", zh: "", ms: "" }, sourceUrl: "https://dsa.sl.utar.edu.my/" };
  const html = sl.ruleReply({ kind: "sl_faq_services", data: { faqs: [faq], confident: true } }, "en");
  assert.match(html, /Is there free counselling/);
  assert.match(html, /Counselling is free/);
});
