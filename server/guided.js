// Guided questions for the Campus Facilities & Student Life module: when a question is broad, the chatbot asks the
// student to choose, one step at a time, with answer buttons (e.g. "Do you prefer a single or a double room?").
//
//   Innovation 1  tour      Which campus? -> What would you like to see? (whole campus, library, labs, sports, hostels)
//   Innovation 2  hostel    Single or double room? -> Monthly budget? -> Distance from campus?
//                 facility  What kind of facility? (library, labs, sports, hostels -> the hostel questions)
//   Innovation 3  clubs     What kind of club? (sports, arts, martial arts, volunteering, culture, games, leadership, or the quiz)
//                 intl      What do you need help with? (visa, arrival, Buddy Programme, where to stay, work and health, applying)
//   Innovation 4  accommodation / safety / services   Which topic? (each topic answers with its FAQs from MySQL)
//   Innovation 5  quiz      the 5-question interest quiz inside the chat, then the Jaccard recommendations
//
// The state of a guided question travels with each answer button: { flow, slots } (e.g. { flow: "hostel",
// slots: { room: "Single", budget: 500 } }). The browser sends it back when the button is tapped; clean() checks
// every value against the lists below, so nothing the browser sends is trusted. Each answer is shown with the matching
// records at once (the answer narrows them), and the next question follows until every step is answered.
const studentlife = require("./studentlife");

const CAMPUS_VALUES = ["Kampar", "Sungai Long", "any"];
const PLACES = ["campus", "Library", "Laboratory", "SportsComplex", "Hostel"];
const CATEGORIES = ["Library", "Laboratory", "SportsComplex", "Hostel"];
const FACULTIES = ["FICT", "FEGT", "LKC FES"]; // faculties of the laboratories (studentlife.facultyOf)
const BUDGETS = [300, 500, 800];
const DISTANCES = [2, 5];

// Interest areas for "What kind of club?" -> interest tags of the controlled vocabulary (ranked by Jaccard similarity)
const INTERESTS = {
  sports: ["sports", "fitness", "tournament"],
  arts: ["music", "performing", "drama", "arts"],
  martial: ["martial-arts", "self-defence", "fitness"],
  volunteer: ["volunteer", "community", "service"],
  culture: ["culture", "international", "social"],
  games: ["games", "esports", "strategy"],
  leader: ["leadership", "public-speaking"],
};

// FAQ topics -> FAQ ids in database/studentlife.sql (the first answers best; campus-specific ones are filtered by campus)
const TOPICS = {
  intl: { visa: ["FAQ-309", "FAQ-338"], arrival: ["FAQ-308", "FAQ-340"], buddy: ["FAQ-310", "FAQ-352"], stay: ["FAQ-348"],
    rules: ["FAQ-342", "FAQ-349"], apply: ["FAQ-366", "FAQ-345"] },
  accommodation: { find: ["FAQ-301", "FAQ-311"], cost: ["FAQ-312", "FAQ-304"], list: null, tenancy: ["FAQ-305"], needy: ["FAQ-323"] },
  safety: { emergency: ["FAQ-302", "FAQ-313"], health: ["FAQ-328"], lost: ["FAQ-326"], scams: ["FAQ-329", "FAQ-355"],
    night: ["FAQ-327"], roads: ["FAQ-357", "FAQ-353"] },
  services: { counselling: ["FAQ-314", "FAQ-331"], bus: ["FAQ-332"], food: ["FAQ-334"], health: ["FAQ-319", "FAQ-320", "FAQ-315"],
    library: ["FAQ-358", "FAQ-359"], disability: ["FAQ-330"] },
};
// accommodation -> "Hostels near campus" opens the hostel questions instead of FAQs

const FLOWS = {
  tour: { kind: "sl_tour", steps: ["campus", "place"] },
  hostel: { kind: "sl_hostel", steps: ["room", "budget", "distance"] },
  facility: { kind: "sl_facility", steps: ["category"] },
  clubs: { kind: "sl_clubs", steps: ["interest"] },
  intl: { kind: "sl_intl", steps: ["topic"] },
  accommodation: { kind: "sl_faq_accommodation", steps: ["topic"] },
  safety: { kind: "sl_faq_safety", steps: ["topic"] },
  services: { kind: "sl_faq_services", steps: ["topic"] },
  quiz: { kind: "sl_recommend", steps: [] }, // the steps are the quiz questions in the database
};
const FAQ_FLOW = { sl_intl: "intl", sl_faq_accommodation: "accommodation", sl_faq_safety: "safety", sl_faq_services: "services" };

