'use strict';
/**
 * videos.js - keeps Section 5c (recent videos) recent. Deterministic, no AI, edits nothing.
 *
 * Raj, 2027-01-01: link YouTube videos under six months old that show what is going on in the health
 * sector, and renew them at each periodic review. The list itself is content/05c-videos.md; a person or the
 * refresh Workflow chooses what goes in it. This script answers the two questions that need no judgement:
 *
 *   node scripts/videos.js               how old is each listed video, and is it due for replacement?
 *   node scripts/videos.js --verify      is each listed video still public, and is its date right?
 *   node scripts/videos.js --find        recent Timor-Leste health videos to choose from
 *   node scripts/videos.js --find --json
 *   node scripts/videos.js --show <id>   exact date, channel and description of one video
 *   node scripts/videos.js --self-test   offline; assert the FAILURE count
 *
 * THE FORMAT IT READS, one list item per video, the date being the day of publication (UTC):
 *   - **[Title](https://www.youtube.com/watch?v=ID)** (Channel, 17 December 2026, 4 min, English). What it shows.
 * ANY link in that file that does not fit the format THROWS: an undated video would never expire.
 */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'content', '05c-videos.md');
const MAX_AGE_DAYS = 183;      // "less than six months old"
const CYCLE_DAYS = 90;         // the next review: a video that expires before it is due for replacement now
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// any link at all, in any spelling (m.youtube.com, WWW.YOUTUBE.COM, //youtu.be/...): one that is not a dated item is refused
const LINKISH = /:\/\/|youtube\.com|youtu\.be|youtube-nocookie|\]\((?!#|https:\/\/www\.youtube\.com\/watch)/gi;
const ITEM = /^- \*\*\[([^\]]+)\]\(https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})\)\*\* \(([^()]+), (\d{1,2}) ([A-Z][a-z]+) (\d{4}), [^()]+\)\. \S/;

const QUERIES = [
  'Timor-Leste health', 'Timor-Leste saúde', 'Timor-Leste Ministério da Saúde', 'Ministériu Saúde Timor-Leste', 'Hospital Nacional Guido Valadares',
  'HNGV Dili', 'RTTL saúde', 'Tatoli saúde', 'RTTL news Timor-Leste health', 'World Health Organization Timor-Leste', 'UNICEF Timor-Leste',
  'UNFPA Timor-Leste', 'Timor-Leste tuberculosis', 'Timor-Leste maternal health midwife', 'Timor-Leste nutrition stunting', 'Timor-Leste mental health',
  'Timor-Leste dengue', 'postu saúde Timor-Leste', 'aimoruk ospital Timor',
];   // at most 20: YouTube starts refusing searches after that

/** content -> [{ title, id, channel, date }]. Throws on a YouTube link it cannot date. */
function parseVideos(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const links = (line.match(LINKISH) || []).length;
    if (!links) continue;
    const m = ITEM.exec(line);
    const month = m ? MONTHS.indexOf(m[5]) : -1;
    if (!m || month < 0 || links !== 2) throw new Error(`05c-videos.md: cannot read the date of this video, so it would never expire: ${line.slice(0, 120)}`);
    const date = `${m[6]}-${String(month + 1).padStart(2, '0')}-${m[4].padStart(2, '0')}`;
    if (new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw new Error(`05c-videos.md: ${m[4]} ${m[5]} ${m[6]} is not a real date`);
    out.push({ title: m[1], id: m[2], channel: m[3], date });
  }
  if (!out.length) throw new Error('05c-videos.md lists no videos - a reading failure or an empty section, not "nothing to renew"');
  const ids = new Set(out.map((v) => v.id));
  if (ids.size !== out.length) throw new Error('05c-videos.md lists the same video twice');
  return out;
}

const ageDays = (date, today) => Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86400000);

