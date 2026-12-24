# Batching articles with Qwen 3.8 27B

21 December 2026 · [All experiments](README.md)

**The most promising use is finding what changed across several reports.** Qwen connected English and Dutch coverage that the reader had split across four threads. Comparing reports also exposed useful details that a single headline missed, such as Dutch lobbying and the implications for servicing chipmaking equipment.

| Task                                                       | Result                                                                                                              | Main limitation                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [Classify 16 previews](#classification-stability)          | One batch took 44% less time than 16 separate calls. Four batches of four came within a second of the single batch. | Reversing the full batch changed 5 of 48 labels.                    |
| [Read 12 article bodies](#full-text-retrieval)             | Both approaches answered 12/12 questions correctly. The batch took 87 seconds versus 121 seconds individually.      | 11/12 batch quotes were verbatim, compared with 12/12 individually. |
| [Match 14 updates to seven known stories](#event-matching) | 14/14 agreed with the expected event in the original order and 13/14 in reverse.                                    | The reversed batch conflated two Nvidia stories.                    |

## Proposed use in the reader

Keep the first pass fast. Index incoming stories with embeddings, classify previews with a [small decision model](decision-models.md) and make them available immediately. Then offer a background pass for related stories.

1. Gather new reports, likely matches from existing threads and facts already seen at the reader’s checkpoint. Start testing with 20–40 previews or 6–12 full texts per request. These are proposed ranges. The runs below used 16 classification previews, 21 event previews and 12 bodies.
2. Ask Qwen to identify repeated coverage, new facts, conflicting accounts and differences in emphasis. Return story IDs and supporting sentence IDs for each proposed update. Copy quotations from the source text.
3. Validate references and check each article fingerprint before caching results. Preserve manual edits. Keep uncertain matches reversible and retry missing or invalid items separately.
4. Use the resulting changes to rank reports by what they add and build a cited briefing since the last visit. Test whether the same pass can improve tags, entities and geography without slowing interactive requests.

The experiments below tested classification, evidence retrieval and matching. They did not test a live update pipeline. A next trial should replay chronological refreshes, measure false merges and missed developments, and record [model residency](on-demand-inference.md) and chat latency.

## Setup

The installed model advertised a 262,144-token context. The reader typically requested 12,288 tokens. The experiment requested 32,768 and the largest measured prompt used 15,279. The results only cover the tested lengths.

Ollama 0.40.25 ran `qwen3.8:27b` (NVFP4) on an Apple M4 Max with 48 GiB. After one warm-up, the tests used `think: false`, temperature 0, seed 12 and a 2,500-token output limit. Each request used a JSON schema keyed by story ID. Story IDs below identify rows in the local library snapshot and will differ in other installations. The tests bypassed the reader’s normal request limits and did not store any classifications in it.

## Measurements

Times in seconds. Wall time includes waiting for other work. Prompt and generation times come from Ollama. Some calls shared the machine with other inference requests, especially during the event and full-text comparisons. The article sets are hand-picked and each configuration was run once.

| Task                        | Calls | Input tokens | Cached | Output tokens | Prompt s | Generation s | Wall s |
| --------------------------- | ----- | ------------ | ------ | ------------- | -------- | ------------ | ------ |
| Classify individually       | 16    | 2796         | 1309   | 394           | 7.39     | 6.32         | 14.03  |
| Classify in fours           | 4     | 1596         | 373    | 393           | 4.91     | 3.67         | 8.83   |
| Classify all 16             | 1     | 1296         | 92     | 394           | 4.66     | 3.22         | 7.89   |
| Classify all 16 reversed    | 1     | 1296         | 93     | 395           | 4.85     | 3.36         | 8.22   |
| Match 14 against 7          | 1     | 1819         | 0      | 595           | 8.88     | 8.44         | 46.08  |
| Match 14 reversed           | 1     | 1818         | 0      | 614           | 10.17    | 10.37        | 49.78  |
| 12 article bodies together  | 1     | 15279        | 1      | 685           | 65.93    | 15.96        | 87.25  |
| Article bodies individually | 12    | 16577        | 578    | 791           | 96.92    | 23.92        | 121.03 |

## Event matching

The seven reference previews stand in for stories already seen. Each candidate gets a reference ID or zero for a separate event. The expected matches were assigned manually before running the test. The prompt explicitly counted reports about a component of the same legislative package as one event. References and candidates used the title and up to 400 characters of the feed summary or excerpt. Input order was reversed for candidates only. The test used a hand-picked reference set without a chronological split. Each candidate was compared independently with the references.

- 3809 Congress passes package aimed at tightening AI chip exports
- 3730 Nvidia’s Jensen Huang Tells Employees ‘I Let You Down’
- 3818 Vereinte Nationen: UN-Sicherheitsrat einigt sich auf Interimslösung
- 3817 Archeologen ontdekken mozaïek in Griekenland op plek waar Aristoteles les gaf
- 2666 Mohamed Mounir, star Egyptian singer, dies at 72
- 510 Frankie Valli, Four Seasons frontman, dies at 92
- 3808 SpaceX launches Starship to orbit in latest test

| ID   | Incoming headline                                                                  | Expected | Forward | Reverse |
| ---- | ---------------------------------------------------------------------------------- | -------- | ------- | ------- |
| 3870 | US Congress passes AI chip export control legislation in wake of Nvidia scandal    | 3809     | 3809    | 3809    |
| 3727 | Huang tells Nvidia staff, ‘I let you down’ due to ‘my personal failings’           | 3730     | 3730    | 3730    |
| 3862 | UN-Generalsekretär: UN-Sicherheitsrat nominiert vorläufige Generalsekretärin       | 3818     | 3818    | 3818    |
| 3884 | Elon Musk and SpaceX donate shares worth billions to ‘Trump accounts’ for children | 0        | 0       | 0       |
| 3875 | Congress clears AI chip export bill, sending it to Trump’s desk                    | 3809     | 3809    | 3809    |
| 3880 | Archeologen ontdekken mozaïek in Griekenland op plek waar Aristoteles lesgaf       | 3817     | 3817    | 3817    |
| 3784 | 'Koning' van de Egyptische muziek Mohamed Mounir (72) overleden                    | 2666     | 2666    | 2666    |
| 3881 | Congress Passes New Export Restrictions on A.I. Chips                              | 3809     | 3809    | 3809    |
| 3720 | Loophole lets Chinese firms access AI chips on U.S. soil                           | 0        | 0       | 3730    |
| 2638 | The Four Seasons-zanger Frankie Valli (92) overleden                               | 510      | 510     | 510     |
| 3879 | Amerikaanse Huis stemt in met omstreden MATCH Act, gevolgen voor ASML groot        | 3809     | 3809    | 3809    |
| 3714 | Nvidia and SpaceXSI Join the Frontier Model Forum                                  | 0        | 0       | 0       |
| 3872 | Four Seasons frontman Frankie Valli's cause of death revealed                      | 510      | 510     | 510     |
| 3882 | Na Senaat stemt ook Huis van Afgevaardigden voor Amerikaanse anti-ASML-wet         | 3809     | 3809    | 3809    |

Stories 3809, 3870, 3875, 3881, 3879 and 3882 occupied four existing threads in the library. Qwen associated them in both orders. In reverse it also associated 3720 (data center access) with 3730 (an employee letter). In both orders it completed an unfinished Dutch sentence about the Ministry of Culture in 3784. The full article supports the statement, but the preview alone does not.

## What changed in the chip export coverage?

The reference story (3809) already mentioned a bipartisan package passing both chambers. The test asked what each new preview added to that one reference. Several reports repeat the vote, so a reader-facing digest should consolidate repeated updates. Here is Qwen’s raw first-pass output for the five linked reports.

| ID   | Proposed update                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------ |
| 3870 | Lawmakers expressed increasing concern about maintaining the US edge over China in the chip technology battle.     |
| 3875 | The House approved the package on Monday, sending it to President Trump’s desk for signature.                      |
| 3881 | The House passed the legislation overwhelmingly, highlighting growing alarm over China’s access to advanced chips. |
| 3879 | The MATCH Act forces allies like the Netherlands to restrict chip machine exports and maintenance to China.        |
| 3882 | The House voted for the MATCH Act after the Senate; Dutch minister Sjoerdsma lobbied unsuccessfully against it.    |

## Full-text retrieval

For each article Qwen was asked for a one-sentence English summary of at most 22 words, an answer to a specific question and a short verbatim quote in the original language. The quote check tests literal substring presence in the correct body. It does not check whether the quote proves the answer. For instance, the batch quote for 3718 mentioned Tumblr without establishing that the author had forgotten about the blog.

| ID   | Question                                                                       | Batch answer                                              | Exact quote | Individual answer                                          | Exact quote |
| ---- | ------------------------------------------------------------------------------ | --------------------------------------------------------- | ----------- | ---------------------------------------------------------- | ----------- |
| 3808 | What caused the launch delay?                                                  | A leak in the launch pad's propellant distribution system | yes         | A leak in the launch pad's propellant distribution system. | yes         |
| 3824 | Which studio is producing The One Piece?                                       | WIT Studio                                                | yes         | WIT Studio                                                 | yes         |
| 3818 | How many trial votes were held?                                                | Eleven                                                    | yes         | Eleven                                                     | yes         |
| 3812 | Which analyst firm estimated RAM share of the bill of materials?               | Omdia                                                     | yes         | Omdia                                                      | yes         |
| 3784 | Which decade did his singing career begin?                                     | The 1970s                                                 | no          | 1970s                                                      | yes         |
| 3799 | Which state attorney general sued after survivors did?                         | Oklahoma                                                  | yes         | Oklahoma                                                   | yes         |
| 3751 | What estimated dollar cut per month is discussed?                              | $521                                                      | yes         | $521                                                       | yes         |
| 3727 | Which new chip was mentioned in the memo?                                      | Vera Rubin                                                | yes         | Vera Rubin                                                 | yes         |
| 3726 | How often did babies previously need the antibody injection during the season? | Monthly                                                   | yes         | Monthly                                                    | yes         |
| 3721 | How far away is Greenland from Iceland?                                        | About 300 kilometers                                      | yes         | About 300 kilometers                                       | yes         |
| 3720 | Which US company rented computing power to ByteDance?                          | Oracle                                                    | yes         | Oracle                                                     | yes         |
| 3718 | Which old blogging platform did the writer forget about?                       | Tumblr                                                    | yes         | Tumblr                                                     | yes         |

## Checks on generated text

- The Dutch quote from 3784 turned into a mix of German and Dutch in the batch. The answer about the 1970s was correct.
- The batch summary for 3812 broadened a statistic on the cost of RAM in budget smartphones to smartphones in general.
- The story about the SpaceX test (3808) distinguished the 16th test overall from the second orbital flight. Both generated versions blurred that distinction.

Only the factual answers and literal quotes were scored. Summary quality was spot-checked. The full-text sample used available article bodies. In the library snapshot, 2,399 of 3,902 stories had at most 400 characters even when taking the longer of the body and excerpt. A longer context window cannot supply missing coverage.

## Classification stability

Each input contained a headline and up to 400 characters of preview. The three labels are topic, genre and scope. Of 48 labels, 43 agreed between individual calls and the full batch. Reversing the batch changed one topic, one genre and three scope labels. This measures agreement, without a gold standard for these judgments. The classification prompts used the reader’s label names with abbreviated instructions. The reader’s separate decision model was outside this comparison.

| ID   | Individual                  | Fours                        | All                         | Reversed                     |
| ---- | --------------------------- | ---------------------------- | --------------------------- | ---------------------------- |
| 3902 | technology / report / other | technology / service / other | technology / report / other | technology / service / other |
| 3882 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3872 | other / report / other      | culture / report / other     | culture / report / other    | culture / report / world     |
| 3861 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3863 | conflict / report / world   | conflict / report / world    | safety / report / world     | safety / report / world      |
| 3869 | conflict / report / world   | conflict / report / world    | conflict / report / world   | safety / report / world      |
| 3862 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3849 | culture / opinion / other   | culture / opinion / other    | culture / opinion / other   | culture / opinion / other    |
| 3865 | sports / report / local     | sports / report / local      | sports / report / other     | sports / report / world      |
| 3880 | culture / report / world    | culture / report / world     | culture / report / world    | culture / report / world     |
| 3881 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3874 | technology / report / other | technology / report / other  | technology / report / other | technology / report / other  |
| 3883 | other / report / local      | sports / report / local      | safety / report / local     | safety / report / local      |
| 3884 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3879 | politics / report / world   | politics / report / world    | politics / report / world   | politics / report / world    |
| 3808 | technology / report / world | science / report / world     | technology / report / other | technology / report / world  |
