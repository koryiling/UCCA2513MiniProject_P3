# UTAR Admission Assistant (UCCA2513 Mini Project)

A website and AI chatbot (with a rule-based backup) that helps students find UTAR admission information.

- **Frontend:** HTML, CSS, JavaScript (`site/`)
- **Backend:** Node.js with Express (`server/`)
- **Database:** MySQL 8 (`database/`)
- **AI:** any OpenAI-compatible AI API (e.g. Google Gemini, Groq or Ollama), with a rule-based backup
- **Languages:** English, Chinese, Malay

## First-time setup

1. **Install** [Node.js](https://nodejs.org/) and MySQL 8 (MySQL Installer: MySQL Server + Workbench).
2. **Create the database and app user.** In MySQL Workbench, log in as `root` and run (choose your own password):
   ```sql
   CREATE DATABASE IF NOT EXISTS utar_admission CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'utar_app'@'localhost' IDENTIFIED BY 'your_password';
   GRANT ALL PRIVILEGES ON utar_admission.* TO 'utar_app'@'localhost';
   ```
3. **Create your settings file.** Copy `server/.env.example` to `server/.env` and set `DB_PASSWORD` to the password above.
   To use the Student Life admin page, also set `ADMIN_USERNAME` and `ADMIN_PASSWORD`.
   `server/.env` is not uploaded to GitHub, so never put your password in `.env.example`.
4. **Install packages:** `npm install`
5. **Create the tables and load the chatbot data:** `npm run db:setup`
6. **Start the website:** `npm start`, then open <http://localhost:3000>

## Commands

| Command | What it does |
|---|---|
| `npm start` | Runs the website and API at http://localhost:3000 (chatbot works) |
| `npm run db:setup` | Creates the tables and reloads the chatbot data (safe to run again) |
| `npm run dev` | Frontend preview with Vite; chat requests go to the backend, so run `npm start` too |
| `npm test` | Runs all automated tests (fees and scholarships, student life, then eligibility) |
| `npm run test:finance` | Tests for the fees and scholarship logic (no database needed) |
| `npm run test:eligibility` | Checks 30 test students against their expected eligibility results (needs MySQL) |
| `npm run eval` | Evaluates the Student Life module against the running website (`npm start` first): 100 chatbot questions, Precision@3, intent classifier, tour links. Writes `eval/results.md` |

## Project structure

```
site/        Website pages, CSS, JavaScript, images
  js/i18n.js   All Chinese and Malay translations
server/      Node.js backend (server.js, db.js, chatbot.js, ai.js, setup-db.js, ai-instructions.md)
knowledge/   UTAR information files the AI reads
database/    schema.sql (tables), seed.sql (chatbot), programmes.sql (entry requirements), application.sql (checklist items, journey steps, intake dates),
             finance.sql (programme fees, scholarship tiers, other scholarships),
             studentlife.sql (facilities, hostels, tours, photos, clubs, events, FAQs, interest quiz, admin accounts, chatbot intents 101-109)
test/        Automated tests (npm test)
```

## Admission tools

Three pages, open to everyone (linked from the Admission page):

| Page | Tool |
|---|---|
| `explainer.html` | Admission Requirement Explainer: a programme's minimum entry requirements in simple points |
| `eligibility.html` | Smart Eligibility Checker: indicative result for one programme from the student's grades or CGPA |
| `pathway.html` | Alternative Pathway Recommendation: every programme the student may enter, plus the Foundation route |

- **Data:** `database/programmes.sql` (tables `requirement_groups`, `programmes`, `entry_requirements`), taken from UTAR's official
  Minimum Entry Requirements documents: the 76 Bachelor's degrees offered on this website (Foundation in Science / Arts are kept
  only as the route for SPM / O-Level students). After editing, run `npm run db:setup`.
- **Logic:** `server/eligibility.js` (grade scales, questions and rule codes such as `math_credit_mec`), API `GET /api/admission-data`,
  `POST /api/eligibility`, `POST /api/pathways`.
