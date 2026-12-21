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
  Array.from({ length: 63 }, (_, i) => i + 1).map((n) => ({
    title: 'Dispatch ' + n,
    url: 'https://example.org/' + n,
    excerpt: 'A detailed and interesting report, number ' + n,
    image: '',
    media: '',
    published: Date.now() - n * 3600000,
  })),
)
run("update stories set body='A detailed article in this issue',extracted=?,summary=excerpt", Date.now())
run(
  'update stories set geography=?,tags=? where id<=2',
  JSON.stringify({ scope: 'other', eventLocation: 'Paris, France', places: ['Italy', 'Spain'] }),
  JSON.stringify(['transport']),
)
run("update sources set newsroom='United States' where id=1")
// Leave three unread stories and enough archive entries to cross two page boundaries.
run('update stories set skipped=? where id > 3', Date.now())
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
    const section = page.getByLabel('News section for Sample')
    await section.selectOption('technology')
    await rows.first().getByText('Technology', { exact: true }).waitFor()
    assert.equal(await page.locator('nav>button').first().innerText(), 'All stories')
    const neverMiss = page.locator('nav>button').filter({ hasText: 'Never miss' })
    await neverMiss.click()
    await page.getByText('Choose your must-reads').waitFor()
    await page.locator('.tabs').getByText('News', { exact: true }).click()
    await page.locator('.news-filters').getByText('Technology').click()
    await page.locator('.priority-fallback').waitFor()
    await rows.nth(2).getByText('Technology', { exact: true }).waitFor()
    await page.locator('.news-filters').getByText('World & politics').click()
    await page.getByText('Choose your must-reads').waitFor()
    assert.equal(await rows.count(), 0)
    await page.getByTitle('Browse News').click()
    await page.locator('.news-filters').getByText('Technology').click()
    await rows.nth(2).getByText('Technology', { exact: true }).waitFor()
    await page.locator('.news-filters').getByText('Other news').click()
    await page.getByText('No results').waitFor()
    await page.locator('nav').getByText('Newspaper').click()
    await page
      .locator('.newspaper section')
      .filter({ hasText: 'Technology' })
      .locator('.headline')
      .first()
      .waitFor()
    await page.getByTitle('Manage sources').click()
    assert.equal(await section.inputValue(), 'technology')
    await section.selectOption('auto')
    await section
      .locator('option:checked')
      .filter({ hasText: 'Auto · Mixed' })
      .waitFor({ state: 'attached' })
    await page.keyboard.press('Escape')
    await page.locator('.newspaper .banner').waitFor()
    await page.getByTitle('Browse News').click()
    await page.locator('.tabs button.chosen').getByText('News').waitFor()
    await page.locator('.news-filters').getByText('Manage areas').click()
    await page.getByLabel('Area name').fill('Central Valley')
    await page.getByText('Linked news sources', { exact: false }).click()
    await page.getByRole('checkbox', { name: 'Sample' }).check()
    await page.getByRole('button', { name: 'Add area', exact: true }).click()
    await page.getByLabel('Edit Central Valley').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.news-filters').getByText('Central Valley').click()
    await rows.nth(2).waitFor()
    await page.locator('.news-filters').getByText('World & politics').click()
    await page.getByText('No results').waitFor()
    await page.locator('nav').getByText('Newspaper').click()
    await page.locator('.newspaper h2').filter({ hasText: 'Central Valley' }).waitFor()
    await page.locator('.newspaper .headline').first().waitFor()
    await page.locator('.newspaper').getByText('Manage areas').click()
    await page.getByRole('button', { name: 'Remove Central Valley' }).click()
    await page.getByLabel('Edit Central Valley').waitFor({ state: 'hidden' })
    await page.keyboard.press('Escape')
    const banner = page.locator('.banner strong')
    const headline = await banner.innerText()
    await banner.click()
    await page.getByText('A detailed article in this issue').waitFor()
    await page.getByText('Back to Newspaper').click()
    assert.equal(await banner.innerText(), headline)
    await page.locator('.newspaper').getByText('Regenerate').click()
    await page.waitForFunction(
      (title) =>
        document.querySelector<HTMLElement>('.banner strong')?.innerText !== title &&
        !!document.querySelector('.banner'),
      headline,
    )
    await page.locator('nav>button').filter({ hasText: 'History' }).click()
    await page.getByTitle('Mark unread', { exact: true }).first().click()
    let tileRequests = 0
    await page.route('https://tile.openstreetmap.org/**', (route) => {
      tileRequests++
      return route.abort()
    })
    await page.locator('nav').getByText('News Map', { exact: true }).click()
    await page.locator('.news-country').first().waitFor({ state: 'attached' })
    assert.ok(
      await page
        .locator('.map-canvas .leaflet-overlay-pane svg')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width > 300),
    )
    await page.getByText('2 of 3 reports mapped').waitFor()
    await page.locator('.news-pin').first().click()
    await page.locator('.map-results').getByText('Paris, France · 2').waitFor()
    await page.getByLabel('Clear place selection').click()
    await page.getByRole('button', { name: 'Affected places' }).click()
    await page.locator('.map-links').first().getByText('Spain').waitFor()
    await page.getByRole('button', { name: '24 hours' }).click()
    const time = page.getByLabel('End of 24-hour window')
    await time.press('Home')
    await page.getByText('0 of 0 reports mapped').waitFor()
    await page.getByLabel('Play timeline').click()
    await page.getByLabel('Pause timeline').click()
    await time.press('End')
    await page.getByText('2 of 3 reports mapped').waitFor()
    await page.locator('.map-layers').getByText('Publishers').click()
    await page.getByText('3 of 3 reports mapped').waitFor()
    await page.getByText('Edit publisher locations').click()
    await page.getByLabel('Publisher location', { exact: true }).fill('Amsterdam, Netherlands')
    await page.getByText('Save location', { exact: true }).click()
    await page.locator('.map-links').first().getByText('Amsterdam, Netherlands').waitFor()
    await page.getByLabel('Search map').fill('Dispatch 2')
    await page.getByText('1 of 1 reports mapped').waitFor()
    await page.locator('.map-report').click()
    await page.getByText('Back to News Map').waitFor()
    await page.getByText('A detailed article in this issue').waitFor()
    await page.getByText('Back to News Map').click()
    await page.locator('.map-report').getByText(/Read/).waitFor()
    assert.equal(await page.getByLabel('Search map').inputValue(), 'Dispatch 2')
    assert.equal(tileRequests, 0)
    await page.locator('nav>button').filter({ hasText: 'History' }).click()
    await page.getByTitle('Mark unread', { exact: true }).first().click()
    await page.getByTitle('Browse News').click()
    await page.locator('.tabs').getByText('Opinion').click()
    await page.getByText('No results').waitFor()
    await page.locator('.shelf [aria-expanded=false]').first().click()
    await page.locator('.shelf').getByTitle('Sample').click()
    assert.equal(await group.inputValue(), 'News')
    await group.selectOption('Blogs')
    await page.getByTitle('Browse Blogs').waitFor()
    await page.locator('.source-topics').getByText('#transport · 2').click()
    await page.getByText('Clear filters').click()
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
    await neverMiss.click()
    await page.locator('.tabs').getByText('Articles', { exact: true }).click()
    await rows.nth(2).waitFor()
    await page.getByText('Priority 5 only', { exact: true }).waitFor()
    assert.equal(await page.locator('.priority-fallback').count(), 0)
    assert.equal(await page.getByLabel('Minimum priority').count(), 0)
    await page.locator('.tabs').getByText('News', { exact: true }).click()
    await page.locator('.news-filters').getByText('World & politics').click()
    await page.getByText('Show all 3 unread').click()
    await rows.nth(2).waitFor()
    await page.getByText('Reading queue').click()
    assert.equal(await page.getByLabel('Minimum priority').inputValue(), '5')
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

    const offsets: number[] = []
    await page.route('**/api/tool/browse', (route) => {
      const { view, offset = 0 } = route.request().postDataJSON()
      if (view === 'all') {
        offsets.push(offset)
        if (offset === 30 && offsets.length === 2)
          return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } })
      }
      return route.continue()
    })
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.nth(29).waitFor()
    assert.equal(await page.getByRole('button', { name: /Load more|Endless/ }).count(), 0)
    await rows.last().scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Retry' }).click()
    await rows.nth(59).waitFor()
    await rows.last().scrollIntoViewIfNeeded()
    await rows.nth(62).waitFor()
    assert.equal(await rows.count(), 63)
    assert.equal(await page.locator('.feed-tail').count(), 0)
    assert.deepEqual(offsets, [0, 30, 30, 60])
    await rows.last().locator('h2').click()
    const restored = page.waitForResponse(
      (r) => r.url().endsWith('/api/tool/browse') && r.request().postDataJSON().offset === 60,
    )
    await page.getByText('Back to All stories').click()
    await restored
    await rows.nth(62).waitFor()
    await page.waitForFunction(() => {
      const row = document.querySelector('article:last-of-type')?.getBoundingClientRect()
      return row && row.top < innerHeight && row.bottom > 0
    })
    assert.deepEqual(offsets, [0, 30, 30, 60, 0, 30, 60])

    await page.setViewportSize({ width: 390, height: 820 })
    await page.getByTitle('Menu', { exact: true }).click()
    await page.getByText('For you', { exact: true }).first().click()
    await rows.first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.nth(29).waitFor()
    await rows.last().scrollIntoViewIfNeeded()
    await rows.nth(59).waitFor()
    assert.deepEqual(offsets.slice(-2), [0, 30])
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav').getByText('Newspaper').click()
    await page.locator('.paper-index').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const edited = await page.request.post('http://127.0.0.1:' + PORT + '/api/tool/edit_source', {
      data: { id: 1, category: 'social' },
    })
    assert.ok(edited.ok())
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await page.locator('.social-posts summary').first().click()
    const post = page.locator('.social-posts[open] button').first()
    const title = await post.locator('span').innerText()
    await post.click()
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav').getByText('News Map', { exact: true }).click()
    await page.locator('.news-country').first().waitFor({ state: 'attached' })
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