const TEXT = {
  en: {
    step: (i, n) => `Step ${i} of ${n}`,
    campus: "Which campus would you like to see?", campusOpts: { Kampar: "Kampar Campus", "Sungai Long": "Sungai Long Campus", any: "Both campuses" },
    place: "What would you like to see there?",
    placeOpts: { campus: "The whole campus", Library: "Library", Laboratory: "Laboratories", SportsComplex: "Sports facilities", Hostel: "Hostels" },
    room: "Do you prefer a single or a double room?", roomOpts: { Single: "Single room", Double: "Double room", any: "No preference" },
    budget: "What is your monthly budget?", budgetOpt: n => `Below RM${n}`, budgetAny: "Any budget",
    distance: "How far from campus can it be?", distOpt: n => `Within ${n} km`, distAny: "Any distance",
    roomAny: "Any room type", loosen: "No hostel matches all of your choices. Which one can you relax?",
    category: "What kind of facility are you looking for?",
    catOpts: { Library: "Library", Laboratory: "Laboratories", SportsComplex: "Sports facilities", Hostel: "Hostels" },
    faculty: "Which faculty's laboratories would you like to see?",
    facultyOpts: { FICT: "Information & Communication Technology (FICT)", FEGT: "Engineering & Green Technology (FEGT)", "LKC FES": "Engineering & Science (LKC FES)" },
    interest: "What kind of club are you interested in?",
    interestOpts: { sports: "Sports & fitness", arts: "Music, drama & dance", martial: "Martial arts & self-defence", volunteer: "Volunteering & community",
      culture: "Culture & international friends", games: "Games & e-sports", leader: "Leadership & public speaking", quiz: "Not sure – take the interest quiz" },
    topic: { intl: "What do you need help with?", accommodation: "Which accommodation topic would you like to know about?",
      safety: "Which safety topic would you like to know about?", services: "Which student service would you like to know about?" },
    more: { intl: "Other topics for international students:", accommodation: "Other accommodation topics:", safety: "Other safety topics:", services: "Other student services:" },
    topics: {
      intl: { visa: "Student visa & Student Pass", arrival: "Arrival & airport pickup", buddy: "Buddy Programme & cultural events",
        stay: "Where to stay & getting to campus", rules: "Work, health & insurance", apply: "Applying from overseas" },
      accommodation: { find: "Finding a place to stay", cost: "Rent & living costs", list: "Hostels near campus", tenancy: "Tenancy problems",
        needy: "Free accommodation for needy students" },
      safety: { emergency: "Emergency contacts", health: "Injury or sudden illness", lost: "Lost & found", scams: "Scams & people selling things",
        night: "Staying on campus late", roads: "Road & bicycle safety" },
      services: { counselling: "Counselling", bus: "Campus bus", food: "Food on campus", health: "Hospital & insurance", library: "Library & study rooms",
        disability: "Support for students with disabilities" },
    },
    quizIntro: "Let's find clubs that suit you with a quick 5-question interest quiz: tap an answer below, or simply tell me what you like (for example photography, badminton or volunteering).",
    quizNext: "Thanks! Next question:", showNow: "Show my clubs now",
  },
  zh: {
    step: (i, n) => `第 ${i} 步，共 ${n} 步`,
    campus: "你想看哪个校区？", campusOpts: { Kampar: "金宝校区", "Sungai Long": "双溪龙校区", any: "两个校区" },
    place: "你想看那里的什么？", placeOpts: { campus: "整个校园", Library: "图书馆", Laboratory: "实验室", SportsComplex: "体育设施", Hostel: "宿舍" },
    room: "你想要单人房还是双人房？", roomOpts: { Single: "单人房", Double: "双人房", any: "都可以" },
    budget: "你每月的预算是多少？", budgetOpt: n => `RM${n} 以下`, budgetAny: "预算不限",
    distance: "离校园多远可以接受？", distOpt: n => `${n} 公里以内`, distAny: "距离不限",
    roomAny: "房型不限", loosen: "没有宿舍符合你的所有选择。你可以放宽哪一项？",
    category: "你在找哪一类设施？", catOpts: { Library: "图书馆", Laboratory: "实验室", SportsComplex: "体育设施", Hostel: "宿舍" },
    faculty: "你想看哪个学院的实验室？",
    facultyOpts: { FICT: "资讯与通讯工艺学院（FICT）", FEGT: "工程与绿色科技学院（FEGT）", "LKC FES": "李光前工程与科学学院（LKC FES）" },
    interest: "你对哪一类社团感兴趣？",
    interestOpts: { sports: "运动与健身", arts: "音乐、戏剧与舞蹈", martial: "武术与防身", volunteer: "义工与社区服务", culture: "文化与国际朋友",
      games: "游戏与电竞", leader: "领导力与演讲", quiz: "不确定——做兴趣测验" },
    topic: { intl: "你需要哪方面的帮助？", accommodation: "你想了解哪一个住宿问题？", safety: "你想了解哪一个安全问题？", services: "你想了解哪一项学生服务？" },
    more: { intl: "国际学生的其他问题：", accommodation: "其他住宿问题：", safety: "其他安全问题：", services: "其他学生服务：" },
    topics: {
      intl: { visa: "学生签证与学生准证", arrival: "抵达与机场接机", buddy: "伙伴计划与文化活动", stay: "住宿与往返校园", rules: "打工、健康与保险", apply: "从海外申请" },
      accommodation: { find: "寻找住处", cost: "房租与生活费", list: "校园附近的宿舍", tenancy: "租赁问题", needy: "为有需要的学生提供的免费住宿" },
      safety: { emergency: "紧急联络", health: "受伤或突发疾病", lost: "失物招领", scams: "诈骗与推销", night: "深夜留在校园", roads: "道路与脚踏车安全" },
      services: { counselling: "心理辅导", bus: "校园巴士", food: "校园饮食", health: "医院与保险", library: "图书馆与讨论室", disability: "残障学生支援" },
    },
    quizIntro: "我们来做一个只有 5 题的兴趣测验，帮你找到合适的社团：点选下面的答案，或直接告诉我你的兴趣（例如摄影、羽毛球、义工）。",
    quizNext: "谢谢！下一题：", showNow: "现在就显示推荐社团",
  },
  ms: {
    step: (i, n) => `Langkah ${i} daripada ${n}`,
    campus: "Kampus mana yang anda mahu lihat?", campusOpts: { Kampar: "Kampus Kampar", "Sungai Long": "Kampus Sungai Long", any: "Kedua-dua kampus" },
    place: "Apa yang anda mahu lihat di sana?",
    placeOpts: { campus: "Seluruh kampus", Library: "Perpustakaan", Laboratory: "Makmal", SportsComplex: "Kemudahan sukan", Hostel: "Asrama" },
    room: "Anda mahu bilik bujang atau bilik berkongsi?", roomOpts: { Single: "Bilik bujang", Double: "Bilik berkongsi", any: "Tiada pilihan" },
    budget: "Berapakah bajet bulanan anda?", budgetOpt: n => `Bawah RM${n}`, budgetAny: "Apa-apa bajet",
    distance: "Sejauh mana dari kampus?", distOpt: n => `Dalam ${n} km`, distAny: "Apa-apa jarak",
    roomAny: "Apa-apa jenis bilik", loosen: "Tiada asrama yang memenuhi semua pilihan anda. Pilihan mana yang boleh dilonggarkan?",
    category: "Kemudahan jenis apa yang anda cari?", catOpts: { Library: "Perpustakaan", Laboratory: "Makmal", SportsComplex: "Kemudahan sukan", Hostel: "Asrama" },
    faculty: "Makmal fakulti mana yang anda mahu lihat?",
    facultyOpts: { FICT: "Teknologi Maklumat dan Komunikasi (FICT)", FEGT: "Kejuruteraan dan Teknologi Hijau (FEGT)", "LKC FES": "Kejuruteraan dan Sains (LKC FES)" },
    interest: "Kelab jenis apa yang anda minati?",
    interestOpts: { sports: "Sukan & kecergasan", arts: "Muzik, drama & tarian", martial: "Seni mempertahankan diri", volunteer: "Sukarelawan & komuniti",
      culture: "Budaya & rakan antarabangsa", games: "Permainan & e-sukan", leader: "Kepimpinan & pengucapan awam", quiz: "Tidak pasti – ambil kuiz minat" },
    topic: { intl: "Apakah bantuan yang anda perlukan?", accommodation: "Topik penginapan yang mana?", safety: "Topik keselamatan yang mana?", services: "Perkhidmatan pelajar yang mana?" },
    more: { intl: "Topik lain untuk pelajar antarabangsa:", accommodation: "Topik penginapan lain:", safety: "Topik keselamatan lain:", services: "Perkhidmatan pelajar lain:" },
    topics: {
      intl: { visa: "Visa pelajar & Pas Pelajar", arrival: "Ketibaan & pengambilan di lapangan terbang", buddy: "Program Buddy & acara budaya",
        stay: "Tempat tinggal & ke kampus", rules: "Kerja, kesihatan & insurans", apply: "Memohon dari luar negara" },
      accommodation: { find: "Mencari tempat tinggal", cost: "Sewa & kos sara hidup", list: "Asrama berhampiran kampus", tenancy: "Masalah penyewaan",
        needy: "Penginapan percuma untuk pelajar memerlukan" },
      safety: { emergency: "Nombor kecemasan", health: "Kecederaan atau sakit mengejut", lost: "Barang hilang", scams: "Penipuan & jualan",
        night: "Berada di kampus lewat malam", roads: "Keselamatan jalan raya & basikal" },
      services: { counselling: "Kaunseling", bus: "Bas kampus", food: "Makanan di kampus", health: "Hospital & insurans", library: "Perpustakaan & bilik belajar",
        disability: "Sokongan pelajar kurang upaya" },
    },
    quizIntro: "Mari cari kelab yang sesuai dengan kuiz minat 5 soalan yang ringkas: tekan jawapan di bawah, atau beritahu saya minat anda (cth. fotografi, badminton atau sukarelawan).",
    quizNext: "Terima kasih! Soalan seterusnya:", showNow: "Tunjukkan kelab saya sekarang",
  },
};

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const pick = (o, lang) => (o && (o[lang] || o.en)) || "";

