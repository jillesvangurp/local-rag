export const deskSchema = `
create table if not exists threads(
 id integer primary key autoincrement, title text not null, state text default 'normal', checkpoint integer default 0
);
create table if not exists assignment(
 story integer primary key references stories(id) on delete cascade,
 thread integer references threads(id), language text, version text, redundant integer default 0
);
create index if not exists thread_time on assignment(thread);
create table if not exists analysis_cache(
 story integer references stories(id) on delete cascade, kind text, version text, value text, primary key(story,kind)
);
create table if not exists saved_queries(
 id integer primary key autoincrement, name text not null unique collate nocase, state text not null
);
create table if not exists preferences(key text primary key, value text);
create table if not exists signals(story integer primary key references stories(id) on delete cascade, action text, created integer);
create table if not exists annotations(story integer primary key references stories(id) on delete cascade, note text, modified integer);
create table if not exists engagement(story integer primary key references stories(id) on delete cascade, seconds integer default 0, last integer);
create table if not exists media_index(story integer primary key references stories(id) on delete cascade, duration integer default 0, position integer default 0, updated integer default 0, chapters text default '[]', cues text default '[]', captions text default '[]', error text default '');
create table if not exists editions(date text, minutes integer, generated integer, data text, primary key(date,minutes));
create table if not exists source_links(story integer references stories(id) on delete cascade, url text, label text, kind text, primary key(story,url));
`

export const learningSchema = `
create table if not exists learned_rules(
 id integer primary key autoincrement,
 source integer not null references sources(id) on delete cascade,
 version text not null, pattern text not null, exception text not null,
 field text not null, value text not null, origin text not null,
 support integer not null, agreed integer not null,
 state text not null default 'shadow', created integer not null,
 unique(source,version,pattern,exception,field,value)
);
create table if not exists decision_log(
 id integer primary key autoincrement,
 story integer not null references stories(id) on delete cascade,
 fingerprint text not null, version text not null, recorded integer not null,
 asked integer not null, skipped integer not null, elapsed integer not null,
 answers text not null, applied text not null
);
create index if not exists decision_story on decision_log(story,version,fingerprint);
create index if not exists decision_fingerprint on decision_log(fingerprint,version);
create index if not exists decision_time on decision_log(recorded);
create table if not exists decisions(
 log integer not null references decision_log(id) on delete cascade,
 field text not null, kind text not null, votes text not null, chosen text not null,
 disputed integer not null, reviewer text, verdict text, correction text,
 primary key(log,field)
);
create index if not exists unresolved on decisions(disputed,reviewer);
create table if not exists rule_checks(
 rule integer not null references learned_rules(id) on delete cascade,
 story integer not null references stories(id) on delete cascade,
 fingerprint text not null, recorded integer not null, actual text not null, audit integer not null,
 primary key(rule,fingerprint), unique(rule,story)
);
create table if not exists rule_reviews(
 id integer primary key autoincrement, started integer not null, elapsed integer not null,
 model text not null, added integer not null, retired integer not null, reviewed integer not null, error text not null
);
`
