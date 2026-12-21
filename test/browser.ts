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
    await page.route('**/api/tool/insight', (route) => {
      const part = route.request().postDataJSON().part
      const json =
        part === 'people'
          ? { people: ['Jane Austen'], entities: ['Bath'], tags: ['literature'] }
          : part === 'explore'
            ? {
                links: ['https://example.net/author'],
                searches: ['novels'],
                questions: ['What was the context?'],
              }
            : { markdown: '**Brief**\n\n- Item one\n- Item two' }
      return route.fulfill({ json })
    })
    await page.route('**/api/chat', (route) =>
      route.fulfill({
        json: { text: '### Books\n**Novel** [2]\n\n![pixel](https://example.org/pixel)' },
      }),
    )
    let started = 0,
      finished = false
    await page.route('**/api/refresh', (route) => {
      if (route.request().method() === 'POST') started++
      return route.fulfill({
        json: {
          running: started > 0 && !finished,
          started,
          phase: finished ? 'Refresh complete' : 'Checking sources',
          total: 3,
          checked: finished ? 3 : 1,
          added: 1,
          errors: [],
          warnings: [],
        },
      })
    })
    await page.goto('http://127.0.0.1:' + PORT + '/')
    const rows = page.locator('article')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 3)
    await page.getByRole('button', { name: 'Refresh all' }).click()
    await page.getByText('1 of 3 sources · 1 new story').waitFor()
    await page.getByRole('button', { name: 'Hide refresh progress' }).click()
    await page.getByText('Reading queue').click()
    await page.getByRole('button', { name: 'Show refresh progress' }).click()
    await page.getByText('Checking sources').waitFor()
    await page.reload()
    await page.getByText('Checking sources').waitFor()
    finished = true
    await page.getByText('Refresh complete').waitFor()
    assert.equal(started, 1)
    await page.getByRole('button', { name: 'Dismiss refresh' }).click()
    await page.route('**/api/tool/refresh', (route) => {
      assert.deepEqual(route.request().postDataJSON(), { id: 1 })
      return route.fulfill({ json: { added: 2, errors: [] } })
    })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByLabel('Read a local profile').selectOption('fixture')
    await page.getByText('1 story matched', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Turn off & clear matches' }).click()
    await page.getByText('0 stories matched', { exact: false }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('Appearance').selectOption('dark')
    await page.locator('html[data-theme=dark]').waitFor()
    await page.locator('.shelf [aria-expanded]').first().click()
    await page.locator('.shelf').getByTitle('Sample').click()
    const group = page.getByLabel('Source group for Sample')
    await group.selectOption('News')
    await page.getByTitle('Browse News').click()
    await page.locator('.tabs button.chosen').getByText('News').waitFor()
    await page.locator('.tabs').getByText('Opinion').click()
    await page.getByText('No results').waitFor()
    await page.locator('.shelf [aria-expanded=false]').first().click()
    await page.locator('.shelf').getByTitle('Sample').click()
    assert.equal(await group.inputValue(), 'News')
    await group.selectOption('Blogs')
    await page.getByTitle('Browse Blogs').waitFor()
    await page.getByLabel('Add source tag').fill('Science')
    await page.getByLabel('Add source tag').press('Enter')
    await page.getByRole('button', { name: 'Remove tag science' }).waitFor()
    await page.locator('.filter-toggle').click()
    await page.locator('.filter-body').getByRole('button', { name: 'Exclude science' }).click()
    await page.getByText('No results').waitFor()
    await page.getByText('Clear filters').click()
    await rows.first().waitFor()
    await page.getByText('For you', { exact: true }).first().click()
    await page.getByLabel('Minimum priority').selectOption('5')
    await page.getByText('Show all priorities').waitFor()
    await page.getByTitle('Manage sources').click()
    await page
      .locator('dialog')
      .getByText(/Refreshed /)
      .waitFor()
    await page.getByRole('button', { name: 'Fetch now for Sample' }).click()
    await page.locator('dialog').getByText('2 new stories').waitFor()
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
    await page.getByRole('button', { name: 'Qwen TL;DR' }).click()
    await page.locator('.tldr strong').waitFor()
    assert.equal(await page.locator('.tldr li').count(), 2)
    await page.getByTitle('Follow mentions of Jane Austen').click()
    await page.getByTitle('Stop following Jane Austen').waitFor()
    await page.getByLabel('Add story tag').fill('book')
    await page.getByLabel('Add story tag').press('Enter')
    await page.getByRole('button', { name: 'Remove tag book' }).click()
    await page.getByRole('button', { name: 'Remove tag book' }).waitFor({ state: 'hidden' })
    await page.getByText('What was the context?').click()
    assert.equal(await page.getByLabel('Message').inputValue(), 'What was the context?')
    await page.getByLabel('Message').press('Enter')
    await page.locator('.markdown .cite').waitFor()
    assert.equal(await page.locator('.markdown img').count(), 0)
    await page.keyboard.press('Escape')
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
    await page.keyboard.press('/')
    assert.ok(await page.getByLabel('Search stories').evaluate((el) => el === document.activeElement))
    await page.getByLabel('Search stories').blur()
    await page.keyboard.press('?')
    await page.getByText('Keyboard shortcuts', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    for (const [section, marker] of [
      ['Interests', 'Discovery mix'],
      ['People & topics', 'Explore'],
      ['Developing stories', 'Following'],
      ['Library report', 'Export OPML'],
    ]) {
      await page.locator('nav button').filter({ hasText: section }).first().click()
      await page.getByText(marker, { exact: true }).first().waitFor()
    }
    await page.locator('nav>button').filter({ hasText: 'Saved' }).click()
    await rows.first().locator('h2').click()
    await page.getByText('Annotate & archive').click()
    await page.getByLabel('Personal note').fill('Offline test')
    await page.getByText('Save note', { exact: true }).click()
    await page.getByText('Note saved in archive').waitFor()
    await page.getByText('Back to Saved').click()
    await page.getByText('Sync offline copy').click()
    await page.getByText(/Saved for offline reading/).waitFor()
    await page.setViewportSize({ width: 390, height: 820 })
    await page.getByTitle('Menu', { exact: true }).click()
    await page.getByText('For you', { exact: true }).first().click()
    await rows.first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.context().setOffline(true)
    await page.reload()
    await page.getByText('Saved articles').waitFor()
    await page.locator('.desk-entry').first().click()
    await page.getByText('Offline test').waitFor()
    await page.getByText('A detailed article in this issue').waitFor()
    assert.deepEqual(errors, [])
    console.log('Desktop and mobile reader checks passed')
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
