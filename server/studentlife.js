// Campus Facilities & Student Life module.
//   1. Virtual tours and photos         (sl_tours, sl_photos)
//   2. Facility and hostel filtering    (sl_facilities, sl_hostel_rooms; parameterised SQL)
//   3. Clubs, events, international support (sl_clubs, sl_events, sl_faqs)
//   4. Accommodation and safety FAQ search (MySQL FULLTEXT, sl_faqs)
//   5. Interest-based club and event recommendation (Jaccard similarity, bounded min-heap, popular-club fallback)
// The chatbot calls forChat() with the message and earlier messages; ruleReply() writes the answer when no AI answers.
// Administrators edit the data through server/admin.js.
// The functions that need no database (jaccard, rankByJaccard, extractTags, parseFilters, buildFacilityQuery, ...)
// are tested in test/studentlife.test.js (npm test).
const pool = require("./db");

const LANGS = ["en", "zh", "ms"];
const TAU = 0.2;          // minimum Jaccard score for a recommendation
const TOP_N = 5;          // number of recommendations
const FAQ_CUTOFF = 0.1;   // below this relevance score the FAQ answer is not trusted
const SL_INTENTS = ["sl_tour", "sl_facility", "sl_hostel", "sl_clubs", "sl_intl", "sl_faq_accommodation", "sl_faq_safety", "sl_faq_services", "sl_recommend"];
const CAMPUSES = ["Kampar", "Sungai Long"];
// Which FAQ category answers each chatbot question type
const FAQ_CATEGORY = { sl_intl: "International Support", sl_faq_accommodation: "Accommodation", sl_faq_safety: "Campus Safety", sl_faq_services: "Student Services" };

// ===========================================================================
// Pure logic (no database)
// ===========================================================================

// "Photography, Creative ,media" -> ["photography", "creative", "media"] (lowercase, no duplicates)
function splitTags(csv) {
  return [...new Set(String(csv || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean))];
}

// Jaccard similarity coefficient: |U ∩ I| / |U ∪ I|, between 0 and 1 (0 when both sets are empty)
function jaccard(u, i) {
  const a = u instanceof Set ? u : new Set(u);
  const b = i instanceof Set ? i : new Set(i);
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

// Is item a ranked better than item b? Higher score first, then higher popularity, then lower id.
const isBetter = (a, b) =>
  a.score !== b.score ? a.score > b.score
    : (a.popularity || 0) !== (b.popularity || 0) ? (a.popularity || 0) > (b.popularity || 0)
      : String(a.id) < String(b.id);

// Bounded min-heap of size N: the worst of the kept items sits at the top and is dropped when a better one arrives,
// so selecting the top N of M items costs O(M log N).
class BoundedMinHeap {
  constructor(capacity) { this.cap = capacity; this.a = []; }
  get size() { return this.a.length; }
  push(item) {
    if (this.a.length < this.cap) { this.a.push(item); this.up(this.a.length - 1); return; }
    if (this.cap > 0 && isBetter(item, this.a[0])) { this.a[0] = item; this.down(0); }
  }
  pop() {
    const top = this.a[0];
    const last = this.a.pop();
    if (this.a.length) { this.a[0] = last; this.down(0); }
    return top;
  }
  up(i) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!isBetter(this.a[p], this.a[i])) break; // parent is already the worse one
      [this.a[p], this.a[i]] = [this.a[i], this.a[p]];
      i = p;
    }
  }
  down(i) {
    for (;;) {
      let worst = i;
      for (const c of [2 * i + 1, 2 * i + 2]) {
        if (c < this.a.length && isBetter(this.a[worst], this.a[c])) worst = c;
      }
      if (worst === i) return;
      [this.a[worst], this.a[i]] = [this.a[i], this.a[worst]];
      i = worst;
    }
  }
}

// Rank items {id, tags: string[], popularity?} against the student's tags.
// Keeps those with a score >= tau, best first (descending score, then popularity, then id), at most topN.
function rankByJaccard(userTags, items, { tau = TAU, topN = TOP_N } = {}) {
  const u = new Set(userTags);
  const heap = new BoundedMinHeap(topN);
  for (const item of items) {
    const tags = new Set(item.tags);
    const score = jaccard(u, tags);
    if (score >= tau && score > 0) {
      heap.push({ ...item, score, shared: [...u].filter(x => tags.has(x)) });
    }
  }
  const out = [];
  while (heap.size) out.push(heap.pop());
  return out.reverse(); // the heap gives worst first
}

// Interest tags found in free text. vocab maps a word or phrase to its standard tag (the tags map to themselves).
// Works for English and Malay words (whole words, plural -s ignored) and Chinese (substring).
// Phrases are matched first and their words are then removed, so "martial arts" gives martial-arts but not also arts.
function extractTags(text, vocab) {
  const s = String(text || "").toLowerCase();
  let normalised = ` ${s.replace(/[^\p{L}\p{N}-]+/gu, " ").trim()} `;
  const found = new Set();
  const phrases = [...vocab].filter(([word]) => word.includes(" ") && !/[一-鿿]/.test(word)).sort((a, b) => b[0].length - a[0].length);
  for (const [word, tag] of phrases) {
    if (normalised.includes(` ${word} `)) {
      found.add(tag);
      normalised = normalised.split(` ${word} `).join("  ");
    }
  }
  const tokens = new Set();
  for (const tok of normalised.trim().split(/\s+/)) {
    if (!tok) continue;
    tokens.add(tok);
    if (tok.length > 3 && tok.endsWith("s")) tokens.add(tok.slice(0, -1));
  }
  for (const [word, tag] of vocab) {
    if (/[一-鿿]/.test(word)) {
      if (s.includes(word)) found.add(tag);
    } else if (!word.includes(" ") && tokens.has(word)) {
      found.add(tag);
    }
  }
  return [...found];
}

// Facility filters from a message: { category, room, maxRent, maxDistance }. Understands English, Chinese and Malay.
function parseFilters(text) {
  const s = String(text || "").toLowerCase();
  const f = {};
  if (/hostel|dorm|housing|rental|off-campus|off campus|asrama|宿舍|租房|校外住宿|bilik/.test(s)) f.category = "Hostel";
  else if (/library|reading corner|perpustakaan|图书馆|阅读角/.test(s)) f.category = "Library";
  else if (/\blabs?\b|laborator|makmal|实验室/.test(s)) f.category = "Laboratory";
  else if (/\bgym|sports complex|sport|badminton court|gimnasium|kompleks sukan|体育馆|健身房|sukan|football|futsal|tennis|basketball|netball|volleyball|\bswim|squash|\bcourts?\b|足球|网球|篮球|羽毛球场|游泳|壁球|gelanggang|padang bola|kolam renang|skuasy/.test(s)) f.category = "SportsComplex";

  if (/\bsingle\b|单人|bujang/.test(s)) f.room = "Single";
  else if (/\bdouble\b|\btwin\b|sharing|双人|berkongsi/.test(s)) f.room = "Double";

  let m = s.match(/rm\s*(\d{2,5})\s*(?:-|–|to|至|hingga)\s*(?:rm\s*)?(\d{2,5})/);          // a range: the top is the limit
  if (m) f.maxRent = Number(m[2]);
  if (!m) m = s.match(/(?:below|under|less than|within|max(?:imum)?|cheaper than|not more than|up to|at most|kurang daripada|bawah|tidak lebih(?: daripada)?|不超过|低于)\s*(?:rm|myr|令吉)?\s*(\d{2,5})(?!\d|\.\d|\s*(?:km|kilomet|公里))/); // "within 10 km" is a distance, not a rent
  if (!m) m = s.match(/(\d{2,5})\s*(?:令吉|rm)?\s*(?:以下|以内|or less|and below|ke bawah)/);
  if (!m) m = s.match(/(?:rm|myr)\s*(\d{2,5})/);
  if (m && f.maxRent == null) f.maxRent = Number(m[1]);

  const d = s.match(/(\d+(?:\.\d+)?)\s*(?:km|kilomet(?:er|re)?|公里)/);
  if (d) f.maxDistance = Number(d[1]);

  if ((f.room || f.maxRent != null) && !f.category) f.category = "Hostel";
  return f;
}

// Which campus a message is about: "Kampar", "Sungai Long", or null when it names neither (then both campuses are meant).
// The campus named last wins when both appear.
function parseCampus(text) {
  const s = String(text || "").toLowerCase();
  const sl = s.search(/sungai\s*long|\bsg\.?\s*long\b|\bsl\s*campus|双溪龙/);
  const kp = s.search(/kampar|金宝/);
  if (sl < 0 && kp < 0) return null;
  return sl > kp ? "Sungai Long" : "Kampar";
}

