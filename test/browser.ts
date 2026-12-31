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
// Previously saved views must still work without their built-in shortcuts.
for (const [view, name] of Object.entries({
  home: 'My picks',
  quiet: 'Priority inbox',
  history: 'Previously read',
  discover: 'Unfamiliar stories',
})) {
  run(
    'insert into saved_queries(name,state) values(?,?)',
    name,
    JSON.stringify({ mode: 'browse', filter: { view, minPriority: view === 'quiet' ? 5 : 1 } }),
  )
}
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
    const reconnect = await (await page.request.post(refreshUrl, { data: { mode: 'reconnect' } })).json()
    assert.equal(reconnect.started, due.started)
    assert.equal(reconnect.offline, false)
    let offline = false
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
          lastSuccess: Date.now() - 2 * 3600000,
          failedCount: 2,
          offline,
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
    const exploreHeading = page.locator('.explore-heading')
    const showRead = exploreHeading.getByRole('button', { name: 'Show read', exact: true })
    const hideRead = exploreHeading.getByRole('button', { name: 'Hide read', exact: true })
    await rows.first().waitFor()
    await hideRead.waitFor()
    await page.getByRole('heading', { name: 'All stories', exact: true }).waitFor()
    await exploreHeading.getByText('63 stories', { exact: true }).waitFor()
    const sidebar = page.locator('nav')
    const headlines = page.locator('.gr-headline')
    await headlines.nth(59).waitFor()
    const readerView = page.getByRole('button', { name: 'Reader view', exact: true })
    const storyView = page.getByRole('button', { name: 'Story view', exact: true })
    assert.equal(await readerView.getAttribute('aria-pressed'), 'true')
    const explore = exploreHeading.getByRole('button', { name: 'Explore', exact: true })
    assert.equal(await explore.getAttribute('aria-expanded'), 'false')
    await page.setViewportSize({ width: 390, height: 820 })
    assert.ok(await headlines.first().evaluate((el) => el.getBoundingClientRect().bottom < innerHeight))
    await page.setViewportSize({ width: 1280, height: 720 })
    await explore.click()
    assert.equal(await sidebar.getByText('Rag Reader').count(), 0)
    await sidebar.getByText('News Map').waitFor()
    await sidebar.getByText('Starred items').waitFor()
    await sidebar.getByText('Tools').waitFor()
    await page.getByTitle('Browse YouTube').click()
    await headlines.nth(59).waitFor()
    await page.getByRole('heading', { name: 'YouTube', exact: true }).waitFor()
    await hideRead.click()
    await exploreHeading.getByText('3 stories', { exact: true }).waitFor()
    // Layout changes are local. Keep the current query, drafts, controls and browser entry.
    const listRequests: string[] = []
    page.on('request', (r) => {
      if (/\/api\/tool\/(browse|reader_stream|library)$/.test(r.url())) listRequests.push(r.url())
    })
    const layoutBar = page.getByRole('group', { name: 'Story layout' })
    const layoutPosition = await layoutBar.boundingBox()
    const beforeLayout = await page.evaluate(() => [location.href, history.length, history.state])
    const searchDraft = page.getByLabel('Search stories', { exact: true })
    await searchDraft.fill('Draft search')
    await storyView.click()
    await showRead.waitFor()
    await page.locator('.storyLink').first().waitFor()
    for (const name of ['Compact view', 'Grid view', 'Reader view']) {
      await page.getByRole('button', { name, exact: true }).click()
      await showRead.waitFor()
      assert.deepEqual(await layoutBar.boundingBox(), layoutPosition)
      assert.equal(await searchDraft.inputValue(), 'Draft search')
      assert.equal(await explore.getAttribute('aria-expanded'), 'true')
      assert.equal(await rows.count(), 3)
    }
    await headlines.nth(2).waitFor()
    assert.equal(await headlines.count(), 3)
    assert.deepEqual(
      await page.evaluate(() => [location.href, history.length, history.state]),
      beforeLayout,
    )
    assert.deepEqual(listRequests, [])
    await searchDraft.fill('')
    await showRead.click()
    await headlines.nth(59).waitFor()
    await sidebar.locator('[data-scope=all]').click()
    await storyView.click()
    await page.locator('.storyLink').first().waitFor()
    assert.equal(await sidebar.locator('[data-scope=all] small').innerText(), '3')
    const openTool = async (name: string) => {
      const tools = sidebar.getByRole('button', { name: 'Tools', exact: true })
      if ((await tools.getAttribute('aria-expanded')) === 'false') await tools.click()
      await sidebar.getByText(name, { exact: true }).click()
    }
    const previouslyRead = sidebar.getByText('Previously read', { exact: true })
    const myPicks = sidebar.getByText('My picks', { exact: true })
    const youtube = page.getByTitle('Browse YouTube')
    assert.equal(await youtube.locator('small').innerText(), '3')
    assert.equal(await youtube.getAttribute('title'), 'Browse YouTube · 3 unread · 1 source')
    await page.getByRole('button', { name: 'Sync status and options' }).click()
    await page.getByRole('button', { name: 'Refresh all' }).click()
    await page.getByText('1 of 3 sources · 1 new story').waitFor()
    await page.getByRole('button', { name: 'Hide refresh progress' }).click()
    for (const label of [
      'Reading queue',
      'Saved',
      'Skipped',
      'For you',
      'Never miss',
      'Discover',
      'History',
      'Local news',
    ])
      assert.equal(await page.locator('nav').getByText(label, { exact: true }).count(), 0)
    await page.getByTitle('Browse YouTube').click()
    await hideRead.click()
    await exploreHeading.getByText('3 stories', { exact: true }).waitFor()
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
    const localLoad = page.waitForRequest('**/api/tool/reader_stream')
    await reload.click()
    await localLoad
    assert.deepEqual(modes, ['all'])
    await page.getByRole('button', { name: 'Sync now' }).click()
    await page.getByText('2 sources waiting to retry').waitFor()
    assert.match(await page.getByRole('button', { name: 'Sync now' }).innerText(), /Last sync 2h/)
    await page.getByRole('button', { name: 'Dismiss refresh' }).click()
    assert.deepEqual(modes, ['all', 'due'])
    offline = true
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText(/Waiting for network/).waitFor()
    offline = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await page.getByText(/Last sync 2h/).waitFor()
    assert.equal(modes.at(-1), 'reconnect')
    assert.equal(await page.getByRole('button', { name: 'Dismiss refresh' }).count(), 0)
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
    await showRead.click()
    await rows.first().getByText('Dispatch 63', { exact: true }).waitFor()
    assert.equal(await sort.inputValue(), 'oldest')
    await hideRead.click()
    await rows.first().getByText('Dispatch 3', { exact: true }).waitFor()
    await page.goBack()
    await rows.first().getByText('Dispatch 63', { exact: true }).waitFor()
    await page.goBack()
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
    const dialog = page.getByRole('dialog')
    await page.route('**/api/tool/review_source_rules', async (route) => {
      const { source, config } = route.request().postDataJSON()
      const response = await page.request.post(
        'http://127.0.0.1:' + PORT + '/api/tool/preview_source_rules',
        {
          data: { source, config: { ...config, defaultTags: ['dispatches'] } },
        },
      )
      return route.fulfill({ json: { ...(await response.json()), reason: 'Recurring dispatches.' } })
    })
    await page.locator('.source-options summary').first().click()
    await page.locator('.sourcefilter').getByText('Review rules with AI').click()
    await dialog.getByText('Recurring dispatches.').waitFor()
    assert.equal(await dialog.getByLabel('Default tags').inputValue(), 'dispatches')
    await dialog.getByText('Undo AI changes').click()
    assert.equal(await dialog.getByLabel('Default tags').inputValue(), '')
    assert.ok(await dialog.getByText('Save rules').isDisabled())
    await page.keyboard.press('Escape')
    await page.locator('.sourcefilter').getByText('Rules', { exact: true }).click()
    await dialog.getByLabel('Default tags').fill('daily, news')
    await dialog.getByText('Add rule', { exact: true }).click()
    await dialog.getByLabel('Rule name').fill('Top story')
    await dialog.getByLabel('Condition').selectOption('regex')
    await dialog.getByLabel('Pattern').fill('^Dispatch 1$')
    await dialog.getByLabel('Add tags').fill('first')
    await dialog.getByLabel('Reading priority').selectOption('lead')
    await dialog.getByLabel('Mark as read').check()
    await dialog.getByText('Preview', { exact: true }).click()
    await dialog.getByText(/1 of 63 stories match/).click()
    await dialog.getByText(/After · lead priority · read .*#first/).waitFor()
    await dialog.getByText('Save rules').click()
    await dialog.getByText('Rules saved').waitFor()
    await page.keyboard.press('Escape')
    await rows.first().getByText('Dispatch 2', { exact: true }).waitFor()
    await showRead.click()
    await rows.first().getByLabel('Already read').waitFor()
    await hideRead.click()
    await rows.first().getByText('Dispatch 2', { exact: true }).waitFor()
    await openTool('Rules')
    await dialog.getByRole('button', { name: /Sample/ }).click()
    await dialog.getByText(/1. Top story/).click()
    await page.setViewportSize({ width: 390, height: 820 })
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.setViewportSize({ width: 1280, height: 720 })
    await dialog.getByLabel('Delete rule').click()
    await dialog.getByLabel('Default tags').fill('')
    await dialog.getByText('Save rules').click()
    await dialog.getByText('Rules saved').waitFor()
    await page.keyboard.press('Escape')
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    const locale = page.getByLabel('Locale for Sample')
    assert.equal(await locale.inputValue(), 'en-US')
    await locale.selectOption('nl-NL')
    const languageFilter = exploreHeading.getByLabel('Source language or locale')
    await languageFilter.selectOption('nl')
    await rows.first().waitFor()
    await locale.selectOption('en-GB')
    await exploreHeading.getByText('0 stories', { exact: true }).waitFor()
    await languageFilter.selectOption('en-GB')
    await rows.first().waitFor()
    await languageFilter.selectOption('')
    const group = page.getByLabel('Source group for Sample')
    await group.selectOption('News')
    const section = page.getByLabel('News section for Sample')
    await section.selectOption('technology')
    await rows.first().getByText('Technology', { exact: true }).waitFor()
    assert.equal(await page.locator('nav>button').first().getAttribute('aria-label'), 'All stories')
    const neverMiss = sidebar.getByText('Priority inbox', { exact: true })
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
    await page.getByLabel('Minimum source priority', { exact: true }).selectOption('1')
    await page.locator('.tabs').getByText('News', { exact: true }).click()
    await page.locator('.news-filters').getByText('Technology').click()
    await rows.nth(2).getByText('Technology', { exact: true }).waitFor()
    await page.locator('.news-filters').getByText('Other news').click()
    await page.getByText('No results').waitFor()
    await openTool('Newspaper')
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
    await page.locator('.tabs').getByText('News', { exact: true }).click()
    await hideRead.click()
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
    await openTool('Newspaper')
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
    await previouslyRead.click()
    assert.equal(await page.locator('.hide-read').count(), 0)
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
    await openTool('Morning edition')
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
    await openTool('Sync dashboard')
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
    // Exercise missing, broken and working photos in the same grid.
    await page.route(
      '**/api/tool/reader_stream',
      async (route) => {
        const result = await (await route.fetch()).json()
        result.stories[0].source = 99
        result.stories[1].image = true
        result.stories[2].image = true
        return route.fulfill({ json: result })
      },
      { times: 1 },
    )
    await page.route('**/icon/99', (route) => route.fulfill({ path: 'public/mark.svg' }))
    await page.route('**/image/2', (route) => route.abort())
    await page.route('**/image/3', (route) => route.fulfill({ path: 'public/mark.svg' }))
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.first().waitFor()
    await page.getByText('63 stories', { exact: true }).waitFor()
    assert.equal(new URL(page.url()).hash, '#all')
    await page.getByTitle('Grid view').click()
    await page
      .locator('.story-grid article')
      .first()
      .locator('.source-cover img[src="/icon/99"]')
      .waitFor()
    await rows.nth(1).locator('.source-cover .monogram').waitFor()
    await rows.nth(2).locator('.photo img').waitFor()
    await page.unroute('**/icon/99')
    await page.unroute('**/image/2')
    await page.unroute('**/image/3')
    await page.locator('.explorer').getByText('24h').click()
    await page.getByText('23 stories', { exact: true }).waitFor()
    const timeLabel = page.locator('.time-labels strong')
    const summary = dialog.locator('.query-summary')
    const saveButton = page.locator('.explorer').getByText('Save query', { exact: true })
    assert.equal(await timeLabel.textContent(), 'Past 24h')
    assert.match(await page.locator('.explorer .plot-axis span').first().innerText(), /\d:\d\d/)
    await saveButton.click()
    await summary.getByText('Past 24h').waitFor()
    await dialog.getByLabel('Close dialog').click()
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
      assert.match(await timeLabel.innerText(), side === 'left' ? /ago – Now$/ : /ago – .*ago$/)
      await page.mouse.up()
    }
    await dragTime('left', 0.48)
    await page.getByText('12 stories', { exact: true }).waitFor()
    assert.equal(await upper.getAttribute('aria-valuetext'), 'Now')
    const timePreview = await timeLabel.innerText()
    await saveButton.click()
    await summary.getByText(timePreview + ' (24h preset)', { exact: true }).waitFor()
    await dialog.getByLabel('Close dialog').click()
    const ageMs = async (input: typeof lower) =>
      Number(await input.getAttribute('max')) - Number(await input.inputValue())
    const fromAge = await ageMs(lower)
    await dragTime('right', 0.77)
    await page.getByText('7 stories', { exact: true }).waitFor()
    assert.equal(await ageMs(lower), fromAge)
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
    await page.locator('.explorer .plot-bars button:enabled').first().click()
    await timeLabel.getByText('Fixed dates').waitFor()
    await page.locator('.explorer').getByText('Updating…').waitFor({ state: 'hidden' })
    const fixedDates = await rail
      .locator('input')
      .evaluateAll((handles: HTMLInputElement[]) =>
        handles.map((h) => new Date(+h.value).toLocaleString()).join(' – '),
      )
    await saveButton.click()
    await summary.getByText(fixedDates, { exact: true }).waitFor()
    await dialog.getByLabel('Close dialog').click()
    await page.locator('.explorer').getByText('24h').click()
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
    await page.getByText('2 stories', { exact: true }).waitFor()
    await rows.first().getByText('Dispatch 2', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await page.getByRole('button', { name: 'Show read' }).click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    await storyView.click()
    await rows.first().getByLabel('Already read').waitFor()
    assert.equal(await page.locator('.source-cover').count(), 0)
    await rows.first().getByTitle('Mark unread', { exact: true }).click()
    await rows.first().getByTitle('Mark read', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Explore', exact: true }).click()
    await page.getByLabel('Minimum source priority', { exact: true }).selectOption('2')
    await page.locator('.explorer .filter-toggle').click()
    const tagSearch = page.getByLabel('Filter by tag')
    const options = page.locator('.filter-body')
    await options.getByText('🇬🇧 en-GB', { exact: false }).waitFor()
    const languages = options.getByRole('group', { name: 'Languages', exact: true })
    await languages.getByText('English 63').click()
    assert.equal(await languageFilter.inputValue(), 'en')
    await page.locator('.facets [data-tag=language]').getByLabel('Exclude English').click()
    await page.getByText('0 stories', { exact: true }).waitFor()
    await languageFilter.selectOption('en-GB')
    await page.getByText('63 stories', { exact: true }).waitFor()
    await rows.first().locator('[data-tag=language]').click()
    assert.equal(await languageFilter.inputValue(), 'en')
    await page.getByLabel('Clear filter English').click()
    await languages.getByText('English 63').waitFor()
    await options
      .getByText(/Short form/)
      .first()
      .waitFor()
    const cloud = options.getByRole('group', { name: 'Tag cloud' })
    const cloudButton = options.getByRole('button', { name: 'Tag cloud' })
    const groupedButton = options.getByRole('button', { name: 'Grouped tags' })
    await cloudButton.click()
    const cloudItems = await cloud.locator('button:first-child').evaluateAll((nodes) =>
      nodes.map((el) => ({
        text: el.firstChild!.textContent!.trim().replace(/^[#@]|^🇬🇧 /u, ''),
        size: parseFloat(getComputedStyle(el).fontSize),
        count: Number(el.querySelector('small')!.textContent),
      })),
    )
    const names = cloudItems.map((t) => t.text)
    assert.ok(
      names.includes('English') &&
        names.includes('en-GB') &&
        names.includes('Sample') &&
        names.includes('transport'),
    )
    assert.deepEqual(
      names,
      [...names].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    )
    const byCount = cloudItems.sort((a, b) => a.count - b.count)
    assert.ok(byCount[0].size < byCount.at(-1)!.size)
    for (const [i, t] of byCount.entries()) {
      if (i)
        assert.equal(Math.sign(t.size - byCount[i - 1].size), Math.sign(t.count - byCount[i - 1].count))
    }
    await tagSearch.fill('#trans')
    assert.equal(await cloud.locator('.cloud-tag').count(), 1)
    await cloud.getByText(/#transport/).click()
    await page.getByText('2 stories', { exact: true }).waitFor()
    await groupedButton.click()
    await options.locator('.tag-options').first().waitFor()
    await page.getByLabel('Clear filter #transport').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    await tagSearch.fill(' #Transport ')
    await tagSearch.press('Enter')
    await page.getByText('2 stories', { exact: true }).waitFor()
    const keywordToggle = page.getByRole('button', { name: 'Exclude #transport', exact: true })
    await keywordToggle.click()
    await page.getByText('61 stories', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Include #transport', exact: true }).click()
    await page.getByText('2 stories', { exact: true }).waitFor()
    await page.getByLabel('Clear filter #transport').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    await tagSearch.fill('-#transport')
    await tagSearch.press('Enter')
    await page.getByText('61 stories', { exact: true }).waitFor()
    await lower.press('PageUp')
    await upper.press('PageDown')
    await priority.press('ArrowRight')
    await page.getByText('Skim or higher').waitFor()
    const savedBounds = [await ageMs(lower), await ageMs(upper)]
    const savedStart = Number(await lower.inputValue())
    const savedWindow = await timeLabel.innerText()
    await saveButton.click()
    await summary.getByText(savedWindow, { exact: true }).waitFor()
    await summary.getByText('Skim or higher').waitFor()
    await summary.getByText('2 and up').waitFor()
    await page.getByLabel('Query name').fill('Without transport')
    await page.locator('dialog').getByRole('button', { name: 'Save query', exact: true }).click()
    const savedQuery = page.locator('nav').getByText('Without transport', { exact: true })
    await savedQuery.waitFor()
    const briefCalls: number[] = []
    const original = 'https://example.org/dispatch'
    await page.context().route(original, (route) => route.fulfill({ body: 'Original article' }))
    await page.route('**/api/tool/brief_query', (route) => {
      briefCalls.push(route.request().postDataJSON().id)
      if (briefCalls.length === 1) return route.fulfill({ status: 400, json: { error: 'Offline' } })
      const source = { id: 1, title: 'Dispatch 1', name: 'Sample', url: original }
      return route.fulfill({
        json: {
          count: 30,
          highlights: [{ heading: 'Lead story', summary: 'Why it matters.', source }],
          also: [{ point: 'A smaller development.', source: { ...source, id: 2 } }],
        },
      })
    })
    assert.equal(await page.locator('nav').getByText('TL;DR').count(), 0)
    const queryBrief = page
      .locator('main .heading')
      .getByRole('button', { name: 'TL;DR for Without transport' })
    await queryBrief.click()
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await dialog.getByText('Why it matters.').waitFor()
    assert.deepEqual(briefCalls, [5, 5])
    assert.deepEqual(await dialog.locator('h3').allTextContents(), ['Lead story', 'In brief'])
    const originals = dialog.getByRole('link')
    assert.equal(await originals.count(), 2)
    assert.equal(await originals.last().getAttribute('target'), '_blank')
    const [opened] = await Promise.all([page.waitForEvent('popup'), originals.first().click()])
    assert.equal(opened.url(), original)
    await opened.close()
    await dialog.getByLabel('Close dialog').click()
    await page.locator('.explorer').getByText('Reset all').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
    assert.equal(await priority.inputValue(), '0')
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '1')
    assert.equal(await queryBrief.count(), 0)
    await savedQuery.click()
    await queryBrief.waitFor()
    await page.getByRole('button', { name: 'Include #transport', exact: true }).waitFor()
    assert.equal(await priority.inputValue(), '1')
    await page.locator('.explorer').getByText('Updating…').waitFor({ state: 'hidden' })
    assert.deepEqual([await ageMs(lower), await ageMs(upper)], savedBounds)
    const reopenedStart = Number(await lower.inputValue())
    assert.ok(reopenedStart > savedStart)
    const refresh = page.waitForResponse('**/api/tool/reader_stream')
    await savedQuery.click()
    await refresh
    await page.locator('.explorer').getByText('Updating…').waitFor({ state: 'hidden' })
    assert.ok(Number(await lower.inputValue()) > reopenedStart)
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '2')
    await page.locator('.explorer').getByText('Reset all').click()
    await page.getByText('63 stories', { exact: true }).waitFor()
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
    await previouslyRead.click()
    await page.getByTitle('Mark unread', { exact: true }).first().click()
    await page.getByTitle('Browse News').click()
    await page.locator('.tabs').getByText('Opinion').click()
    await page.getByText('No results').waitFor()
    await exploreHeading.getByText('Reset all').click()
    await page.locator('.shelf [aria-expanded=false]').first().click()
    await page.locator('.shelf').getByTitle('Sample').click()
    await page.locator('.source-options summary').first().click()
    assert.equal(await group.inputValue(), 'News')
    await group.selectOption('Blogs')
    await page.getByTitle('Browse Blogs').waitFor()
    await page.locator('.source-topics').getByText('#transport · 2').click()
    await page.getByText('Clear tags').click()
    await page.getByLabel('Add source tag').fill('Science')
    await page.getByLabel('Add source tag').press('Enter')
    await page.getByRole('button', { name: 'Remove tag science' }).waitFor()
    // Narrow screens show just the first two shortcuts, one of each kind.
    const shortcuts = page.locator('.facets .hint')
    await shortcuts
      .nth(0)
      .filter({ hasText: /#transport/ })
      .waitFor()
    await shortcuts
      .nth(1)
      .filter({ hasText: /@science/ })
      .waitFor()
    await page.locator('.filter-toggle').click()
    const sourceTags = options.getByRole('group', { name: 'Source tags' })
    await sourceTags.getByText('@science 63').waitFor()
    await options.getByLabel('Exclude English', { exact: true }).click()
    await exploreHeading.getByText('0 stories', { exact: true }).waitFor()
    await sourceTags.getByText('@science 0').waitFor()
    await options.getByText('#transport 0').waitFor()
    await options.getByText('Sample 0').waitFor()
    await cloudButton.click()
    await tagSearch.fill('@sci')
    await cloud.getByText('@science 0').waitFor()
    assert.equal(await cloud.locator('.cloud-tag').count(), 1)
    await exploreHeading.getByText('Explore all stories').click()
    await cloud.getByText('@science 63').waitFor()
    await page.goBack()
    await cloud.getByText('@science 0').waitFor()
    await tagSearch.fill('')
    await groupedButton.click()
    await page.getByLabel('Clear filter English').click()
    await sourceTags.getByText('@science 63').waitFor()
    const tagColors = async () =>
      options
        .locator('[data-tag]')
        .evaluateAll((nodes) =>
          Object.fromEntries(
            nodes.map((el) => [el.getAttribute('data-tag'), getComputedStyle(el).color]),
          ),
        )
    await options.locator('[data-tag=source]').first().waitFor()
    await cloudButton.click()
    await cloud.getByText(/@science/).waitFor()
    for (const mode of ['light', 'dark'] as const) {
      await page.getByLabel('Appearance').selectOption(mode)
      await page.locator('html[data-theme=' + mode + ']').waitFor({ state: 'attached' })
      const colors = await tagColors()
      assert.equal(
        new Set(
          [
            colors.keyword,
            colors.language,
            colors.locale,
            colors.length,
            colors.source,
            colors.publisher,
          ].filter(Boolean),
        ).size,
        6,
      )
    }
    await cloud.getByRole('button', { name: 'Exclude science' }).click()
    await groupedButton.click()
    await page.getByText('No results').waitFor()
    await page.getByText('Clear tags').click()
    await rows.first().waitFor()
    await myPicks.click()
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
    async function markSampleStories(action: 'read' | 'unread') {
      for (const id of [1, 2, 3]) {
        const response = await page.request.post('http://127.0.0.1:' + PORT + '/api/tool/feedback', {
          data: { id, action },
        })
        assert.ok(response.ok())
      }
    }
    await markSampleStories('read')
    await page.reload()
    await page.getByText('You’re caught up').waitFor()
    await page.setViewportSize({ width: 390, height: 820 })
    assert.ok(await showRead.isVisible())
    assert.equal(
      await page
        .locator('.empty')
        .getByText(/show read/i)
        .count(),
      0,
    )
    await exploreHeading.getByRole('button', { name: 'Explore', exact: true }).click()
    await showRead.click()
    await rows.nth(2).getByLabel('Already read').waitFor()
    await page.setViewportSize({ width: 1280, height: 720 })
    assert.equal(await rows.count(), 3)
    assert.equal(await neverMiss.innerText(), 'Priority inbox')
    await sort.selectOption('latest')
    await page.locator('.tabs').getByText('Articles', { exact: true }).click()
    await hideRead.click()
    await page.getByText('No results').waitFor()
    await showRead.click()
    await rows.first().getByText('Dispatch 1', { exact: true }).waitFor()
    assert.equal(await sort.inputValue(), 'latest')
    assert.equal(await page.locator('.tabs .chosen').innerText(), 'Articles')
    await exploreHeading.getByText('Reset all').click()
    await page.getByText('You’re caught up').waitFor()
    await page.getByRole('heading', { name: 'Priority inbox' }).waitFor()
    await exploreHeading.getByRole('button', { name: 'Explore', exact: true }).click()
    await markSampleStories('unread')
    await page.getByTitle('Browse Blogs').click()
    assert.equal(await page.getByLabel('Minimum source priority', { exact: true }).inputValue(), '5')
    await page.locator('article h2').first().getByText('Dispatch 1', { exact: true }).waitFor()
    assert.equal(await page.getByTitle(/Skip without|Save for later|Remove bookmark/).count(), 0)
    await rows.first().locator('h2').click()
    await page.getByText('A detailed article in this issue').waitFor()
    assert.equal(await page.getByTitle(/Skip without|Save for later|Remove bookmark/).count(), 0)
    await page.keyboard.press('s')
    await page.keyboard.press('x')
    await page.locator('.reader h1').getByText('Dispatch 1', { exact: true }).waitFor()
    await page.getByText('How this was classified').click()
    await page.getByText('No recorded decisions for this story.').waitFor()
    await page.getByText('Translate to English', { exact: false }).first().waitFor()
    assert.deepEqual(insights, [])
    await page.getByRole('button', { name: 'TL;DR', exact: true }).click()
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
    await page.getByRole('button', { name: 'Negate tag book' }).click()
    await page.getByRole('button', { name: 'Make positive book' }).click()
    await page.getByRole('button', { name: 'Negate tag book' }).waitFor()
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
    await page.getByText('Back to Blogs').click()
    await askAI.click()
    await page.locator('.chat .msg.assistant').nth(1).waitFor()
    assert.equal(await page.locator('.chat .context').count(), 0)
    await message.fill('A new draft')
    await page.getByRole('button', { name: 'New chat' }).click()
    assert.equal(await message.inputValue(), '')
    assert.equal(await page.locator('.chat .msg').count(), 0)
    await page.keyboard.press('Escape')
    await previouslyRead.click()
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
    await openTool('Discover sources')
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
    await sidebar.getByText('Unfamiliar stories', { exact: true }).click()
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
      await openTool(section)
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
    await previouslyRead.click()
    await rows.first().locator('h2').click()
    await page.getByText('Add a note').click()
    await page.getByLabel('Personal note').fill('Reading note')
    await page.getByText('Save note', { exact: true }).click()
    await page.getByText('Note saved').waitFor()
    await page.getByText('Back to Previously read').click()
    await page.getByRole('heading', { name: 'Previously read', exact: true }).waitFor()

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
    await page.getByRole('heading', { name: 'Previously read', exact: true }).waitFor()
    assert.equal(await search.inputValue(), '')
    await page.goForward()
    await page.getByRole('heading', { name: 'Search results' }).waitFor()
    assert.equal(await search.inputValue(), 'Dispatch')

    const offsets: number[] = []
    await page.route('**/api/tool/reader_stream', (route) => {
      const { scope, before } = route.request().postDataJSON()
      if (scope === 'all') {
        offsets.push(before?.id ?? 0)
        if (before && offsets.length === 2)
          return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } })
      }
      return route.continue()
    })
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.nth(29).waitFor()
    assert.equal(await page.getByRole('button', { name: /Load more|Endless/ }).count(), 0)
    await rows.last().scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Retry' }).click()
    await rows.nth(62).waitFor()
    assert.equal(await rows.count(), 63)
    assert.equal(await page.locator('.feed-tail').count(), 0)
    assert.deepEqual(offsets, [0, 60, 60])
    listRequests.length = 0
    await readerView.click()
    await headlines.nth(62).waitFor()
    await storyView.click()
    await rows.nth(62).waitFor()
    assert.deepEqual(listRequests, [])
    await rows.last().locator('h2').click()
    await page.getByText('Back to All stories').waitFor()
    await page.goBack()
    await rows.nth(62).waitFor()
    await page.waitForFunction(() => {
      const row = document.querySelector('article:last-of-type')?.getBoundingClientRect()
      return row && row.top < innerHeight && row.bottom > 0
    })
    assert.deepEqual(offsets, [0, 60, 60])
    await page.goForward()
    await readerTitle.getByText('Dispatch 63', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await rows.nth(62).waitFor()

    await page.setViewportSize({ width: 390, height: 820 })
    await page.getByTitle('Menu', { exact: true }).click()
    await openTool('Discover sources')
    await page.getByText('A field report').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByRole('button', { name: 'Preview & add' }).click()
    await preview.waitFor()
    assert.ok(await page.locator('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.getByRole('button', { name: 'Follow source' }).click()
    await preview.waitFor({ state: 'hidden' })
    assert.equal(follows, 1)
    await page.getByTitle('Menu', { exact: true }).click()
    await myPicks.click()
    await rows.first().waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByTitle('Menu', { exact: true }).click()
    await page.locator('nav>button').filter({ hasText: 'All stories' }).click()
    await rows.nth(29).waitFor()
    await rows.last().scrollIntoViewIfNeeded()
    await rows.nth(62).waitFor()
    assert.deepEqual(offsets.slice(-2), [0, 60])
    await page.getByTitle('Menu', { exact: true }).click()
    await openTool('Newspaper')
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
    const post = rows.nth(1)
    await post.locator('img[src$="/thumb"]').waitFor()
    const title = await post.locator('h2').innerText()
    await post.locator('h2').click()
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
    await openTool('Shared links')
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
    for (const view of ['saved', 'skipped', 'queue']) {
      await page.evaluate((view) => {
        history.replaceState({ reader: { filter: { view }, depth: 0, scroll: 0 } }, '')
      }, view)
      await page.reload()
      await page.getByRole('heading', { name: 'All stories', exact: true }).waitFor()
      await rows.first().waitFor()
    }
    // The old standalone Reader history entry maps to the shared source list.
    await page.evaluate(() => {
      history.replaceState(
        {
          reader: {
            filter: { view: 'all' },
            depth: 0,
            scroll: 0,
            place: { page: 'Rag Reader', scope: 1, explore: { publishedHours: 24 } },
          },
        },
        '',
      )
    })
    await page.reload()
    await page.getByRole('heading', { name: 'Sample', exact: true }).waitFor()
    await headlines.nth(22).waitFor()
    assert.equal(await headlines.count(), 23)
    await page.goto('http://127.0.0.1:' + PORT + '/')
    await page.locator('.storyLink').first().waitFor()
    // Reader keeps the common sidebar and shows individual social posts.
    await page.setViewportSize({ width: 1280, height: 800 })
    await readerView.click()
    await headlines.nth(59).waitFor()
    await page.getByLabel('Search stories', { exact: true }).fill('Dispatch')
    await page.getByLabel('Search stories', { exact: true }).press('Enter')
    await page.getByRole('heading', { name: 'Search results' }).waitFor()
    await headlines.first().waitFor()
    assert.match(await headlines.first().innerText(), /Dispatch 1/)
    await sidebar.locator('[data-scope=all]').click()
    await headlines.nth(59).waitFor()
    assert.equal(new URL(page.url()).hash, '#all')
    assert.match(await headlines.first().innerText(), /Reading today/)
    const explorerCard = page.locator('.story-list .explorer')
    await explorerCard.getByText('65 stories', { exact: true }).waitFor()
    const readerRequest = page.waitForRequest('**/api/tool/reader_stream')
    await savedQuery.click()
    const { scope, filter } = (await readerRequest).postDataJSON()
    assert.equal(scope, 'all')
    assert.equal(filter.minPriority, 2)
    assert.equal(filter.minReadPriority, 'skim')
    assert.equal(filter.excludeTags[0].value, 'transport')
    await explorerCard.getByText('Updating…').waitFor({ state: 'hidden' })
    assert.equal(new URL(page.url()).hash, '#all')
    assert.deepEqual([await ageMs(lower), await ageMs(upper)], savedBounds)
    await page.locator('nav .saved-query [aria-current="page"]').getByText('Without transport').waitFor()
    listRequests.length = 0
    const savedRange = [await lower.inputValue(), await upper.inputValue()]
    await page.getByTitle('Grid view').click()
    await queryBrief.waitFor()
    await readerView.click()
    assert.deepEqual([await lower.inputValue(), await upper.inputValue()], savedRange)
    assert.equal(await priority.inputValue(), '1')
    assert.deepEqual(listRequests, [])
    const readerBrief = page.waitForRequest('**/api/tool/brief_query')
    await page.locator('.heading').getByRole('button', { name: 'TL;DR for Without transport' }).click()
    assert.deepEqual((await readerBrief).postDataJSON(), { id: 5, reader: true })
    await dialog.getByLabel('Close dialog').click()
    await page.goBack()
    await explorerCard.getByText('65 stories', { exact: true }).waitFor()
    await explorerCard.locator('.filter-toggle').click()
    await explorerCard
      .getByRole('group', { name: 'Languages', exact: true })
      .getByText('English 65')
      .click()
    await explorerCard.getByLabel('Exclude 🇬🇧 en-GB').click()
    await explorerCard.getByText('2 stories', { exact: true }).waitFor()
    await explorerCard.getByText('Clear tags').click()
    await explorerCard.locator('.filter-toggle').click()
    await explorerCard.getByLabel('Source language or locale').selectOption('en-US')
    await explorerCard.getByText('2 stories', { exact: true }).waitFor()
    assert.equal(await headlines.count(), 2)
    await page.getByTitle('Edit query Without transport').click()
    await summary.getByText(savedWindow, { exact: true }).waitFor()
    await page.getByLabel('Query name').fill('US subscriptions')
    await page.getByLabel('Replace with current filters').check()
    await summary.getByText('Reader view · All stories').waitFor()
    await summary.getByText('All time').waitFor()
    assert.equal(await summary.getByText(savedWindow).count(), 0)
    await page.locator('dialog').getByText('🇺🇸 en-US', { exact: false }).waitFor()
    await page.locator('dialog').getByText('Save changes').click()
    await page.getByTitle('Edit query US subscriptions').waitFor()
    await explorerCard.getByText('Reset all').click()
    await explorerCard.getByText('65 stories', { exact: true }).waitFor()
    await page.locator('nav').getByText('US subscriptions', { exact: true }).click()
    await explorerCard.getByText('2 stories', { exact: true }).waitFor()
    await page
      .locator('main .heading')
      .getByRole('button', { name: 'TL;DR for US subscriptions' })
      .click()
    await dialog.getByText('A smaller development.').waitFor()
    await dialog.getByLabel('Close dialog').click()
    await page.getByTitle('Edit query US subscriptions').click()
    await page.getByText('Delete query', { exact: true }).click()
    await page.locator('dialog').getByText('Delete', { exact: true }).click()
    await page.getByTitle('Edit query US subscriptions').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.saved-query').count(), 4)
    await explorerCard.getByText('Reset all').click()
    await explorerCard.getByText('65 stories', { exact: true }).waitFor()
    await explorerCard.getByText('24h', { exact: true }).click()
    await explorerCard.getByText('25 stories', { exact: true }).waitFor()
    await explorerCard.getByText('#transport').click()
    await explorerCard.getByText('2 stories', { exact: true }).waitFor()
    assert.equal(await headlines.count(), 2)
    assert.equal(await page.locator('.shelf').count(), 1)
    await page.locator('.shelf').getByTitle('Browse Blogs').click()
    await headlines.nth(1).waitFor()
    assert.equal(await headlines.count(), 2)
    await sidebar.locator('[data-scope=all]').click()
    await explorerCard.getByText('2 stories', { exact: true }).waitFor()
    await explorerCard.getByText('Reset all').click()
    await headlines.nth(59).waitFor()
    assert.equal(await page.locator('.shelf').count(), 3)
    const sourceWeight = (name: string) =>
      page
        .locator('.shelf')
        .getByTitle(name)
        .locator('span:not(.monogram)')
        .evaluate((el) => getComputedStyle(el).fontWeight)
    await page.getByLabel('Toggle Mastodon sources').click()
    assert.ok(Number(await sourceWeight('Robin')) > 700)
    const firstLine = page.locator('.gr-line').first()
    const readerCount = sidebar.locator('[data-scope=all] small')
    const unreadBefore = Number(await readerCount.innerText())
    const markAll = page
      .locator('.gr-bar')
      .getByRole('button', { name: 'Mark all as read', exact: true })
    assert.equal(await firstLine.locator('.gr-mark').count(), 0)
    const confirmation = page
      .locator('.gr-bar')
      .getByRole('group', { name: /Mark .* in All stories as read/ })
    await markAll.click()
    assert.ok((await confirmation.innerText()).includes(unreadBefore + ' items'))
    await confirmation.getByRole('button', { name: 'Cancel' }).click()
    assert.equal(await readerCount.innerText(), String(unreadBefore))
    await page.keyboard.press('Shift+a')
    await confirmation.waitFor()
    await page.keyboard.press('Escape')
    await markAll.waitFor()
    assert.equal(await readerCount.innerText(), String(unreadBefore))
    await markAll.click()
    const marked = page.waitForResponse('**/api/reader/mark-read')
    await confirmation.getByRole('button', { name: 'Mark as read' }).click()
    assert.ok((await marked).ok())
    await readerCount.waitFor({ state: 'detached' })
    assert.equal(await headlines.first().getAttribute('aria-expanded'), 'false')
    assert.ok(await markAll.isDisabled())
    assert.equal(await sourceWeight('Robin'), '400')
    await explorerCard.getByText('Hide read').click()
    await explorerCard.getByText('0 stories', { exact: true }).waitFor()
    assert.equal(await headlines.count(), 0)
    assert.equal(await page.locator('.shelf').count(), 0)
    await explorerCard.getByText('Reset all').click()
    await headlines.nth(59).waitFor()
    await page.reload()
    const undone = page.waitForResponse('**/api/tool/feedback')
    await firstLine.getByRole('button', { name: 'Mark as unread', exact: true }).click()
    assert.ok((await undone).ok())
    assert.equal(await readerCount.innerText(), '1')
    assert.equal(await page.locator('.gr-article').count(), 0)
    await explorerCard.getByText('Hide read').click()
    await explorerCard.getByText('1 story', { exact: true }).waitFor()
    assert.equal(await headlines.count(), 1)
    await headlines.first().click()
    await explorerCard.getByText('0 stories', { exact: true }).waitFor()
    await page.locator('.gr-article').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.gr-article').waitFor({ state: 'detached' })
    assert.equal(await headlines.count(), 0)
    await explorerCard.getByText('Reset all').click()
    await headlines.nth(59).waitFor()
    await page.keyboard.press('Shift+n')
    await page.keyboard.press('Shift+n')
    await page.keyboard.press('Shift+x')
    await page.locator('.shelf').getByTitle('Sample').waitFor()
    await page.keyboard.press('Shift+o')
    await page.locator('.heading h1').getByText('Blogs', { exact: true }).waitFor()
    await headlines
      .first()
      .getByText(/Dispatch 1/)
      .waitFor()
    await page.locator('.shelf').getByTitle('Sample').click()
    await page.locator('.heading h1').getByText('Sample').waitFor()
    const sourceOptions = page.getByText('Source settings & tags', { exact: true })
    await sourceOptions.click()
    await page.locator('.sourcefilter').getByText('Review rules with AI').waitFor()
    await sourceOptions.click()
    await headlines.nth(59).waitFor()
    await page.keyboard.press('n')
    assert.equal(await page.locator('.gr-article').count(), 0)
    await page.keyboard.press('o')
    await page.locator('.gr-text').getByText('A detailed article in this issue').waitFor()
    const openArticle = await page.locator('.gr-article').elementHandle()
    await storyView.click()
    await readerView.click()
    assert.ok(
      await openArticle.evaluate((el) => el.isConnected && el.getBoundingClientRect().height > 0),
    )
    await page.keyboard.press('j')
    await page.locator('.gr-row').nth(1).locator('.gr-article').waitFor()
    assert.equal(await page.locator('.gr-article').count(), 1)
    await page.keyboard.press('m')
    await page.locator('.gr-row.gr-unread').nth(0).waitFor()
    assert.equal(await page.locator('.gr-row').nth(1).locator('.gr-mark').count(), 0)
    const tagged = page.waitForResponse('**/api/tool/tag')
    await page.keyboard.press('s')
    assert.ok((await tagged).ok())
    await page.getByText('Open article view').click()
    await page.getByText('Back to Sample').click()
    await page.locator('.gr-title').getByText('Dispatch 2').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.gr-article').waitFor({ state: 'detached' })
    await headlines.last().scrollIntoViewIfNeeded()
    await headlines.nth(62).waitFor()
    assert.match(await headlines.last().innerText(), /Dispatch 63/)
    await sidebar.locator('[data-scope=starred]').click()
    await headlines
      .first()
      .getByText(/Dispatch 2/)
      .waitFor()
    assert.equal(await headlines.count(), 1)
    await storyView.click()
    await page.locator('.storyLink').first().getByText('Dispatch 2', { exact: true }).waitFor()
    assert.equal(await rows.count(), 1)
    await readerView.click()
    await headlines.first().waitFor()
    await page.goBack()
    await headlines.nth(59).waitFor()
    await page.setViewportSize({ width: 390, height: 820 })
    if (await markAll.isDisabled()) {
      const undo = page.waitForResponse('**/api/tool/feedback')
      await firstLine.getByRole('button', { name: 'Mark as unread' }).click()
      await undo
    }
    await markAll.click()
    await page.locator('.gr-confirm').getByRole('button', { name: 'Cancel' }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.locator('.gr-confirm').getByText('Cancel').click()
    await headlines.first().click()
    await page.locator('.gr-title').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByTitle('Menu', { exact: true }).click()
    await sidebar.locator('[data-scope=all]').click()
    await page.getByRole('heading', { name: 'All stories', exact: true }).waitFor()
    await page.getByTitle('Menu', { exact: true }).click()
    for (const group of ['Mastodon', 'Bluesky']) {
      await page.getByTitle(`Browse ${group} · 0 unread · 1 source`).waitFor()
      assert.equal(
        await page
          .getByTitle('Browse ' + group)
          .locator('small')
          .textContent(),
        '',
      )
    }
    await openTool('Library report')
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Export with rules & settings' }).click()
    const exported = await download
    assert.equal(exported.suggestedFilename(), 'local-rag-settings.opml')
    const xml = (await (await exported.createReadStream()).toArray()).join('')
    assert.match(xml, /lr:settings=/)
    await page.getByRole('button', { name: 'Import OPML' }).click()
    await page.getByLabel('OPML file').setInputFiles({
      name: 'subscriptions.opml',
      mimeType: 'application/xml',
      buffer: Buffer.from(
        xml
          .replaceAll('example.org', 'import.example.org')
          .replace('text="Sample"', 'text="Imported source"'),
      ),
    })
    const includeSettings = page.getByLabel('Import Local Rag rules & settings')
    await includeSettings.waitFor()
    assert.equal(await includeSettings.isChecked(), false)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await includeSettings.check()
    const importResponse = page.waitForResponse('**/api/import.opml')
    await page.getByRole('button', { name: 'Import subscriptions' }).click()
    assert.deepEqual(await (await importResponse).json(), {
      imported: 1,
      skipped: 2,
      queued: 1,
      errors: [],
    })
    await page.getByText(/Imported 1 · Skipped 2 · Errors 0/).waitFor()
    const afterImport = await page.request.get('http://127.0.0.1:' + PORT + '/api/export.opml')
    assert.match(await afterImport.text(), /https:\/\/import.example.org\/rss/)
    assert.deepEqual(errors, [])
    console.log('Desktop and mobile reader checks passed')
  } finally {
    await browser.close()
  }
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
