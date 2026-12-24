# Small models for background classification

21 December 2026 · [All experiments](README.md)

The reader needs to classify recent headlines while feed fetching, search and interactive reading continue. These tests used Ollama’s decision endpoint to choose among predefined answers from a title and short preview.

## D1 Omni 600M baseline

All 769 logged requests in a 13-minute window returned HTTP 200. Median latency was 45 ms, the 95th percentile was 64 ms and the slowest request took 6.55 seconds. A separate benchmark processed about 18 stories per second. Ollama reported 2.1 GB for the loaded model.

On a small multilingual sample labelled before scoring, D1 got 29 of 32 assigned genres and 28 of 36 assigned broad topics right. It abstained on eight of 40 genre decisions. That gives 91% accuracy on assigned genres and 29 correct decisions across all 40 stories. With publisher labels hidden, it found only three of eight opinions.

Examples exposed gaps in the available choices. D1 classified a Dutch police seizure of illegal fireworks as politics and a carnival accident as sports.

## Changing the topic choices

On 104 stories, adding choices for crime and courts, accidents and public safety, weather and natural disasters, and games and puzzles improved D1’s topic precision.

| Topic choices | Correct / assigned | Median time per story |
| ------------- | -----------------: | --------------------: |
| Original      |        60/77 (78%) |                 50 ms |
| Expanded      |        70/80 (88%) |                 54 ms |

D1 still found only four of ten opinion pieces in this sample. That motivated a [separate genre prompt experiment](opinion-detection.md).

## Comparing models

The follow-up comparison used the expanded topic choices on 114 stories. Precision counts correct tags among those assigned. A model can score well on this measure while leaving some stories untagged.

| Model        | Topic precision | Median time per story |
| ------------ | --------------: | --------------------: |
| D1 Omni 600M |             88% |                 54 ms |
| Tev1 0.8B    |             85% |                137 ms |
| D3.1 Nano 2B |             92% |                206 ms |

D3.1 Nano got 81 of 88 assigned tags right and used about 2.6 GB. Its higher precision justified the extra latency for scheduled classification. D1 remained attractive for machines with less capacity. The reader adopted D3.1 Nano with the expanded categories.

These timings cover individual decision requests. The [Qwen batching experiment](qwen-batching.md) used a generative model with different instructions and JSON output. Its speedup is relative to individual Qwen requests.

## What learned rules skipped on 24 December 2026

The local D3.1 Nano v3 decision log contained 5,648 classifications with recorded question counts. Rules skipped 582 of 38,199 questions (1.5%) across 490 requests. Every request still ran. All seven active rules predicted that a tracked topic was absent. The counts measure work omitted within batches. They give no estimate of elapsed time saved.

Replaying rule selection on the same 448 candidates showed why exclusions dominated. Of those candidates, 390 predicted a missing tag. Taking the first 24 by support gave the reviewer 24 exclusions from five subscriptions. Taking one candidate per subscription per round and preferring other predictions within each round gave it four exclusions and 20 other candidates from 24 subscriptions. This measures the mix presented for review. Promotion still depends on future observations, and model agreement alone cannot establish accuracy.
