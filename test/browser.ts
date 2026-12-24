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
run("update sources set newsroom='United States',shelf='YouTube',due=checked+3600000 where id=1")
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
    const insights: string[] = []
    await page.route('**/api/tool/insight', (route) => {
      const part = route.request().postDataJSON().part
      insights.push(part)
      const json =
        part === 'people'
          ? {
              people: ['Jane Austen', 'Jo Díaz'],
              profiles: {
                'Jane Austen': [],
                'Jo Díaz': [
                  {
                    network: 'Bluesky',
                    handle: '@jo.example',
                    url: 'https://bsky.app/profile/jo.example',
                  },
                ],
              },
              entities: ['Bath'],
              tags: ['literature'],
            }
          : part === 'explore'
            ? {
                links: ['https://example.net/author'],
                searches: ['novels'],
                questions: ['What was the context?'],
              }
            : { markdown: '**Brief**\n\n- Item one\n- Item two' }
      return route.fulfill({ json })
    })
    let chatStory: number | undefined
    const firstReply = Promise.withResolvers<void>()
    await page.route('**/api/chat', (route) => {
      chatStory = route.request().postDataJSON().id
      return firstReply.promise.then(() =>
        route.fulfill({
          json: { text: '### Books\n**Novel** [2]\n\n![pixel](https://example.org/pixel)' },
        }),
      )
    })
    let started = 0,
      finished = false
    const refreshUrl = 'http://127.0.0.1:' + PORT + '/api/refresh'
    const latest = await (await page.request.get(refreshUrl + '?since=60')).json()
    assert.equal(latest.arrivals, 3)
    assert.equal(latest.dueCount, 0)
    const due = await (await page.request.post(refreshUrl, { data: { mode: 'due' } })).json()
    assert.equal(due.mode, 'due')
    assert.equal(due.total, 0)
    let arrivals = 0
    const modes: string[] = []
    await page.route('**/api/refresh*', (route) => {
      const post = route.request().method() === 'POST'
      if (post) {
        modes.push(route.request().postDataJSON().mode)
        started++
      }
      return route.fulfill({
        json: {
          since: post
            ? route.request().postDataJSON().since
            : Number(new URL(route.request().url()).searchParams.get('since')),
          arrivals,
          mode: modes.at(-1) || 'scheduled',
          lastCheck: Date.now(),
          nextCheck: Date.now() + 60000,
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
    await page.getByRole('button', { name: 'Sync status and options' }).click()
    await page.getByRole('button', { name: 'Refresh all' }).click()
    await page.getByText('1 of 3 sources · 1 new story').waitFor()
    await page.getByRole('button', { name: 'Hide refresh progress' }).click()
    await page.getByText('Reading queue').click()
    const sort = page.getByLabel('Sort stories')
    assert.equal(await sort.inputValue(), 'latest')
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Show refresh progress' }).click()
    await page.getByText('Checking sources').waitFor()
    await page.reload()
    await page.getByText('Checking sources').waitFor()
    finished = true
    await page.getByText('Refresh complete').waitFor()
    assert.equal(started, 1)
    assert.deepEqual(modes, ['all'])
    await page.getByRole('button', { name: 'Dismiss refresh' }).click()
    const reloadStories = page.getByRole('button', { name: 'Reload stories' })
    assert.ok(await reloadStories.isDisabled())
    arrivals = 2
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const reload = page.getByRole('button', { name: 'Reload · 2 new stories' })
    await reload.waitFor()
    arrivals = 0
    const localLoad = page.waitForRequest('**/api/tool/browse')
    await reload.click()
    await localLoad
    assert.deepEqual(modes, ['all'])
    await page.getByRole('button', { name: 'Sync now' }).click()
    await page.getByRole('button', { name: 'Dismiss refresh' }).click()
    assert.deepEqual(modes, ['all', 'due'])
    await page.route('**/api/tool/refresh', (route) => {
      assert.deepEqual(route.request().postDataJSON(), { id: 1 })
      return route.fulfill({ json: { added: 2, errors: [] } })
    })
    const models = {
      selected: { chatModel: 'small', model: 'small', encoder: 'vector', decisionModel: 'tiny' },
      options: [
        { name: 'small', size: 2e9, completion: true },
        { name: 'large', size: 9e9, completion: true },
        { name: 'vector', size: 5e8, embedding: true },
        { name: 'tiny', size: 8e8, decision: true },
        { name: 'other', size: 6e8, embedding: true },
      ],
    }
    await page.route('**/api/models', (route) => {
      if (route.request().method() === 'POST') models.selected = route.request().postDataJSON()
      return route.fulfill({ json: models })
    })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const review = page.getByLabel('Review automatically when idle')
    await review.check()
    await page.getByRole('button', { name: 'Review now' }).click()
    await page.getByText(/0 disagreements reviewed/).waitFor()
    await page.getByText(/Method reliability/).click()
    await page.getByText(/Scores appear after/).waitFor()
    await review.uncheck()
    const chatModel = page.getByLabel('Chat and tools')
    const classifier = page.getByLabel('Classification and tags')
    await classifier.locator('option[value="tiny"]').waitFor({ state: 'attached' })
    await classifier.selectOption('')
    assert.equal(await classifier.locator('option').count(), 2)
    await classifier.selectOption('tiny')
    await chatModel.selectOption('large')
    assert.deepEqual(await chatModel.locator('option').allTextContents(), [
      'small · 2.0 GB on disk',
      'large · 9.0 GB on disk',
    ])
    await page.getByText(/both models in memory/).waitFor()
    await page.getByLabel('Search embeddings').selectOption('other')
    await page.getByText(/rebuilds the search index/).waitFor()
    await page.getByLabel('Search embeddings').selectOption('vector')
    await page.getByRole('button', { name: 'Save models' }).click()
    await page.locator('.model-settings [role=status]').waitFor()
    assert.deepEqual(models.selected, {
      chatModel: 'large',
      model: 'small',
      encoder: 'vector',
      decisionModel: 'tiny',
    })
    await page.getByLabel('Read a local profile').selectOption('fixture')
    await page.getByText('1 story matched', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Turn off & clear matches' }).click()
    await page.getByText('0 stories matched', { exact: false }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByLabel('Appearance').selectOption('dark')
    await page.locator('html[data-theme=dark]').waitFor()
    await page.getByTitle('Browse YouTube').click()
    assert.equal(await sort.inputValue(), 'latest')
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    await sort.selectOption('oldest')
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    await page.goBack()
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    assert.equal(await sort.inputValue(), 'latest')
    await page.goForward()
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    assert.equal(await sort.inputValue(), 'oldest')
    await page.getByTitle('Browse YouTube').click()
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    await page.getByTitle('Browse YouTube').click()
    await page.goBack()
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    await page.goForward()
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    await page.locator('.shelf [aria-expanded]').first().click()
    await page.locator('.shelf').getByTitle('Sample').click()
    assert.equal(await sort.inputValue(), 'latest')
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    await sort.selectOption('oldest')
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    await page.locator('.shelf').getByTitle('Sample').click()
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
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
    await section.selectOption('local')
    await section.locator('option:checked').filter({ hasText: 'Local' }).waitFor({ state: 'attached' })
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
    // Reports 1 and 2 have explicit geography elsewhere. Only 3 falls back to the linked source.
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    assert.equal(await rows.count(), 1)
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
    // Explicit refresh should update the visible newspaper, even when the
    // current issue is intentionally preserved while reading a story.
    const regenerated = page.waitForResponse('**/api/tool/newspaper')
    await page.getByRole('button', { name: 'Sync status and options' }).click()
    await page.getByRole('button', { name: 'Refresh all' }).click()
    await regenerated
    await page.getByRole('button', { name: 'Dismiss refresh' }).click()
    await page.waitForFunction(
      (title) =>
        document.querySelector<HTMLElement>('.banner strong')?.innerText !== title &&
        !!document.querySelector('.banner'),
      headline,
    )
    const requested = page.waitForResponse('**/api/tool/newspaper')
    await page.locator('.newspaper').getByText('Regenerate').click()
    await requested
    await page.locator('nav>button').filter({ hasText: 'History' }).click()
    await page.getByTitle('Mark unread', { exact: true }).first().click()
    let tileRequests = 0
    await page.route('https://tile.openstreetmap.org/**', (route) => {
      tileRequests++
      return route.abort()
    })
    const briefs: boolean[] = []
    await page.route('**/api/tool/edition', async (route) => {
      const args = route.request().postDataJSON()
      briefs.push(args.brief)
      if (!args.brief) return route.continue()
      const original = await route.fetch({ postData: { ...args, brief: false } })
      return route.fulfill({ json: { ...(await original.json()), markdown: 'Requested briefing' } })
    })
    await page.locator('nav').getByText('Morning edition', { exact: true }).click()
    await page.getByRole('button', { name: 'Write briefing' }).waitFor()
    assert.deepEqual(briefs, [false])
    await page.getByRole('button', { name: 'Write briefing' }).click()
    await page.getByText('Requested briefing').waitFor()
    assert.deepEqual(briefs, [false, true])
    // Simulate an open tab requesting a map bundle removed by a rebuild.
    const mapBundle = '**/assets/news-map-*.js'
    await page.route(mapBundle, (route) => route.fulfill({ status: 404 }))
    const mapButton = page.locator('nav').getByText('News Map', { exact: true })
    await mapButton.click()
    await page
      .getByRole('alert')
      .getByText(/News Map couldn’t load/)
      .waitFor()
    await page.locator('nav>button').filter({ hasText: 'Sync dashboard' }).click()
    const syncSearch = page.getByLabel('Search sync activity')
    await syncSearch.fill('nothinghere')
    await page.getByText('No matching sources.').waitFor()
    await syncSearch.fill('samp rss')
    await page.locator('button.source-line').first().waitFor()
    await page.getByRole('button', { name: /Next checks/ }).click()
    await page.locator('.sync-dash .plot-bars button:enabled').first().click()
    assert.equal(await page.locator('button.source-line').count(), 1)
    await page.locator('button.source-line').first().click()
    await page.getByText('No checks logged yet.').waitFor()
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.first().waitFor()
    await page.getByText('63 stories', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, '#all')
    await page.getByTitle('Grid view').click()
    await page.locator('.story-grid article').first().waitFor()
    await page.locator('.explorer').getByText('24h').click()
    await page.getByText('23 stories', { exact: true }).waitFor()
    const lower = page.getByLabel('Minimum publication time')
    const upper = page.getByLabel('Maximum publication time')
    const rail = page.locator('.time-range')
    const bounds = (await rail.boundingBox())!
    const dragTime = async (side: 'left' | 'right', ratio: number) => {
      const y = bounds.y + bounds.height / 2
      await page.mouse.move(bounds.x + (side === 'left' ? 8 : bounds.width - 8), y)
      await page.mouse.down()
      await page.mouse.move(bounds.x + (side === 'left' ? 8 : 24) + ratio * (bounds.width - 32), y, {
        steps: 10,
      })
      await page.mouse.up()
    }
    await dragTime('left', 0.48)
    await page.getByText('12 stories', { exact: true }).waitFor()
    assert.equal(await upper.getAttribute('aria-valuetext'), 'Now')
    const from = await lower.inputValue()
    await dragTime('right', 0.77)
    await page.getByText('7 stories', { exact: true }).waitFor()
    assert.equal(await lower.inputValue(), from)
    await rows.first().getByText('Dispatch 6', { exact: true }).waitFor()
    await rows.last().getByText('Dispatch 12', { exact: true }).waitFor()
    await page.goBack()
    await page.getByText('12 stories', { exact: true }).waitFor()
    await page.goForward()
    await page.getByText('7 stories', { exact: true }).waitFor()
    await upper.press('End')
    await page.getByText('12 stories', { exact: true }).waitFor()
    await lower.press('Home')
    await page.getByText('23 stories', { exact: true }).waitFor()
    await page.locator('.explorer').getByText('#transport').click()
    await page.getByText('2 stories', { exact: true }).waitFor()
    const priority = page.getByLabel('Minimum story priority')
    await priority.press('ArrowRight')
    await page.getByText('Skim or higher').waitFor()
    await priority.press('End')
    await page.getByText('0 stories', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Read only', exact: true }).click()
    await page.getByText('2 stories', { exact: true }).waitFor()
    await page.locator('.explorer').getByText('Reset all').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    await rows.first().getByTitle('Mark read', { exact: true }).click()
    await rows.first().getByLabel('Already read').waitFor()
    await page.getByRole('button', { name: 'Hide read' }).click()
    await page.getByText('62 stories', { exact: true }).waitFor()
    await rows.first().getByText('Dispatch 2', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await page.getByRole('button', { name: 'Show read' }).click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    await page.getByTitle('List view').click()
    await rows.first().getByLabel('Already read').waitFor()
    await rows.first().getByTitle('Mark unread', { exact: true }).click()
    await rows.first().getByTitle('Mark read', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await page.getByLabel('Minimum source priority', { exact: true }).selectOption('2')
    await page.locator('.explorer .filter-toggle').click()
    const tagSearch = page.getByLabel('Filter by tag')
    await tagSearch.fill(' #Transport ')
    await tagSearch.press('Enter')
    await page.getByText('2 stories', { exact: true }).waitFor()
    await page.getByText('Clear tags').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '2')
    await page.locator('.explorer').getByText('Reset all').click()
    await page.locator('.advanced summary').click()
    await page.getByLabel('Min media minutes').fill('20')
    await page.getByLabel('Max media minutes').fill('10')
    assert.ok(
      await page
        .getByLabel('Max media minutes')
        .evaluate((input: HTMLInputElement) => input.validity.rangeUnderflow),
    )
    await page.locator('.advanced summary').click()
    await mapButton.click()
    await page.unroute(mapBundle)
    await page.getByRole('button', { name: 'Reload reader' }).click()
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
    await page.goForward()
    await page.locator('.reader h1').getByText('Dispatch 2', { exact: true }).waitFor()
    await page.goBack()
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
    await page.getByText('Clear tags').click()
    await page.getByLabel('Add source tag').fill('Science')
    await page.getByLabel('Add source tag').press('Enter')
    await page.getByRole('button', { name: 'Remove tag science' }).waitFor()
    await page.locator('.filter-toggle').click()
    await page.locator('.filter-body').getByRole('button', { name: 'Exclude science' }).click()
    await page.getByText('No results').waitFor()
    await page.getByText('Clear tags').click()
    await rows.first().waitFor()
    await page.getByText('For you', { exact: true }).first().click()
    await page.getByLabel('Minimum source priority', { exact: true }).selectOption('5')
    await page.getByText('Show all priorities').waitFor()
    await page.getByTitle('Manage sources').click()
    await page
      .locator('dialog')
      .getByText(/Refreshed /)
      .waitFor()
    const frequency = page.getByLabel('Update frequency for Sample')
    await frequency.selectOption('15')
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLSelectElement>('[aria-label="Update frequency for Sample"]')
          ?.value === '15',
    )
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
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '5')
    await neverMiss.click()
    await page.locator('.tabs').getByText('Articles', { exact: true }).click()
    await rows.nth(2).waitFor()
    await page.getByText('Priority 5 only', { exact: true }).waitFor()
    assert.equal(await page.locator('.priority-fallback').count(), 0)
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).count(), 0)
    await page.locator('.tabs').getByText('News', { exact: true }).click()
    await page.locator('.news-filters').getByText('World & politics').click()
    await page.getByText('Show all 3 unread').click()
    await rows.nth(2).waitFor()
    await page.getByText('Reading queue').click()
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '5')
    await page.locator('article h2').first().getByText('Dispatch 1', { exact: true }).waitFor()
    await page.getByTitle('Skip without affecting recommendations').first().click()
    await page.getByText('Moved to Skipped').waitFor()
    await page.getByTitle('Save for later').first().click()
    await page.getByTitle('Remove bookmark').waitFor()
    await rows.first().locator('h2').click()
    await page.getByText('A detailed article in this issue').waitFor()
    await page.getByText('How this was classified').click()
    await page.getByText('No recorded decisions for this story.').waitFor()
    await page.getByText('Translate to English', { exact: false }).first().waitFor()
    assert.deepEqual(insights, [])
    await page.getByRole('button', { name: 'TL;DR' }).click()
    await page.locator('.tldr strong').waitFor()
    assert.equal(await page.locator('.tldr li').count(), 2)
    assert.deepEqual(insights, ['tldr'])
    await page.getByRole('button', { name: 'Find people and follow-ups' }).click()
    const blue = page.getByRole('link', { name: /Follow Jo Díaz on Bluesky/ })
    await blue.waitFor()
    assert.equal(await blue.getAttribute('href'), 'https://bsky.app/profile/jo.example')
    assert.equal(await blue.getAttribute('target'), '_blank')
    assert.equal(await page.getByRole('link', { name: /Follow Jane Austen/ }).count(), 0)
    const lookups: string[] = []
    await page.route('**/api/tool/person_profiles', (route) => {
      const { name } = route.request().postDataJSON()
      lookups.push(name)
      const profiles =
        name === 'Jo Díaz'
          ? [{ network: 'Mastodon', handle: '@jo@books.example', url: 'https://books.example/@jo' }]
          : []
      return route.fulfill({ json: { profiles } })
    })
    await page.getByTitle(/Look up Jane Austen on Wikidata/).click()
    await page.getByText('No clear match on Wikidata.').waitFor()
    await page.getByTitle(/Look up Jo Díaz on Wikidata/).click()
    const mastodon = page.getByRole('link', { name: /Follow Jo Díaz on Mastodon/ })
    await mastodon.waitFor()
    assert.equal(await mastodon.getAttribute('href'), 'https://books.example/@jo')
    assert.deepEqual(lookups, ['Jane Austen', 'Jo Díaz'])
    await page.context().route('https://books.example/**', (route) => route.fulfill({ body: 'Profile' }))
    const [external] = await Promise.all([page.waitForEvent('popup'), mastodon.click()])
    assert.equal(external.url(), 'https://books.example/@jo')
    await external.close()
    assert.equal(await page.locator('nav').getByText('Jo Díaz').count(), 0)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    await page.getByLabel('Add story tag').fill('book')
    await page.getByLabel('Add story tag').press('Enter')
    await page.getByRole('button', { name: 'Remove tag book' }).click()
    await page.getByRole('button', { name: 'Remove tag book' }).waitFor({ state: 'hidden' })
    await page.getByText('What was the context?').click()
    const message = page.getByLabel('Message', { exact: true })
    const askAI = page.locator('.top').getByRole('button', { name: 'Ask AI' })
    assert.equal(await message.inputValue(), 'What was the context?')
    await message.press('Enter')
    await page.getByText('Working locally…').waitFor()
    await page.getByLabel('Close chat').click()
    await message.waitFor({ state: 'hidden' })
    const reply = page.waitForResponse('**/api/chat')
    firstReply.resolve()
    await reply
    await askAI.click()
    await page.locator('.markdown .cite').waitFor()
    assert.equal('Dispatch ' + chatStory, await page.locator('.reader h1').innerText())
    assert.equal(await page.locator('.markdown img').count(), 0)
    await message.fill('What happened next?')
    await page.keyboard.press('Escape')
    await askAI.click()
    assert.equal(await message.inputValue(), 'What happened next?')
    const followup = page.waitForRequest('**/api/chat')
    await message.press('Enter')
    const payload = (await followup).postDataJSON()
    assert.equal(payload.id, chatStory)
    assert.deepEqual(
      payload.messages.map((m: { role: string }) => m.role),
      ['user', 'assistant', 'user'],
    )
    await page.locator('.chat .msg.assistant').nth(1).waitFor()
    await page.keyboard.press('Escape')
    await page.getByText('Back to Reading queue').click()
    await askAI.click()
    await page.locator('.chat .msg.assistant').nth(1).waitFor()
    assert.equal(await page.locator('.chat .context').count(), 0)
    await message.fill('A new draft')
    await page.getByRole('button', { name: 'New chat' }).click()
    assert.equal(await message.inputValue(), '')
    assert.equal(await page.locator('.chat .msg').count(), 0)
    await page.keyboard.press('Escape')
    await page.locator('nav>button').filter({ hasText: 'Saved' }).click()
    await rows.first().waitFor()
    assert.equal(await rows.count(), 1)
    await page.getByTitle('Track topic').click()
    await page.getByPlaceholder('e.g. Open source software').fill('Weather')
    await page.locator('dialog .primary').click()
    await page.locator('nav').getByText('Weather').waitFor()
    const newSite = 'https://publication.example/'
    const feedUrl = newSite + 'rss'
    await page.route('**/api/tool/discover_sources', (route) =>
      route.fulfill({
        json: [
          { name: 'New journal', url: feedUrl, via: 'Science', independent: true },
          { name: 'linked.example', url: 'https://linked.example', via: 'Sample' },
        ],
      }),
    )
    let follows = 0
    await page.route('**/api/tool/follow', (route) => {
      follows++
      return route.fulfill({ json: { name: 'New journal', added: 1 } })
    })
    let lastPreview: { url: string; selector?: string; unseenOnly?: boolean } | undefined
    let retry = true
    await page.route('**/api/tool/preview_feed', (route) => {
      lastPreview = route.request().postDataJSON()
      if (lastPreview?.url === 'https://linked.example' && retry) {
        retry = false
        return route.fulfill({ status: 400, json: { error: 'No feed found' } })
      }
      return route.fulfill({
        json: {
          name: 'New journal',
          site: newSite,
          url: feedUrl,
          count: 1,
          kind: 'RSS',
          articles: [
            {
              title: 'New science',
              url: newSite + 'one',
              excerpt: 'A field report',
              published: Date.now(),
            },
          ],
        },
      })
    })
    await page.context().route(newSite + '**', (route) => route.fulfill({ body: 'Publication' }))
    await page.locator('nav').getByText('Discover', { exact: true }).click()
    await page.getByText('A field report').waitFor()
    assert.equal(await rows.count(), 0)
    assert.deepEqual(lastPreview, { url: feedUrl, unseenOnly: true })
    for (const [name, url] of [
      ['Open site', newSite],
      ['New science', newSite + 'one'],
    ]) {
      const popup = page.waitForEvent('popup')
      await page.getByRole('link', { name }).click()
      const tab = await popup
      await tab.waitForURL(url)
      await tab.close()
    }
    await page.getByRole('button', { name: 'Preview & add' }).click()
    const preview = page.locator('dialog .feed-preview')
    await preview.getByText('New science').waitFor()
    assert.equal(await preview.getByText('Open site').getAttribute('href'), newSite)
    await page.keyboard.press('Escape')
    await page.locator('.linked-site button').click()
    await page.getByRole('button', { name: /No feed found.*Retry/ }).click()
    await preview.waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'From my sources' }).click()
    await page.getByLabel('Sort stories').waitFor()
    await page.getByRole('button', { name: 'Add source', exact: true }).last().click()
    await page.getByText('Start with future posts only').waitFor()
    const address = page.getByLabel('Website, feed or profile')
    await address.fill(feedUrl)
    await address.press('Enter')
    await preview.waitFor()
    await address.fill(newSite)
    assert.equal(await preview.count(), 0)
    await page.getByText('Custom link selector').click()
    await page.getByLabel('CSS selector for article links').fill('main a')
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await preview.waitFor()
    assert.deepEqual(lastPreview, { url: newSite, selector: 'main a' })
    await page.keyboard.press('Escape')
    assert.equal(follows, 0)
    await page.getByRole('button', { name: 'Ask AI' }).click()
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
      if (section === 'People & topics') {
        await page.getByLabel('Entity', { exact: true }).fill('Jo Díaz')
        await page.getByLabel('Entity', { exact: true }).press('Enter')
        await page.getByTitle(/Look up Jo Díaz on Wikidata/).click()
        await mastodon.waitFor()
        await page.getByRole('button', { name: 'Track mentions' }).waitFor()
        await page.getByLabel('Entity', { exact: true }).fill('Jane Austen')
        await page.getByLabel('Entity', { exact: true }).press('Enter')
        await page.getByTitle(/Look up Jane Austen on Wikidata/).waitFor()
        assert.equal(await mastodon.count(), 0)
        await page.goBack()
        await page.getByTitle(/Look up Jo Díaz on Wikidata/).waitFor()
        assert.equal(await page.getByLabel('Entity', { exact: true }).inputValue(), 'Jo Díaz')
      }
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

    const search = page.getByLabel('Search stories')
    await search.fill('Dispatch')
    await search.press('Enter')
    await page.getByRole('heading', { name: 'Search results' }).waitFor()
    await rows.nth(1).waitFor()
    const first = await rows.first().locator('h2').innerText()
    const second = await rows.nth(1).locator('h2').innerText()
    const readerTitle = page.locator('.reader h1')
    // Arriving late must not reopen an article after the reader has gone back.
    const pending = Promise.withResolvers<void>()
    await page.route(
      '**/api/tool/article',
      async (route) => {
        await pending.promise
        await route.continue()
      },
      { times: 1 },
    )
    const articleRequest = page.waitForRequest('**/api/tool/article')
    await rows.first().locator('h2').click()
    await articleRequest
    await page.goBack()
    await rows.first().waitFor()
    const late = page.waitForResponse('**/api/tool/article')
    pending.resolve()
    await late
    await page.goForward()
    await readerTitle.getByText(first, { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await rows.first().waitFor()
    await rows.first().locator('h2').click()
    await page.getByLabel('Next story').click()
    await readerTitle.getByText(second, { exact: true }).waitFor()
    await page.goBack()
    await readerTitle.getByText(first, { exact: true }).waitFor()
    await page.goForward()
    await readerTitle.getByText(second, { exact: true }).waitFor()
    await page.getByText('Back to Search results').click()
    await rows.first().waitFor()
    assert.equal(await search.inputValue(), 'Dispatch')
    await page.goBack()
    await page.getByText('Sync offline copy').waitFor()
    assert.equal(await search.inputValue(), '')
    await page.goForward()
    await page.getByRole('heading', { name: 'Search results' }).waitFor()
    assert.equal(await search.inputValue(), 'Dispatch')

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
    await page.getByText('Back to All stories').waitFor()
    await page.goBack()
    await restored
    await rows.nth(62).waitFor()
    await page.waitForFunction(() => {
      const row = document.querySelector('article:last-of-type')?.getBoundingClientRect()
      return row && row.top < innerHeight && row.bottom > 0
    })
    assert.deepEqual(offsets, [0, 30, 30, 60, 0, 30, 60])
    await page.goForward()
    await readerTitle.getByText('Dispatch 63', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await rows.nth(62).waitFor()

    await page.setViewportSize({ width: 390, height: 820 })
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav').getByText('Discover', { exact: true }).click()
    await page.getByText('A field report').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByRole('button', { name: 'Preview & add' }).click()
    await preview.waitFor()
    assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.getByRole('button', { name: 'Follow source' }).click()
    await preview.waitFor({ state: 'hidden' })
    assert.equal(follows, 1)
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
    const social = new DatabaseSync(process.env.READER_DB)
    const images = ['Over the river', 'From the bridge'].map((alt) => ({
      alt,
      thumb: 'https://cdn.bsky.app/img/thumb',
      fullsize: 'https://cdn.bsky.app/img/full',
    }))
    social
      .prepare('update stories set image=?,gallery=?')
      .run(images[0].fullsize, JSON.stringify(images))
    social.close()
    await page.context().route('**/image/**', (route) => route.fulfill({ path: 'public/mark.svg' }))
    const edited = await page.request.post('http://127.0.0.1:' + PORT + '/api/tool/edit_source', {
      data: { id: 1, category: 'social' },
    })
    assert.ok(edited.ok())
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.first().getByText('2 images').waitFor()
    await page.locator('.social-posts summary').first().click()
    const post = page.locator('.social-posts[open] button').first()
    await post.locator('img[src$="/thumb"]').waitFor()
    const title = await post.locator('span').innerText()
    await post.click()
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    await page.getByAltText('Over the river').waitFor()
    await page.getByAltText('From the bridge').waitFor()
    assert.equal(await page.locator('.post-images img').count(), 2)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav').getByText('News Map', { exact: true }).click()
    await page.locator('.news-country').first().waitFor({ state: 'attached' })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const shared = new DatabaseSync(process.env.READER_DB)
    shared.exec(`insert into sources(id,name,url,site,mode,kind) values
      (2,'Robin','https://social.example/@r.rss','https://social.example/@r','auto','Mastodon'),
      (3,'Kim','https://bsky.app/profile/kim/rss','https://bsky.app/profile/kim','auto','Bluesky')`)
    const share =
      shared.prepare(`insert into stories(source,title,url,excerpt,published,arrived,image,media,fingerprint)
      values(?,'Reading today',?,?,?,?,'','','shared')`)
    const url = 'https://news.example/' + 'a'.repeat(90)
    share.run(2, 'https://social.example/@r/7', url + '#section', Date.now(), Date.now())
    share.run(
      3,
      'https://bsky.app/profile/kim/post/2',
      url + '?utm_source=social',
      Date.now(),
      Date.now(),
    )
    shared.close()
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav').getByText('Shared links').click()
    const links = page.locator('.shared-link')
    await links.getByText('Robin · Mastodon').waitFor()
    await links.getByText('Kim · Bluesky').waitFor()
    assert.equal(await links.count(), 1)
    await page.goBack()
    await page.locator('.news-country').first().waitFor({ state: 'attached' })
    assert.equal(new URL(page.url()).hash, '#news-map')
    await page.goForward()
    await links.getByText('Kim · Bluesky').waitFor()
    assert.equal(new URL(page.url()).hash, '#shared')
    assert.equal(await links.locator('a').first().getAttribute('href'), url)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByText('Multiple accounts').click()
    await page.getByText('Manage accounts').click()
    await page.getByLabel('Find account').fill('Robin')
    const limit = page.getByLabel('Link limit for Robin on Mastodon')
    await limit.selectOption('0')
    await page.getByText(/No shared links match/).waitFor()
    await page.reload()
    await links.getByText('Kim · Bluesky').waitFor()
    assert.equal(await links.locator('.shared-by a').count(), 1)
    await page.getByText('Manage accounts').click()
    assert.equal(await limit.inputValue(), '0')
    await limit.selectOption('3')
    await links.getByText('Robin · Mastodon').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.context().setOffline(true)
    await page.reload()
    await page.getByText('Saved articles').waitFor()
    await page.locator('.desk-entry').first().click()
    await page.getByText('Offline test').waitFor()
    await page.getByText('A detailed article in this issue').waitFor()
    await page.goBack()
    await page.getByText('Saved articles').waitFor()
    await page.goForward()
    await page.getByText('Offline test').waitFor()
    await page.getByText('← Saved').click()
    await page.getByText('Saved articles').waitFor()
    assert.deepEqual(errors, [])
    console.log('Desktop and mobile reader checks passed')
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
