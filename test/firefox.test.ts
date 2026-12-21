import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

test('Firefox sync survives restart, preserves manual choices and reads an open WAL', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'daybook-firefox-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  process.env.READER_FIREFOX_PROFILES = root
  process.env.READER_DB = join(root, 'reader.sqlite')
  const profile = join(root, 'test.default')
  mkdirSync(profile)
  const file = join(profile, 'places.sqlite')
  const firefox = new DatabaseSync(file)
  const { db, run, all } = await import('../server/db.ts')
  t.after(() => {
    firefox.close()
    db.close()
  })
  const { syncHistory, historySettings } = await import('../server/history.ts')
  firefox.exec(`pragma journal_mode=WAL;
    create table moz_places(url text,last_visit_date integer,hidden integer);
    insert into moz_places values ('https://unrelated.example/private',1,0),
    ('https://example.org/1?utm_medium=email#abc',1,0),('https://example.org/2',1,0),
    ('https://example.org/3',1,0),('https://example.org/4',1,0),('https://example.org/5',1,0),
    ('https://example.org/6',null,0),('https://example.org/7',1,1);`)
  run('insert into sources(id,active) values(1,1),(2,0)')
  for (let id = 1; id <= 7; ++id)
    run(
      'insert into stories(id,source,url) values(?,?,?)',
      id,
      id === 5 ? 2 : 1,
      'https://example.org/' + id,
    )
  run('update stories set ignore_visit=1 where id=2')
  run('update stories set seen=1 where id=3')
  run('update stories set skipped=1 where id=4')
  assert.equal((await syncHistory()).matches, 0)
  await assert.rejects(syncHistory('../test.default'), /Unknown/)
  assert.equal((await syncHistory('test.default')).matches, 1)
  assert.deepEqual(
    all<{ id: number }>('select id from stories where visited=1').map((s) => s.id),
    [1],
  )
  firefox.exec('update moz_places set last_visit_date=2 where last_visit_date is null')
  const snapshot = () => [file, file + '-wal'].map((f) => readFileSync(f))
  const before = snapshot()
  const restarted = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import {syncHistory} from './server/history.ts'; console.log(JSON.stringify(await syncHistory()))",
      ],
      { encoding: 'utf8' },
    ),
  )
  assert.equal(restarted.matches, 2)
  assert.equal(restarted.profile, 'test.default')
  assert.equal(JSON.stringify(restarted).includes('unrelated'), false)
  assert.equal('bookmark' in historySettings(), false)
  if (process.platform === 'darwin' && process.env.TEST_MAC_HELPER) {
    const exe = join(root, 'fixture')
    execFileSync('swiftc', ['-D', 'FIXTURE', 'macos/History.swift', '-o', exe])
    firefox.exec('pragma locking_mode=exclusive; begin exclusive')
    const result = execFileSync(exe, [profile], {
      encoding: 'utf8',
      input: JSON.stringify({
        candidates: {
          'https://example.org/1': [1, 8],
          'https://example.org/6': [6],
          'https://example.org/7': [7],
        },
      }),
    })
    assert.deepEqual(JSON.parse(result), { ids: [1, 6, 8] })
  }
  assert.deepEqual(snapshot(), before)
  assert.equal((await syncHistory('')).matches, 2)
  assert.equal((await syncHistory('', true)).matches, 0)
  assert.equal((await syncHistory()).matches, 0)
})