// Combine filters from several messages (oldest first): a later value replaces an earlier one for the same field,
// the other fields are kept, so "single room" followed by "below RM500" gives both. A new category starts a fresh search.
function mergeFilters(list) {
  let out = {};
  for (const f of list) {
    if (f.category && out.category && f.category !== out.category) out = {};
    out = { ...out, ...f };
  }
  return out;
}

const hasFilters = f => Object.keys(f).length > 0;

// Facilities named in a message ("How far is Meadow Park?", "photos of Westlake Villa"). Each facility is known by the
// words of its name that no other facility has (e.g. "meadow", "unilodge", "villa", "cisco"); common words such as
// "library" or "westlake" (several facilities) do not count. facilities: [{ id, name }] -> ids mentioned, best first.
// (Malay words too: "Tunjukkan lawatan maya kampus" must not pick "Kampus West City Condominium")
// Generic facility words ("court", "field", "lab") never name one facility: "tennis court" must not pick "Futsal Court".
const NAME_STOP = new Set(("utar kampar campus sungai long the and of dsa listing off-campus off accommodation hostel facilities " +
  "kampus asrama perpustakaan makmal kemudahan sukan bilik " +
  "court courts field fields room rooms lab labs laboratory laboratories centre center complex sports").split(" "));
const nameWords = name => (String(name).toLowerCase().replace(/ - dsa listing$/, "").match(/[a-z0-9]+/g) || []).filter(w => w.length >= 3 && !NAME_STOP.has(w));
// A word of the message names a facility when exactly one facility has it; a word that no name has exactly may also
// match the start of a longer word ("swim" -> "swimming"), if it is at least 4 letters long.
function namedFacilities(message, facilities) {
  const words = new Map(facilities.map(f => [f.id, new Set(nameWords(f.name))]));
  const said = [...new Set(String(message || "").toLowerCase().match(/[a-z0-9]+/g) || [])].filter(w => w.length >= 3 && !NAME_STOP.has(w));
  const hits = new Map();
  for (const w of said) {
    let owners = facilities.filter(f => words.get(f.id).has(w));
    if (!owners.length && w.length >= 4) owners = facilities.filter(f => [...words.get(f.id)].some(n => n.startsWith(w)));
    if (owners.length === 1) hits.set(owners[0].id, (hits.get(owners[0].id) || 0) + 1);
  }
  return [...hits].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

// The SQL for the facility filter. Every user value is a bound parameter, never part of the SQL text (no SQL injection).
function buildFacilityQuery(f = {}) {
  const where = [];
  const params = [];
  if (CAMPUSES.includes(f.campus)) { where.push("f.campus = ?"); params.push(f.campus); }
  if (f.category) { where.push("f.category = ?"); params.push(f.category); }
  const roomConds = [];
  if (f.room) { roomConds.push("r.room_type = ?"); params.push(f.room); }
  if (Number.isFinite(f.maxRent)) { roomConds.push("r.rent_min <= ?"); params.push(f.maxRent); }
  if (roomConds.length) {
    const rooms = `EXISTS (SELECT 1 FROM sl_hostel_rooms r WHERE r.facility_id = f.facility_id AND ${roomConds.join(" AND ")})`;
    // Without a room type, a rent limit also matches hostels whose listed per-person rent starts at or below it
    // (the DSA listing gives no room type or period; these results are marked perPerson so the answer says so)
    if (!f.room && Number.isFinite(f.maxRent)) {
      where.push(`f.category = 'Hostel' AND (${rooms} OR f.rent_pax_min <= ?)`);
      params.push(f.maxRent);
    } else {
      where.push(`f.category = 'Hostel' AND ${rooms}`);
    }
  }
  if (Number.isFinite(f.maxDistance)) { where.push("(f.distance_km IS NULL OR f.distance_km <= ?)"); params.push(f.maxDistance); }
  if (f.q) { where.push("(f.name LIKE ? OR f.desc_en LIKE ?)"); params.push(`%${f.q}%`, `%${f.q}%`); }
  return {
    sql: `SELECT f.* FROM sl_facilities f${where.length ? " WHERE " + where.join(" AND ") : ""} ORDER BY FIELD(f.category, 'Library', 'Laboratory', 'SportsComplex', 'Hostel'), f.name`,
    params,
  };
}

const STOPWORDS = new Set(("a an the is are was were be do does did can could should would will i me my we you your it its to of in on at for from with and or " +
  "about how what when where which who whom why there here this that these those any some please tell give need want know get have has had " +
  "adakah apakah bagaimana dimana mana saya anda yang dan atau untuk dengan di ke dari ada boleh").split(" "));

// Search text for FAQ matching: lowercase words without stopwords; Chinese is split into two-character pieces
function cleanQuery(text) {
  const s = String(text || "").toLowerCase();
  const words = (s.match(/[a-z0-9][a-z0-9-]*/g) || []).filter(w => w.length > 1 && !STOPWORDS.has(w));
  const cjk = [];
  for (const run of s.match(/[一-鿿]+/g) || []) {
    if (run.length === 1) cjk.push(run);
    for (let i = 0; i + 1 < run.length; i++) cjk.push(run.slice(i, i + 2));
  }
  return [...words, ...cjk];
}

// Score a FAQ by how many query terms appear in its text (used when FULLTEXT finds nothing, and for Chinese)
function overlapScore(terms, haystack) {
  if (!terms.length) return 0;
  const h = haystack.toLowerCase();
  return terms.filter(t => h.includes(t)).length / terms.length;
}

const pick = (o, lang) => (o && (o[lang] || o.en)) || "";
const fmtDate = (iso, lang) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString({ en: "en-GB", zh: "zh-CN", ms: "ms-MY" }[lang] || "en-GB",
    { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};
const rm = n => `RM${Number(n).toLocaleString("en-MY")}`;

// ===========================================================================
// Database access
// ===========================================================================

let vocabCache = null;
async function loadVocab() {
  if (vocabCache && Date.now() - vocabCache.at < 60000) return vocabCache.map;
  const [syn] = await pool.query("SELECT word, tag FROM sl_interest_synonyms");
  const [tags] = await pool.query(
    `SELECT interest_tags AS t FROM sl_clubs UNION ALL SELECT interest_tags FROM sl_events UNION ALL SELECT tags FROM sl_quiz_options`);
  const map = new Map(syn.map(r => [r.word.toLowerCase(), r.tag]));
  for (const row of tags) for (const tag of splitTags(row.t)) map.set(tag, tag);
  vocabCache = { at: Date.now(), map };
  return map;
}

const trio = (row, base) => ({ en: row[`${base}_en`] || "", zh: row[`${base}_zh`] || "", ms: row[`${base}_ms`] || "" });

// Add rooms, tour and photos to facility rows and return them in the shape used by the website and the chatbot
async function attachDetails(rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.facility_id);
  const [rooms] = await pool.query("SELECT * FROM sl_hostel_rooms WHERE facility_id IN (?) ORDER BY room_type", [ids]);
  const [photos] = await pool.query("SELECT * FROM sl_photos WHERE facility_id IN (?) ORDER BY sort_order, photo_id", [ids]);
  const [tours] = await pool.query("SELECT * FROM sl_tours WHERE facility_id IN (?) OR is_general = 1", [ids]);
  return rows.map(r => {
    const own = tours.find(t => t.facility_id === r.facility_id);
    const tour = own || tours.find(t => t.is_general && t.campus === r.campus); // the general tour of the facility's own campus
    return {
      id: r.facility_id, campus: r.campus, name: r.name, category: r.category, desc: trio(r, "desc"),
      hours: r.operating_hours, seats: r.total_seats, digital: r.digital_resources == null ? null : Boolean(r.digital_resources),
      labType: r.lab_type, equipment: r.equipment_list ? r.equipment_list.split("|") : [],
      sportsType: r.sports_type, booking: r.booking_required == null ? null : Boolean(r.booking_required),
      transport: r.transport, rentNote: r.rent_note || null, rentPaxMin: r.rent_pax_min == null ? null : Number(r.rent_pax_min), distanceKm: r.distance_km == null ? null : Number(r.distance_km), contact: r.contact,
      sourceUrl: r.source_url, lastChecked: r.last_checked, isSample: Boolean(r.is_sample),
      rooms: rooms.filter(x => x.facility_id === r.facility_id).map(x => ({ type: x.room_type, min: x.rent_min, max: x.rent_max })),
      tour: tour ? { id: tour.tour_id, url: tour.tour_url, title: tour.title, general: !own } : null,
      photos: photos.filter(p => p.facility_id === r.facility_id).map(photoOut),
    };
  });
}

const photoOut = p => ({ id: p.photo_id, url: p.image_url, is360: Boolean(p.is_360), caption: trio(p, "caption"), credit: p.credit || null, creditUrl: p.credit_url || null });

// Facilities and hostels matching the filters (see buildFacilityQuery). Hostels are listed cheapest first.
// A hostel whose distance to campus is not published still matches a distance filter but is marked distanceUnknown.
async function filterFacilities(filters = {}) {
  const { sql, params } = buildFacilityQuery(filters);
  const [rows] = await pool.query(sql, params);
  const list = await attachDetails(rows);
  // cheapest first: the lowest monthly room price, or the lowest listed per-person rent
  const lowest = f => Math.min(...f.rooms.map(r => r.min), f.rentPaxMin ?? Infinity, Infinity);
  const hostelFirst = (a, b) => (a.category === "Hostel" && b.category === "Hostel") ? lowest(a) - lowest(b) : 0;
  list.sort(hostelFirst);
  return list.map(f => ({ ...f, distanceUnknown: Number.isFinite(filters.maxDistance) && f.distanceKm == null }));
}

const toClub = r => ({ id: r.club_id, campus: r.campus, name: r.name, group: r.club_group, desc: trio(r, "desc"), tags: splitTags(r.interest_tags),
  popularity: r.popularity, sourceUrl: r.source_url, isSample: Boolean(r.is_sample) });
const toEvent = r => ({ id: r.event_id, campus: r.campus, clubId: r.club_id, title: r.title, venue: r.venue, date: r.event_date, desc: trio(r, "desc"),
  tags: splitTags(r.interest_tags), sourceUrl: r.source_url, isSample: Boolean(r.is_sample) });

// campus (optional): "Kampar" or "Sungai Long"; anything else means both campuses
const campusWhere = campus => (CAMPUSES.includes(campus) ? { sql: " AND campus = ?", params: [campus] } : { sql: "", params: [] });

async function getClubs(campus = null) {
  const c = campusWhere(campus);
  const [rows] = await pool.query(`SELECT * FROM sl_clubs WHERE 1 = 1${c.sql} ORDER BY popularity DESC, club_id`, c.params);
  return rows.map(toClub);
}

// Events from today on, soonest first (O(n log n) sort in MySQL)
async function getUpcomingEvents(limit = 50, campus = null) {
  const c = campusWhere(campus);
  const [rows] = await pool.query(`SELECT * FROM sl_events WHERE event_date >= CURDATE()${c.sql} ORDER BY event_date, event_id LIMIT ?`, [...c.params, limit]);
  return rows.map(toEvent);
}

async function getPastEvents(limit = 10, campus = null) {
  const c = campusWhere(campus);
  const [rows] = await pool.query(`SELECT * FROM sl_events WHERE event_date < CURDATE()${c.sql} ORDER BY event_date DESC LIMIT ?`, [...c.params, limit]);
  return rows.map(toEvent);
}

// Course-based societies belong to a programme, not to a hobby: they are listed on the page but are not matched against
// interests, so their generic tags (e.g. "leadership,social") do not crowd out the interest clubs.
const COURSE_GROUP = "Course-Based Group";
const forInterests = club => club.group !== COURSE_GROUP;

// Clubs to suggest when nothing matches the student well. With popularity set by the administrators, the most popular
// come first; without it (all 0), one club from each group in turn, so the student sees a varied mix
// rather than the first clubs by id.
function exploreOrder(clubs, limit) {
  const list = clubs.filter(forInterests);
  if (list.some(c => (c.popularity || 0) > 0)) {
    return [...list].sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || String(a.id).localeCompare(String(b.id))).slice(0, limit);
  }
  const groups = new Map();
  for (const c of [...list].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  const queues = [...groups.values()];
  const out = [];
  for (let i = 0; out.length < limit && queues.some(q => q.length); i = (i + 1) % queues.length) {
    if (queues[i].length) out.push(queues[i].shift());
  }
  return out;
}

async function getPopularClubs(limit = TOP_N, campus = null) {
  return exploreOrder(await getClubs(campus), limit);
}

const toFaq = r => ({ id: r.faq_id, campus: r.campus, category: r.category,
  question: { en: r.question, zh: r.question_zh || "", ms: r.question_ms || "" },
  answer: { en: r.answer, zh: r.answer_zh || "", ms: r.answer_ms || "" }, sourceUrl: r.source_url });

async function getFaqs() {
  const [rows] = await pool.query("SELECT * FROM sl_faqs ORDER BY FIELD(category, 'Accommodation', 'Campus Safety', 'International Support'), faq_id");
  return rows.map(toFaq);
}

// FAQ search: the query is lowercased and stopwords are removed, then MySQL FULLTEXT (natural language) ranks the answers.
// When FULLTEXT finds nothing (e.g. Chinese text), words are matched against all three languages instead.
// confident = false means even the best answer is below the cutoff, so the chatbot should offer human help.
// campus (optional): only answers for that campus and the ones that apply to both
async function searchFAQ(query, categories = null, limit = 3, campus = null) {
  const terms = cleanQuery(query);
  const cats = categories && categories.length ? categories : ["Accommodation", "Campus Safety", "International Support", "Student Services"];
  const scope = CAMPUSES.includes(campus) ? { sql: " AND campus IN (?, 'Both')", params: [campus] } : { sql: "", params: [] };
  let hits = [];
  const ascii = terms.filter(t => /^[a-z0-9-]+$/.test(t));
  if (ascii.length) {
    const [rows] = await pool.query(
      `SELECT *, MATCH(question, answer, keywords) AGAINST (? IN NATURAL LANGUAGE MODE) AS score
         FROM sl_faqs WHERE category IN (?)${scope.sql} AND MATCH(question, answer, keywords) AGAINST (? IN NATURAL LANGUAGE MODE)
        ORDER BY score DESC LIMIT ?`,
      [ascii.join(" "), cats, ...scope.params, ascii.join(" "), limit]);
    hits = rows.map(r => ({ faq: toFaq(r), score: Number(r.score) }));
  }
  if (!hits.length && terms.length) {
    const [rows] = await pool.query(`SELECT * FROM sl_faqs WHERE category IN (?)${scope.sql}`, [cats, ...scope.params]);
    hits = rows
      .map(r => ({ faq: toFaq(r), score: overlapScore(terms, [r.question, r.answer, r.keywords, r.question_zh, r.answer_zh, r.question_ms, r.answer_ms].join(" ")) }))
      .filter(h => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  return { matches: hits, confident: hits.length > 0 && hits[0].score >= FAQ_CUTOFF };
}

async function getQuiz() {
  const [questions] = await pool.query("SELECT * FROM sl_quiz_questions ORDER BY question_id");
  const [options] = await pool.query("SELECT * FROM sl_quiz_options ORDER BY question_id, option_code");
  return questions.map(q => ({
    id: q.question_id, text: trio(q, "text"),
    options: options.filter(o => o.question_id === q.question_id).map(o => ({ id: o.option_id, code: o.option_code, label: trio(o, "label"), tags: splitTags(o.tags) })),
  }));
}

// The student's interest profile from the quiz: answers is { questionId: optionCode } (e.g. { "1": "A", "2": "B" })
async function profileFromQuiz(answers) {
  const quiz = await getQuiz();
  const tags = new Set();
  for (const q of quiz) {
    const code = answers?.[q.id];
    const opt = q.options.find(o => o.code === code);
    if (opt) opt.tags.forEach(t => tags.add(t));
  }
  return [...tags];
}

// Recommend clubs and upcoming events for a set of interest tags.
//   Clubs and events are scored with Jaccard similarity and the best topN with a score >= tau are returned.
//   If fewer than topN clubs qualify, the list is completed with popular clubs (popular: true).
//   If the student has no tags or nothing qualifies, the popular clubs are returned (coldStart: true).
async function recommend(tags, { tau = TAU, topN = TOP_N, campus = null } = {}) {
  const userTags = [...new Set(tags)];
  const allClubs = await getClubs(campus);
  const clubs = allClubs.filter(forInterests);
  const events = await getUpcomingEvents(200, campus);
  const popRank = new Map(allClubs.map(c => [c.id, c.popularity]));
  const rankedClubs = rankByJaccard(userTags, clubs, { tau, topN });
  const rankedEvents = rankByJaccard(userTags, events.map(e => ({ ...e, popularity: popRank.get(e.clubId) || 0 })), { tau, topN });
  const toRec = (list, kind) => list.map((x, i) => ({ rank: i + 1, kind, id: x.id, name: x.name || x.title, score: Number(x.score.toFixed(2)), shared: x.shared, popular: false, date: x.date, venue: x.venue, campus: x.campus }));
  let clubRecs = toRec(rankedClubs, "club");
  const coldStart = userTags.length === 0 || clubRecs.length === 0;
  if (clubRecs.length < topN) {
    const have = new Set(clubRecs.map(c => c.id));
    for (const c of exploreOrder(allClubs, topN + clubRecs.length)) {
      if (clubRecs.length >= topN) break;
      if (!have.has(c.id)) clubRecs.push({ rank: clubRecs.length + 1, kind: "club", id: c.id, name: c.name, score: 0, shared: [], popular: true, campus: c.campus });
    }
  }
  return { tags: userTags, coldStart, clubs: clubRecs, events: toRec(rankedEvents, "event") };
}

// Everything the Student Life page needs in one request
async function publicData() {
  const facilities = await attachDetails((await pool.query("SELECT * FROM sl_facilities ORDER BY FIELD(category, 'Library', 'Laboratory', 'SportsComplex', 'Hostel'), name"))[0]);
  const [tours] = await pool.query("SELECT * FROM sl_tours WHERE is_general = 1 ORDER BY campus");
  const [campusPhotos] = await pool.query("SELECT * FROM sl_photos WHERE facility_id IS NULL AND campus IS NOT NULL AND image_url IS NOT NULL ORDER BY campus, sort_order, photo_id");
  return {
    campuses: CAMPUSES,
    generalTours: tours.map(t => ({ id: t.tour_id, campus: t.campus, url: t.tour_url, title: t.title, embeddable: Boolean(t.embeddable) })),
    campusPhotos: campusPhotos.map(p => ({ ...photoOut(p), campus: p.campus })),
    facilities,
    clubs: await getClubs(),
    upcomingEvents: await getUpcomingEvents(),
    pastEvents: await getPastEvents(),
    faqs: await getFaqs(),
    quiz: await getQuiz(),
    tau: TAU, topN: TOP_N,
  };
}

// ===========================================================================
// Chatbot
// ===========================================================================

const INTEREST_CUE = /\b(i (?:like|love|enjoy|am into|am interested in)|my (?:interest|interests|hobby|hobbies))\b|我喜欢|我爱|我对|兴趣|爱好|saya (?:suka|minat|gemar)|minat saya|hobi/i;
const HOSTEL_WORDS = /hostel|dorm|rental|single room|double room|off-campus|asrama|宿舍|租|bilik|\brm\s*\d|\d+\s*km/i;
const FACILITY_NAME_WORDS = [["Library", /library|perpustakaan|图书馆/i], ["Laboratory", /\blabs?\b|laborator|makmal|实验室|cisco|networking/i],
  ["SportsComplex", /\bgym|sports complex|gimnasium|kompleks sukan|体育馆|健身房|football|futsal|tennis|basketball|swimming|足球|网球|游泳/i], ["Hostel", /westlake|danish|hostel|asrama|宿舍/i]];

// What the chatbot should know about a message: { kind, data, context } or null when this module is not involved.
// kind is the question type (the intent code, or sl_recommend / sl_hostel found from the wording or earlier messages).
// ov (overrides): set when the student tapped an option of a guided question (server/guided.js). It gives the question
// type and the chosen values directly ({ kind, campus, category, filters, tags, faqIds }), so nothing is read from the text.
// pageCampus: the campus chosen on the page, used when neither this message nor an earlier one names a campus.
async function forChat(message, intent, history = [], ov = null, pageCampus = null) {
  const userHistory = ov ? [] : history.filter(m => m.role === "user").slice(-3).map(m => m.content);
  // the campus named in this message, or else in the latest earlier message that named one, or else the page's campus
  const campus = ov ? ov.campus || null
    : parseCampus(message) || [...userHistory].reverse().map(parseCampus).find(Boolean) || (CAMPUSES.includes(pageCampus) ? pageCampus : null);
  let kind = ov ? ov.kind : SL_INTENTS.includes(intent) ? intent : null;
  let vocab = null; // the interest words are only read from the database when this question needs them
  const interests = async text => extractTags(text, vocab ??= await loadVocab());

  if (!ov && !kind && ["fallback", "student_life", "international"].includes(intent)) {
    if (INTEREST_CUE.test(message) && (await interests(message)).length) kind = "sl_recommend";
    // a follow-up such as "below RM500" or "what about double rooms?" continues an earlier hostel question
    else if (intent !== "international" &&(hasFilters(parseFilters(message)) || parseCampus(message)) && userHistory.some(m => HOSTEL_WORDS.test(m))) kind = "sl_hostel";
  }
  // "I like badminton, is there a club?" is a recommendation request, not a plain club list
  if (!ov && kind === "sl_clubs" && INTEREST_CUE.test(message) && (await interests(message)).length) kind = "sl_recommend";
  if (!kind) return null;

  const out = { kind, campus, data: {}, context: "" };
  const lines = ["<campus_life>",
    "Facts from the website's Campus Facilities & Student Life module (UTAR Kampar and Sungai Long campuses), read from its database. Use only these facts; never invent facilities, prices, dates, clubs or phone numbers.",
    "If a detail is marked 'not published', say it is not published. If a list is short or empty, say that the website does not have more yet and point to the DSA of that campus; do not make up the rest.",
    campus ? `The student is asking about the ${campus} Campus.` : "The student did not name a campus: say which campus each fact is for, and offer the other campus.",
    "Give the student the relevant page section link, e.g. student-life.html#facilities."];

  if (kind === "sl_tour") {
    // a facility named in the message; otherwise one of the asked-about type, preferring one that has photos
    const all = await filterFacilities(campus ? { campus } : {});
    const named = ov ? [] : namedFacilities(message, all);
    const cat = ov ? ov.category || null : FACILITY_NAME_WORDS.find(([, re]) => re.test(message))?.[0];
    const ofType = cat ? all.filter(f => f.category === cat) : [];
    const facility = (named.length ? all.find(f => f.id === named[0]) : ofType.find(f => f.photos.length) || ofType[0]) || null;
    const [generalRows] = await pool.query("SELECT * FROM sl_tours WHERE is_general = 1 ORDER BY campus");
    const generals = generalRows.filter(g => !campus || g.campus === campus).map(g => ({ id: g.tour_id, campus: g.campus, url: g.tour_url, title: g.title, general: true }));
    const tours = facility?.tour ? [{ ...facility.tour, campus: facility.campus }] : generals;
    const [campusRows] = await pool.query("SELECT * FROM sl_photos WHERE facility_id IS NULL AND campus IS NOT NULL AND image_url IS NOT NULL ORDER BY sort_order, photo_id");
    const campusPhotos = campusRows.filter(p => tours.some(t => t.campus === p.campus)).map(p => ({ ...photoOut(p), campus: p.campus }));
    out.data = { facility, tours, photos: facility?.photos || [], campusPhotos };
    for (const t of tours) lines.push(`Tour (${t.campus} Campus): ${t.title} - ${t.url}` + (facility && t.general ? " (general campus tour; this facility has no tour of its own)" : ""));
    if (campusPhotos.length) lines.push("Campus photos shown to the student: " + campusPhotos.map(p => `${p.caption.en} (${p.campus})`).join("; "));
    if (facility) {
      lines.push(`Facility: ${facility.name} (${facility.campus} Campus)`);
      for (const p of facility.photos) lines.push(`Photo: ${p.caption.en}${p.url ? "" : " (photo not added yet)"}`);
    }
  } else if (kind === "sl_facility" || kind === "sl_hostel") {
    const filters = ov ? { ...(ov.filters || {}) }
      : kind === "sl_hostel"
        ? mergeFilters([...userHistory.map(parseFilters).filter(hasFilters), parseFilters(message)])
        : parseFilters(message);
    if (kind === "sl_hostel") filters.category = "Hostel";
    if (campus) filters.campus = campus;
    // facilities named in the message come first ("How far is Meadow Park?"), then the rest, cheapest hostel first.
    // Laboratories of several faculties are taken one faculty at a time, so the first ones shown are a mix of faculties.
    let found = await filterFacilities(filters);
    if (ov?.faculty) found = found.filter(f => facultyOf(f) === ov.faculty);
    const faculties = {};
    for (const f of found) if (f.category === "Laboratory") faculties[facultyOf(f)] = (faculties[facultyOf(f)] || 0) + 1;
    if (filters.category === "Laboratory" && Object.keys(faculties).length > 1) found = roundRobin(found, facultyOf);
    // facilities whose name shares words with the question come first ("tennis court" -> the two tennis court records)
    if (!ov) {
      const said = new Set(String(message).toLowerCase().match(/[a-z0-9]+/g) || []);
      const shared = f => nameWords(f.name).filter(w => said.has(w)).length;
      found = found.map((f, i) => [f, shared(f), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).map(([f]) => f);
    }
    const named = ov ? [] : namedFacilities(message, found);
    const list = [...named.map(id => found.find(f => f.id === id)), ...found.filter(f => !named.includes(f.id))].slice(0, 6);
    out.data = { filters, facilities: list, total: found.length, faculties, named };
    lines.push(`Filters used: ${JSON.stringify(filters)}. ${found.length} facilities match; the first ${list.length}:`);
    for (const f of list) lines.push("- " + describeFacility(f));
    if (!list.length) lines.push("No facility matches these filters; suggest loosening them (a higher rent limit or another room type).");
    if (filters.category === "Hostel") lines.push("Room prices by room type are per month. Hostels from the DSA listing show the rent per person exactly as listed; the listing does not say the room type or the period, so never call those figures monthly. A rent limit without a room type also matches them by their lowest per-person rent; a room-type filter does not. Prices are subject to change.");
  } else if (kind === "sl_clubs") {
    const [events, clubs] = [await getUpcomingEvents(6, campus), await getClubs(campus)];
    const recent = events.length ? [] : await getPastEvents(3, campus);
    out.data = { events, clubs, recent };
    lines.push("Upcoming events: " + (events.map(e => `${e.title} (${e.campus}, ${e.date}, ${e.venue})`).join("; ") || "none announced yet (see the DSA announcements)"));
    if (recent.length) lines.push("Recent past events (say they are past): " + recent.map(e => `${e.title} (${e.campus}, ${e.date}, ${e.venue})`).join("; "));
    lines.push("Clubs listed so far (not the full list of UTAR clubs): " + clubs.map(c => `${c.name} (${c.campus}, ${c.group})`).join("; "));
  } else if (FAQ_CATEGORY[kind]) {
    const cat = FAQ_CATEGORY[kind];
    let found;
    if (ov?.faqIds) {
      // a topic the student picked: its FAQs in the given order, for the chosen campus when it has its own answer
      const all = await getFaqs();
      const picked = ov.faqIds.map(id => all.find(f => f.id === id)).filter(Boolean);
      const here = picked.filter(f => !campus || f.campus === campus || f.campus === "Both");
      found = { matches: (here.length ? here : picked).map(f => ({ faq: f, score: 1 })), confident: true };
    } else {
      found = await searchFAQ(message, [cat], 2, campus);
      // a general international question gets the arrival and visa answers
      if (kind === "sl_intl" && !found.matches.length) found = { ...(await searchFAQ("visa emgs airport buddy", [cat], 2, campus)), confident: true };
    }
    out.data = { faqs: found.matches.map(m => m.faq), scores: found.matches.map(m => m.score), confident: found.confident, category: cat };
    for (const m of found.matches) lines.push(`FAQ (${m.faq.campus}): ${m.faq.question.en} -> ${m.faq.answer.en} (source ${m.faq.sourceUrl})`);
    if (!found.confident) lines.push("No FAQ answers this clearly: say so and suggest contacting UTAR (contact details are in the page footer, #contact) or the DSA, instead of guessing.");
  } else if (kind === "sl_recommend") {
    let tags = ov ? ov.tags || [] : await interests(message);
    if (!ov && !tags.length) tags = [...new Set((await Promise.all(userHistory.map(interests))).flat())];
    const result = await recommend(tags, { campus });
    out.data = result;
    if (!tags.length) {
      lines.push("The student has not named any interests yet: ask what they like (e.g. photography, badminton, volunteering) or point them to the interest quiz at student-life.html#recommend.");
    } else {
      lines.push(`Student interest tags: ${tags.join(", ")}. Ranked by Jaccard similarity (minimum ${TAU}).` + (result.coldStart ? " Nothing matched well, so these are other clubs to explore (not a good match)." : ""));
      for (const c of result.clubs) lines.push(`Club ${c.rank}: ${c.name}` + (c.popular ? " (a club to explore, not a close match)" : ` (score ${c.score}, shared interests: ${c.shared.join(", ")})`));
      for (const e of result.events) lines.push(`Event ${e.rank}: ${e.name} on ${e.date} at ${e.venue} (score ${e.score}, shared interests: ${e.shared.join(", ")})`);
    }
  }
  if (CARD_KINDS.includes(kind) && (kind !== "sl_recommend" || out.data.tags?.length)) {
    lines.push("The chat window shows these records to the student as cards (with photos and links) right under your answer. " +
      "So keep your answer to a short summary of 2-3 sentences that points out the best matches; do not list every record or detail again.");
  }
  lines.push("When you mention a facility, hostel, club, event or FAQ from this block, write its name exactly as it is written here " +
    "(you may leave out a part in brackets): the website turns those names into links that open the record on the Student Life page.");
  lines.push("</campus_life>");
  out.context = lines.join("\n");
  return out;
}

const CARD_KINDS = ["sl_tour", "sl_facility", "sl_hostel", "sl_clubs", "sl_recommend"];

// The faculty a laboratory belongs to, from the official page it was taken from (FICT, FEGT or LKC FES)
const FACULTY_HOSTS = [["fict.utar.edu.my", "FICT"], ["fegt.utar.edu.my", "FEGT"], ["lkcfes.utar.edu.my", "LKC FES"]];
function facultyOf(f) {
  const host = String(f.sourceUrl || "").replace(/^https?:\/\//, "").split("/")[0];
  return FACULTY_HOSTS.find(([h]) => host === h)?.[1] || "Other";
}

// Items taken one group at a time (A1, B1, A2, B2, ...), keeping the order inside each group
function roundRobin(items, keyOf) {
  const groups = new Map();
  for (const x of items) {
    const k = keyOf(x);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const out = [];
  for (let i = 0; out.length < items.length; i++) for (const g of groups.values()) if (g[i]) out.push(g[i]);
  return out;
}

function describeFacility(f) {
  const bits = [`${f.name} [${f.category}, ${f.campus} Campus]`];
  if (f.rooms.length) bits.push(f.rooms.map(r => `${r.type} ${rm(r.min)}-${r.max} per month`).join(", "));
  if (f.rentNote) bits.push(`room rental as listed by the DSA: ${f.rentNote} (the listing does not state the room type or whether this is per month)`);
  if (f.hours) bits.push(`hours: ${f.hours}`);
  if (f.seats != null) bits.push(`seats: ${f.seats}`);
  if (f.digital) bits.push("digital resources available");
  if (f.labType) bits.push(`${f.labType}; equipment: ${f.equipment.length ? f.equipment.join(", ") : "not published"}`);
  if (f.sportsType) bits.push(`sports: ${f.sportsType}${f.booking ? "; booking required" : ""}`);
  if (f.transport) bits.push(`transport: ${f.transport}`);
  bits.push(f.distanceKm == null ? "distance to campus: not published" : `distance: ${f.distanceKm} km`);
  if (f.contact) bits.push(`contact: ${f.contact}`);
  bits.push(`source ${f.sourceUrl}`);
  return bits.join("; ");
}

// Rule-based answer (used when no AI answers), in English, Chinese or Malay. Returns HTML or null.
const T = {
  en: {
    campuses: { Kampar: "Kampar", "Sungai Long": "Sungai Long" }, tourIntro: "Explore the campus online", tour: "virtual campus tour", ownTourNote: "This facility has no tour of its own, so this is the general campus tour.",
    photos: "Photos", noPhoto: "photo to be added", more: "See the", section: "section of the Student Life page for photos and more.",
    hostelHead: n => `${n} hostel(s) match:`, facHead: n => `${n} facility(ies):`, showing: n => `(showing the first ${n}; see the Facilities & Hostels section for all)`, none: "No facility matches these filters. Try a higher rent limit or another room type.",
    perMonth: "per month", rentListed: "Room rental (DSA listing; room type and period not stated)", distUnknown: "distance to campus not published", transport: "Transport", seats: "Seats", seatsNo: "seat count not published",
    hours: "Hours", booking: "Booking required", digital: "Digital resources available", equipment: "Equipment", sports: "Sports",
    hostelNote: "Prices as at 15 Aug 2025 and subject to change.",
    paxNote: "DSA-listed hostels are matched by their lowest per-person rent; the DSA does not say whether it is per month, so check with the landlord.",
    upcoming: "Upcoming events", noUpcoming: "No upcoming events have been announced yet.", recent: "Recent events", clubs: "Student clubs", sample: "sample",
    faqNone: "I could not find a clear answer to that. Please contact UTAR directly (details in the", footer: "page footer", close: "),", orBrowse: "or browse the FAQs",
    recHead: "Recommended clubs for your interests", recEvents: "Upcoming events you may like", because: "Recommended because you share interests in", popular: "a club to explore", coldStart: "Nothing matched your interests closely, so here are some clubs to explore.",
    askInterests: "Tell me what you like (for example photography, badminton, volunteering) or take the", quiz: "interest quiz", toGet: "to get club and event recommendations.",
    intlHead: "International student support", source: "Source", ids: { Single: "Single", Double: "Double" },
  },
  zh: {
    campuses: { Kampar: "金宝", "Sungai Long": "双溪龙" }, tourIntro: "在线认识校区", tour: "虚拟导览", ownTourNote: "此设施没有专属导览，因此提供的是校园综合导览。",
    photos: "照片", noPhoto: "照片待添加", more: "更多照片请到学生生活页面的", section: "部分查看。",
    hostelHead: n => `找到 ${n} 间符合条件的宿舍：`, facHead: n => `找到 ${n} 项设施：`, showing: n => `（显示前 ${n} 项；全部请见设施与宿舍部分）`, none: "没有符合条件的设施。请尝试提高租金上限或更换房型。",
    perMonth: "每月", rentListed: "房租（DSA 名单；未注明房型和计费周期）", distUnknown: "与校园的距离未公布", transport: "交通", seats: "座位", seatsNo: "座位数未公布",
    hours: "开放时间", booking: "需要预订", digital: "提供电子资源", equipment: "设备", sports: "运动项目",
    hostelNote: "价格为 2025 年 8 月 15 日的资料，可能会更改。",
    paxNote: "DSA 名单上的宿舍按每人最低租金筛选；DSA 没有注明是否为月租，请向房东确认。",
    upcoming: "即将举行的活动", noUpcoming: "目前尚未公布即将举行的活动。", recent: "近期活动", clubs: "学生社团", sample: "示例",
    faqNone: "我找不到明确的答案。请直接联络 UTAR（详情见", footer: "页脚", close: "）；", orBrowse: "或浏览常见问题",
    recHead: "根据你的兴趣推荐的社团", recEvents: "你可能喜欢的即将举行的活动", because: "推荐原因：你们有共同的兴趣", popular: "值得一试的社团", coldStart: "没有与你的兴趣相近的社团，以下是一些值得一试的社团。",
    askInterests: "告诉我你的兴趣（例如摄影、羽毛球、义工），或完成", quiz: "兴趣测验", toGet: "获取社团和活动推荐。",
    intlHead: "国际学生支持", source: "来源", ids: { Single: "单人房", Double: "双人房" },
  },
  ms: {
    campuses: { Kampar: "Kampar", "Sungai Long": "Sungai Long" }, tourIntro: "Terokai kampus dalam talian", tour: "lawatan maya kampus", ownTourNote: "Kemudahan ini tiada lawatan sendiri, jadi ini ialah lawatan kampus umum.",
    photos: "Gambar", noPhoto: "gambar akan ditambah", more: "Lihat bahagian", section: "di halaman Kehidupan Pelajar untuk gambar dan maklumat lanjut.",
    hostelHead: n => `${n} asrama sepadan:`, facHead: n => `${n} kemudahan:`, showing: n => `(menunjukkan ${n} yang pertama; lihat bahagian Kemudahan & Asrama untuk semua)`, none: "Tiada kemudahan yang sepadan. Cuba had sewa yang lebih tinggi atau jenis bilik lain.",
    perMonth: "sebulan", rentListed: "Sewa bilik (senarai DSA; jenis bilik dan tempoh tidak dinyatakan)", distUnknown: "jarak ke kampus tidak diterbitkan", transport: "Pengangkutan", seats: "Tempat duduk", seatsNo: "bilangan tempat duduk tidak diterbitkan",
    hours: "Waktu", booking: "Perlu tempahan", digital: "Sumber digital tersedia", equipment: "Peralatan", sports: "Sukan",
    hostelNote: "Harga setakat 15 Ogos 2025 dan tertakluk kepada perubahan.",
    paxNote: "Asrama dalam senarai DSA dipadankan mengikut sewa terendah setiap orang; DSA tidak menyatakan sama ada ia sebulan, jadi semak dengan tuan rumah.",
    upcoming: "Acara akan datang", noUpcoming: "Belum ada acara akan datang yang diumumkan.", recent: "Acara terkini", clubs: "Kelab pelajar", sample: "contoh",
    faqNone: "Saya tidak menemui jawapan yang jelas. Sila hubungi UTAR secara terus (butiran di", footer: "pengaki halaman", close: "),", orBrowse: "atau layari soalan lazim",
    recHead: "Kelab yang disyorkan untuk minat anda", recEvents: "Acara akan datang yang mungkin anda suka", because: "Disyorkan kerana anda berkongsi minat dalam", popular: "kelab untuk diterokai", coldStart: "Tiada yang sepadan rapat dengan minat anda, jadi berikut ialah beberapa kelab untuk diterokai.",
    askInterests: "Beritahu saya minat anda (cth. fotografi, badminton, sukarelawan) atau ambil", quiz: "kuiz minat", toGet: "untuk mendapat cadangan kelab dan acara.",
    intlHead: "Sokongan pelajar antarabangsa", source: "Sumber", ids: { Single: "Bilik bujang", Double: "Bilik berkongsi" },
  },
};
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The details of a facility as plain-text lines (used by the text answer and by the chat cards)
function facilityLines(f, L) {
  const detail = [];
  if (f.rooms.length) detail.push(f.rooms.map(r => `${L.ids[r.type]} ${rm(r.min)}–${r.max} ${L.perMonth}`).join("; "));
  if (f.rentNote) detail.push(`${L.rentListed}: ${f.rentNote}`);
  if (f.hours) detail.push(`${L.hours}: ${f.hours}`);
  if (f.category === "Library") detail.push(f.seats == null ? L.seatsNo : `${L.seats}: ${f.seats}`);
  if (f.digital) detail.push(L.digital);
  if (f.labType) detail.push(f.equipment.length ? `${f.labType}; ${L.equipment}: ${f.equipment.join(", ")}` : f.labType);
  if (f.sportsType) detail.push(`${L.sports}: ${f.sportsType}${f.booking ? `; ${L.booking}` : ""}`);
  if (f.transport) detail.push(`${L.transport}: ${f.transport}`);
  if (f.category === "Hostel") detail.push(f.distanceKm == null ? L.distUnknown : `${f.distanceKm} km`);
  if (f.contact) detail.push(f.contact);
  return detail;
}

function facilityHtml(f, L) {
  const head = `<b>${esc(f.name)}</b>${f.campus ? ` (${esc(L.campuses[f.campus] || f.campus)})` : ""}`;
  const detail = facilityLines(f, L).map(esc);
  return head + (detail.length ? `<br>${detail.join("<br>")}` : "");
}

function ruleReply(result, lang) {
  if (!result) return null;
  const L = T[lang] || T.en;
  const { kind, data } = result;
  const link = (href, text) => `<a href="${href}">${text}</a>`;
  if (kind === "sl_tour") {
    const tours = data.tours || [];
    if (!tours.length) return null;
    let s = `${L.tourIntro}:<br>` + tours.map(t => `• ${esc(L.campuses[t.campus] || t.campus)}: <a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>`).join("<br>");
    if (data.facility) {
      s += `<br><b>${esc(data.facility.name)}</b>` + (tours[0].general ? `<br>${L.ownTourNote}` : "");
      if (data.photos.length) s += `<br>${L.photos}: ` + data.photos.map(p => esc(pick(p.caption, lang)) + (p.url ? "" : ` (${L.noPhoto})`)).join("; ");
    }
    return s + `<br>${L.more} ${link("student-life.html#campus", "Campus")} ${L.section}`;
  }
  if (kind === "sl_facility" || kind === "sl_hostel") {
    const list = data.facilities;
    if (!list.length) return L.none;
    const total = data.total ?? list.length;
    const head = (data.filters.category === "Hostel" ? L.hostelHead : L.facHead)(total) + (total > list.length ? ` ${L.showing(list.length)}` : "");
    const paxNote = Number.isFinite(data.filters.maxRent) && list.some(f => f.rentNote) ? ` ${L.paxNote}` : "";
    // the "prices as at 15 Aug 2025" note is about the monthly room prices; DSA-listed rents have their own note
    const priceNote = list.some(f => f.rooms.length) ? L.hostelNote : "";
    return [head, ...list.map(f => facilityHtml(f, L))].join("<br><br>") +
      (data.filters.category === "Hostel" && (priceNote || paxNote) ? `<br><br>${priceNote}${paxNote}` : "") +
      `<br><br>${L.more} ${link("student-life.html#facilities", "Facilities")} ${L.section}`;
  }
  if (kind === "sl_clubs") {
    const ev = data.events.map(e => `• ${esc(e.title)} – ${fmtDate(e.date, lang)}, ${esc(e.venue)}${e.isSample ? ` (${L.sample})` : ""}`).join("<br>");
    const recent = (data.recent || []).map(e => `• ${esc(e.title)} – ${fmtDate(e.date, lang)}, ${esc(e.venue)}`).join("<br>");
    return `<b>${L.upcoming}</b><br>${ev || L.noUpcoming}` + (recent ? `<br><br><b>${L.recent}</b><br>${recent}` : "") + `<br><br><b>${L.clubs}</b><br>` +
      data.clubs.slice(0, 10).map(c => `• ${esc(c.name)} (${esc(L.campuses[c.campus] || c.campus || "")})${c.isSample ? ` (${L.sample})` : ""}`).join("<br>") +
      `<br><br>${L.more} ${link("student-life.html#clubs", "Clubs & Events")} ${L.section}`;
  }
  if (FAQ_CATEGORY[kind]) {
    const faqs = data.faqs || [];
    if (!faqs.length || data.confident === false) {
      return `${L.faqNone} ${link("#contact", L.footer)}${L.close} ${L.orBrowse}: ${link("student-life.html#faqs", "FAQ")}.`;
    }
    // two answers for international questions, and when the second answer scores almost as well as the first
    // (e.g. "emergency number" matches both the police and the DSS hotline answers)
    const s = data.scores || [];
    const close = s.length > 1 && s[1] >= 0.75 * s[0];
    const top = faqs.slice(0, kind === "sl_intl" || close ? 2 : 1);
    return top.map(f => `<b>${esc(pick(f.question, lang))}</b><br>${esc(pick(f.answer, lang))}<br>${L.source}: <a href="${esc(f.sourceUrl)}" target="_blank" rel="noopener">UTAR</a>`).join("<br><br>");
  }
  if (kind === "sl_recommend") {
    if (!data.tags.length) return `${L.askInterests} ${link("student-life.html#recommend", L.quiz)} ${L.toGet}`;
    let s = `<b>${L.recHead}</b><br>`;
    if (data.coldStart) s += `${L.coldStart}<br>`;
    s += data.clubs.map(c => `${c.rank}. ${esc(c.name)} – ${c.popular ? L.popular : `${L.because}: ${esc(c.shared.join(", "))} (${c.score})`}`).join("<br>");
    if (data.events.length) {
      s += `<br><br><b>${L.recEvents}</b><br>` + data.events.map(e => `${e.rank}. ${esc(e.name)} – ${fmtDate(e.date, lang)} (${L.because}: ${esc(e.shared.join(", "))})`).join("<br>");
    }
    return s;
  }
  return null;
}

// ===========================================================================
// Rich chat answers: cards, follow-up suggestions and a campus question (report §2.1: results "converted to
// conversational cards"; Objective 1: tour links and photos inside the chat interface).
// The cards are plain data (no HTML); the chat window in site/js/script.js draws them and escapes every value.
// ===========================================================================

const CHAT = {
  en: {
    cat: { Library: "Library", Laboratory: "Laboratory", SportsComplex: "Sports", Hostel: "Hostel" },
    openTour: "Open the 360° virtual tour", details: "More on the Student Life page", eventsAndClubs: "Events and clubs are shown below.",
    match: s => `${Math.round(s * 100)}% match`, toExplore: "To explore", past: "Past event", photosBelow: "Campus photos and the virtual tour are below.",
    onlyCampus: c => `Only ${c}`, which: "Which campus are you interested in?",
    sugg: {
      sl_tour: ["Hostels near Kampar campus", "What sports facilities are there?", "Recommend a club for me"],
      sl_hostel: ["Only single rooms", "Below RM400", "Within 3 km"],
      sl_facility: ["Library opening hours", "Show me the computer labs", "Hostels near campus"],
      sl_clubs: ["Recommend a club for me", "International student support", "Show me the campus"],
      sl_recommend_none: ["I like photography", "I like badminton", "I like volunteering"],
      sl_recommend: ["Show me the campus", "Hostels near campus", "What events are coming up?"],
      sl_faq_safety: ["Is there counselling support?", "How do I find accommodation?", "Hostels near campus"],
      sl_faq_accommodation: ["Hostels near campus", "What should I do in a safety emergency?", "Is there a campus bus?"],
      sl_faq_services: ["What should I do in a safety emergency?", "How do I find accommodation?", "Recommend a club for me"],
      sl_intl: ["Is there airport pickup?", "What is the Buddy Programme?", "How do I find accommodation?"],
      faq: ["What should I do in a safety emergency?", "How do I find accommodation?", "Is there airport pickup?"],
    },
  },
  zh: {
    cat: { Library: "图书馆", Laboratory: "实验室", SportsComplex: "体育设施", Hostel: "宿舍" },
    openTour: "打开 360° 虚拟导览", details: "到学生生活页面查看更多", eventsAndClubs: "活动和社团见下方。",
    match: s => `匹配度 ${Math.round(s * 100)}%`, toExplore: "值得一试", past: "已举办的活动", photosBelow: "校园照片和虚拟导览见下方。",
    onlyCampus: c => `只看${c}`, which: "你想了解哪个校区？",
    sugg: {
      sl_tour: ["金宝校区附近的宿舍", "有什么体育设施？", "推荐适合我的社团"],
      sl_hostel: ["只要单人房", "租金 RM400 以下", "3 公里以内"],
      sl_facility: ["图书馆开放时间", "电脑实验室", "校园附近的宿舍"],
      sl_clubs: ["推荐适合我的社团", "国际学生支持", "带我看看校园"],
      sl_recommend_none: ["我喜欢摄影", "我喜欢羽毛球", "我喜欢做义工"],
      sl_recommend: ["带我看看校园", "校园附近的宿舍", "有什么即将举行的活动？"],
      sl_faq_safety: ["有心理辅导服务吗？", "怎样找住宿？", "校园附近的宿舍"],
      sl_faq_accommodation: ["校园附近的宿舍", "遇到紧急情况怎么办？", "有校园巴士吗？"],
      sl_faq_services: ["遇到紧急情况怎么办？", "怎样找住宿？", "推荐适合我的社团"],
      sl_intl: ["有机场接机吗？", "什么是伙伴计划（Buddy Programme）？", "怎样找住宿？"],
      faq: ["遇到紧急情况怎么办？", "怎样找住宿？", "有机场接机吗？"],
    },
  },
  ms: {
    cat: { Library: "Perpustakaan", Laboratory: "Makmal", SportsComplex: "Sukan", Hostel: "Asrama" },
    openTour: "Buka lawatan maya 360°", details: "Lagi di halaman Kehidupan Pelajar", eventsAndClubs: "Acara dan kelab ditunjukkan di bawah.",
    match: s => `${Math.round(s * 100)}% sepadan`, toExplore: "Untuk diterokai", past: "Acara lepas", photosBelow: "Gambar kampus dan lawatan maya ada di bawah.",
    onlyCampus: c => `Hanya ${c}`, which: "Kampus mana yang anda minati?",
    sugg: {
      sl_tour: ["Asrama berhampiran kampus Kampar", "Apakah kemudahan sukan yang ada?", "Cadangkan kelab untuk saya"],
      sl_hostel: ["Bilik bujang sahaja", "Bawah RM400", "Dalam 3 km"],
      sl_facility: ["Waktu buka perpustakaan", "Tunjukkan makmal komputer", "Asrama berhampiran kampus"],
      sl_clubs: ["Cadangkan kelab untuk saya", "Sokongan pelajar antarabangsa", "Tunjukkan kampus"],
      sl_recommend_none: ["Saya suka fotografi", "Saya suka badminton", "Saya suka menjadi sukarelawan"],
      sl_recommend: ["Tunjukkan kampus", "Asrama berhampiran kampus", "Apakah acara akan datang?"],
      sl_faq_safety: ["Adakah khidmat kaunseling?", "Bagaimana mencari tempat tinggal?", "Asrama berhampiran kampus"],
      sl_faq_accommodation: ["Asrama berhampiran kampus", "Apa perlu dibuat semasa kecemasan?", "Adakah bas kampus?"],
      sl_faq_services: ["Apa perlu dibuat semasa kecemasan?", "Bagaimana mencari tempat tinggal?", "Cadangkan kelab untuk saya"],
      sl_intl: ["Adakah pengambilan di lapangan terbang?", "Apakah Program Buddy?", "Bagaimana mencari tempat tinggal?"],
      faq: ["Apa perlu dibuat semasa kecemasan?", "Bagaimana mencari tempat tinggal?", "Adakah pengambilan di lapangan terbang?"],
    },
  },
};

// { cards, suggestions, summary } for a forChat result, or null when this module did not answer.
// summary: a short lead text (HTML) the rule-based answer shows above the cards instead of repeating every detail.
// suggestions: [{ label, send }] buttons; "send" is the message the button sends.
function chatExtras(result, lang, message = "") {
  if (!result) return null;
  const L = T[lang] || T.en;
  const C = CHAT[lang] || CHAT.en;
  const { kind, data, campus } = result;
  const campusName = c => L.campuses[c] || c;
  const more = (anchor, label) => `${L.more} <a href="student-life.html#${anchor}">${label}</a> ${L.section}`;
  // never suggest the question the student has just asked (clicking it would only repeat the same answer)
  const same = (a, b) => a.toLowerCase().replace(/[\s?？!.。,，]+/g, "") === b.toLowerCase().replace(/[\s?？!.。,，]+/g, "");
  const toSuggestions = list => list.filter(s => !same(s, message)).map(s => ({ label: s, send: s }));
  const cards = [];
  let summary = null;
  let suggestions = toSuggestions(C.sugg[kind] || C.sugg.faq);

  if (kind === "sl_tour") {
    for (const t of data.tours || []) {
      // the facility's own photos when it has them, otherwise the photos of the tour's campus
      const own = (data.facility?.photos || []).filter(p => p.url && !p.is360);
      const photos = (own.length ? own : (data.campusPhotos || []).filter(p => p.campus === t.campus))
        .map(p => ({ url: p.url, caption: pick(p.caption, lang), credit: p.credit, creditUrl: p.creditUrl }));
      cards.push({ type: "gallery", title: t.title, subtitle: campusName(t.campus), photos, link: { href: t.url, label: C.openTour, external: true } });
    }
    // a facility's photos that have no file yet are named, so the student knows they are coming
    const missing = (data.facility?.photos || []).filter(p => !p.url);
    summary = `${L.tourIntro}. ${C.photosBelow}` + (data.facility ? `<br><b>${esc(data.facility.name)}</b>` + (data.tours?.[0]?.general ? ` – ${L.ownTourNote}` : "") : "") +
      (missing.length ? `<br>${L.photos}: ${missing.map(p => `${esc(pick(p.caption, lang))} (${L.noPhoto})`).join("; ")}` : "");
  } else if (kind === "sl_facility" || kind === "sl_hostel") {
    for (const f of data.facilities || []) {
      const photo = f.photos.find(p => p.url && !p.is360);
      cards.push({ type: "card", title: f.name, subtitle: `${campusName(f.campus)} · ${C.cat[f.category] || f.category}`,
        lines: facilityLines(f, L), image: photo ? { url: photo.url, alt: pick(photo.caption, lang) } : null,
        link: { href: itemHref("fac", f.id), label: C.details } });
    }
    if (cards.length) {
      const total = data.total ?? cards.length;
      const hostel = data.filters?.category === "Hostel";
      const paxNote = Number.isFinite(data.filters?.maxRent) && data.facilities.some(f => f.rentNote) ? ` ${L.paxNote}` : "";
      const priceNote = data.facilities.some(f => f.rooms.length) ? L.hostelNote : "";
      summary = (hostel ? L.hostelHead : L.facHead)(total) + (total > cards.length ? ` ${L.showing(cards.length)}` : "") +
        (hostel && (priceNote || paxNote) ? `<br>${priceNote}${paxNote}` : "") + `<br>${more("facilities", "Facilities")}`;
    }
  } else if (kind === "sl_clubs") {
    const eventCard = (e, past) => ({ type: "card", title: e.title, badge: fmtDate(e.date, lang), subtitle: `${campusName(e.campus)} · ${e.venue}`,
      lines: [past ? C.past : null, pick(e.desc, lang)].filter(Boolean), link: { href: itemHref("evt", e.id), label: C.details } });
    for (const e of data.events || []) cards.push(eventCard(e, false));
    for (const e of data.recent || []) cards.push(eventCard(e, true));
    for (const c of (data.clubs || []).slice(0, 10)) {
      cards.push({ type: "card", title: c.name, subtitle: `${campusName(c.campus)} · ${c.group}`, lines: [c.tags.join(", ")],
        link: { href: itemHref("club", c.id), label: C.details } });
    }
    summary = `${data.events?.length ? "" : `${L.noUpcoming} `}${C.eventsAndClubs}<br>${more("clubs", "Clubs & Events")}`;
  } else if (kind === "sl_recommend") {
    if (!data.tags?.length) {
      suggestions = toSuggestions(C.sugg.sl_recommend_none);
    } else {
      for (const c of data.clubs || []) {
        cards.push({ type: "card", title: `${c.rank}. ${c.name}`, badge: c.popular ? C.toExplore : C.match(c.score),
          subtitle: c.campus ? campusName(c.campus) : null,
          lines: [c.popular ? L.popular : `${L.because}: ${c.shared.join(", ")}`], link: { href: itemHref("club", c.id), label: C.details } });
      }
      for (const e of data.events || []) {
        cards.push({ type: "card", title: e.name, badge: fmtDate(e.date, lang), subtitle: e.venue,
          lines: [`${L.because}: ${e.shared.join(", ")}`, C.match(e.score)], link: { href: itemHref("evt", e.id), label: C.details } });
      }
      summary = `<b>${L.recHead}</b>` + (data.coldStart ? `<br>${L.coldStart}` : "") + `<br>${more("recommend", "Find My Club")}`;
    }
  }

  // No campus named and the answer mixes both campuses: offer to narrow it to one (the button re-asks the question with
  // the campus added). When every record is from one campus, narrowing would only repeat the same answer, so do not ask.
  let clarify = null;
  const records = [...(data.facilities || []), ...(data.clubs || []), ...(data.events || []), ...(data.recent || [])];
  const spread = new Set(records.map(r => r.campus).filter(c => CAMPUSES.includes(c)));
  if (!campus && ["sl_hostel", "sl_facility", "sl_clubs", "sl_recommend"].includes(kind) && message && spread.size > 1 &&
      (kind !== "sl_recommend" || data.tags?.length)) { // without interests there is nothing to narrow down
    clarify = { question: C.which, options: CAMPUSES.map(c => ({ label: C.onlyCampus(campusName(c)), send: `${message} (${campusName(c)})` })) };
  }
  return { cards, suggestions, clarify, summary: cards.length ? summary : null };
}

// A link to one record on the Student Life page (e.g. student-life.html#fac-FAC-004); the page opens its group,
// scrolls to it and highlights it (slJumpTo in site/js/studentlife-tools.js).
const itemHref = (prefix, id) => `student-life.html#${prefix}-${String(id).replace(/[^\w-]/g, "")}`;

// Make the names of the records an answer is about clickable: each first mention of a facility, club, event or FAQ
// in the answer (AI or rules) becomes a link to that record on the Student Life page. html is the answer's safe HTML;
// only text outside tags and outside existing links is changed, and the inserted text is the escaped record name.
function linkAnswer(html, result, lang = "en") {
  if (!result || typeof html !== "string") return html;
  const d = result.data || {};
  const targets = [];
  const add = (prefix, id, ...names) => {
    // the full name, and shorter forms people (and the AI) write: without "(…)", " - DSA listing", or what follows " @ "
    const forms = new Set();
    for (const n of names.filter(Boolean)) {
      const full = String(n).replace(/^\d+\.\s*/, "").trim();
      forms.add(full);
      forms.add(full.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+-\s+DSA listing$/i, "").trim());
      forms.add(full.split(/\s+@\s+/)[0].trim());
    }
    const list = [...forms].filter(f => f.length >= 5).sort((a, b) => b.length - a.length);
    if (list.length) targets.push({ href: itemHref(prefix, id), forms: list });
  };
  for (const f of d.facilities || []) add("fac", f.id, f.name);
  if (d.facility) add("fac", d.facility.id, d.facility.name);
  for (const c of d.clubs || []) add("club", c.id, c.name);
  for (const e of [...(d.events || []), ...(d.recent || [])]) add("evt", e.id, e.title || e.name);
  for (const f of d.faqs || []) add("faq", f.id, pick(f.question, lang), f.question?.en);
  if (!targets.length) return html;

  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const used = new Set();
  let inLink = 0;
  return html.split(/(<[^>]+>)/).map(part => {
    if (part.startsWith("<")) {
      if (/^<a[\s>]/i.test(part)) inLink++;
      else if (/^<\/a>/i.test(part)) inLink = Math.max(0, inLink - 1);
      return part;
    }
    if (inLink || !part.trim()) return part;
    // all mentions in this piece of text, longest first, without overlaps; each record is linked once
    const hits = [];
    for (const t of targets) {
      if (used.has(t.href)) continue;
      for (const form of t.forms) {
        const m = new RegExp(`(^|[^\\w])(${escRe(esc(form))})(?![\\w])`, "i").exec(part);
        if (m) { hits.push({ start: m.index + m[1].length, end: m.index + m[1].length + m[2].length, t }); break; }
      }
    }
    hits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    let out = "";
    let pos = 0;
    for (const h of hits) {
      if (h.start < pos || used.has(h.t.href)) continue;
      used.add(h.t.href);
      out += part.slice(pos, h.start) + `<a class="chat-jump" href="${h.t.href}">${part.slice(h.start, h.end)}</a>`;
      pos = h.end;
    }
    return out + part.slice(pos);
  }).join("");
}

module.exports = {
  // pure logic (tested in test/studentlife.test.js)
  splitTags, jaccard, rankByJaccard, BoundedMinHeap, exploreOrder, namedFacilities, extractTags, parseFilters, parseCampus, mergeFilters, buildFacilityQuery, cleanQuery, overlapScore, ruleReply, chatExtras, linkAnswer, facultyOf, roundRobin,
  // database access (used by server.js, admin.js and chatbot.js)
  filterFacilities, getClubs, getUpcomingEvents, getPastEvents, getPopularClubs, getFaqs, searchFAQ, getQuiz, profileFromQuiz,
  recommend, publicData, loadVocab, forChat,
  TAU, TOP_N, LANGS, CAMPUSES,
};
