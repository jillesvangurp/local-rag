# Local Rag

Local Rag is a personal news reader for people who are opinionated about who and what they follow and want control over the algorithm that decides what they see.

Follow news sites, blogs, Mastodon and Bluesky accounts, and YouTube channels. Local Rag reads RSS and Atom feeds and can extract article links from websites without a feed. You decide which sources get priority and can see what the algorithm passed over.

In [Local Rag, my own personal newspaper](https://www.jillesvangurp.com/blog/2026-12-25-local-rag-my-own-personal-newspaper) I explain why I built this, with screenshots of my feeds, a discussion with a local LLM and the rules I use to filter out sports coverage in the FAZ.

For the latest changes, [run Local Rag from source](#from-source). The [packaged ZIPs](#from-a-packaged-zip) can lag behind `main`.

## My own personal editor

Some bloggers post twice a year and I want to read every word. Some news sites publish hundreds of stories a day and I might be interested in two of them. Guess what gets buried in a chronological feed.

Every news site has its own ideas about what to push my way. Even if I pick all the sources myself, digging through the lot to find the few things I actually want to read is becoming a job in itself. I'd quite like an algorithm to do some of that work. I'd also like it to be mine.

One inspiration was Neal Stephenson's [*Fall, or Dodge in Hell*](https://www.nealstephenson.com/fall%2C-or-dodge-in-hell.html), where people hire editors to filter their feeds. My take on that idea is a personal agent that works on my behalf, runs on my machine and adapts as my interests change.

So I set the blog to **Never miss** and the busy news site to **Highlights only**. I can save a query for unread posts from my priority 5 sources and another for the news I want to read. I can follow a topic, rate stories to influence what comes up next, or open **All stories** to see the newest posts first. And if I don't like how the [ranking works](server/rank.ts), I can change it.

## Yes, I made this with AI

I used AI to write the code and this README. That doesn't automatically make it slop. I have opinions about how I like my news served. I like to keep reporting separate from opinion, for example, and I have no use for YouTube Shorts. Both of those opinions made it into the code.

This isn't a product. It's an experiment in reading the web on my own terms and very much a work in progress. Suggestions are welcome and I can handle a modest number of pull requests and bug fixes. Please don't take it personally if I have better things to do.

Of course, if you use my defaults, you're still getting somebody else's take on what you should see. You might be better off building your own reader. Fork this one, copy the bits you like, extend it, tweak it or just borrow the idea. It's [MIT licensed](LICENSE).

## Start

You can read feeds, [import your subscriptions](#bulk-import), [set up rules](#source-rules), take notes and search by keyword without installing AI models.

Optional [local models](#local-models) help group related stories, separate reporting from opinion, summarize and translate articles, and tune the rules. You can also [connect an assistant via MCP](#connect-an-assistant).

### From source

You'll need [Node.js](https://nodejs.org/) 24.12 or newer and npm. If you use nvm, run `nvm install` in the project folder before `npm ci` to use the version in `.nvmrc`.

```sh
git clone https://github.com/jillesvangurp/local-rag.git
cd local-rag
npm ci
npm start
```

Without Git, [download the source ZIP](https://github.com/jillesvangurp/local-rag/archive/refs/heads/main.zip), extract it and run the last two commands in the `local-rag-main` folder.

The first start builds the UI. Open [http://127.0.0.1:6078/](http://127.0.0.1:6078/) in your browser. Click **Add source**, paste a site or feed URL, then click **Preview** and **Follow source**. Leave the terminal open while you read. Press Ctrl+C to stop the server. Next time, just run `npm start` in the same folder.

Local Rag stores your library in `data/` inside the project folder. If you're switching from a packaged ZIP and want to keep using its library, stop the packaged reader first. Set `READER_DATA_DIR` to the absolute path of the `.local-rag` folder in your home directory each time you start from source. On macOS or Linux, use `READER_DATA_DIR="$HOME/.local-rag" npm start`.

#### Updating a Git checkout

Stop the server with Ctrl+C, then run these commands in the project folder.

```sh
git pull --ff-only
npm ci
npm run build
npm start
```

`npm start` reuses the UI in `dist/` if it already exists. That's why you need `npm run build` after pulling frontend changes or making your own. The build leaves your library in place.

### From a packaged ZIP

Extract the entire [packaged build](#build-a-zip-to-share) into a new folder. Platform builds include Node.js. The smaller portable build needs [Node.js](https://nodejs.org/) 24.12 or newer.

| System | Start the reader |
| --- | --- |
| macOS | Double-click `Local Rag.command` |
| Windows | Double-click `Local Rag.cmd` |
| Linux | Run `sh "./Local Rag.command"` in the extracted folder |

The launcher opens [Local Rag](http://127.0.0.1:6078/) in your browser. Leave the terminal open while you read. Press Ctrl+C to stop the server. Click **Add source**, paste a site or feed URL, then **Preview** and **Follow source**.

The ZIP keeps your library in `.local-rag` in your home folder. To update, stop the reader and extract the next ZIP into a fresh folder. You can delete the old app folder once the new copy works. Both use the same library. The builds are unsigned, so your operating system may ask you to verify the download.

For optional commands in this guide, replace `npm run` with `"./Local Rag.command"` or `".\Local Rag.cmd"` (Windows Command Prompt) from the extracted folder and omit the npm argument separator `--`. For example, on macOS you can import subscriptions with `"./Local Rag.command" import ~/Downloads/subscriptions.opml`. See `Start here.txt` in the ZIP for more examples.

### Changing the port

The default port is `6078` (BLOG on an upside-down calculator). For either installation, set `PORT` to use a different port. Use the same value when generating the MCP configuration. The optional Firefox add-on only connects to the default address.

### Local models

Install and start [Ollama](https://ollama.com/) if you want AI. Pull only the models you want. The defaults take several gigabytes together.

```sh
ollama pull qwen3:4b
ollama pull qwen3-embedding:0.6b
ollama pull d3.1-nano:2b
```

On macOS and Linux, the `models` launcher command or `npm run models` can start Ollama temporarily and download missing models for you. From source, `npm run local` also starts the reader and keeps Ollama running for the session.

Open **Settings → Local models** to choose installed Ollama models. Install another with `ollama pull <model>`, then click **Refresh list**. The sizes shown are on disk. Memory usage depends on the model and context length.

- **Chat and tools** handles Ask AI. It selects a tool and its arguments using structured output. The reader validates the arguments and runs the same tools it exposes through MCP. For example, “What’s happening in Cuba?” searches the library for Cuba even if you haven’t followed it as a local news area.
- **Summaries and analysis** handles TL;DR, research, translation, assessments and written briefings on request. The reader asks Ollama to unload generative models after one idle minute.
- **Classification and tags** uses [Ollama’s Jev-compatible decision API](https://docs.ollama.com/capabilities/decision) with [D3.1 Nano 2B](https://ollama.com/library/d3.1-nano) (`d3.1-nano:2b`) by default. Choose **Off** to rely on feed rules alone. If the classifier is unavailable, feed processing continues without invoking chat.
- **Search embeddings** ranks related stories and topics. Changing this model rebuilds the vector index in the background. Keyword search stays available.

**Save models** applies to new requests and persists in the library. On a fresh library the reading model defaults to `qwen3:4b`, chat uses the reading model and embeddings use `qwen3-embedding:0.6b`. Set `READER_MODEL` (or the older `QWEN_MODEL`), `CHAT_MODEL`, `DECISION_MODEL` and `EMBED_MODEL` to override those defaults. Saved choices take precedence, including when you restart with `npm run local`.

### Source rules

Open **Tools → Rules** in the sidebar and choose a subscription, or use **Rules** on a source page. **Default tags** are the same tags you can add directly on the source. They apply to every story before the first rule runs.

- Match a title, URL, author, section, tag, or the first 700 characters of the feed summary or excerpt. Use **All stories** for a source-wide action. **Contains** checks a literal substring. **Regex** uses case-insensitive RE2 syntax without surrounding slashes. For example, `^(Sport|Fußball)$` matches either section exactly. Each tag and section is tested separately.
- Rules run from top to bottom. They can add or remove tags, mark matches read and set a story’s reading priority to **Lead**, **Read**, **Skim** or **Avoid**. **Read** is a priority. Use **Mark as read** to take an item out of Unread. The source’s 1–5 rating stays the same.
- Each rule sees the default and automatic tags plus earlier rule changes. The last matching priority wins. Manual story tags and explicit read or unread choices take precedence. Disabling or deleting a rule reverses its effects. Automatic reads do not count as visits or teach the reader that you liked a story.
- Use **Preview** to check counts and expand the results for examples. **Save rules** applies changes to retained and future stories. These rules work with classification turned off.
- **Review rules with AI** asks the local **Summaries and analysis** model to examine this source’s rules, match counts and sample stories. You can give it a goal such as “Mark football results read and give tram closures lead priority.” Review the proposed edits and their effects, adjust them or undo them. Only **Save rules** changes the subscription.

### Learning from classifications

Open **Settings → Learning** and click **Review now** to try one pass. Enable **Review automatically when idle** for ongoing reviews. New installations start with automatic review off. The reviewer uses the local **Summaries and analysis** model. Choosing **Off** for classification stops learning and learned predictions.

The reader compares the decision model with RSS categories, URL sections, headline labels and tracked topic text. An explicit publisher label or source setting takes precedence. For example, a report under `/news/` might actually be an interview. If the URL suggests reporting and the classifier suggests background, the reader uses the method with the stronger track record for genre until the reviewer checks the story. It sends the headline, sections and up to 650 characters of available text without revealing the votes. The reviewer can abstain.

- Open **How this was classified** on a story to see the votes and set the genre, main topic or scope. Editing a tracked tag also records your choice. Corrections apply to that story version. The **Method reliability** table separates agreement with model reviews from agreement with your choices. A reader choice replaces that review and has triple weight. Counts reflect reviewed cases and can be biased toward difficult stories.
- Discovery groups up to 5,000 recent stories by subscription, URL prefix, author, category, audio format and recurring title prefix. It uses recorded classifier answers and can import earlier genre results. A consistent pattern can enter testing directly. The reviewer can select additional patterns, including variants that exclude a recurring exception, and retire suspended rules. It cannot run code or activate rules.
- **Shadow** rules predict alongside the classifier. Automatic activation requires at least 50 fresh checks across two or more UTC days and at least 98% agreement in the latest 100 checks. About one in twenty stories still gets a full classifier check. Poor agreement suspends a rule. Open a rule to inspect matches, disable it, restart testing or activate it early. Changes apply to future classifications. Rules and method scores are separate for each classifier version.
- The reviewer considers up to 24 candidates per pass. It gets one candidate per subscription before repeats, with genre, scope, subject and positive tag predictions ahead of exclusions in each round.
- Active rules answer individual questions. A conflicting hint sends the question back to the classifier. For example, “KI” in a German headline or “AI” in any RSS category challenges a rule that would skip the artificial intelligence tag. If every question is covered, the reader skips the model call. The seven-day counters distinguish skipped questions and entire requests. Timings show actual time spent, including review overhead. They do not estimate token or time savings.
- Automatic reviews run while the model worker is idle, at most 12 passes per rolling day, at least ten minutes apart. Each pass reviews up to ten disagreements on recent unread stories. Patterns are recalculated after 100 classifications, and the reviewer considers new rules daily. Manual reviews bypass the schedule. A failed review leaves the provisional answers available.

## Start reading

1. **Add source** accepts a website, RSS or Atom URL, Mastodon profile or handle, Bluesky profile, YouTube channel or playlist. Local Rag tries feed discovery, then extracts links from static HTML. Use the custom selector for unusual layouts. Click **Preview** or press Enter to see up to ten recent articles, with dates and excerpts when available. Changing the address or selector clears the sample. Only **Follow source** adds the subscription. Dynamic pages, logins, paywalls and sites that block feed readers can prevent extraction. You can open the original, play a YouTube embed or listen to a podcast in the reader.
2. **All source priorities** sets a minimum publisher rating for the current browser. Choose 4 and up to narrow your list or 5 only for the sources you never want to miss. Change a source’s slider from a story, the source page, or Manage sources. Reset restores the estimate.
3. Click a source or source group to see its posts newest first. **Hide read** narrows the list to unread posts. **Show read** brings the rest back. Use Start with future posts only when adding a channel you already follow.
4. **All stories** opens in **Reader view** by default, newest first. Story lists load automatically as you scroll. Use **Explore** to filter a list and **Save query** to add it to the sidebar. **Starred items** and **News Map** sit above your queries. Open **Tools** for source discovery, shared links, daily editions, reports and settings for rules and local areas.
5. The thumbs affect scores for similar stories. Use **Mark read** or **Mark unread** to change reading status. Track topics by name or turn a search into a topic.
6. Use your browser’s **Back** and **Forward** buttons to revisit stories, searches and filtered lists. In a story, **Back to…** or Escape returns to your place in the original list, even after several stories.
7. Press `/` to search, `j` and `k` for the next and previous story, and `?` for all shortcuts. In a story, `u` marks unread, `l` likes and `o` opens the original.

### Reading and research

- Choose **Match system**, **Light**, or **Dark** from the appearance icon beside Local Rag. The browser remembers this setting.
- For a list of unread posts from your highest priority sources, choose **5 only** in **All stories**, click **Hide read** and save the query. Saved queries such as **For you** and **History** keep their ordering in every layout.
- Click **News** for reporting from news publishers. Switch to **Opinion** for commentary or **All** for everything from those publishers. **Articles** includes short blog posts, essays, reviews and long reads. The other sidebar groups open on All.
- YouTube Shorts are excluded, including previously imported clips. The reader recognizes YouTube Shorts links and explicit `#shorts`, `#ytshorts` or `#youtubeshorts` tags on watch and share links. It does not need to fetch individual video pages.
- Use **Group** on a source page, in the article sidebar or in **Manage sources** to move a subscription. Each choice applies to existing and future items and stays in place until you change it or select **Automatic**. Moving a feed to Blogs keeps its posts out of the News tab. The source page still shows every type.
- For a source in the **News** group, use **Section** to put all its reporting in **Local**, **Technology**, **World & politics** or **Other news**. The choice applies to old and new stories and takes priority over AI classification. Reviews, articles and opinions keep their own types.
- **Automatic** recognizes specialist feeds such as Ars Technica and section feeds such as The Guardian’s world RSS feed. Choose **Mixed** to classify stories individually. On mixed feeds, a technology section in the article URL or the first RSS category puts the story in **Technology**.
- Open **News** and choose **World & politics**, **Technology**, **Local**, a followed area or **Other news**. Use **Manage areas** to add a city, region or country. Enter other spellings or translations separated by commas. Link any number of news sources to each area. A publisher can cover several areas.
- Choose **Local** for a dedicated regional feed and link it to a followed area in **Manage areas**. Every report goes to **Local** and each linked area, including coverage of national politics. The map keeps the story’s own locations. With **Mixed** and a linked area, a generic section such as `/politik/` alone does not determine the section, but a national headline or model decision can still put a report in **World & politics**.
- **Suggest areas with AI** looks at news publishers and recurring places in local reports. Select a suggestion, review its aliases and linked sources, then choose **Add area**. Use the pencil to edit those choices or the × to stop following an area. Changing areas also updates older stories.
- On mixed feeds, world affairs and national politics have their own section even when a story mentions a local place. The decision model checks whether residents of named countries and followed areas are directly affected. Feed labels, URLs, headlines and excerpts also help match places. Linked sources fill gaps when the location is unclear. These hints can be wrong, especially before the model processes a new batch.
- The default newest-first list shows each social post separately in every layout. In ranked feeds, multiple posts from the same account on the same local calendar day can share a row. Expand the post count to open individual posts. Reading or rating one leaves the others alone. Mastodon and Bluesky profiles count separately. For other feeds set to Social posts, the reader uses the author within that feed when available.
- Bluesky posts show a thumbnail in the feed and in expanded groups. Open the post to see all attached images, then click any image to view it full size. Local Rag looks up attachments through Bluesky’s public API during refresh. If the lookup fails, the post is still readable and the next refresh retries it.
- Local Rag checks feed sections, URLs and headings for explicit labels such as Opinion, Kommentar or Opinie. The decision model reads headlines and short previews from the last seven days, up to 32 unread stories per pass. It chooses a main subject and a reading priority in the same local request. It also checks up to six recent tracked topics that match the tag vocabulary and classifies genre and scope for news publishers. All tracked topics still work in text and vector search. Results are cached by model and prompt version. Switching classifiers revisits recent unread items in the background. Your edits and saved summaries stay in place. Ambiguous headlines can be misclassified. In Manage sources you can assign a dedicated opinion feed the **Opinion** content type.
- When a news publisher gives no explicit genre, the classifier picks the best of six descriptions. Reports of events and attributed statements go to **News**. A writer arguing their own position goes to **Opinion**. Background stories, practical advice and reviews, gossip, and humor each have their own internal label and appear in **Articles**. The reader retains the winning label and confidence. Source settings and explicit publisher labels take precedence.
- Choose **Tags** in **Explore** to search for tags and include or exclude them. All included tags must match. Any excluded tag hides a story. Switch between **Grouped tags** and **Tag cloud** in the picker. The cloud sorts tags alphabetically and scales their text by story count. The browser remembers your choice.
- **Save query** in Explore keeps the current list and all applied filters in the sidebar, including search text, sources, tags and exclusions, dates, priority sliders and sort order. The layout is a separate browser preference. Presets and custom **Published** slider ranges move with the current time. For example, a saved range from 6 hours ago to 2 hours ago always shows that four-hour window. Selecting a histogram bar alone saves its exact dates. The dialog previews the publication window, priorities, tags and other filters. Use the pencil to rename a query, replace it with your current filters or delete it.
- Open a saved query and click **TL;DR** above the items to get a local briefing on the first page of matches (up to 60 stories in the default list and 30 in ranked feeds). It uses headlines, previews and available article excerpts, leads with the most significant developments and puts smaller updates under **In brief**. Each publisher link opens the original in a new tab. Generating the briefing leaves read status alone. The reader reuses the result while the model, prompt and evidence stay the same.
- Automatic tags use a [shared English vocabulary](server/editorial.ts). For example, *Wirtschaft*, *Economie* and *Business* map to **economy**. Publisher sections provide clues. Only recognized subjects appear as automatic tags, including tags suggested by summaries and research. A story may have no tag if its subject is unclear. Your own labels stay separate.
- **From articles** shows a source’s eight most frequent tags. Each retained article counts once per tag, including your edits. Click a tag to see matching stories or search for it in **Manage sources**. These counts describe the source. Only labels you add to the source yourself apply to all its articles. Article edits take precedence over inherited labels and future model updates.
- Open a story to view related library stories. Choose **Find people and follow-ups** to look for names, questions and links in the article. On narrow screens use **Tags & AI research** to jump below the story. When the article links a name to a Bluesky or Mastodon account or gives a handle beside the name, check the handle and choose **Follow on Bluesky** or **Follow on Mastodon**. This opens the profile so you can confirm the follow there. **Add source** subscribes to a feed in the reader.
- **Find profiles on Wikidata** sends just the selected name to Wikidata. It looks for a single person with that exact English label and skips ambiguous accounts. Check the description and handle before following. You can also use this lookup in **People & topics**.
- Story previews use the publisher’s RSS description or Atom summary when available, falling back to an excerpt. Full feed text stays available for reading. **TL;DR** generates a separate Markdown summary on demand. Research and summaries are cached by article, model and input. The reading model uses the available text or feed excerpt and may misinterpret it. A video description is not a transcript. Chat renders Markdown and makes numeric story citations clickable.

Local Rag keeps the existing database filename, Firefox helper path and MCP client key so you can continue using your library and integrations.

### Shared links

Open [Shared links](http://127.0.0.1:6078/#shared) under **Tools** or search for `#shared` to see what the Mastodon and Bluesky accounts you follow have linked to. The newest shares come first. Choose the last 24 hours, 7 days or 30 days. Open the headline to visit the destination or a name to read the original post. **Multiple accounts** shows only links shared by at least two accounts.

**Manage accounts** lists the busiest accounts first. Select a name to filter the list. Each account starts with **All links**. You can limit it to its newest 1, 3, 5 or 10 distinct links per local day or mute it. A limited account still gets credit when someone else shares the same link. A muted account stays hidden. These choices leave subscriptions and post priorities alone.

The reader groups URLs locally, ignoring common tracking parameters, fragments, query order and a trailing slash. It uses feed links, Bluesky cards and the text of older posts. It doesn't visit destinations to resolve redirects or short links. Only the link entries get `#shared`, which regular news excludes by default. If a publication you follow also carries the article, its copy stays in your news.

### News Map

Open [News Map](http://127.0.0.1:6078/#news-map) to explore the last seven days of reporting. Jump to a followed area, pan to update the headline list or select a cluster to see its stories. Search by headline, publisher, tag or place. Use the timeline to move a 24-hour window through the week or play it in six-hour steps. Times refer to publication.

- **Events** uses feed coordinates, previously cached location estimates and place names in datelines or headline phrases.
- **Affected places** shows where the model estimates people are directly affected. A report can appear in several places and counts once within a cluster.
- **Publishers** shows cached estimates of publishers’ home countries. Choose **Estimate missing locations with AI** to request more. You can enter a city and country, hide the publisher or restore the estimate. The areas a source covers are configured separately.

The map shows how many reports it could locate. Estimates can be wrong, country and region markers are approximate, and unresolved locations stay off the map. Choose **Refresh map** to pick up new stories and background classifications.

Place lookup and outlines run locally. The map uses [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) via [world-atlas](https://github.com/topojson/world-atlas), [GeoNames](https://www.geonames.org/export/) via all-the-cities and cities.json ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), and [Countries](https://github.com/mledoze/countries) ([ODbL](https://opendatacommons.org/licenses/odbl/1-0/)). Optional street tiles are off by default. Enabling them requests tiles for the viewed area from [OpenStreetMap](https://www.openstreetmap.org/copyright) and shares the reader’s origin with the tile server.

### Daily reading

Open **Tools** in the sidebar to reach these pages.

- **Newspaper** opens with recent world and general headlines. **Page 2** features articles, followed by local sections, any remaining **World & politics** headlines, **Technology** and **Other news**. It uses the For you ranking and your minimum priority, keeps publishers’ original headlines and avoids repeating the same story across sections. News covers the last four days and articles the last week. Click a headline to read it, then return to the same selection. Choose **Regenerate** for a fresh issue.
- **Morning edition** offers 5, 15 and 45 minute selections. The running server prepares them after 05:00 local time. Opening the edition shows the day’s picks. Choose **Write briefing** to generate a briefing or **Rebuild with AI** to refresh the selection and look for contrasting perspectives. A brief counts as one minute. Watch later can include a separate suggestion marked outside the budget. Sections without eligible stories stay hidden.
- **Developing stories** groups reports using URLs, headline overlap and multilingual embedding similarity. Follow or mute a story, open its timeline, or mark it caught up. **What changed?** compares a sample of recent and earlier reports, links back to them and checks predictions against later coverage. A checkpoint affects recommendations. **All stories** still lists the individual reports.
- **People & topics** connects names found together in your collection. Explore a related name or choose **Track mentions** to follow its coverage in your library. Ask for changes, counterevidence from reading history, coverage gaps or a comparison across languages. Use **Translate to English** on a story for its headline, summary or available text. Generated answers and summaries are in English. Original headlines, names, quotations and transcripts retain their source language. Short posts are hard to identify reliably. Verify quotations, names and figures against the original.
- **Interests** explains inferred weights and lets you override them. Tune the mix for saved **Discover** queries, initially 60% familiar, 20% adjacent, 10% challenging and 10% unfamiliar. The mix depends on available evidence. A challenge needs an earlier read and a different publisher with a matching excerpt from each. These comparisons are model judgments. Opening an article does not imply agreement.
- Use **Feedback** to flag a repeat, poor writing, clickbait or interesting disagreement. **Too much of this** and topic mutes last a week. Set minimum quality scores or maximum hype and promotion globally, per source or per topic. Initial estimates use feed signals. **Assess with AI** evaluates the available text. Headline fidelity measures agreement with the text. It cannot verify the facts.
- **Discover sources** checks six public feeds at a time from a rotating list. It skips articles whose URLs are already in your library or retained history. Select **More publications** for the next group. **Preview & add** shows a larger sample from the last 90 days before you decide whether to subscribe. **Open site** and article links open in new tabs. Previews do not add stories to your library.
- **Linked by your sources** lists sites found in your reading. Click **Preview** to fetch a site's articles. **Find publications through references** lets you search by subject or language. Scan an article for references, author links, blogrolls and conference programs. Results depend on the material in your library. Inspect the cited link before subscribing.

### Media

Install FFmpeg and uv, then run `npm run media:setup` from the repository. This installs yt-dlp and faster-whisper in `data/media-env` and downloads the Whisper base model to `data/whisper`. Restart the reader if needed. The setup is optional for text feeds.

Public YouTube metadata is fetched gradually. Load captions on demand when the publisher makes them accessible. **Worth watching?** uses time-coded captions or chapter titles to suggest a segment, summarize sections and label likely introductions, promotions and sponsorships. Clicking Play loads YouTube's embedded player. Public caption requests use no browser cookies. Restrictions or rate limits can prevent access.

Podcast RSS enclosures play through the local server. **Transcribe locally** downloads audio and runs FFmpeg and Whisper on CPU. The download limit is 180 MB. At most the first four hours are decoded. Audio files expire after seven days. The transcript remains with the story. Use **In progress** for playback positions recorded in the reader. External playback does not sync. You can set a YouTube position manually.

### Library maintenance

Run `npm run retag` to update the archive with the selected local decision model. The command processes all readable items missing the current classifier version, including older stories and those you’ve read. It reuses identical headlines and previews, keeps saved summaries and reading history, and leaves previously excluded YouTube Shorts alone. Rerun after interruption to resume. Normal refresh only looks at recent unread items.

**Library report** shows failures, overlapping feeds, changes in engagement and estimated reading time by source. Time counts while a story is visible. The 7, 30 and 90 day views use retained items, so a new installation has limited history. Import or export [OPML subscriptions](#bulk-import) here, or paste a URL into **Find feed** to check for a subscription.

Use **Add a note** in a story to write a personal note. In **All stories**, select **With notes** to find annotated articles. The reader keeps the article while the note is attached.

The reader keeps two weeks of editions.

### Rag Reader

[Reader view](http://127.0.0.1:6078/#reader) is the default list layout. With no filters, **All stories** shows every retained story from active subscriptions, newest publication first. It includes read items, older stories, shared links and individual social posts. Use the layout buttons beside the source priority filter to switch views. The browser remembers your choice.

Reader, Story, Compact and Grid show the same results. Changing the layout keeps your filters, sort order, loaded pages and open Explore panel. Back takes you to the previous list or article. Opening a saved query keeps your chosen layout.

Click a folder name to read its combined feed, or expand the arrow and pick a subscription. **Explore** filters the list and the subscription tree by source locale, publication date, story priority, tags and read status. Counts show matching unread items. Sources with unread items appear in bold. **Reset all** clears the filters and brings back empty subscriptions.

In the default newest-first list, **Mark all as read** in the Reader toolbar (Shift+A) covers all matching items in the selected list, including items further down. The confirmation shows the count and list name. Choose **Mark as read** to confirm or press Escape to cancel. Click the envelope on a read item to mark it unread again. Click a headline to read it inline and mark it read. Click again to collapse it. **Open article view** brings up the full article tools. **Back to…** returns to the expanded headline. On a source page, expand **Source settings & tags** to manage the subscription, review rules or change its priority.

Use `j` and `k` to open the next or previous item, `n` and `p` to scan headlines, and `o` or Enter to expand or collapse one. Press `m` to toggle read status, `s` to toggle the `#starred` tag, and `v` to visit the original. Press `?` for folder shortcuts.

### Explore stories

Open **Tags** in **Explore** to combine different kinds of tags. Green keywords such as `#technology` describe an article. Blue source tags such as `@technology` apply to a subscription. You can also select individual publishers. Teal language tags such as **Dutch** cover all regions for that language. Purple locale tags show the region flag and code. Choose **Dutch** and exclude **nl-BE** to hide just the Belgian Dutch sources. Amber length tags use five minutes as the cutoff for long form, based on the reading estimate or media duration. A short teaser or missing duration leaves the length unknown.

The grouped list and tag cloud include the whole library. Counts show how many stories match in the current view, including zero. Type `@` to list all source tags or `#` for keywords. **Explore all stories** leaves a narrower feed, folder or subscription and clears its filters. **Reset all** keeps the current list.

Click a tag to include it or use **−** to exclude it. Click a selected tag to reverse the filter and **×** to clear it. You can also type `-#sports` or `-@technology`. All included tags must match. Exclusions hide any matching item.

In the story or source tag editor, **−** saves a negation that suppresses the tag even after reclassification. A source negation applies after source rules, and a manual story edit takes precedence. **+** makes a negation positive. **×** clears it and allows automatic tagging again.

Use **All languages** to choose a language such as English or a specific source locale such as `en-GB`. The filter applies to every story from the source. **Article language** in the advanced filters uses the detected language of individual articles.

Local Rag sets the locale when you follow a source, using the feed’s language or a sample of posts. The default is `en-US`. To correct it, change **Locale** on the source page or in **Manage sources**. The change applies to existing and future stories and survives refreshes and extended OPML export and import.

Drag the left handle under **Published** to hide older stories. Leave the right handle at **Now** to include new arrivals or move it left to set an end time. Choose a preset or select a bar to zoom in. As you drag, the labels show the selected dates and how far back the range goes.

Move **Story priority** right to exclude **Low interest**, including sports from high-priority sources. The next step keeps **Read** and **Read first**. The last step keeps only **Read first**. Click a bar to isolate one tier and click again to clear it. The source priority dropdown above Explore filters publishers independently.

The read toggle stays in the **Explore** header even when the panel is collapsed. **Hide read** hides stories you marked read or visited, including matches from local Firefox history. **Show read** brings read stories back with muted text and images. **Clear tags** removes only tag filters.

Querylight counts all matching stories across pages, including individual social posts before grouping. Each chart shows the distribution with the other filters applied. Dimmed bars fall outside the current selection.

Collapse **Explore** to keep reading with the same selection. **Reset all** clears filters and restores the current list’s defaults. In **All stories** you can switch between Reader, Story, Compact and Grid views without changing filters.

**Ask AI** keeps one conversation in memory in the current tab. Close the panel to read a story and reopen it to continue. Drafts and replies in progress stay available. **New chat** clears the conversation and draft, as does reloading the page.

Ask for background or advice, such as “What other sources would you suggest for Berlin news?” The local model can recommend publications from general knowledge even in an empty library. It checks suggestions against your subscriptions and can link to sites found in the reader. It has no live web search and doesn’t verify feed availability. News briefings and searches still use library reports.

With an article open, **Ask AI** waits for the reader to finish loading it. It uses the article as context for follow-up questions and searches for other coverage. When extraction fails, the model gets the available feed text. Long articles use the beginning and end within the model’s context budget.

### Refresh sources

The story list uses publication time. Hover over the date to see when the reader first fetched the story. The sync dashboard still counts arrivals. For website subscriptions with undated links, the reader checks same-host article pages in the background for publication metadata. A date without a time displays as a calendar day. **Updated** marks a last-update fallback. **Fetched** marks a missing publication date, and these items sort after dated stories in the news list.

While the reader is running, it checks busy RSS and Atom feeds in **News** every 10 minutes and moderately active ones every 30 minutes. Other busy feeds get checked every 30 minutes and moderately active ones every hour. Quiet feeds get checked every three hours. The reader estimates activity from the latest 12 items. More than one item per day counts as moderate and eight or more as busy. An unchanged feed keeps its normal schedule.

Set **Check every** on a source page or in **Manage sources** to override the automatic schedule. Choose 15 minutes for a busy feed or up to 30 days for a quiet one. **Auto** restores the estimated interval. Changes apply from the last check and preserve publisher cooldowns.

**Sync now** checks feeds that are due. The background scheduler checks the same queue every 30 seconds. The header shows the latest successful check, including a publisher reporting no changes. Open the sync menu to see how many sources are waiting to retry. **Reload** lights up when new stories arrive anywhere in the library. It reloads the view from local storage without polling subscriptions. Background checks leave the current page in place.

After connection failures on three different hosts without a successful check, Local Rag shows **Waiting for network**. It tries one subscription per scheduler tick, rotating between hosts. A browser reconnect also triggers a check. When a feed succeeds, Local Rag resumes the queue and retries feeds affected by the outage. Individual network errors, including DNS failures and timeouts, retry after 1, 2, 4 and then 5 minutes. Publisher cooldowns still apply.

Open **Sync dashboard** from **Tools** or the menu beside **Sync now**. Select a time window and a metric, click a time bar to find its sources, and filter by current status or check frequency. Querylight searches names, hosts, groups and errors. The arrivals chart uses retained stories’ arrival times. Check history starts when logging is installed and lasts 30 days. Deferred requests appear in the source log, separately from attempts. The forward timeline shows the next due time for each subscription, including overdue sources in the first bar. Expand a row for its 20 latest events and source controls.

The sync menu also contains **Refresh all**, which queues every active subscription, including sources scheduled for later. The progress panel shows how many subscriptions have been processed, new stories, failed sources and deferred checks. Close it to keep reading and click the counter in the header to reopen it. The job continues across page reloads. Other tabs and full refresh requests from MCP join the same job. After fetching, Local Rag checks Firefox visits if enabled and indexes pending stories when the embedding model is available. Classification runs separately. Refreshing never requests a generated summary.

**Fetch now** checks just one subscription from its page or Manage sources. Both show the last successful check in local time, including checks where the publisher reported no changes. A failure shows a separate attempt time and error. Hover over the timestamp to see when the next check is due.

Local Rag downloads from up to 24 different hostnames concurrently, with one request at a time per hostname. Feeds, redirects, article extraction, images and icons share this limit. Requests start at least 350 ms apart per host, extended to 1.5 seconds for Mastodon feed checks. A manual refresh reuses successful Mastodon checks for five minutes and respects the retry time after failures.

HTTP 429, HTTP 503 or an exhausted rate limit pauses queued checks for that host. Local Rag respects `Retry-After` and `X-RateLimit-Reset` and defaults to 15 minutes without a usable time. The pause applies to both manual and scheduled refreshes and is saved for active feeds across restarts. Deferred checks preserve the previous success time.

For **Duitslandnieuws**, Local Rag tries the publisher’s RSS feed first. If it fails or returns unrelated content, the reader requests that public feed from Feedly over HTTPS. **Via Feedly cache** means the copy may lag behind the publisher. It can fill gaps without overwriting existing articles. Each check starts with the publisher again.

### Reading priority

**Top picks** gives recent reporting the first slots in **For you** and **Never miss**. All, News and Social posts start with the last hour, then widen to three, six, twelve and 24 hours, two days, four days and older items. Opinion starts with six hours. Articles, videos and podcasts start with a day, then widen to three days, a week and a month. Quiet sections can still show older unread items. Choose **Newest first** for strict publication order.

An important story from the previous window can still beat a routine update. For example, a two-hour-old investigation marked **Read first** comes ahead of a ten-minute-old **Skim**. A new substantive report marked **Read** comes ahead of both. The newspaper uses the same ranking. **Refresh all** updates an open newspaper when the refresh finishes. Returning from an article keeps your place in the issue.

Within each window, **Top picks** sorts stories into four groups. The [decision prompt](server/editorial.ts) asks about consequences, original reporting, named sources, records and expert reasoning. It uses the headline and up to 400 characters of the feed preview. The model cannot verify the facts from a preview.

| Reading priority | How the reader uses it |
| --- | --- |
| Read first | Consequential reporting or original work with supporting detail. Higher source priority lowers the confidence required to lead. A headline or link alone is insufficient. |
| Read | Substantive reporting and analysis, plus the default while classification is pending. |
| Skim | Routine or thin updates, promotional material and weakly supported claims. |
| Low interest | Sports, celebrity gossip, lifestyle filler, sensationalism and stories marked as clickbait. |

Saved For you and Discover queries exclude low-interest stories in every sort order before grouping and applying publisher limits. The newspaper and daily editions use the same exclusions, even for priority 5 publishers. These stories remain available in search, explicit tag and topic views, source pages, Never miss and All stories. Their read status stays the same.

Source preference and the latest quality scores apply at ranking time. Changing a publisher’s priority requires no new inference. The `browse` tool returns the reading group as `readPriority` (`lead`, `read`, `skim` or `avoid`) alongside the numeric source `priority`. Filter stories with `minReadPriority` for a minimum, `readPriority` for an exact match, or `hideRead` to omit previously read items.

### Source priority

| Priority | What appears in For you |
| --- | --- |
| 1 · Highlights only | One pick per source |
| 2 · Selective | Up to three |
| 3 · Regular | Up to seven |
| 4 · High priority | Up to fifteen |
| 5 · Never miss | No source limit. Never miss lists all unread items |

These limits apply before pagination and refresh as you read. A duplicate grouped under another headline leaves the publisher's slot available for a different story. Search, topic views, channel pages and All stories keep the full eligible list. The minimum-priority control applies across views until you reset it to All source priorities.

Automatic estimates range from 1 to 4. They consider the latest 60 items per source, opened links, likes, dislikes, publishing frequency and content type. Firefox visits count as opens, even when you only glanced at a link. A lack of history is weak evidence, especially for social posts read in a timeline. Manage sources shows each estimate’s basis. Manual choices always take precedence.

Only an explicit choice of 5 protects unread stories from expiry and grouping. Use the MCP tool `edit_source` with `{"id":42,"priority":5}` to set a priority or `{"id":42,"action":"automatic"}` to reset. The `browse` tool accepts `minPriority` from 1 to 5.

To assign a source group via MCP, use `edit_source` with `{"id":42,"shelf":"Blogs"}`. An empty `shelf` restores automatic grouping. For reporting from news publishers, pass `{"view":"all","unread":true,"shelf":"News","category":"news"}` to `browse`. Omit `category` for all their posts.

### Bulk import

Open **Library report → Import OPML** and choose an OPML or XML file (up to 8 MB). Check the feed count before importing. Duplicate URLs and existing subscriptions are skipped. Select **Start with future posts only** to keep older items out of the unread list.

**Export OPML** downloads active subscriptions with names, feed URLs, site URLs and groups. Local Rag reads nested outlines and recognizes its own group names in categories or folders. Other readers may skip website subscriptions that use a custom link selector.

**Export with rules & settings** adds a versioned Local Rag extension (`urn:local-rag:opml:1`) to the same OPML file. Keep this file private. Select **Import Local Rag rules & settings** only for a file you trust. Without that option the reader ignores the extension.

- New sources keep their default tags, ordered rules (including disabled rules and automatic reads), manual priority, group, content type, news section, polling interval, link selector, newsroom override and shared-link limit. They fetch stories on the next sync.
- Tracked topics, local areas and aliases, quality filters, interest weights and discovery mix travel with the file. Source references use feed URLs. Existing areas and preferences win on conflicts.
- Stories, clips, notes, reading history, feedback, Firefox data, model settings and the classifier’s learned rules and evidence stay local.

From the command line, use `--settings` for the extension and `--fresh` for future posts only.

```sh
npm run import -- ~/Downloads/subscriptions.opml
npm run import -- ~/Downloads/local-rag-settings.opml --settings
npm run import -- ~/Downloads/following_accounts.csv --fresh
```

The importer also takes a text file with one URL per line. It skips known URLs. It creates local subscriptions only. Lists are snapshots, so refresh them separately when your follows change on the original service. Keep personal exports outside Git.

### Firefox

Local Rag can check Firefox history without an extension. Turn this on under **Settings → Firefox history**. Choose a detected profile or set `READER_FIREFOX_PROFILES` to the directory containing profile folders before starting the server.

On macOS, use the folder picker when Firefox is running or macOS restricts access. Build the sandboxed helper once with `npm run firefox:build` (requires Swift and the macOS SDK). Reopen Settings and click **Choose Firefox folder**. Select the active profile’s **Root Directory**, listed in Firefox at `about:profiles`. The folder must contain `places.sqlite`. Local Rag stores a read-only macOS permission bookmark locally. If permission expires or the helper is rebuilt, select the folder again.

The server checks on startup and every 15 minutes while running. **Check now** runs an immediate check. The Mac helper opens the database read-only. When Firefox holds an exclusive lock, the helper temporarily copies the database and its write-ahead log into its private temporary directory, checks for changes during the copy, then deletes the snapshot after use. Only matching story IDs and the permission bookmark return to Local Rag. The reader stores a visit flag on each match. Unrelated history stays out of the reader database, logs, chat and MCP.

A visit can be a quick look. It does not prove a video was watched or an article finished. Mark a story unread to exempt it from future checks. **Turn off** forgets the folder permission and preserves existing matches. **Turn off & clear matches** also removes the Firefox flags.

For a one-off check without profile access, open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on and select [firefox/manifest.json](firefox/manifest.json). Reload [the reader](http://127.0.0.1:6078/). The add-on asks Firefox for visits to pending URLs and sends matching story IDs on page load. While a profile is selected the server sends it no candidates. Remove the add-on or restart Firefox to stop it.

## Connect an assistant

The browser, built-in chat and MCP clients share one local SQLite library. Keep Local Rag running. The Streamable HTTP MCP endpoint is `http://127.0.0.1:6078/mcp`. For clients that use stdio, including Claude Desktop, generate a configuration with absolute paths and merge the `daybook` entry into the client's MCP configuration.

```sh
npm run --silent mcp:config
```

The stdio bridge uses the same running server and never opens a second library. Regenerate the paths after moving the checkout or changing the Node installation. Use a supported private connection such as [OpenAI Secure MCP Tunnel](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) for ChatGPT where available. Local Rag has no public listener, authentication layer or built-in tunnel.

Try “Show me unread long reads from occasional publishers”, “What other sources cover this story?” or “Follow the blog at this URL and start with future posts only.”

| Tools | Purpose |
| --- | --- |
| `area`, `suggest_areas`, `newspaper` | Add, edit or remove a place with `name`, `action`, optional `aliases` and `sources` (IDs), suggest places or build a newspaper. Use `browse` with `section` (`world`, `technology`, `local`, `other` or `nonlocal`) or `area` (a followed name). |
| `news_map`, `newsroom` | Get a week of reports and locations with optional `minPriority`. Set a publisher base with source `id` and `place` (city and country, empty string to hide, or `null` to restore the estimate). |
| `shared_links`, `set_shared_limit` | List recent links with optional `days`, `source`, `multiple`, `limit` and `offset`. Set an account’s `id` and `dailyLimit` to a positive count, 0 to mute or -1 for all links. |
| `edition`, `rebuild_edition`, `catchup` | Read a timed selection or catch up on the last few days. |
| `threads`, `timeline`, `developments`, `thread_action` | Inspect reports, compare coverage and manage checkpoints. |
| `person_profiles` | Look up a person's Bluesky and Mastodon accounts on Wikidata by `name`. Returns profile links without changing subscriptions. |
| `entity`, `research`, `translate`, `original`, `references`, `scan_links` | Explore connected names, citations, reporting gaps and perspectives. |
| `profile`, `preferences`, `signal`, `assess` | Inspect and edit interests, thresholds and article feedback. |
| `media`, `progress`, `worth` | Load chapters or transcripts, resume playback and find highlights. |
| `source_health`, `annotate`, `preview_feed` | Audit sources, add personal notes and preview feeds by URL with optional `selector` and `unseenOnly`. |
| `library`, `browse` | List sources and topics, filter by class, reading state, `shelf`, `tags` or `excludeTags`, and search. Use offset and limit to page. |
| `list_queries`, `run_query`, `brief_query`, `save_query`, `remove_query` | Inspect, run, summarize, create, rename, replace or delete the sidebar’s saved filters and queries. |
| `insight` | Pass a story `id` and a `part` of `people`, `explore` or `tldr` for AI research. |
| `get_source_rules`, `preview_source_rules`, `review_source_rules`, `set_source_rules` | Inspect, test, improve and replace one subscription’s ordered rules and default tags. |
| `tag` | Pass `target` (story or source), `id`, `name` and an `action` of `add`, `negate` or `remove`. |
| `article`, `summarize`, `discover_sources` | Read text and related stories, select excerpts, and suggest publications. |
| `follow`, `edit_source`, `topic`, `feedback`, `refresh` | Manage subscriptions, preferences, reading state and updates. Set `intervalMinutes` on `edit_source` to 5–43200 or 0 for automatic scheduling. Set `newsSection` on `follow` or `edit_source` to `auto`, `mixed`, `local`, `technology`, `world` or `other`. |

To save a filter through MCP, call `save_query` with a name and the full view state. For example, this saves unread news from the last 24 hours.

```json
{
  "name": "Daily news",
  "state": {
    "mode": "browse",
    "filter": { "view": "all", "category": "news", "hideRead": true, "publishedHours": 24 }
  }
}
```

For Rag Reader, use a state such as `{"mode":"reader","scope":"Blogs","filter":{"excludeTags":["sports"]}}`. The scope can be `all`, `starred`, a folder name or a numeric source ID.

Call `list_queries` to get the IDs, names and full states. Pass `{"id":7,"limit":10}` to `run_query` to see current matches without changing read status. If `more` is true, pass the returned `next` object to `run_query` for the next page. Pass just the saved query ID to `brief_query` for ranked highlights, shorter updates and their original links. To rename or replace a query, edit its entry from `list_queries` and send the full entry including `id` to `save_query`. To delete just the saved filter, pass its `id` to `remove_query`.

To edit rules through MCP, use `library` to find the source ID, `ruleCount` and `manualTags`. Call `get_source_rules` with `{"source":42}` to read the complete `config` and its `revision`. Edit that config or ask `review_source_rules` for a proposal with optional `guidance`. Both review and preview leave the saved rules alone.

For example, pass this to `preview_source_rules` to see which stories would change.

```json
{
  "source": 42,
  "config": {
    "defaultTags": ["berlin"],
    "rules": [
      {"name": "Transit", "field": "title", "regex": true, "pattern": "Tram|S-Bahn", "addTags": ["transport"], "priority": "lead"},
      {"name": "Match results", "field": "section", "pattern": "Fußball", "removeTags": ["berlin"], "addTags": ["sports"], "markRead": true, "priority": "avoid"}
    ]
  }
}
```

To apply the change, send `source`, the complete `config` and the original `revision` to `set_source_rules`. Reorder the array to change precedence, set `enabled` to `false` to pause a rule, or omit it to delete it. If another editor changed the rules or source tags, fetch the new revision and reconcile the edits.

The browser uses `POST /api/tool/<name>` with the same JSON arguments. For example, with the server running, this returns up to five unread videos in publication order.

```sh
curl -sS -H 'Content-Type: application/json' \
  -d '{"view":"all","unread":true,"category":"video","limit":5}' \
  http://127.0.0.1:6078/api/tool/browse
```

A search without matches returns `{"stories":[],"more":false}`.

Local chat asks you to apply changes before executing them. MCP clients can execute writes directly, so use trusted clients and enable their confirmation controls. Connected assistants may send tool results to their provider. Treat fetched text as untrusted. Firefox controls and raw browser history are outside the model tools. Read flags, including matches, are visible on stories.

## Local data and processing

- The Node server binds to loopback. Keep it private. Other processes on your computer can reach the API. Feed, article, image and favicon requests run through the server and contact public publishers. Reader text is rendered as plain text. The proxy checks public addresses on each redirect, limits response size and accepts only standard HTTP and HTTPS ports.
- The scheduler runs while the server is open. It uses conditional requests when available, backs off after failures, and skips unchanged title and feed text. Querylight combines BM25 and vector ranking over titles and feed text. Stored embeddings are reused for related stories, grouping and feedback.
- Feed refresh, search indexing, automatic morning selections and opening a story leave the generative models idle. Automatic learning can run the analysis model independently when idle. The MCP tool `summarize` selects sentences from the source and translates them into English when needed. It also requests tags, names and a quality score. Model labels and chat responses can be wrong.
- News, commentary and short articles from fast-moving feeds leave **For you** after four days, social posts after two, and other articles and videos after 90. Level 5 sources and low-volume level 4 publications bypass these display cutoffs. The archive keeps ordinary unread items for 90 days from ingestion and read or visited items for 30. Ratings extend retention for 180 days from the vote. Extracted text expires after 30 days. Stories with notes and previously bookmarked articles keep their text and are exempt from expiry. A URL record lasts another 90 days after deletion to suppress reimports.
- SQLite lives in `data/daybook.sqlite` for source installs and `~/.local-rag/daybook.sqlite` for packaged installs. Set `READER_DATA_DIR` to move the library, audio cache and optional helpers together, or `READER_DB` to override just the database path. Model files live in Ollama's store. Chat history stays in the open panel.

## Build a ZIP to share

From a checkout with `npm ci` completed, use an official Node distribution with its bundled license. Packaging uses `zip` and `unzip` on macOS and Linux, or `tar.exe` on Windows.

```sh
npm run package
npm run package -- --portable
```

The first command bundles the current Node executable for your OS and CPU. The second leaves Node out and includes both launchers. Both produce a ZIP and SHA-256 checksum under `release/`. The builder installs locked server dependencies in a clean directory, builds the UI there and includes the runtime files. It leaves out your library, models, environment files and development tools. Each build extracts and starts the ZIP in a temporary home, checks the UI and map, tests a busy port and verifies that a saved topic survives moving the app folder.

The manual **Build Local Rag downloads** workflow builds on macOS, Windows and Linux and saves the results as workflow artifacts. It does not publish a release.

## Verify

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

To run `npm run compare:models`, start Ollama and install both `qwen3-embedding:0.6b` and `all-minilm`. The script checks six English headlines against their Dutch and German equivalents. On this small fixture Qwen found the correct English headline for 12 of 12 queries and all-minilm for 10 of 12. This small regression test says little about accuracy on other searches.

Tests use temporary databases. The browser test can use an existing Chromium executable via `CHROMIUM`. To test the API manually without scheduled refresh or AI work, set `READER_NO_WORKERS=1`.

On macOS, run `TEST_MAC_HELPER=1 npm test` to include the Swift matcher against an exclusively locked test database.
