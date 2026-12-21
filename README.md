# News Agent

News Agent is a personal news reader for people who are opinionated about who and what they follow and want control over the algorithm that decides what they see.

You pick the news sites, blogs, people and YouTube channels. AI models running on your computer help group related stories, separate reporting from opinion and summarize articles. You decide which sources get priority and can see what the algorithm passed over.

## My own personal editor

Some bloggers post twice a year and I want to read every word. Some news sites publish hundreds of stories a day and I might be interested in two of them. Guess what gets buried in a chronological feed.

Every news site has its own ideas about what to push my way. Even if I pick all the sources myself, digging through the lot to find the few things I actually want to read is becoming a job in itself. I'd quite like an algorithm to do some of that work. I'd also like it to be mine.

One inspiration was Neal Stephenson's [*Fall, or Dodge in Hell*](https://www.nealstephenson.com/fall%2C-or-dodge-in-hell.html), where people hire editors to filter their feeds. My take on that idea is a personal agent that works on my behalf, runs on my machine and adapts as my interests change.

So I set the blog to **Never miss** and the busy news site to **Highlights only**. In **For you** I get every unread post from the blog and one pick at a time from the news site. I can follow a topic, rate stories to influence what comes up next, or open the **Reading queue** to see what's waiting in chronological order. And if I don't like how the [ranking works](server/rank.ts), I can change it.

## Yes, I made this with AI

I used AI to write the code and this README. That doesn't automatically make it slop. I have opinions about how I like my news served. I like to keep reporting separate from opinion, for example, and I have no use for YouTube Shorts. Both of those opinions made it into the code.

This isn't a product. It's an experiment in reading the web on my own terms and very much a work in progress. Suggestions are welcome and I can handle a modest number of pull requests and bug fixes. Please don't take it personally if I have better things to do.

Of course, if you use my defaults, you're still getting somebody else's take on what you should see. You might be better off building your own reader. Fork this one, copy the bits you like, extend it, tweak it or just borrow the idea. It's [MIT licensed](LICENSE).

## Start

Use Node 24.12 or newer, npm, and Ollama. On macOS, install Ollama with `brew install ollama`.

```sh
git clone https://github.com/jillesvangurp/news-agent.git
cd news-agent
nvm use
npm ci
npm run build
npm run local
```