// The guided state sent back by the browser, checked value by value. Returns null when it is not a valid state.
function clean(g) {
  if (!g || typeof g !== "object" || typeof g.flow !== "string" || !has(FLOWS, g.flow)) return null;
  const s = g.slots && typeof g.slots === "object" ? g.slots : {};
  const out = {};
  const num = (v, max) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);
  if (CAMPUS_VALUES.includes(s.campus)) out.campus = s.campus;
  if (["Single", "Double", "any"].includes(s.room)) out.room = s.room;
  if (s.budget === "any" || num(s.budget, 100000) !== undefined) out.budget = s.budget;
  if (s.distance === "any" || num(s.distance, 99) !== undefined) out.distance = s.distance;
  if (PLACES.includes(s.place)) out.place = s.place;
  if (CATEGORIES.includes(s.category)) out.category = s.category;
  if (FACULTIES.includes(s.faculty)) out.faculty = s.faculty;
  if (has(INTERESTS, s.interest)) out.interest = s.interest;
  const topics = TOPICS[g.flow];
  if (topics && typeof s.topic === "string" && has(topics, s.topic)) out.topic = s.topic;
  if (g.flow === "quiz") {
    out.answers = {};
    if (s.answers && typeof s.answers === "object") {
      for (const [q, code] of Object.entries(s.answers)) if (/^[1-9]$/.test(q) && /^[A-E]$/.test(code)) out.answers[q] = code;
    }
    if (s.quizDone === true) out.quizDone = true;
  }
  return { flow: g.flow, slots: out, lang: ["en", "zh", "ms"].includes(g.lang) ? g.lang : null };
}

