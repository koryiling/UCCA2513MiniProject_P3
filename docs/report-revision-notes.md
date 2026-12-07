# Notes for updating the report (Assignment 3)

These are facts and figures, not finished text. The marksheet asks for your own sentence construction, so write the
report paragraphs yourself from these notes. Every number here comes from `eval/results.md` (run `npm run eval` again
after any change, and quote the new figures).

---

## 1. Corrections to the Assignment 2 design

| Report section | What it says now | What the system does (write this instead) |
|---|---|---|
| §3.1 Table 3, clubs | 19 clubs in four groups | DSA Kampar list (checked 26 Nov 2026): **71 clubs in six groups**: Course-Based 22, General Interest 26, Performing & Creative 7, Voluntary 3, Recreation/Sports/Games 6, Self-Defence 7. All 71 are in the database. |
| §2.2A intent classifier | Dialogflow/Rasa trained on 280–320 utterances | Two stages: (1) keyword matcher over MySQL keywords; (2) when no specific keyword matches, a **multinomial naive Bayes classifier** written for this module (`server/intent-classifier.js`), trained on **322 labelled questions** (9 module intents + "other", English/Malay/Chinese) plus the module's FAQ questions and keywords. Used only if ≥ 60% confident. |
| §2.2C hostels | hostel attributes on CampusFacility | Room types and monthly rent in a child table `sl_hostel_rooms`; DSA-listed hostels keep the rent exactly as published ("RM185 - RM380/pax", period and room type not stated) in `rent_note`, with its lowest figure in `rent_pax_min` for the rent filter. |
| §2.3.2 class diagram | VirtualTour composes Photo | Photo belongs to **CampusFacility** (so a facility without its own tour still has photos). |
| §2.2E fallback | "popular clubs" | Popularity is 0 for every club (no data yet), so the fallback takes **one club from each group in turn**; once administrators enter popularity, the most popular come first. **Course-Based societies are not used for interest matching** (they belong to a programme, and their generic tags crowded out interest clubs). |
| Scope | Kampar only | Kampar **and Sungai Long**, in English, Chinese and Malay. |
| Table 4 | Reading Corner seats "not published"; hostel distance "not stated" | Reading Corner 1 and 2 now published: **96 + 173 = 269 seats**. The DSA listing gives distances: **1.6–4.0 km**. |
| Quiz | 26 tags | **27 tags**: `public-speaking` added (Q3-A became "Leadership, public speaking and organising events"), because "I like public speaking" could not reach the Drama and Public Speaking Society. |

## 2. Data now in the database (compare with Table 3)

| Dataset | Planned | Now |
|---|---|---|
| Kampar facilities & hostels | 30–35 | **49** (2 libraries, **23 labs** (12 FICT, 11 FEGT), 10 sports, 14 hostel records) |
| Sungai Long facilities & hostels | – | **59** (1 library, 36 LKC FES labs and studios, 2 sports, 20 hostel records) |
| Tours / photos | 12–15 tours, 50–60 photos | 2 general tours; 7 photo captions, **0 image files** |
| Clubs | 19 | 71 Kampar + 2 Sungai Long |
| Events | 15–20 | 8 Kampar + 2 Sungai Long (no upcoming events published on 26 Nov 2026) |
| FAQs | 65–80 | **65** (Accommodation, Campus Safety, International Support, Student Services) |
| Labelled questions for intent detection | 280–320 | **322** |

## 3. Evaluation results (report §4, Table 8)

Run on 26 Nov 2026, rule-based answers (no AI model configured), local server.

| Measure | Target | Result | Met? |
|---|---|---|---|
| Functional accuracy, 100 questions | ≥ 90% | **99%** (99/100) | Yes |
| – Innovation 1 Tours & photos | | 20/20 | |
| – Innovation 2 Facilities & hostels | | 20/20 | |
| – Innovation 3 Clubs, events, international | | 20/20 | |
| – Innovation 4 FAQs | | 20/20 | |
| – Innovation 5 Recommendation | | 19/20 | |
| Mean response time | < 1,500 ms | **14 ms** (95th percentile 29 ms, slowest 90 ms) | Yes |
| Precision@3 (15 profiles) | ≥ 80% | **77.8%** | No (close) |
| Intent classifier, 5-fold cross-validation | (not set) | **73.9%** over 10 classes (re-run after the labs were added; earlier 74.5%) | — |
| Tour links load | all | both tour pages returned HTTP 200 on 26 Nov 2026 (checked by hand; the evaluation script's own check failed only because of the test machine's network) and neither blocks being shown inside the page | Yes |
| Report reference [14] | `about.utar.edu.my/utar-kampar-virtual-tour/` | now **404**; the working link is `about.utar.edu.my/virtual-tour/utar-kampar-campus/` | Fix in the report |
| Photos load | all | 0 image files yet | No |

Points worth discussing (critical thought for the 5/5 band):

- **Iterative testing found and fixed real faults.** The first run scored 90/100. The failures exposed: the general
  "international" intent capturing DISS questions; "how long" sending eVAL questions to "application result";
  a reply saying "6 hostels match" when 9 did; the police FAQ ranked above the DSS hotline; "martial arts" also counting
  as "arts". After the fixes: 99/100. The one test-case expectation changed (F05) is documented in `eval/chat-cases.json`.
- **The remaining failure (R19) is the limitation your Conclusion predicted.** "I like photography and film" gives
  U = {photography, film}; the Film Club has 5 tags, so J = 1/6 = 0.17 < τ = 0.20 and it is dropped.
- **A fix was tried and rejected on evidence.** Widening typed interests with tags that co-occur in ≥ 2 quiz options
  fixed R19 but lowered Precision@3 from 75.6% to 66.7% (offline comparison of 6 variants) and broke two other cases,
  so plain Jaccard was kept. Future work: a weighted similarity (e.g. overlap coefficient for very short profiles) or
  τ tuned on UAT data.
- **Precision@3 labels were set by the author.** For the final report, ask UAT participants which suggested clubs are
  relevant to them and recompute (`eval/precision-profiles.json`).
- **Hyperparameters** of the classifier (smoothing α = 0.2, knowledge weight 0.5) were chosen by cross-validation, so
  73.9% is slightly optimistic; more real student questions (from `chat_logs`) would give a fairer figure.
- **Response time** is far below the 1.5 s target because answers come from indexed MySQL queries, not an LLM;
  with an AI model configured, latency will be dominated by the AI provider. Re-measure if you enable one.

## 4. Still to do (only you can)

1. **Photos:** take 10–20 campus photos, save in `site/images/life/`, set `image_url` on the admin page.
2. **Check the labs:** the 12 FICT labs came from https://fict.utar.edu.my/Lab-Facilities.php and each lab's page; the pages
   give no purpose or PC processor/memory, and a few page addresses use older lab names (e.g. the Alibaba Cloud lab N008A
   has a "Microsoft-Software-Engineering" address). Compare one or two with the live pages before you submit.
3. **AI key (optional):** add a free Gemini or Groq key to `server/.env` (see `.env.example`), then re-run `npm run eval`
   and report both rule-based and AI results.
4. **UAT:** 35–40 participants, SUS + TAM questionnaire, and their relevance judgements for Precision@3.
