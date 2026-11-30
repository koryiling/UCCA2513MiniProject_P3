# Assignment 2 report → code map (Campus Facilities & Student Life module)

This file links each part of the Assignment 2 report (Wong Zi Le, 2405771, UniGlow) to the code that carries it out.
Line numbers were checked on 26 November 2026. If code moves, search for the function name.

**Legend:** ✅ done as designed · ➕ done, with more than the report asked for · ⚠️ done differently from the report · ❌ not done yet

---

## 1. Problems and innovations (report §1.2–1.3, Table 2)

| Report item | Status | Where in the code |
|---|---|---|
| **Problem 1:** multi-attribute questions → **Innovation 2:** facility and hostel filtering | ✅ | [`parseFilters`](../server/studentlife.js#L125) reads type, room, rent and distance from the message; [`buildFacilityQuery`](../server/studentlife.js#L174) builds the SQL with bound parameters; [`filterFacilities`](../server/studentlife.js#L270) runs it |
| **Problem 2:** data goes out of date → **Admin data management** | ✅ | [server/admin.js](../server/admin.js): `updateFacility / updateEvent / updateFAQ` at [lines 215–217](../server/admin.js#L215), page `site/admin.html` |
| **Problem 3:** campus life and visuals barely covered → **Innovations 1, 3, 4** | ✅ | Tours and photos, clubs and events, FAQs (see §2 below) |
| **Problem 4:** no personalisation → **Innovation 5:** Jaccard recommendation | ✅ | [`recommend`](../server/studentlife.js#L378) |

## 2. Components (report §2.1 block diagram, §2.2 A–F)

### A. Chatbot widget and intent routing

| Report design | Status | Code |
|---|---|---|
| Persistent ChatbotWidget on every page, `sendMessage(msg)` | ✅ | [site/js/script.js](../site/js/script.js#L147) `renderChat()`; `askServer()` at [L136](../site/js/script.js#L136) sends `message, lang, history, page` |
| `SessionState {sessionID, currentPage, activeModule}` | ⚠️ | No session id. The widget keeps the conversation in the tab's `sessionStorage` (`uaa_chat` in `renderChat`), so it continues on every page until the tab is closed, and sends the page name; the server works out the module from the message and the history |
| Results "converted to conversational cards" (§2.1), photos in the chat (Objective 1) | ✅ | [`chatExtras`](../server/studentlife.js) returns `cards` (photo galleries with credits and the tour button, facility/hostel cards, event and club cards, recommendation cards with % match and reason), drawn by `chatCardHtml` / `chatGallery` in [script.js](../site/js/script.js). Same cards whether the AI or the rules wrote the text |
| Guided questions with answer buttons | ➕ | [server/guided.js](../server/guided.js): a broad question is narrowed step by step. Tour: campus → place. Hostels: room type → budget → distance (each button shows how many hostels it leaves; choices that leave none are hidden; 0 results → "which choice can you relax?"). Facilities: type. Clubs: interest area → Jaccard recommendations. International / accommodation / safety / services: topic → its FAQs. Recommendation: the 5-question interest quiz inside the chat. The state travels with each button and is checked value by value (`clean`); EN/ZH/MS |
| Follow-up questions | ➕ | `suggestions` (next questions per question type, EN/ZH/MS) and `clarify` (“Which campus?” buttons when no campus is named) |
| Answer feedback | ➕ | 👍/👎 with a reason under each answer → `POST /api/chat/feedback` → `chat_logs.feedback`, `feedback_reason`; admin page tab “Chat feedback” lists the 👎 questions to add to the training data |
| Page context starts the module and shows quick-reply chips | ✅ | Chips come from `chat.q.<page>` ([L210](../site/js/script.js#L210)), so the Student Life page shows student-life questions |
| `handleUserQuery(text)`: tokenise, classify intent, find entities | ⚠️ | Two stages instead of Dialogflow/Rasa: keyword matcher [chatbot.js](../server/chatbot.js#L22) `findIntent`, then, when no specific keyword matches, the naive Bayes classifier [server/intent-classifier.js](../server/intent-classifier.js) trained on **322 labelled questions** (`database/sl-intent-utterances.json`) plus the module's FAQ text (73.9% cross-validated). If an AI provider is set in `.env`, an LLM writes the answer from the facts the module supplies. Entities: `parseFilters`, `parseCampus`, `extractTags`, `namedFacilities` |
| `routeIntent(intent, entities)`, O(1) lookup | ✅ | [`forChat`](../server/studentlife.js#L426) branches on the intent code; [chatbot.js L97](../server/chatbot.js#L97) calls it |
| Slot-filling for follow-up filters (Conclusion, issue 2) | ✅ | [`mergeFilters`](../server/studentlife.js#L162): "single room" then "below RM500" keeps both filters |

### B. Virtual Tour & Media Handler (Innovation 1)

| Report design | Status | Code |
|---|---|---|
| LEFT JOIN CampusFacility–VirtualTour; tour is 0..1 per facility | ✅ | `sl_tours.facility_id UNIQUE`; [`attachDetails`](../server/studentlife.js#L243) uses the facility's own tour, otherwise the general tour |
| Fallback to the general Kampar panoramic tour | ➕ | `is_general = 1` tour **per campus** (TOUR-01 Kampar, TOUR-02 Sungai Long) |
| Photos sorted by photoID, captioned carousel | ✅ | `sl_photos` (`ORDER BY sort_order, photo_id`); carousel `slCarousel` ([studentlife-tools.js L105](../site/js/studentlife-tools.js#L105)); 360° viewer `slMountPanoramas` ([L89](../site/js/studentlife-tools.js#L89)) |
| VirtualTour **composes** 1..* Photo (class diagram) | ⚠️ | Photos belong to a **facility**, or to a **campus** (`facility_id` NULL, `campus` set) for the tour section's gallery `slGallery`; each photo can carry a `credit` (author and licence) |
| Thumbnails and lazy loading (Conclusion, issue 3) | ⚠️ | The 360° viewer library loads only when needed; there is no thumbnail compression yet |

### C. Facilities & Hostel Handler (Innovation 2)

| Report design | Status | Code |
|---|---|---|
| CampusFacility base class; Library, Laboratory and SportsComplex subclasses | ⚠️ | One table `sl_facilities` with a `category` column and columns per subtype (single-table inheritance), see the comment above `CREATE TABLE sl_facilities` |
| Hostels as CampusFacility with category 'Hostel', room type and rent | ⚠️ | Room types and monthly rent are in a child table `sl_hostel_rooms` (one row per room type). Hostels from the DSA listing keep the rent as written ("RM185 - RM380/pax") in `rent_note`, because the listing gives no room type or period |
| WHERE clause with bound parameters (SQL injection safe) | ✅ | [`buildFacilityQuery`](../server/studentlife.js#L174); test "facility SQL uses bound parameters only" |
| Sorted list shown as cards | ✅ | Hostels cheapest first in `filterFacilities`; cards `slFacilityCard` ([L163](../site/js/studentlife-tools.js#L163)) |

### D. Clubs, Events & International Support Handler (Innovation 3)

| Report design | Status | Code |
|---|---|---|
| StudentClub {clubId, name, interestTags, description} | ✅ | `sl_clubs`; [`getClubs`](../server/studentlife.js#L288) |
| `getUpcomingEvents()`: date ≥ today, soonest first | ✅ | [`getUpcomingEvents`](../server/studentlife.js#L295) (`event_date >= CURDATE() ORDER BY event_date`); past events in `getPastEvents` |
| International guides (EMGS, airport pickup, Buddy) | ✅ | `sl_faqs` category 'International Support' (FAQ-303, 308–310, 321, 338–344); page section `slRenderIntl` |

### E. Recommendation engine (Innovation 5)

| Report design | Status | Code |
|---|---|---|
| InterestProfile from InterestQuiz (≥ 5 questions), `captureFromQuiz` | ✅ | [`profileFromQuiz`](../server/studentlife.js#L363); 5 questions, 23 options, 26 tags in `sl_quiz_*` |
| `extractFromChat(text)` with a controlled vocabulary | ✅ | [`extractTags`](../server/studentlife.js#L102) + `sl_interest_synonyms` (the synonym map from Conclusion issue 1), English, Chinese and Malay |
| Recommendable interface `getTags()` | ⚠️ | Plain objects `{id, tags, popularity}` for clubs and events (JavaScript has no interfaces) |
| J(U,I) = \|U∩I\| / \|U∪I\|, hash sets, O(\|U\|+\|I\|) | ✅ | [`jaccard`](../server/studentlife.js#L32) |
| τ = 0.20, top-N = 5 | ✅ | `TAU`, `TOP_N` at [L14–15](../server/studentlife.js#L14) |
| Bounded min-heap, O(M log N); ties by popularity, then id | ✅ | [`BoundedMinHeap`](../server/studentlife.js#L49), [`rankByJaccard`](../server/studentlife.js#L85), `isBetter` |
| Recommendation {rank, score, reason}, `getExplanation()` | ✅ | `toRec` in `recommend` (rank, score, shared tags); text "Recommended because you share interests in: …" in [`ruleReply`](../server/studentlife.js#L582) |
| Fill up with popular clubs; cold-start fallback `getPopularClubs` | ⚠️ | `getPopularClubs` / `exploreOrder` in `studentlife.js`: by popularity when administrators set it; while every club has 0, **one club from each group in turn**. Course-Based societies are not matched against interests |
| Worked example (Table 7) | ✅ | Test "Jaccard similarity reproduces the report's Table 7" |

### F. Accommodation & Safety FAQ Handler (Innovation 4) and the database

| Report design | Status | Code |
|---|---|---|
| `searchFAQ(query)`: lowercase, remove stopwords, MySQL FULLTEXT natural language | ✅ | [`searchFAQ`](../server/studentlife.js#L328), [`cleanQuery`](../server/studentlife.js#L198); `FULLTEXT KEY ft_faq` |
| Limited to Accommodation / Campus Safety | ➕ | Also International Support and Student Services (counselling, insurance, bus, food, disability…) |
| Confidence cutoff → offer human contact | ✅ | `FAQ_CUTOFF = 0.1` ([L16](../server/studentlife.js#L16)); `confident: false` → answer points to UTAR contacts |
| Chinese / Malay search | ➕ | Falls back to [`overlapScore`](../server/studentlife.js#L210) over all three languages when FULLTEXT finds nothing |
| Updates in ACID transactions by authorised admins | ✅ | [`saveRecord`](../server/admin.js#L181) (`beginTransaction`), scrypt passwords, 8-hour sessions, lockout after 5 failed logins |

## 3. UML diagrams (report §2.3)

| Diagram element | Code |
|---|---|
| Use case "Submit Enquiry via AI Chatbox Widget" + 5 `<<extend>>` | Chat widget + intents `sl_tour`, `sl_facility`/`sl_hostel`, `sl_clubs`, `sl_intl`, `sl_faq_accommodation`/`sl_faq_safety` |
| "Gets Interest-Based Recommendation" `<<include>>` capture + rank | `sl_recommend` → `extractTags` / `profileFromQuiz` → `recommend` |
| Admin "Manage Campus Data" → Update Facility / Club & Event / FAQ | `admin.html` + [server/admin.js](../server/admin.js) (also tours, photos, hostel rooms) |
| Class diagram: 18 classes + 1 interface | Mostly MySQL tables (`sl_*`) plus functions in `studentlife.js`; only `BoundedMinHeap` is a JavaScript class |
| Activity diagram: "User Role?" split, merge node, "Score ≥ Threshold?", "Another Enquiry?" loop | Admin login is a separate page; `forChat` branches; `score >= tau` in `rankByJaccard`; the chat loop in `renderChat` |

## 4. Data (report §3, Table 3) — counts in `database/studentlife.sql`

| Dataset | Planned (Table 3) | Now | Gap |
|---|---|---|---|
| Kampar facilities & hostels | 30–35 (1 library, 10–12 labs, 7–8 sports, 12–14 hostels) | **49** (2 library, 23 labs: 12 FICT + 11 FEGT, 10 sports incl. the Sports Complex courts and the TAR UMT pool, 14 hostel records) | ✅ More than planned |
| Sungai Long facilities & hostels | (not planned) | **59** (1 library, 36 LKC FES labs/studios, 2 sports, 20 hostel records: the 19 properties of the DSA Sungai Long list + the listing) | ➕ Lab equipment is not published on the LKC FES page |
| Virtual tours / photos | 12–15 tours, 50–60 photos | 2 general tours; **6 campus photos** (4 Kampar, 2 Sungai Long, Wikimedia Commons, credited) in the tour section's gallery; 7 facility photo captions still without files | Take and add the team's own facility photos (`site/images/life/`) |
| Clubs | 19 (report) | **71 Kampar** (the full DSA list) + 2 Sungai Long | The report's "19 clubs in four groups" is out of date: the DSA list now has 71 clubs in six groups. **Update Table 3.** |
| Events | 15–20 per year | 8 Kampar + 2 Sungai Long, all past | The DSA had published no upcoming events on 26 Nov 2026 |
| FAQs | 65–80 | **65** | ✅ |
| Quiz | 5–8 questions, 25–30 tags | 5 questions, 27 tags (`public-speaking` added) | ✅ |
| Intent training utterances | 280–320 | **322** (author-written; add real ones from `chat_logs`) | ✅ |

## 5. Evaluation plan (report §4, Table 8)

| Planned evaluation | In code? |
|---|---|
| Unit tests of the algorithms (Jaccard, ranking, heap, filters, SQL safety, FAQ cleaning, admin checks, classifier) | ✅ `test/studentlife.test.js`, 36 tests (`npm test`, no database needed) |
| 100-query functional test suite with ≥ 90 % factual accuracy | ✅ `eval/chat-cases.json` + `npm run eval`: **99/100** |
| Precision@3 ≥ 80 %, fallback trigger rate | ✅ measured: **77.8%** (15 profiles, labels by the author; replace with UAT judgements) |
| Latency < 1,500 ms | ✅ measured: mean **11 ms** |
| Intent accuracy | ✅ 5-fold cross-validation: **73.9%** |
| Task-time comparison with the static UTAR website; UAT (SUS + TAM, N = 35–40) | ❌ Done with users, not in code |

Results: [eval/results.md](../eval/results.md). Notes for the report: [report-revision-notes.md](report-revision-notes.md).

## 6. Things to fix in the report before Assignment 3

1. Table 3 and §3.1: the DSA Kampar list has **71 clubs in six groups** (Course-Based, General Interest, Performing and Creative, Voluntary, Recreation/Sports/Games, Self-Defence), not 19 in four.
2. §2.2A: say that intent detection is a keyword matcher with an optional LLM, not a trained Dialogflow/Rasa classifier, or build one.
3. §2.2C / class diagram: hostels use a `sl_hostel_rooms` child table; DSA-listed hostels keep a per-person rent note.
4. Class diagram: Photo belongs to CampusFacility, not VirtualTour.
5. Scope: the module also covers Sungai Long and three languages.
6. Table 4: the Reading Corner seat count **is now published** (96 + 173 = 269 seats); the DSA listing gives hostel distances (1.6–4 km).