// Should a typed question start a guided question? result: from studentlife.forChat. Returns a state or null.
const EVENT_WORDS = /event|recruit|carnival|活动|acara|program/i;
function start(result, message = "") {
  if (!result) return null;
  const { kind, data = {}, campus } = result;
  const slots = campus ? { campus } : {};
  if (kind === "sl_tour") return data.facility ? null : { flow: "tour", slots };
  // a facility or hostel named in the question ("How far is Meadow Park?") is answered as asked, without a question
  if ((kind === "sl_hostel" || kind === "sl_facility") && data.named?.length) return null;
  if (kind === "sl_hostel") {
    const f = data.filters || {};
    if (f.room) slots.room = f.room;
    if (Number.isFinite(f.maxRent)) slots.budget = f.maxRent;
    if (Number.isFinite(f.maxDistance)) slots.distance = f.maxDistance;
    const state = { flow: "hostel", slots };
    // everything already given: nothing to ask, unless no hostel matches (then: which choice to relax?)
    return nextStep(state) || data.total === 0 ? state : null;
  }
  if (kind === "sl_facility") {
    const f = data.filters || {};
    // "laboratories at Kampar": the labs of several faculties are shown; ask which faculty
    if (f.category === "Laboratory" && !f.q && Object.keys(data.faculties || {}).length > 1) return { flow: "facility", slots: { ...slots, category: "Laboratory" } };
    return f.category || f.q || (data.total ?? 0) < 4 ? null : { flow: "facility", slots };
  }
  if (kind === "sl_clubs") {
    // "upcoming events" or a club named in the question ("Is there a Toastmasters club?") is answered as asked
    if (EVENT_WORDS.test(message) || studentlife.namedFacilities(message, data.clubs || []).length) return null;
    return { flow: "clubs", slots };
  }
  if (kind === "sl_recommend") return data.tags?.length ? null : { flow: "quiz", slots: { ...slots, answers: {} } };
  if (FAQ_FLOW[kind]) {
    // a broad question ("international student support") or one the FAQ cannot answer clearly: ask for the topic first;
    // otherwise the answer comes with "other topics" to choose from
    return { flow: FAQ_FLOW[kind], slots, ask: data.confident === false || isBroad(message) };
  }
  return null;
}
const isBroad = text => String(text).replace(/[?？!！.。]/g, "").trim().split(/\s+/).length <= 3 &&
  /international|support|accommodation|housing|safety|services?|help|国际|住宿|安全|服务|帮助|antarabangsa|penginapan|keselamatan|perkhidmatan|bantuan/i.test(text) &&
  !/visa|pass|pickup|airport|buddy|emergency|police|counsel|bus|food|hospital|insurance|签证|接机|紧急|辅导|巴士|医院|保险|kecemasan|polis|kaunseling|bas|hospital|insurans/i.test(text);

