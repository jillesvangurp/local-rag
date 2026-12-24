# Multilingual headline search

21 December 2026 · [All experiments](README.md)

Could a Dutch or German headline find coverage of the same event in English? This matters when publishers describe one event in different languages and share few keywords.

## Method and results

The [comparison script](../scripts/compare-encoders.ts) embeds 18 headlines in one request per model. The six subjects cover student rail fares, flooding, electric cars, demonstrations, planetary science and interest rates. Each of the 12 Dutch and German headlines queries the six English candidates. The highest cosine similarity wins.

| Model                  | Correct first choice | Lowest matching cosine | Highest unrelated cosine |  Elapsed |
| ---------------------- | -------------------: | ---------------------: | -----------------------: | -------: |
| `all-minilm`           |                10/12 |                 −0.026 |                    0.265 |   385 ms |
| `qwen3-embedding:0.6b` |                12/12 |                  0.607 |                    0.464 | 1,044 ms |

Qwen separated all 12 matching pairs from all 60 unrelated pairs on this fixture. The extra time was reasonable for indexing in the background because the reader can reuse vectors for search, recommendations and grouping.

These are close translations on distinct subjects. Similar stories about the same company are harder to separate. The [Qwen event test](qwen-batching.md#event-matching) illustrates this with two Nvidia stories. A threshold chosen on the translation fixture alone could merge unrelated events.

## Repeat the comparison

With Ollama running, both models installed and the project dependencies available, run the following from the repository root.

```sh
npm run compare:models
```

The script prints `correct`, `total`, `minHit`, `maxMiss` and `elapsed` for each model. Elapsed time covers the whole request and comparison, including any loading. It is a single measurement per model.