- **Page code and text:** `site/js/admission-tools.js` and `site/js/i18n-tools.js` (English, Chinese, Malay).
- Results are guidance only; nothing the student enters is saved on the server.

## Fees and scholarships in the chatbot (Tuition Fees & Scholarship Information module)

Scholarship checks and cost estimates are answered by the **chatbot**, e.g.:
"I got 2As in STPM, how much is Software Engineering?" -> 50% Top Achievers waiver, RM28,450 in total (RM9,483 per year).
The student can give the details one at a time ("How much is Computer Science?" ... "I got 3As in STPM" ... "I'm international"),
and the chatbot asks for anything missing (qualification, number of As or CGPA, programme, Malaysian or international).

- **Logic:** `server/finance.js`: Message Parser (programme, qualification, result, student type, in English, Chinese or Malay),
  Scholarship Matcher (UTAR Scholarship for Top Achievers tier and what is missing for the next one) and Cost Estimator
  (total, per year, per trimester, 6% SST for international students, comparison of two programmes).
  `chatbot.js` calls `finance.forChat()` with the conversation; the figures go to the AI, which must use those exact numbers.
  If no AI answers, the rule-based reply shows the same figures in English, Chinese or Malay.
- **Data:** `database/finance.sql` (tables `programme_fees`, `scholarship_tiers`, `scholarships`). Fees come from each programme's page on
  https://study.utar.edu.my and the tiers from the DSFA page, all checked 16 November 2026. `programme_fees` is linked to `programmes`
  by the programme name, so both modules use the same 76 programmes. Fees change every intake: update the numbers and the
  `last_checked` dates, then run `npm run db:setup`.
- **Pages:** `fees.html` (fee table of all 76 programmes) and `scholarship.html` (Top Achievers tiers, other scholarships and aid)
  are reference pages with example questions that open the chatbot. They use `GET /api/finance-data`, `site/js/finance-tools.js`
  and `site/js/i18n-finance.js`.
- **Tests:** `test/finance.test.js`, 31 tests including multi-message conversations (`npm test`, no database needed).
- Every figure shows its official source and last checked date. All amounts are estimates; nothing the student enters is saved.

## Campus Facilities & Student Life (Module 4)

`student-life.html` covers **UTAR Kampar and Sungai Long campuses** in English, Chinese and Malay. A campus choice at the top of the page filters every section,
and the chatbot understands "Sungai Long" / "Kampar" (and keeps the campus from earlier messages). Everything on the page and in the chatbot comes from MySQL.

| Section | What it does | Code |
|---|---|---|
| Virtual tour & photos | General 360Â° tour link; a facility without its own tour falls back to it; captioned photo carousel (a placeholder shows until `image_url` is filled in) | `sl_tours`, `sl_photos` |
| Facilities & hostels | Filter by type, room type, monthly rent, distance and name. Every value is a bound SQL parameter (`buildFacilityQuery`); hostels are listed cheapest first | `sl_facilities`, `sl_hostel_rooms` |
| Clubs & events | Upcoming events (date >= today, soonest first), clubs, recent past events | `sl_clubs`, `sl_events` |
| International support | DISS visa, EMGS, airport pickup and Buddy Programme FAQs | `sl_faqs` |
| Accommodation & safety FAQ | Keyword search: stopwords removed, MySQL FULLTEXT, then a three-language word match. A weak match offers UTAR contact details instead of guessing | `sl_faqs` |
| Find my club | Interest quiz (5 questions) or chat text -> interest tags -> **Jaccard similarity**, threshold 0.20, top 5 with a bounded min-heap, explanation for each result, popular-clubs fallback | `sl_quiz_*`, `sl_interest_synonyms` |

- **Logic:** `server/studentlife.js`. API: `GET /api/studentlife-data`, `GET /api/studentlife/facilities`, `GET /api/studentlife/faq`,
  `POST /api/studentlife/recommend`. The chatbot calls `studentlife.forChat()` with the message and the earlier messages, so a follow-up
  such as "below RM500" after "single room hostel" keeps both filters. The facts go to the AI; the rule-based reply (`ruleReply`) shows the same data.