// The first step of a flow that has not been answered yet, or null when all are
function nextStep(state) {
  return FLOWS[state.flow].steps.find(step => !has(state.slots, step)) || null;
}

// What studentlife.forChat should answer for a guided state (its "ov" argument)
async function overrides(state) {
  const s = state.slots;
  const campus = s.campus && s.campus !== "any" ? s.campus : null;
  const kind = FLOWS[state.flow].kind;
  switch (state.flow) {
    case "tour": return { kind, campus, category: s.place && s.place !== "campus" ? s.place : null };
    case "hostel": {
      const filters = { category: "Hostel" };
      if (s.room && s.room !== "any") filters.room = s.room;
      if (typeof s.budget === "number") filters.maxRent = s.budget;
      if (typeof s.distance === "number") filters.maxDistance = s.distance;
      return { kind, campus, filters };
    }
    case "facility": return { kind, campus, filters: s.category ? { category: s.category } : {}, faculty: s.faculty || null };
    case "clubs": return s.interest ? { kind: "sl_recommend", campus, tags: INTERESTS[s.interest] } : { kind, campus };
    case "quiz": return { kind, campus, tags: quizComplete(s, await studentlife.getQuiz()) ? await studentlife.profileFromQuiz(s.answers) : [] };
    default: return { kind, campus, faqIds: s.topic ? TOPICS[state.flow][s.topic] : null };
  }
}
const quizComplete = (s, quiz) => s.quizDone || quiz.every(q => s.answers?.[q.id]);

