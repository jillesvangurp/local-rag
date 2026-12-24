import { z } from 'zod'
import { one, run } from './db.ts'

const modelName = z.string().trim().min(1).max(255)
const selection = z.strictObject({
  chatModel: modelName,
  model: modelName,
  encoder: modelName,
  decisionModel: z.union([z.literal(''), modelName]),
})
const readingModel = process.env.READER_MODEL || process.env.QWEN_MODEL || 'qwen3:4b'
const defaults = {
  decisionModel: process.env.DECISION_MODEL ?? 'd3.1-nano:2b',
  chatModel: process.env.CHAT_MODEL || readingModel,
  model: readingModel,
  encoder: process.env.EMBED_MODEL || 'qwen3-embedding:0.6b',
}
const saved = one<{ value: string }>("select value from preferences where key='models'")
export let { chatModel, model, encoder, decisionModel } = saved
  ? selection.parse({ ...defaults, ...JSON.parse(saved.value) })
  : defaults

const ollama = 'http://127.0.0.1:11434/'
export async function local(path: string, data?: object, ms = 90000) {
  const res = await fetch(ollama + (path === 'systemone' ? 'v1/' : 'api/') + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(ms),
  })
  if (!res.ok) throw Error((await res.text()).slice(0, 200))
  return res.json()
}

export async function installed() {
  const { models } = await local('tags', undefined, 2500)
  return (
    models as { name: string; size: number; remote_host?: string; remote_model?: string }[]
  ).filter((m) => !m.remote_host && !m.remote_model && !/[:-]cloud$/i.test(m.name))
}

export async function modelSettings(input?: unknown) {
  const models = await installed()
  const available = await Promise.all(
    models.map(async ({ name, size }) => {
      const details = await local('show', { model: name }, 5000).catch(() => null)
      if (!details || details.remote_host || details.remote_model) return null
      const capabilities: string[] = details.capabilities || []
      return {
        name,
        size,
        completion: capabilities.includes('completion'),
        embedding: capabilities.includes('embedding'),
        decision: capabilities.includes('decision'),
      }
    }),
  )
  const options = available.filter((m) => m !== null)
  if (input !== undefined) {
    const next = selection
      .extend({ decisionModel: selection.shape.decisionModel.default(decisionModel) })
      .parse(input)
    for (const role of ['model', 'chatModel', 'encoder', 'decisionModel'] as const) {
      if (role === 'decisionModel' && !next[role]) continue
      const capability =
        role === 'encoder' ? 'embedding' : role === 'decisionModel' ? 'decision' : 'completion'
      const match = options.find((m) => m.name === next[role] || m.name === next[role] + ':latest')
      if (!match?.[capability])
        throw Error(
          'Choose an installed local ' + (capability === 'completion' ? 'chat' : capability) + ' model.',
        )
    }
    run("insert or replace into preferences(key,value) values('models',?)", JSON.stringify(next))
    ;({ chatModel, model, encoder, decisionModel } = next)
  }
  return { selected: { chatModel, model, encoder, decisionModel }, options }
}
