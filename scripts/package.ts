import { checkPackage } from '../test/package.ts'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { build } from 'vite'

const portable = process.argv.includes('--portable')
const windows = process.platform === 'win32'
const target = portable ? 'portable' : process.platform + '-' + process.arch
const output = resolve('release', 'local-rag-' + target + '.zip')
mkdirSync(dirname(output), { recursive: true })
const stage = mkdtempSync(join(dirname(output), '.build-'))
const app = join(stage, 'Local Rag')
function copy(source: string, dest = source) {
  const file = join(app, dest)
  mkdirSync(dirname(file), { recursive: true })
  copyFileSync(source, file)
}

try {
  // Only install locked runtime packages. Never copy a working node_modules, data or dist.
  copy('package.json')
  copy('package-lock.json')
  execFileSync(
    process.execPath,
    [
      process.env.npm_execpath!,
      'ci',
      '--omit=dev',
      '--ignore-scripts',
      '--no-bin-links',
      '--prefer-offline',
      '--no-audit',
      '--no-fund',
    ],
    { cwd: app, stdio: 'inherit' },
  )
  // Keep npm commands in an extracted ZIP on the same library as the launcher.
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  manifest.scripts = { start: 'node start.mjs', mcp: 'node server/stdio.ts' }
  for (const cmd of ['import', 'models', 'media:setup', 'firefox:build', 'mcp:config'])
    manifest.scripts[cmd] = 'node start.mjs ' + cmd
  writeFileSync(join(app, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')

  for (const name of readdirSync('server')) {
    if (name.endsWith('.ts')) copy(join('server', name))
  }
  for (const file of [
    'LICENSE',
    'README.md',
    'scripts/config.ts',
    'scripts/import.ts',
    'scripts/models.sh',
    'scripts/media.sh',
    'scripts/media.py',
    'macos/build.sh',
    'macos/History.swift',
    'macos/Info.plist',
    'macos/readonly.plist',
    'firefox/manifest.json',
    'firefox/daybook.js',
    'firefox/background.js',
  ])
    copy(file)
  for (const file of ['start.mjs', 'Start here.txt']) copy(join('packaging', file), file)
  if (portable || windows) copy('packaging/Local Rag.cmd', 'Local Rag.cmd')
  if (portable || !windows) {
    copy('packaging/Local Rag.command', 'Local Rag.command')
    chmodSync(join(app, 'Local Rag.command'), 0o755)
  }

  await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    build: { outDir: join(app, 'dist'), license: { fileName: 'licenses.md' } },
  })
  for (const file of ['mark.svg', 'offline-worker.js']) copy('public/' + file, 'dist/' + file)

  if (!portable) {
    const bin = dirname(process.execPath)
    const license = join(windows ? bin : dirname(bin), 'LICENSE')
    if (!readFileSync(license, 'utf8').includes('Node.js contributors'))
      throw Error('Use an official Node.js distribution with its LICENSE, or use --portable.')
    copy(license, 'runtime/LICENSE')
    copy(process.execPath, 'runtime/' + (windows ? 'node.exe' : 'node'))
  }
  // Start a new archive each time so an old ZIP cannot contribute stale files.
  const archive = join(stage, 'app.zip')
  if (windows) execFileSync('tar.exe', ['-a', '-cf', archive, 'Local Rag'], { cwd: stage })
  else execFileSync('zip', ['-Xqr', archive, 'Local Rag'], { cwd: stage })
  await checkPackage(archive, portable)
  const sha = createHash('sha256').update(readFileSync(archive)).digest('hex')
  renameSync(archive, output)
  writeFileSync(output + '.sha256', sha + '  ' + basename(output) + '\n')
  console.log(output)
} finally {
  rmSync(stage, { recursive: true, force: true })
}
