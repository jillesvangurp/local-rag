import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 24 || (major === 24 && minor < 12)) {
  console.error('Local Rag needs Node.js 24.12 or newer. See https://nodejs.org/')
  process.exit(1)
}

const [command, ...args] = process.argv.slice(2)
const data = resolve(process.env.READER_DATA_DIR || join(homedir(), '.local-rag'))
process.env.READER_DATA_DIR = data
if (process.env.READER_DB && process.env.READER_DB !== ':memory:')
  process.env.READER_DB = resolve(process.env.READER_DB)
if (command !== '--help' && command !== 'mcp:config') {
  try {
    mkdirSync(data, { recursive: true, mode: 0o700 })
  } catch {
    console.error('Cannot create ' + data + '. Set READER_DATA_DIR to a writable folder.')
    process.exit(1)
  }
}

if (command === 'import') {
  process.argv.splice(2, 1)
  await import('./scripts/import.ts')
} else if (command === 'mcp:config') {
  await import('./scripts/config.ts')
} else if (['models', 'media:setup', 'firefox:build'].includes(command)) {
  const script = {
    models: 'scripts/models.sh',
    'media:setup': 'scripts/media.sh',
    'firefox:build': 'macos/build.sh',
  }[command]
  const result = spawnSync('bash', [script], {
    cwd: import.meta.dirname,
    stdio: 'inherit',
    env: { ...process.env, PATH: dirname(process.execPath) + delimiter + process.env.PATH },
  })
  if (result.error) console.error('This optional setup command requires Bash.')
  process.exitCode = result.status ?? 1
} else if ((!command || command === '--no-open') && !args.length) {
  const { readerPort: port } = await import('./server/port.ts')
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    console.error('Choose a PORT between 1 and 65535.')
    process.exit(1)
  }
  process.env.READER_OPEN = command ? '0' : '1'
  console.log('Library:', process.env.READER_DB || join(data, 'daybook.sqlite'))
  console.log('Keep this window open while reading. Press Ctrl+C to stop.')
  await import('./server/index.ts')
} else {
  console.log(
    'Local Rag [--no-open | import FILE [--fresh] | models | media:setup | firefox:build | mcp:config]',
  )
  if (command !== '--help') process.exitCode = 1
}
