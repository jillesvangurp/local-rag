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
create table if not exists preferences(key text primary key, value text);
create table if not exists signals(story integer primary key references stories(id) on delete cascade, action text, created integer);
create table if not exists annotations(story integer primary key references stories(id) on delete cascade, note text, modified integer);
create table if not exists engagement(story integer primary key references stories(id) on delete cascade, seconds integer default 0, last integer);
create table if not exists media_index(story integer primary key references stories(id) on delete cascade, duration integer default 0, position integer default 0, updated integer default 0, chapters text default '[]', cues text default '[]', captions text default '[]', error text default '');
create table if not exists editions(date text, minutes integer, generated integer, data text, primary key(date,minutes));
create table if not exists source_links(story integer references stories(id) on delete cascade, url text, label text, kind text, primary key(story,url));
create table if not exists offline_images(story integer primary key references stories(id) on delete cascade, mime text, image blob);
`
