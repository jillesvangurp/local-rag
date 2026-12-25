import { existsSync } from 'node:fs'

if (!existsSync('dist/index.html')) {
  const { build } = await import('vite')
  await build()
}
await import('../server/index.ts')