- **Data:** `database/studentlife.sql` (tables, data, chatbot intents 101-109). Every record names its official UTAR source (`source_url`) and the date it was
  checked (`last_checked`); nothing is invented. Kampar facilities, hostels, tour, clubs CLB-101..103, events EVT-201/202 and the first FAQs come from the
  Assignment 2 report; the Sungai Long records (library, gymnasium, sports arrangements, DSA accommodation listing, DSS hotline, counselling, clubs and events)
  and the extra Kampar clubs and services FAQs were added from UTAR's own pages and news. Where UTAR does not publish a detail (hostel distance, library seat
  counts) it stays empty and the site says "not published".
  **Kampar (updated 26 Nov 2026):** all 71 clubs of the DSA Kampar Clubs & Societies List, the 11 hostels of the DSA Accommodation Listing
  (with their distance to campus; the rent is kept as listed "per pax" in `rent_note`, so these hostels match distance filters but not
  monthly-rent or room-type filters), the Main Library hours and Reading Corner seats, the gym rates, 2025-2026 DSA events, and FAQs on
  DSS contacts, lost items, first aid, scams, counselling, buses, bike share, food, disability support, sports teams, KTM forms and
  international arrival (eVAL, visa, KLIA meeting point, medical screening, work, Student Pass renewal).
  The 12 FICT laboratories (Block N) come from the FICT Lab Facilities page and each lab's page.
  **Not complete yet:** laboratories of other faculties, the Sungai Long club list, photos, and upcoming events (none were published
  on 26 Nov 2026). Add them on the admin page, with their source.
  Photos are not added yet: put image files in `site/images/life/` and set `image_url` (admin page or SQL), e.g. `images/life/library.jpg`.
  **360Â° photos:** tick "360Â° panorama" on a photo (admin page, or `is_360 = 1`) and its `image_url` is shown in an interactive viewer (Pannellum, loaded from cdnjs
  only when needed) where the student drags to look around. The image must be an equirectangular panorama (a 2:1 picture, e.g. 6000x3000). Make one with a phone
  (Google Street View app / "Photo Sphere") or a 360Â° camera, export the JPG, and save it as `site/images/life/<name>-360.jpg`. The official tours (Kampar: https://about.utar.edu.my/virtual-tour/utar-kampar-campus/, Sungai Long: https://about.utar.edu.my/virtual-tour/utar-sungai-long-campus/)
  can also be shown inside the page ("Show the tour on this page"); if UTAR's site does not allow framing, the "open in new tab" link beside it still works.
- **Intent classifier:** `server/intent-classifier.js` (naive Bayes) is trained at start-up on `database/sl-intent-utterances.json`
  (322 labelled questions) and the module's FAQ text. The chatbot asks it only when no specific keyword matches. Add real student
  questions to the JSON file to improve it.
- **Evaluation:** `eval/chat-cases.json` (100 questions with the facts each answer must show), `eval/precision-profiles.json`,
  `eval/run-eval.js` (`npm run eval`). Latest results: `eval/results.md`. Report notes: `docs/report-revision-notes.md`.
- **Page code and text:** `site/js/studentlife-tools.js`, `site/js/i18n-studentlife.js`.
- **Tests:** `test/studentlife.test.js` (no database needed): the report's Jaccard example, ranking, interest extraction, filters, SQL parameters, answers, admin checks.
- Running `npm run db:setup` again drops and rebuilds the `sl_*` tables from `studentlife.sql` (this is also how the schema is upgraded), so changes made in the
  admin page are replaced. Copy them into the SQL file first. Administrator accounts are kept.

### Administrator page (`admin.html`)

Campus administrators add, edit and delete facilities, hostel rooms, tours, photos, clubs, events and FAQs; changes show on the site and in the chatbot at once.
This login is **separate from student accounts** (tables `admins`, `admin_sessions`, cookie `uaa_admin`, `server/admin.js`).

1. In `server/.env` set `ADMIN_USERNAME` and `ADMIN_PASSWORD` (at least 8 characters).
2. Run `npm run db:setup` (creates the account, or changes its password), then open <http://localhost:3000/admin.html>.

Passwords are salted scrypt hashes, sessions last 8 hours, 5 wrong passwords lock that address for 15 minutes, and every change runs in a MySQL transaction.
The page is not linked from the website menu.

## Accounts and application tools

Students sign up and log in on `login.html` (one page with a sliding sign-in / sign-up panel; `signup.html` redirects to it).
Only the Application section needs an account.

- **Accounts:** `server/auth.js`, API `/api/auth/signup`, `/login`, `/logout`, `/me`. Passwords are stored as salted scrypt hashes;
  the login session is a random token in an HttpOnly cookie, and only its SHA-256 hash is stored (table `sessions`).
  "Remember me" keeps the student logged in for 30 days, otherwise until the browser is closed (at most 1 day).
- **Tools** (login required, `server/application.js`, API under `/api/app/...`):

| Page | Tool | Saved in |
|---|---|---|
| `checklist.html` | Personalized Document Checklist, from UTAR's Application Checklist | `user_profiles`, `checklist_progress` |
| `tracker.html` | Application Journey Tracker, 8 steps from exploring to orientation | `journey_progress` |
| `dates.html` | Application Date & Reminder: intakes, countdowns, own reminders, calendar (.ics) download | `user_reminders` |

- `application.html` shows a "My progress" summary (`GET /api/app/dashboard`).
- Checklist items, journey steps and intake dates are in `database/application.sql`; their text is in `site/js/i18n-app.js`.
- The tools are the student's own records and are not connected to UTAR's official application system.

## How the chatbot works

The chatbot is an **AI chatbot with a rule-based backup**.

1. The browser sends the question, the current language and the last few messages to `POST /api/chat`.
2. **AI answer (if configured):** the backend sends the question to an AI model together with
   - `server/ai-instructions.md`: the assistant's role and rules (tone, topics, "never guess facts"), and
   - every `.md` / `.txt` file in `knowledge/`: the UTAR information the AI is allowed to use.
   - the text of the website page the student is on, plus pages related to the question
     (e.g. `fees.html` for fee questions). Pages already covered by `knowledge/` are not sent again
     (see `INTENT_PAGES` and `NO_INFO_PAGES` in `server/ai.js`), because free AI plans limit how much text can be sent per minute.
3. **Backup:** if no AI is set up, or the AI fails, the backend answers from the keywords and answers in MySQL
   (`chat_keywords`, `chat_responses`). If several question types match, the one with the highest `priority` wins.
4. Every question is saved in `chat_logs`, with `source` = `ai` or `rules`.

### Set up the AI (free options)

Fill in `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` in `server/.env`, then restart with `npm start`.
Any provider with an OpenAI-compatible API works, so you can switch provider by editing `.env` only.
`server/.env.example` has ready-made settings for Google Gemini, Groq and Ollama.
Check http://localhost:3000/api/health to see which AI model is active.

### Customize the chatbot

- **Change how it behaves:** edit `server/ai-instructions.md` (takes effect on the next question, no restart needed).
- **Teach it new information:** add or edit files in `knowledge/`, e.g. `knowledge/fees.md`. Only put in facts from official UTAR sources.
- **Change the backup answers:** edit `database/seed.sql`, then run `npm run db:setup`.

Questions the rule-based backup could not match are saved with `intent_code = 'fallback'`:

```sql
SELECT user_message, lang, source, created_at FROM chat_logs WHERE intent_code = 'fallback' ORDER BY created_at DESC;
```

## Automatic eligibility test

`npm run test:eligibility` (also part of `npm test`) runs the 30 test students in `test/eligibility-cases.json` through the Smart Eligibility Checker
and compares each result with the expected answer, which was worked out by hand from UTAR's official
Minimum Entry Requirements. MySQL must be running (the website does not need to be).

- The console shows PASS / FAIL for each student and the total, e.g. `30 / 30 passed (100.0%)`.
- A results table for the report is saved to `test/results/eligibility-test-results.md` and `.csv` (not uploaded to GitHub).
- To add a test student, copy one entry in `eligibility-cases.json` and change the input and the expected result.
