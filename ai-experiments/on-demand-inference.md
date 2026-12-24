# Loading Qwen on demand

21 December 2026 · [All experiments](README.md)

What does it cost to keep a 27B reading model available while the reader processes feeds?

## Why this was tested

After a model change, the old scheduler queued 223 summaries and 823 classifications that a previous model had already processed, plus 140 pending quality assessments. A slow inference cycle could delay the next scheduled refresh. This made a model switch expensive even before the reader asked for new analysis.

## Residency and first response

The experiment moved classification to D1, kept the search encoder available and requested Qwen only for interactive work. Ollama reported the following approximate sizes in that configuration.

| Task                       | Model                | Loaded size |
| -------------------------- | -------------------- | ----------: |
| Classification and tagging | D1 Omni 600M         |      2.1 GB |
| Search and recommendations | Qwen3 Embedding 0.6B |      971 MB |
| Chat, TL;DR and research   | Qwen 3.8 27B         |       20 GB |

With Qwen unloaded, the first request returned in **8.7 seconds**, including model loading. After one idle minute Qwen unloaded again while classification continued. The two remaining models occupied roughly 3 GB. These figures describe model residency for this run. Context size and other workloads affect memory use. The [later classifier comparison](decision-models.md) measured D3.1 Nano at 2.6 GB in place of D1.

## Implication for batching

Publisher previews and cached results let the reader stay useful while the large model is idle. A scheduled [batch of related articles](qwen-batching.md) could share one model load. Running a new job on every refresh could instead keep Qwen resident most of the day. A useful follow-up would measure time resident and interactive response time alongside articles processed per minute.
