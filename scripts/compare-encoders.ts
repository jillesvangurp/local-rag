import { cosineSimilarity } from '@tryformation/querylight-ts'
const subjects = [
  [
    'Berlin approves new low cost train passes for students',
    'Berlijn keurt nieuwe goedkope treinkaartjes voor studenten goed',
    'Berlin genehmigt günstige Bahntickets für Studierende',
  ],
  [
    'Severe floods force thousands to flee the river valley',
    'Duizenden ontvluchten de riviervallei na zware overstromingen',
    'Schwere Überschwemmungen vertreiben Tausende aus dem Flusstal',
  ],
  [
    'Electric car sales surge as battery prices fall',
    'Verkoop elektrische auto’s stijgt door dalende accuprijzen',
    'Absatz von Elektroautos steigt bei sinkenden Batteriepreisen',
  ],
  [
    'Court overturns ban on public demonstrations',
    'Rechter vernietigt verbod op openbare demonstraties',
    'Gericht hebt Verbot öffentlicher Demonstrationen auf',
  ],
  [
    'Scientists find signs of water on distant planet',
    'Onderzoekers vinden sporen van water op verre planeet',
    'Forschende entdecken Hinweise auf Wasser auf fernem Planeten',
  ],
  [
    'Central bank leaves interest rates unchanged',
    'Centrale bank laat rente ongewijzigd',
    'Zentralbank lässt Zinsen unverändert',
  ],
]
for (const model of ['all-minilm', 'qwen3-embedding:0.6b']) {
  const started = Date.now()
  const r = await fetch('http://127.0.0.1:11434/api/embed', {
    method: 'POST',
    body: JSON.stringify({ model, input: subjects.flat() }),
  })
  if (!r.ok) throw Error(await r.text())
  const { embeddings: v } = (await r.json()) as { embeddings: number[][] }
  const hits: number[] = [],
    misses: number[] = []
  let correct = 0
  for (let i = 0; i < v.length; i++) {
    if (i % 3 === 0) continue
    let best = -1,
      idx = -1
    for (let j = 0; j < v.length; j += 3) {
      const c = cosineSimilarity(v[i], v[j])
      if (c > best) {
        best = c
        idx = j
      }
      ;(j === i - (i % 3) ? hits : misses).push(c)
    }
    if (idx === i - (i % 3)) correct++
  }
  console.log({
    model,
    correct,
    total: hits.length,
    minHit: Math.min(...hits),
    maxMiss: Math.max(...misses),
    elapsed: Date.now() - started,
  })
}
