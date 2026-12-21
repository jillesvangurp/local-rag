import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'daybook-test-'))
process.env.READER_DB = join(dir, 'reader.sqlite')
process.env.READER_FIREFOX_PROFILES = dir
mkdirSync(join(dir, 'fixture'))
const fixture = new DatabaseSync(join(dir, 'fixture', 'places.sqlite'))
fixture.exec(
  "create table moz_places(url text,last_visit_date integer,hidden integer); insert into moz_places values ('https://example.org/1',1,0)",
)
fixture.close()
const { run, ingest, db } = await import('../server/db.ts')
run(
  "insert into sources(id,name,url,site,mode,kind,checked) values(1,'Sample','https://example.org/rss','https://example.org','always','RSS',?)",
  Date.now(),
)
ingest(
  1,
  [1, 2, 3].map((n) => ({
    title: 'Dispatch ' + n,
    url: 'https://example.org/' + n,
    excerpt: 'A detailed and interesting report, number ' + n,
    image: '',
    media: '',
    published: Date.now() - n * 3600000,
  })),
)
run("update stories set body='A detailed article in this issue',extracted=?,summary=excerpt", Date.now())
db.close()
const PORT = String(42000 + Math.floor(Math.random() * 9000))
const server = spawn(process.execPath, ['server/index.ts'], {
  env: { ...process.env, PORT, READER_NO_WORKERS: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await once(server.stdout, 'data')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM })
  try {
    const page = await browser.newPage()
    const errors: Error[] = []
    page.on('pageerror', (err) => {
      console.error(err)
      errors.push(err)
    })
    page.setDefaultTimeout(5000)
    await page.route('**/icon/*', (route) => route.abort())
    await page.goto('http://127.0.0.1:' + PORT + '/')
    const rows = page.locator('article')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 3)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByLabel('Read a local profile').selectOption('fixture')
    await page.getByText('1 story matched', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Turn off & clear matches' }).click()
    await page.getByText('0 stories matched', { exact: false }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('Minimum priority').selectOption('5')
    await page.getByText('Show all priorities').waitFor()
    await page.getByTitle('Manage sources').click()
    const slider = page.getByRole('slider', { name: 'Priority for Sample' })
    assert.equal(await slider.inputValue(), '4')
    await slider.press('ArrowRight')
    await page.getByText('Reset', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 3)
    await page.reload()
    await rows.first().waitFor()
    assert.equal(await page.getByLabel('Minimum priority').inputValue(), '5')
    await page.getByText('Reading queue').click()
    await page.locator('article h2').first().getByText('Dispatch 3').waitFor()
    await page.getByTitle('Skip without affecting recommendations').first().click()
    await page.getByText('Moved to Skipped').waitFor()
    await page.getByTitle('Save for later').first().click()
    await page.getByTitle('Remove bookmark').waitFor()
    await rows.first().locator('h2').click()
    await page.getByText('A detailed article in this issue').waitFor()
    await page.getByText('Back to Reading queue').click()
    await page.locator('nav>button').filter({ hasText: 'Saved' }).click()
    await rows.first().waitFor()
    assert.equal(await rows.count(), 1)
    await page.getByTitle('Track topic').click()
    await page.getByPlaceholder('e.g. Open source software').fill('Weather')
    await page.locator('dialog .primary').click()
    await page.locator('nav').getByText('Weather').waitFor()
    await page.getByRole('button', { name: 'Add source', exact: true }).last().click()
    await page.getByText('Start with future posts only').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Ask Qwen' }).click()
    await page.getByLabel('Message').waitFor()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 820 })
    await page.getByTitle('Menu', { exact: true }).click()
    await page.getByText('For you', { exact: true }).first().click()
    await rows.first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
    console.log('Desktop and mobile reader checks passed')
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
