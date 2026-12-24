# Distinguishing reporting from opinion

21 December 2026 · [All experiments](README.md)

A report quoting a politician’s argument and a column advocating that argument can use almost identical words. Could more specific choices help the classifier tell them apart while keeping three categories in the reader?

## Prompt design

D3.1 Nano 2B was tested with variants ranging from three to eleven choices. The strongest candidates asked **Which best describes this article?** and mapped the answer back to News, Opinion or Article.

| Six-way choice | Distinction                                                             | Reader category |
| -------------- | ----------------------------------------------------------------------- | --------------- |
| Report         | Recent event, discovery or announcement, including statements by others | News            |
| Opinion        | The writer argues a case, criticizes or calls for change                | Opinion         |
| Background     | Explainer, analysis, interview, profile or human-interest story         | Article         |
| Service        | Advice, recommendations, reviews or instructions                        | Article         |
| Gossip         | Rumors or speculation about private lives                               | Article         |
| Humor          | Comedy, parody or satire                                                | Article         |

On the first 90 examples, five choices gave 80 correct classifications and six choices gave 79. Six choices caught one more opinion. The two prompts were close enough to justify a separate check.

## Held-out results

The validation set contained 47 additional library stories and 60 articles from The Guardian’s feeds. It included 26 opinion pieces, 41 factual reports and 40 other articles. Scoring used the highest-ranked choice before any confidence cutoff.

| Metric                           | Original | Five choices | Six choices |
| -------------------------------- | -------: | -----------: | ----------: |
| Overall accuracy                 |      79% |          83% |         84% |
| Opinions detected                |    14/26 |        20/26 |       22/26 |
| Factual reports labelled opinion |     0/41 |         0/41 |        0/41 |
| Other articles labelled opinion  |     1/40 |         3/40 |        5/40 |

Six choices recovered eight more opinions than the original prompt at the cost of four additional false positives among other articles. Reviews and personal features remained difficult. The sample contained too little gossip and satire to judge those labels reliably.

The reader adopted six choices internally and kept three broad categories in the interface. Explicit publisher labels and manual corrections take precedence. Future comparisons should report both kinds of false positive alongside opinion recall.
