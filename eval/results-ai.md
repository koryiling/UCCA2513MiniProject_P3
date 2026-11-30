# Evaluation results: Campus Facilities & Student Life module

Run on 2026-11-26 12:37 against http://localhost:3000 (answer source: ai, rules).

| Answered by | Questions | Correct | Accuracy |
|---|---|---|---|
| openai/gpt-oss-120b | 26 | 23 | 88.5% |
| gemini-flash-lite-latest | 72 | 68 | 94.4% |
| rules (AI unavailable) | 2 | 2 | 100.0% |

## 1. Functional accuracy (100 questions, report §4.1)

| Innovation | Questions | Correct | Accuracy |
|---|---|---|---|
| 1. Virtual tour & photos | 20 | 18 | 90.0% |
| 2. Facilities & hostels | 20 | 18 | 90.0% |
| 3. Clubs, events & international | 20 | 18 | 90.0% |
| 4. Accommodation, safety & services FAQ | 20 | 20 | 100.0% |
| 5. Club recommendation | 20 | 19 | 95.0% |
| **Overall** | **100** | **93** | **93.0%** |

Target: ≥ 90% (Objective 2). An answer is correct when it shows every expected fact from the official UTAR sources.

**Response time:** mean 3133 ms, 95th percentile 6538 ms, slowest 8609 ms (target: mean < 1,500 ms).

### Questions answered wrongly

| Id | Question | Intent used | Missing |
|---|---|---|---|
| T08 | photos of the hostel rooms | sl_tour | Furnished room|Single room |
| T15 | Does the Cisco lab have its own virtual tour? | sl_tour | no tour of its own |
| F05 | below RM300 | sl_hostel | 9 hostel(s) match |
| F19 | what about double rooms? | sl_hostel | No facility matches |
| C02 | upcoming events on campus | sl_clubs | No upcoming events have been announced yet |
| C08 | How do I get a student visa? | sl_intl | EMGS |
| R19 | I like photography and film, which club suits me? | sl_recommend | Film Club |

## 2. Club recommendations: Precision@3 (report Table 8, Objective 3)

| Profile | Student text | Tags found | Top 3 | Relevant in top 3 |
|---|---|---|---|---|
| P01 | I like photography, film and media | photography, media, film | CLB-101 Photography Society<br>CLB-102 Film Club<br>CLB-103 Sports Club (fallback) | 2/3 |
| P02 | I love badminton and sports tournaments | sports, tournament, badminton | CLB-103 Sports Club<br>CLB-144 Dodgeball Club<br>CLB-104 Wushu Club | 2/3 |
| P03 | I enjoy martial arts and self defence | martial-arts, self-defence | CLB-149 Aikido Club<br>CLB-150 Hapkido Club<br>CLB-151 Muay Thai Club | 3/3 |
| P04 | I like music, singing and performing on stage | music, performing | CLB-138 Music Club<br>CLB-148 24 Festive Drum Club<br>CLB-136 Dance Club | 3/3 |
| P05 | I like volunteering and community service | volunteer, service, community | CLB-142 First Aid Society<br>CLB-141 Community Service Society<br>CLB-110 Agensi Kaunselling dan Pengurusan Kredit (AKPK) Club | 2/3 |
| P06 | I like board games, chess and strategy | games, strategy | CLB-125 MathsFun Society<br>CLB-143 Board Games Club<br>CLB-120 E-Sports and Games Development Club | 3/3 |
| P07 | I like esports and online games | games, esports | CLB-120 E-Sports and Games Development Club<br>CLB-125 MathsFun Society<br>CLB-143 Board Games Club | 2/3 |
| P08 | I like cooking, food and different cultures | food, culture | CLB-126 Mindful Peace Tea Society<br>CLB-133 World History Club<br>CLB-107 International Friendship Society | 2/3 |
| P09 | I like hiking, travelling and the outdoors | outdoor | CLB-128 Nature and Pet Lovers Society<br>CLB-134 Sustainable Development Society<br>CLB-145 Traveler's Den | 3/3 |
| P10 | I like dancing and fitness | performing, fitness | CLB-136 Dance Club<br>CLB-130 Yoga Society<br>CLB-122 Indian Cultural and Language Society | 2/3 |
| P11 | I like drama, acting and films | drama, film | CLB-102 Film Club<br>CLB-137 Drama and Public Speaking Society<br>CLB-101 Photography Society (fallback) | 3/3 |
| P12 | I want to make international friends and learn new cultures | social, international, culture | CLB-107 International Friendship Society<br>CLB-124 Japanese Culture Club<br>CLB-129 UTAR China Student Association | 3/3 |
| P13 | I like yoga and keeping fit | fitness | CLB-130 Yoga Society<br>CLB-144 Dodgeball Club<br>CLB-146 Frisbee Club | 2/3 |
| P14 | I like art, drawing and crafts | arts | CLB-132 Makers Club<br>CLB-135 Arts and Crafts Society<br>CLB-117 Chinese Language Society | 2/3 |
| P15 | I like public speaking and leadership | public-speaking, leadership | CLB-113 Blockchain Club<br>CLB-115 Career Development Club<br>CLB-121 Finance and Investment Society | 1/3 |

**Mean Precision@3: 77.8%** (target ≥ 80%). Fallback used in 2 of 15 profiles; cold start in 0.

The relevant clubs for each profile were labelled by the module author; replace them with UAT participants' choices for the final report.

## 3. Intent classifier (report §2.2A)

5-fold cross-validation on 322 labelled questions (10 intents incl. "other"), naive Bayes trained on the other folds plus the module's FAQ text and keywords.

**Accuracy: 72.4%**

| Intent | Questions | Precision | Recall | F1 |
|---|---|---|---|---|
| sl_tour | 32 | 70.3% | 81.3% | 75.4% |
| sl_facility | 32 | 73.9% | 53.1% | 61.8% |
| sl_hostel | 33 | 78.6% | 66.7% | 72.1% |
| sl_clubs | 31 | 66.7% | 64.5% | 65.6% |
| sl_intl | 32 | 75.7% | 87.5% | 81.2% |
| sl_faq_accommodation | 30 | 61.5% | 80.0% | 69.6% |
| sl_faq_safety | 31 | 80.8% | 67.7% | 73.7% |
| sl_faq_services | 31 | 68.4% | 83.9% | 75.4% |
| sl_recommend | 30 | 79.4% | 90.0% | 84.4% |
| other | 40 | 73.3% | 55.0% | 62.9% |

The chatbot uses the classifier only when no keyword matches, and only when it is at least 60% confident.

## 4. Virtual tour links and photos (Objective 1)

| Campus | Tour | HTTP status | Loads |
|---|---|---|---|
| Kampar | https://about.utar.edu.my/virtual-tour/utar-kampar-campus/ | unreachable (TypeError) | not checked: the site could not be reached from this network; open the link in a browser |
| Sungai Long | https://about.utar.edu.my/virtual-tour/utar-sungai-long-campus/ | unreachable (TypeError) | not checked: the site could not be reached from this network; open the link in a browser |

Photos: 7 captioned photo records, 0 with an image file, 0 loading.