/** state: 'expired' (six months or older), 'expiring' (will be before the next review), 'ok', or 'future' (a wrong date). */
function assess(videos, today) {
  return videos.map((v) => {
    const age = ageDays(v.date, today);
    return Object.assign({}, v, { age, state: age < -1 ? 'future' : age >= MAX_AGE_DAYS ? 'expired' : age + CYCLE_DAYS >= MAX_AGE_DAYS ? 'expiring' : 'ok' });
  });
}

/** Lines for the quarterly brief. Never throws: a section that cannot be read says so. */
function briefLines(today, file) {
  const L = ['## Recent videos (Section 5c)'];
  try {
    const rows = assess(parseVideos(fs.readFileSync(file || FILE, 'utf8')), today);
    const due = rows.filter((r) => r.state !== 'ok');
    L.push(`${rows.length} listed, ${due.length} to replace. They must be under six months old. To find new ones: \`node scripts/videos.js --find\`.`);
    for (const r of due) L.push(`- ${r.state.toUpperCase()}: ${r.title} (${r.channel}, ${r.date}, ${r.age} days old)`);
  } catch (e) {
    L.push(`⚠️ The video list could NOT be read (${e.message}). Check it by hand.`);
  }
  return L;
}

/* ------------------------------------------------------------- reading YouTube */

async function get(url, tries = 2) {
  try { return await getOnce(url); }
  catch (e) { if (tries <= 1) throw e; await new Promise((r) => setTimeout(r, 1500)); return get(url, tries - 1); }
}