// The question to ask next, with its answer buttons: { question, step, total, options: [{ label, send, guided, skip }],
// primary, layout }, or null when the flow is finished. primary: the main question of this answer (shown with its step);
// otherwise a smaller "other topics" choice under an answer. Each button's state carries the language of the
// conversation, so the answer to a tapped button is in the same language as the question.
async function choiceFor(state, lang = "en") {
  const choice = await buildChoice(state, lang);
  if (choice) for (const o of choice.options) o.guided.lang = lang;
  return choice;
}

async function buildChoice(state, lang) {
  const T = TEXT[lang] || TEXT.en;
  const s = state.slots;
  const opt = (label, slots, extra = {}) => ({ label, send: label, guided: { flow: state.flow, slots }, ...extra });
  const to = (flow, slots, label, extra = {}) => ({ label, send: label, guided: { flow, slots }, ...extra }); // to another flow
  const keepCampus = s.campus ? { campus: s.campus } : {};

  if (state.flow === "quiz") {
    const quiz = await studentlife.getQuiz();
    if (quizComplete(s, quiz)) return null;
    const answered = quiz.filter(q => s.answers?.[q.id]).length;
    const q = quiz.find(x => !s.answers?.[x.id]);
    const options = q.options.map(o => opt(pick(o.label, lang), { ...s, answers: { ...s.answers, [q.id]: o.code } }));
    if (answered >= 2) options.push(opt(T.showNow, { ...s, quizDone: true }, { skip: true }));
    return { question: pick(q.text, lang), step: answered + 1, total: quiz.length, stepLabel: T.step(answered + 1, quiz.length), options, primary: true, layout: "list" };
  }

  // hostels: when the choices so far leave no hostel, ask which choice to relax instead of narrowing further
  if (state.flow === "hostel" && (await countFor(state, s)) === 0) {
    const relax = [["room", T.roomAny], ["budget", T.budgetAny], ["distance", T.distAny]]
      .filter(([slot]) => has(s, slot) && s[slot] !== "any")
      .map(([slot, label]) => opt(label, { ...s, [slot]: "any" }));
    const options = await withCounts(state, relax);
    return options.length ? { question: T.loosen, options, primary: true, layout: "chips" } : null;
  }

  const steps = FLOWS[state.flow].steps;
  const step = nextStep(state);
  // laboratories: when they belong to more than one faculty, ask which faculty (with the number of labs of each)
  if (!step && state.flow === "facility" && s.category === "Laboratory" && !s.faculty) {
    const campus = s.campus && s.campus !== "any" ? s.campus : null;
    const labs = await studentlife.filterFacilities({ category: "Laboratory", ...(campus ? { campus } : {}) });
    const counts = {};
    for (const f of labs) counts[studentlife.facultyOf(f)] = (counts[studentlife.facultyOf(f)] || 0) + 1;
    const options = FACULTIES.filter(k => counts[k]).map(k => ({ ...opt(T.facultyOpts[k], { ...s, faculty: k }), count: counts[k] }));
    return options.length > 1 ? { question: T.faculty, options, primary: true, layout: "list" } : null;
  }
  if (!step) {
    // a topic has been answered: offer the other topics of the same category (not a step any more)
    const topics = TOPICS[state.flow];
    if (!topics) return null;
    return { question: T.more[state.flow], options: topicOptions(state, T, s.topic), primary: false, layout: "chips" };
  }
  const done = steps.filter(x => has(s, x)).length;
  const base = { step: done + 1, total: steps.length, stepLabel: T.step(done + 1, steps.length), primary: true, layout: "chips" };
  const one = q => (steps.length > 1 ? { ...base, question: q } : { ...base, question: q, step: null, stepLabel: null }); // one-step questions have no "Step 1 of 1"

  switch (step) {
    case "campus":
      return { ...one(T.campus), options: CAMPUS_VALUES.map(c => opt(T.campusOpts[c], { ...s, campus: c }, c === "any" ? { skip: true } : {})) };
    case "place":
      return { ...one(T.place), options: PLACES.map(p => opt(T.placeOpts[p], { ...s, place: p })) };
    // hostel and facility buttons show how many records each choice leaves; a choice that leaves none is not offered.
    // When only "no preference" is left (e.g. no Sungai Long hostel lists room types), the step is skipped.
    case "room":
    case "budget":
    case "distance": {
      const options = await withCounts(state, step === "room"
        ? ["Single", "Double", "any"].map(r => opt(T.roomOpts[r], { ...s, room: r }, r === "any" ? { skip: true } : {}))
        : step === "budget"
          ? [...BUDGETS.map(n => opt(T.budgetOpt(n), { ...s, budget: n })), opt(T.budgetAny, { ...s, budget: "any" }, { skip: true })]
          : [...DISTANCES.map(n => opt(T.distOpt(n), { ...s, distance: n })), opt(T.distAny, { ...s, distance: "any" }, { skip: true })]);
      if (!options.some(o => !o.skip)) return buildChoice({ ...state, slots: { ...s, [step]: "any" } }, lang);
      return { ...one(T[step]), options };
    }
    case "category":
      return { ...one(T.category), options: await withCounts(state, CATEGORIES.map(c => (c === "Hostel"
        ? to("hostel", keepCampus, T.catOpts[c])                                     // hostels: the room, budget and distance questions
        : opt(T.catOpts[c], { ...s, category: c })))) };
    case "interest":
      return { ...one(T.interest), layout: "list", options: [
        ...Object.keys(INTERESTS).map(k => opt(T.interestOpts[k], { ...s, interest: k })),
        to("quiz", { ...keepCampus, answers: {} }, T.interestOpts.quiz, { skip: true }),
      ] };
    case "topic":
      // a clear FAQ answer was given (start() set ask: false): the topics are offered as "other topics", not as a step
      return state.ask === false
        ? { question: T.more[state.flow], options: topicOptions(state, T, null), primary: false, layout: "chips" }
        : { ...one(T.topic[state.flow]), layout: "list", options: topicOptions(state, T, null) };
    default:
      return null;
  }
}

