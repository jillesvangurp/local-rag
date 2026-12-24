# AI experiments

These experiments explored how to divide the reader’s work between local models. The strongest reason to give Qwen several articles at once was to identify what a new report adds to an ongoing story. Simple classification and multilingual retrieval already worked well with much smaller models.

| Experiment                                                       | Key result on 21 December 2026                                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Batching articles with Qwen 3.8 27B](qwen-batching.md)          | Connected six reports across four existing threads. Reversing the input introduced a false match.       |
| [Multilingual headline search](multilingual-search.md)           | Qwen3 Embedding found 12 of 12 English equivalents. MiniLM found 10.                                    |
| [Small models for background classification](decision-models.md) | D1 was fastest. D3.1 Nano achieved the highest precision on assigned topic tags.                        |
| [Distinguishing reporting from opinion](opinion-detection.md)    | Six choices caught 22 of 26 opinions, up from 14, with more false positives among features and reviews. |
| [Loading Qwen on demand](on-demand-inference.md)                 | Unloading Qwen left about 3 GB of models resident. The first request after unloading took 8.7 seconds.  |

These are snapshots from local Ollama runs. The tests used different prompts, workloads and scoring rules. Compare timings within each experiment. Only the multilingual search fixture ships with the repository. The other notes record historical samples from a changing library, without the database or full article bodies.
