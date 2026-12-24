import { classifyHeadlines, classificationCandidates, type Archive } from '../server/decisions.ts'
import { decisionModel } from '../server/models.ts'

if (!decisionModel) throw Error('Select a local decision model before retagging.')
const cache: Archive = new Map()
let total = 0
while (classificationCandidates(1, true).length) {
  const count = await classifyHeadlines(128, cache)
  if (!count) throw Error('Stories changed during classification. Rerun to resume.')
  total += count
  console.log('Retagged', total)
}
console.log('Archive up to date.')