// How many facilities or hostels the state of a button would show (the same filtered query as its answer)
async function countFor(state, slots) {
  const ov = await overrides({ ...state, slots });
  if (!ov.filters) return null;
  return (await studentlife.filterFacilities({ ...ov.filters, ...(ov.campus ? { campus: ov.campus } : {}) })).length;
}

// Add the number of matches to each button (count) and leave out the ones with none (a "skip" button always stays)
async function withCounts(state, options) {
  const out = [];
  for (const o of options) {
    const target = { flow: o.guided.flow, slots: o.guided.slots };
    const n = await countFor(target, target.slots);
    if (n === 0 && !o.skip) continue;
    out.push(n == null ? o : { ...o, count: n });
  }
  return out;
}

function topicOptions(state, T, current) {
  const keepCampus = state.slots.campus ? { campus: state.slots.campus } : {};
  return Object.keys(TOPICS[state.flow]).filter(k => k !== current).map(k => {
    const label = T.topics[state.flow][k];
    // "Hostels near campus" opens the hostel questions
    if (TOPICS[state.flow][k] === null) return { label, send: label, guided: { flow: "hostel", slots: keepCampus } };
    return { label, send: label, guided: { flow: state.flow, slots: { ...keepCampus, topic: k } } };
  });
}

// The text shown instead of an answer while the interest quiz is being answered (no AI needed for a quiz question)
async function promptText(state, lang = "en") {
  if (state.flow !== "quiz") return null;
  const T = TEXT[lang] || TEXT.en;
  if (quizComplete(state.slots, await studentlife.getQuiz())) return null;
  return Object.keys(state.slots.answers || {}).length ? T.quizNext : T.quizIntro;
}

// A note for the AI, so it does not ask the same question again in its own words
function contextNote(choice) {
  if (!choice?.primary) return "";
  return `<guided_question>\nUnder your answer the chat window asks the student: "${choice.question}" with these buttons: ` +
    `${choice.options.map(o => o.label).join("; ")}. Do not ask this question yourself and do not list these options; ` +
    `answer briefly with what is known so far, and you may say they can pick an option below.\n</guided_question>`;
}

module.exports = { clean, start, overrides, choiceFor, promptText, contextNote, FLOWS, INTERESTS, TOPICS, TEXT };