async function getOnce(url) {
  const res = await fetch(url, { headers: { 'accept-language': 'en' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function embedded(html, name) {
  const at = html.indexOf(`var ${name} = {`);
  if (at < 0) throw new Error(`no ${name} in the page - YouTube changed its layout or refused the request`);
  const from = html.indexOf('{', at);
  const end = html.indexOf('};', from);   // the object is followed by ";" on the same line
  for (let e = end; e > 0; e = html.indexOf('};', e + 1)) {
    try { return JSON.parse(html.slice(from, e + 1)); } catch (_) { /* a "};" inside a string: look further */ }
  }
  throw new Error(`${name} could not be parsed`);
}

/** "3w ago", "2 months ago" -> a rough number of days; null when unreadable. */
function roughAge(text) {
  const m = /(\d+)\s*(h|d|w|mo|y|min|m|hour|day|week|month|year|minute|s|second)s?\s+ago/i.exec(String(text || ''));
  if (!m) return null;
  const unit = m[2].toLowerCase();
  const days = { s: 0, second: 0, min: 0, m: 0, minute: 0, h: 0, hour: 0, d: 1, day: 1, w: 7, week: 7, mo: 30, month: 30, y: 365, year: 365 }[unit];
  return days * Number(m[1]);
}

function searchRows(data) {
  const out = [];
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.videoRenderer && o.videoRenderer.videoId) {
      const v = o.videoRenderer;
      const runs = (x) => (x && x.runs ? x.runs.map((r) => r.text).join('') : '');
      out.push({ id: v.videoId, title: runs(v.title), channel: runs(v.ownerText), age: v.publishedTimeText ? v.publishedTimeText.simpleText : '', length: v.lengthText ? v.lengthText.simpleText : '' });
    }
    for (const k of Object.keys(o)) walk(o[k]);
  })(data);
  return out;
}

const ABOUT_TL = /timor|d[ií]li|hngv|tatoli|rttl|gmn|stl\b|minist[eé]ri|insp|snaem|baucau|oecus|sa[uú]de|ospit/i;

async function find(read = get) {
  const seen = new Map(), failed = [];
  for (let i = 0; i < QUERIES.length; i += 4) {
    await Promise.all(QUERIES.slice(i, i + 4).map(async (q) => {
      try {
        // sp=EgQIBRAB: videos only, this year
        for (const r of searchRows(embedded(await read(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgQIBRAB`), 'ytInitialData'))) if (!seen.has(r.id)) seen.set(r.id, r);
      } catch (e) { failed.push(`${q}: ${e.message}${e.cause ? ' (' + (e.cause.code || e.cause.message) + ')' : ''}`); }
    }));
  }
  if (!seen.size && !failed.length) throw new Error('every search came back empty - YouTube changed its layout; this is not "nothing new"');
  const rows = [...seen.values()].map((r) => Object.assign(r, { days: roughAge(r.age) }));
  if (rows.length && rows.every((r) => r.days === null)) throw new Error(`no upload age could be read, e.g. ${JSON.stringify(rows[0].age)} - YouTube changed its wording`);
  return { searched: QUERIES.length, failed, total: rows.length,
    videos: rows.filter((r) => r.days !== null && r.days < MAX_AGE_DAYS && ABOUT_TL.test(r.title + ' ' + r.channel)).sort((a, b) => a.days - b.days) };
}

/**
 * What a watch page says about its video, for check-links.js: { status, reason, text }. YouTube answers 200
 * for a video that does not exist, so the status code proves nothing. Throws when the page carries no data.
 */
function pageStatus(html) {
  const p = embedded(html, 'ytInitialPlayerResponse');
  const ps = p.playabilityStatus || {}, v = p.videoDetails || {}, mf = (p.microformat || {}).playerMicroformatRenderer || {};
  return { status: ps.status === 'OK' && mf.isUnlisted === true ? 'UNLISTED' : ps.status || 'NONE', reason: ps.reason || '', text: [v.title, v.author, String(mf.publishDate || '').slice(0, 10), v.shortDescription].filter(Boolean).join(' | ') };
}

const show = async (id) => details(id, await get(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`));

/** One video's facts from its watch page. Throws unless a viewer can play it: region- and age-blocked pages carry full details. */
function details(id, html) {
  const p = embedded(html, 'ytInitialPlayerResponse');
  const ps = p.playabilityStatus || {};
  if (ps.status !== 'OK') throw new Error(`${id}: cannot be played - ${ps.status || 'no status'} ${ps.reason || ''}`.trim());
  const v = p.videoDetails, mf = p.microformat && p.microformat.playerMicroformatRenderer;
  if (!v || !mf || !mf.publishDate) throw new Error(`${id}: no details`);
  const caps = ((p.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || [];
  return { id, title: v.title, channel: v.author, published: new Date(mf.publishDate).toISOString().slice(0, 10), minutes: Math.max(1, Math.round(v.lengthSeconds / 60)),
    unlisted: mf.isUnlisted === true, captions: caps.map((c) => c.languageCode + (c.kind === 'asr' ? ' (automatic)' : '')), description: v.shortDescription };
}

/* ------------------------------------------------------------- self-test */

async function selfTest() {
  let failed = 0, passed = 0;
  const t = (name, ok, detail) => { if (ok) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); } };
  const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
  const item = (id, date) => `- **[A clinic opens](https://www.youtube.com/watch?v=${id})** (RTTL, ${date}, 4 min, English). A clinic opens.`;
  const A = 'aaaaaaaaaaa', B = 'bbbbbbbb_-b';
  const two = parseVideos(['# News', item(A, '17 December 2026'), '', item(B, '3 August 2026')].join('\n'));
  t('reads id, channel and date', two.length === 2 && two[0].id === A && two[0].channel === 'RTTL' && two[0].date === '2026-12-17' && two[1].date === '2026-08-03');
  t('an undated video throws, so it cannot live for ever', throws(() => parseVideos(`- **[X](https://www.youtube.com/watch?v=${A})** (RTTL, December 2026, 4 min). Y.`), /never expire/));
  t('a link in the text, a short link and a second link on one line all throw',
    throws(() => parseVideos(`See https://www.youtube.com/watch?v=${A}`), /never expire/) && throws(() => parseVideos(item(A, '1 July 2026').replace('www.youtube.com/watch?v=', 'youtu.be/')), /never expire/) &&
    throws(() => parseVideos(item(A, '1 July 2026') + ` https://youtu.be/${B}`), /never expire/));
  t('any other spelling of a YouTube link, or a link to anywhere else, throws beside a good item', ['https://m.youtube.com/watch?v=' + B, 'https://music.youtube.com/watch?v=' + B, 'HTTPS://WWW.YOUTUBE.COM/watch?v=' + B, '//www.youtube.com/watch?v=' + B,
    'https://www.youtube-nocookie.com/embed/' + B, 'https://example.org/clip', 'clip.html'].every((u) => throws(() => parseVideos(item(A, '1 July 2026') + `\n- [Y](${u}) z`), /never expire/)) && parseVideos(item(A, '1 July 2026') + '\nSee [Section 5](#sec-05).').length === 1);
  t('a wrong month or day throws', throws(() => parseVideos(item(A, '1 Agosto 2026')), /never expire/) && throws(() => parseVideos(item(A, '31 November 2026')), /not a real date/));
  t('an empty list and a repeated video throw', throws(() => parseVideos('# News'), /lists no videos/) && throws(() => parseVideos(item(A, '1 July 2026') + '\n' + item(A, '1 July 2026')), /twice/));
  const at = (d) => assess([{ date: d }], '2027-01-01')[0].state;
  t('183 days is expired, 182 is not', at('2026-07-02') === 'expired' && at('2026-07-03') === 'expiring');
  t('a video that will pass six months before the next review is due now, a newer one is not', at('2026-09-30') === 'expiring' && at('2026-10-01') === 'ok');
  t('a date in the future is reported, tomorrow is a time-zone difference', at('2027-02-01') === 'future' && at('2027-01-02') === 'ok');
  t('ages in both of YouTube\'s wordings', roughAge('3w ago') === 21 && roughAge('5mo ago') === 150 && roughAge('2 months ago') === 60 && roughAge('1 year ago') === 365 && roughAge('10h ago') === 0 && roughAge('Streamed 4 days ago') === 4);
  t('an unreadable age is null, not new', roughAge('há 3 meses') === null && roughAge('') === null);
  t('embedded JSON with "};" inside a string is read whole', embedded('x var ytInitialData = {"a":"};","b":{"c":1}};</script>', 'ytInitialData').b.c === 1);
  t('a page without the data throws, never "no videos"', throws(() => embedded('<html>consent</html>', 'ytInitialData'), /changed its layout/));
  t('search rows are found at any depth', searchRows({ x: [{ videoRenderer: { videoId: A, title: { runs: [{ text: 'T' }] }, publishedTimeText: { simpleText: '1d ago' } } }] })[0].title === 'T');
  const page = (o) => 'var ytInitialPlayerResponse = ' + JSON.stringify(o) + ';</script>';
  t('a watch page gives status, title and description', (() => { const s = pageStatus(page({ playabilityStatus: { status: 'OK' }, videoDetails: { title: 'T', author: 'C', shortDescription: 'D' }, microformat: { playerMicroformatRenderer: { publishDate: '2026-12-17T02:25:52-08:00' } } })); return s.status === 'OK' && s.text === 'T | C | 2026-12-17 | D'; })());
  t('a missing video keeps its ERROR status, and a page with no data throws', pageStatus(page({ playabilityStatus: { status: 'ERROR', reason: 'Video unavailable' } })).status === 'ERROR' && throws(() => pageStatus('<html>'), /changed its layout/));
  const full = (status, extra) => page({ playabilityStatus: { status, reason: 'R' }, videoDetails: { title: 'T', author: 'C', lengthSeconds: '200', shortDescription: 'D' }, microformat: { playerMicroformatRenderer: Object.assign({ publishDate: '2026-07-01T10:00:00Z' }, extra) } });
  t('details: a playable video is read; a region-blocked, age-blocked or removed one throws although its page carries full details', details(A, full('OK')).published === '2026-07-01' && details(A, full('OK')).minutes === 3 &&
    ['UNPLAYABLE', 'LOGIN_REQUIRED', 'ERROR'].every((s) => throws(() => details(A, full(s)), /cannot be played/)));
  t('an unlisted video is not OK', pageStatus(full('OK', { isUnlisted: true })).status === 'UNLISTED' && pageStatus(full('OK')).status === 'OK');
  const one = [{ id: A, date: '2026-07-01' }], check = (html) => problems(one, async (id) => details(id, html));
  const [good, unl, late, gone] = await Promise.all([check(full('OK')), check(full('OK', { isUnlisted: true })), check(full('OK', { publishDate: '2026-07-05T10:00:00Z' })), check(full('UNPLAYABLE'))]);
  t('verify: fine is silent; unlisted, a wrong date and an unplayable video are each one problem', good.length === 0 && /unlisted/.test(unl.join()) && /YouTube says 2026-07-05/.test(late.join()) && /cannot be played/.test(gone.join()));
  const empty = await find(async () => 'var ytInitialData = {"x":1};</script>').then(() => '', (e) => e.message);
  t('find: every search empty is a failure, never "nothing new"', /came back empty/.test(empty));
  const miss = briefLines('2027-01-01', path.join(__dirname, 'no-such-file.md')).join('\n');
  t('brief: a list that cannot be read says so, never "0 to replace"', /could NOT be read/.test(miss) && !/0 to replace/.test(miss));
  t('the live list is readable', (() => { try { return parseVideos(fs.readFileSync(FILE, 'utf8')).length > 0; } catch (e) { console.log('        ' + e.message); return false; } })());
  console.log(`\nvideos: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

/** Each listed video against YouTube: still there, playable, public, and published on the day we say. */
async function problems(rows, look) {
  const bad = [];
  await Promise.all(rows.map(async (v) => {
    try {
      const s = await look(v.id);
      if (s.unlisted) bad.push(`${v.id}: unlisted`);
      if (s.published !== v.date) bad.push(`${v.id}: we say ${v.date}, YouTube says ${s.published}`);
    } catch (e) { bad.push(e.message); }
  }));
  return bad;
}

async function verify() {
  const rows = parseVideos(fs.readFileSync(FILE, 'utf8'));
  const bad = await problems(rows, show);
  for (const b of bad) console.log(`PROBLEM  ${b}`);
  console.log(`${rows.length} videos checked on YouTube, ${bad.length} problem(s)`);
  return bad.length ? 1 : 0;
}

async function main(argv) {
  if (argv.includes('--verify')) return verify();
  const json = argv.includes('--json');
  if (argv.includes('--show')) { console.log(JSON.stringify(await show(argv[argv.indexOf('--show') + 1]), null, 2)); return 0; }
  if (argv.includes('--find')) {
    const r = await find();
    if (json) console.log(JSON.stringify(r, null, 2));
    else {
      for (const v of r.videos) console.log(`${v.id} | ${v.age} | ${v.length} | ${v.channel} | ${v.title}`);
      console.log(`\n${r.videos.length} videos under six months old, from ${r.searched - r.failed.length} of ${r.searched} searches`);
    }
    for (const f of r.failed) console.error(`search failed - ${f}`);
    return r.failed.length ? 1 : 0;
  }
  const rows = assess(parseVideos(fs.readFileSync(FILE, 'utf8')), new Date().toISOString().slice(0, 10));
  for (const r of rows) console.log(`${r.state.padEnd(8)} ${String(r.age).padStart(4)} days  ${r.date}  ${r.id}  ${r.title}`);
  return rows.some((r) => r.state === 'expired' || r.state === 'future') ? 1 : 0;
}

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  // exitCode, not exit(): on Windows exit() while a fetch socket closes can crash node after the output is written
  else main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('videos FAILED:', e.message); process.exitCode = 2; });
}

module.exports = { pageStatus, parseVideos, assess, briefLines, MAX_AGE_DAYS };