Open [News Agent](http://127.0.0.1:5317/). The local script starts Ollama if needed, downloads missing models and runs the reader. A clean checkout starts with an empty library. The default models are `qwen3:4b` and `qwen3-embedding:0.6b`. Set `QWEN_MODEL` or `EMBED_MODEL` to use other local models. If Ollama is offline, `npm start` still serves the built UI, reads feeds, and supports keyword search. Run the build again after frontend changes.

To use a different port, set `PORT` when starting News Agent and when generating the MCP configuration. The optional Firefox add-on only connects to the default address.

## Start reading

1. **Add source** accepts a website, RSS or Atom URL, Mastodon profile or handle, Bluesky profile, YouTube channel or playlist. News Agent tries feed discovery, then extracts links from static HTML. Use the custom selector for unusual layouts. Dynamic pages, logins, paywalls and sites that block feed readers can prevent extraction. You can open the original, play a YouTube embed or listen to a podcast in the reader.
2. **All priorities** sets a minimum for the current browser. Choose 4 and up to narrow your list or 5 only for the sources you never want to miss. Change a source’s slider from a story, the source page, or Manage sources. Reset restores the estimate.
3. **Reading queue** shows unread items oldest first. Click a source to work through it in order. Catch up skips its existing backlog, excluding saved stories. Use Start with future posts only when adding a channel you already follow.
4. Story lists load automatically as you scroll. **For you** combines freshness, local model scores, topic matches, feedback and source diversity. Near-duplicate reports are grouped. Use All stories for the unfiltered archive. **Discover** gives more weight to stories unlike recent reads and rotates independent publications alongside sites linked by your sources. This encourages variety but cannot establish whether a story is accurate or politically balanced.
5. The thumbs affect scores for similar stories. Skip removes one item from the queue without a negative preference. Use Mark unread to restore it. Save keeps an article indefinitely. Track topics by name or turn a search into a topic.
6. Press `/` to search, `j` and `k` for the next and previous story, `s` to toggle a bookmark in the reader, and Escape to go back. Press `?` for all shortcuts. In a story, `x` skips and advances, `u` marks unread, `l` likes and `o` opens the original.

### Reading and research

- Choose **Match system**, **Light**, or **Dark** from the appearance icon beside News Agent. The browser remembers this setting.
- **Never miss** counts unread items from priority 5 sources. If your filters find none there, the reader shows matching stories from **For you** across all priorities. Your filters and saved minimum stay in place. Choose **All** to return to the full list if you only filtered by type.
- Click **News** for reporting from news publishers. Switch to **Opinion** for commentary or **All** for everything from those publishers. **Articles** includes short blog posts, essays, reviews and long reads. The other sidebar groups open on All.
- YouTube Shorts are excluded, including previously imported clips. The reader recognizes YouTube Shorts links and explicit `#shorts`, `#ytshorts` or `#youtubeshorts` tags on watch and share links. It does not need to fetch individual video pages.
- Use **Group** on a source page, in the article sidebar or in **Manage sources** to move a subscription. Each choice applies to existing and future items and stays in place until you change it or select **Automatic**. Moving a feed to Blogs keeps its posts out of the News tab. The source page still shows every type.
- For a source in the **News** group, use **Section** to put all its reporting in **Technology**, **World & politics** or **Other news**. The choice applies to old and new stories and takes priority over Qwen and linked areas. Reviews, articles and opinions keep their own types.
- **Automatic** recognizes specialist feeds such as Ars Technica and section feeds such as The Guardian’s world RSS feed. Choose **Mixed** to classify stories individually. On mixed feeds, a technology section in the article URL or the first RSS category puts the story in **Technology**.
- Open **News** and choose **World & politics**, **Technology**, **Local**, a followed area or **Other news**. Use **Manage areas** to add a city, region or country. Enter other spellings or translations separated by commas. Link any number of news sources to each area. A publisher can cover several areas.
- **Suggest areas with Qwen** looks at news publishers and recurring places in local reports. Select a suggestion, review its aliases and linked sources, then choose **Add area**. Use the pencil to edit those choices or the × to stop following an area. Changing areas also updates older stories.
- On mixed feeds, world affairs and national politics have their own section even when a story mentions a local place. Qwen checks which places are directly affected. Feed labels, URLs, headlines and excerpts also help match places. Linked sources fill gaps when the location is unclear. These hints can be wrong, especially before Qwen processes a new batch.
- Multiple social posts from the same account on the same local calendar day share a row. Expand the post count to open individual posts. Reading, saving or skipping one leaves the others alone. Mastodon and Bluesky profiles count separately. For other feeds set to Social posts, the reader uses the author within that feed when available.
- News Agent checks feed sections, URLs and headings for explicit labels such as Opinion, Kommentar or Opinie. Local Qwen classifies batches of up to 12 recent unread headlines from news publishers in the background. Results are cached, and new stories can move between tabs as results arrive. Ambiguous headlines can be misclassified. In Manage sources you can assign a dedicated opinion feed the **Opinion** content type.
- **Filters** opens tag search, include and exclude controls, and a minimum priority slider. All included tags must match. Any excluded tag hides a story.
- **From articles** shows a source’s eight most frequent tags. Each retained article counts once per tag, including your edits. Click a tag to see matching stories or search for it in **Manage sources**. These counts describe the source. Only labels you add to the source yourself apply to all its articles. Article edits take precedence over inherited labels and future model updates.
- Open a story to start research. The sidebar shows related library stories, people, Wikipedia lookups, follow-up questions and links from the article as results arrive. On narrow screens use **Tags & Qwen research** to jump below the story. **Follow** tracks mentions of a name in this library. **Add source** opens a subscription preview. External profile links and Wikipedia lookups only open when clicked.
- **Qwen TL;DR** generates a Markdown summary on demand. Research and summaries are cached by article, model and input. Qwen uses the available text or feed excerpt and may misinterpret it. A video description is not a transcript. Chat renders Markdown and makes numeric story citations clickable.

News Agent keeps the existing database filename, Firefox helper path and MCP client key so you can continue using your library and integrations.

### News Map

Open [News Map](http://127.0.0.1:5317/#news-map) to explore the last seven days of reporting. Jump to a followed area, pan to update the headline list or select a cluster to see its stories. Search by headline, publisher, tag or place. Use the timeline to move a 24-hour window through the week or play it in six-hour steps. Times refer to publication.

- **Events** uses coordinates supplied by feeds, then Qwen’s estimate of where the event happened. For headlines awaiting classification the reader can also recognize a dateline or a place phrase.
- **Affected places** shows where Qwen thinks people are directly affected. A report can appear in several places and counts once within a cluster.
- **Publishers** shows Qwen’s estimate of each publisher’s home country. You can enter a city and country, hide the publisher or restore the estimate. The areas a source covers are configured separately.

The map shows how many reports it could locate. Estimates can be wrong, country and region markers are approximate, and unresolved locations stay off the map. Choose **Refresh map** to pick up new stories and background classifications.

Place lookup and outlines run locally. The map uses [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) via [world-atlas](https://github.com/topojson/world-atlas), [GeoNames](https://www.geonames.org/export/) via all-the-cities and cities.json ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), and [Countries](https://github.com/mledoze/countries) ([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)). Optional street tiles are off by default. Enabling them requests tiles for the viewed area from [OpenStreetMap](https://www.openstreetmap.org/copyright) and shares the reader’s origin with the tile server.

### Daily reading

- **Newspaper** opens with recent world and general headlines. **Page 2** features articles, followed by local sections, any remaining **World & politics** headlines, **Technology** and **Other news**. It uses the For you ranking and your minimum priority, keeps publishers’ original headlines and avoids repeating the same story across sections. News covers the last four days and articles the last week. Click a headline to read it, then return to the same selection. Choose **Regenerate** for a fresh issue.
- **Morning edition** offers 5, 15 and 45 minute selections. The running server prepares them after 05:00 local time. Each keeps its picks for the day until you choose **Rebuild**. A brief counts as one minute. Watch later can include a separate suggestion marked outside the budget. Sections without eligible stories stay hidden.
- **Developing stories** groups reports using URLs, headline overlap and multilingual embedding similarity. Follow or mute a story, open its timeline, or mark it caught up. **What changed?** compares a sample of recent and earlier reports, links back to them and checks predictions against later coverage. A checkpoint affects recommendations. The chronological queue still contains individual items.
- **People & topics** connects names found together in your collection. Explore a mention, follow a related name or look at its coverage over time. Ask for changes, counterevidence from reading history, coverage gaps or a comparison across languages. Use **Translate** on a story to translate its headline, summary or available text. Short posts are hard to identify reliably. Verify quotations, names and figures against the original.
- **Interests** explains inferred weights and lets you override them. Tune the discovery mix, initially 60% familiar, 20% adjacent, 10% challenging and 10% unfamiliar. The mix depends on available evidence. A challenge needs an earlier read and a different publisher with a matching excerpt from each. These comparisons are model judgments. Opening an article does not imply agreement.
- Use **Feedback** to flag a repeat, poor writing, clickbait or interesting disagreement. **Too much of this** and topic mutes last a week. Set minimum quality scores or maximum hype and promotion globally, per source or per topic. Initial estimates use feed signals. **Assess with Qwen** evaluates the available text. Headline fidelity measures agreement with the text. It cannot verify the facts.
- **Discover** and each source page list publications linked by your sources. Scan an article for references, author links, blogrolls and conference programs. Results depend on the material in your library. Inspect the cited link before subscribing.

### Media

Install FFmpeg and uv, then run `npm run media:setup` from the repository. This installs yt-dlp and faster-whisper in `data/media-env` and downloads the Whisper base model to `data/whisper`. Restart the reader if needed. The setup is optional for text feeds.

Public YouTube metadata is fetched gradually. Load captions on demand when the publisher makes them accessible. **Worth watching?** uses time-coded captions or chapter titles to suggest a segment, summarize sections and label likely introductions, promotions and sponsorships. Clicking Play loads YouTube's embedded player. Public caption requests use no browser cookies. Restrictions or rate limits can prevent access.

Podcast RSS enclosures play through the local server. **Transcribe locally** downloads audio and runs FFmpeg and Whisper on CPU. The download limit is 180 MB. At most the first four hours are decoded. Audio files expire after seven days. The transcript remains with the story. Use **In progress** for playback positions recorded in the reader. External playback does not sync. You can set a YouTube position manually.

### Library maintenance

**Library report** shows failures, overlapping feeds, changes in engagement and estimated reading time by source. Time counts while a story is visible. The 7, 30 and 90 day views use retained items, so a new installation has limited history. Preview backlog skips by age, priority and group before applying. Export subscriptions as OPML. Drag **Save to News Agent** to Firefox's bookmarks toolbar to send a page URL to the local reader for review. Choose Save article or Find feed there.

Adding a note saves the story. Search **Saved** by keywords or semantic similarity and filter for notes. **Sync offline copy** caches the app, saved text, notes and available lead images in the current browser. Visit the same local URL while offline. Sync again after edits or removals. Clear site data to erase the browser copy. Streaming media needs a connection.

The running server keeps seven daily SQLite snapshots in `data/backups` and two weeks of editions. Backups contain personal reading data. To restore, stop the server, move the current SQLite file and its adjacent WAL and SHM files aside together, then copy a verified snapshot to the configured database path. Keep a separate backup for disk failures.

### Refresh sources

**Refresh all** queues every active subscription, including sources scheduled for later. The progress panel shows how many subscriptions have been processed, new stories, failed sources and deferred checks. Close it to keep reading and click the counter in the header to reopen it. The job continues across page reloads. Other tabs and full refresh requests from MCP join the same job. After fetching, News Agent checks Firefox visits if enabled and indexes pending stories when the embedding model is available. Qwen summaries continue in the background.

**Fetch now** checks just one subscription from its page or Manage sources. Both show the last successful check in local time, including checks where the publisher reported no changes. A failure shows a separate attempt time and error. Hover over the timestamp to see when the next check is due.

News Agent downloads from up to 24 different hostnames concurrently, with one request at a time per hostname. Feeds, redirects, article extraction, images and icons share this limit. Requests start at least 350 ms apart per host, extended to 1.5 seconds for Mastodon feed checks. A manual refresh reuses successful Mastodon checks for five minutes and respects the retry time after failures.

HTTP 429, HTTP 503 or an exhausted rate limit pauses queued checks for that host. News Agent respects `Retry-After` and `X-RateLimit-Reset` and defaults to 15 minutes without a usable time. The pause applies to both manual and scheduled refreshes and is saved for active feeds across restarts. Deferred checks preserve the previous success time.

### Source priority

| Priority | What appears in For you |
| --- | --- |
| 1 · Highlights only | One pick per source |
| 2 · Selective | Up to three |
| 3 · Regular | Up to seven |
| 4 · High priority | Up to fifteen |
| 5 · Never miss | Every unread item, also listed separately in Never miss |

These limits apply before pagination and refresh as you read. Saved stories bypass the limits. Search, topic views, channel pages and the chronological queue keep the full eligible list. The minimum-priority control applies across views until you reset it to All priorities.

Automatic estimates range from 1 to 4. They consider the latest 60 items per source, opened links, likes, saves, dislikes, publishing frequency and content type. Firefox visits count as opens, even when you only glanced at a link. A lack of history is weak evidence, especially for social posts read in a timeline. Manage sources shows each estimate’s basis. Manual choices always take precedence.

Only an explicit choice of 5 protects unread stories from expiry and grouping. Use the MCP tool `edit_source` with `{"id":42,"priority":5}` to set a priority or `{"id":42,"action":"automatic"}` to reset. The `browse` tool accepts `minPriority` from 1 to 5.

To assign a source group via MCP, use `edit_source` with `{"id":42,"shelf":"Blogs"}`. An empty `shelf` restores automatic grouping. For reporting from news publishers, pass `{"view":"queue","shelf":"News","category":"news"}` to `browse`. Omit `category` for all their posts.

### Bulk import

```sh
npm run import -- ~/Downloads/subscriptions.opml
npm run import -- ~/Downloads/following_accounts.csv --fresh
```

The importer also takes a text file with one URL per line. It skips known URLs. It creates local subscriptions only. Lists are snapshots, so refresh them separately when your follows change on the original service. Keep personal exports outside Git.

### Firefox

News Agent can check Firefox history without an extension. Turn this on under **Settings → Firefox history**. Choose a detected profile or set `READER_FIREFOX_PROFILES` to the directory containing profile folders before starting the server.

On macOS, use the folder picker when Firefox is running or macOS restricts access. Build the sandboxed helper once with `npm run firefox:build` (requires Swift and the macOS SDK). Reopen Settings and click **Choose Firefox folder**. Select the active profile’s **Root Directory**, listed in Firefox at `about:profiles`. The folder must contain `places.sqlite`. News Agent stores a read-only macOS permission bookmark locally. If permission expires or the helper is rebuilt, select the folder again.

The server checks on startup and every 15 minutes while running. **Check now** runs an immediate check. The Mac helper opens the database read-only. When Firefox holds an exclusive lock, the helper temporarily copies the database and its write-ahead log into its private temporary directory, checks for changes during the copy, then deletes the snapshot after use. Only matching story IDs and the permission bookmark return to News Agent. The reader stores a visit flag on each match. Unrelated history stays out of the reader database, logs, chat and MCP.

A visit can be a quick look. It does not prove a video was watched or an article finished. Mark a story unread to exempt it from future checks. **Turn off** forgets the folder permission and preserves existing matches. **Turn off & clear matches** also removes the Firefox flags.

For a one-off check without profile access, open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and select [firefox/manifest.json](firefox/manifest.json). Reload [the reader](http://127.0.0.1:5317/). The add-on asks Firefox for visits to pending URLs and sends matching story IDs on page load. While a profile is selected the server sends it no candidates. Remove the add-on or restart Firefox to stop it.

## Connect an assistant

The browser, built-in Qwen chat and MCP clients share one local SQLite library. Keep News Agent running. The Streamable HTTP MCP endpoint is `http://127.0.0.1:5317/mcp`. For clients that use stdio, including Claude Desktop, generate a configuration with absolute paths and merge the `daybook` entry into the client's MCP configuration.

```sh
npm run --silent mcp:config
```

The stdio bridge uses the same running server and never opens a second library. Regenerate the paths after moving the checkout or changing the Node installation. Use a supported private connection such as [OpenAI Secure MCP Tunnel](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) for ChatGPT where available. News Agent has no public listener, authentication layer or built-in tunnel.

Try “Show me unread long reads from occasional publishers”, “What other sources cover this story?” or “Follow the blog at this URL and skip its backlog.”

| Tools | Purpose |
| --- | --- |
| `area`, `suggest_areas`, `newspaper` | Add, edit or remove a place with `name`, `action`, optional `aliases` and `sources` (IDs), suggest places or build a newspaper. Use `browse` with `section` (`world`, `technology`, `local`, `other` or `nonlocal`) or `area` (a followed name). |
| `news_map`, `newsroom` | Get a week of reports and locations with optional `minPriority`. Set a publisher base with source `id` and `place` (city and country, empty string to hide, or `null` to restore the estimate). |
| `edition`, `rebuild_edition`, `catchup` | Read a timed selection or catch up on the last few days. |
| `threads`, `timeline`, `developments`, `thread_action` | Inspect reports, compare coverage and manage checkpoints. |
| `entity`, `research`, `translate`, `original`, `references`, `scan_links` | Explore connected names, citations, reporting gaps and perspectives. |
| `profile`, `preferences`, `signal`, `assess` | Inspect and edit interests, thresholds and article feedback. |
| `media`, `progress`, `worth` | Load chapters or transcripts, resume playback and find highlights. |
| `source_health`, `backlog`, `clip`, `annotate`, `preview_feed` | Audit sources, preview skips, archive and discover feeds. |
| `library`, `browse` | List sources and topics, filter by class, reading state, `shelf`, `tags` or `excludeTags`, and search. Use offset and limit to page. |
| `insight` | Pass a story `id` and a `part` of `people`, `explore` or `tldr` for Qwen research. |
| `tag` | Pass `target` (story or source), `id`, `name` and an `action` of `add` or `remove`. |
| `article`, `summarize`, `discover_sources` | Read text and related stories, select excerpts, and suggest publications. |
| `follow`, `edit_source`, `topic`, `feedback`, `refresh` | Manage subscriptions, preferences, reading state and updates. Set `newsSection` on `follow` or `edit_source` to `auto`, `mixed`, `technology`, `world` or `other`. |

The browser uses `POST /api/tool/<name>` with the same JSON arguments. For example, with the server running, this returns up to five unread videos in publication order.

```sh
curl -sS -H 'Content-Type: application/json' \
  -d '{"view":"queue","category":"video","limit":5}' \
  http://127.0.0.1:5317/api/tool/browse
```

An empty queue returns `{"stories":[],"more":false}`.

Local chat asks you to apply changes before executing them. MCP clients can execute writes directly, so use trusted clients and enable their confirmation controls. Connected assistants may send tool results to their provider. Treat fetched text as untrusted. Firefox controls and raw browser history are outside the model tools. Read flags, including matches, are visible on stories.

## Local data and processing

- The Node server binds to loopback. Keep it private. Other processes on your computer can reach the API. Feed, article, image and favicon requests run through the server and contact public publishers. Reader text is rendered as plain text. The proxy checks public addresses on each redirect, limits response size and accepts only standard HTTP and HTTPS ports.
- The scheduler runs while the server is open. It uses conditional requests when available, backs off after failures, and skips unchanged title and feed text. Querylight combines BM25 and vector ranking over titles and feed text. Stored embeddings are reused for related stories, grouping and feedback.
- Background summarization considers up to four recent items per publisher, one per video channel, and social posts on demand. Saved items can also be queued. Qwen chooses excerpts from the supplied text and proposes tags, names and a quality score. A feed excerpt is used when full text is unavailable. Model labels and chat responses can be wrong.
- News, commentary and short articles from fast-moving feeds leave the main queue after four days, social posts after two, and other articles and videos after 90. Level 5 sources, low-volume level 4 publications and saved stories bypass these display cutoffs. The archive keeps ordinary unread items for 90 days from ingestion and read, visited, or skipped items for 30. Ratings extend retention for 180 days from the vote. Unsaved extracted bodies expire at 30 days. A URL record lasts another 90 days after deletion to suppress reimports.
- SQLite lives in `data/daybook.sqlite` by default. Override with `READER_DB`. Stop the reader before copying the database and any adjacent WAL files, or use SQLite's backup command. Model files live in Ollama's store. Chat history stays in the open panel.

## Verify

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

With Ollama running and both models installed, `npm run compare:models` checks six English headlines against Dutch and German equivalents. On this small fixture Qwen found the correct English headline for 12 of 12 queries and all-minilm for 10 of 12. This is a regression sample, not a general accuracy estimate.

Tests use temporary databases. The browser test can use an existing Chromium executable via `CHROMIUM`. To test the API manually without scheduled refresh or AI work, set `READER_NO_WORKERS=1`.

On macOS, run `TEST_MAC_HELPER=1 npm test` to include the Swift matcher against an exclusively locked test database.
