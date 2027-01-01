'use strict';
/**
 * refresh-preflight.js - the QUARTERLY TRIGGER. Deterministic, no AI, no publishing.
 *
 * WHAT PROBLEM THIS SOLVES
 * ----------------------------------------------------------------------------
 * The page promises a 90-day refresh and renders its own staleness banner to readers. A promise
 * with no trigger behind it is how a document quietly becomes a liability: the banner starts
 * telling readers it is stale while nothing anywhere tells the editor. So this runs DAILY, decides
 * cheaply whether a refresh is due, and when it is, does all the deterministic groundwork and
 * hands Raj a brief.
 *
 * WHY IT DOES NOT DO THE REFRESH ITSELF - THREE SEPARATE REASONS, ALL BINDING
 * ----------------------------------------------------------------------------
 *  1. Design rule 1 of this repo: the AI never publishes. publish.js is the sole publisher and the
 *     review model is only meaningful because of that boundary.
 *  2. Updating prose around a changed number is judgement. A figure can move because an indicator
 *     was redefined, not because the country changed; pull-data.js reports drift and stops.
 *  3. Raj's standing rule, 2026-08-25: when the refresh hits an anti-bot block or a login wall -
 *     the MoH Facebook page above all - STOP and ask for an attended session. Never skip the
 *     freshest source and publish a complete-looking page. check-links.js now has a `blocked`
 *     class specifically so that condition arrives as a fact in this brief.
 *
 * So the split is: EVERYTHING DETERMINISTIC RUNS UNATTENDED, and the judgement half is escalated
 * to Raj with the groundwork already paid for.
 *
 * THE CHEAP GATE RUNS FIRST. A day on which no refresh is due costs one JSON read and exits 0.
 * There is no model call anywhere in this script.
 *
 * IT EMAILS AT MOST ONCE PER REFRESH CYCLE. The stamp in state/refresh-preflight.json is written
 * on the SUCCESS path only, so a failed run re-fires tomorrow rather than consuming the cycle.
 *
 * Usage:
 *   node scripts/refresh-preflight.js              daily entry point (cheap unless due)
 *   node scripts/refresh-preflight.js --force      run the groundwork regardless of the date
 *   node scripts/refresh-preflight.js --dry-run    say what it would do; sends nothing, stamps nothing
 *   node scripts/refresh-preflight.js --status     print the cadence maths and exit
 *   node scripts/refresh-preflight.js --submissions  list the reader submissions awaiting Raj's triage (reads the form)
 *   node scripts/refresh-preflight.js --self-test  offline; asserts the FAILURE count
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const videos = require('./videos');

const ROOT = path.join(__dirname, '..');
const META = path.join(ROOT, 'content', '_meta.json');
const STATE = path.join(ROOT, 'state', 'refresh-preflight.json');
const BRIEF_DIR = path.join(ROOT, 'state');

/**
 * How many days BEFORE the refresh falls due to raise it. 14 days, because the judgement half
 * needs an attended session and Raj's calendar does not clear on demand - a notice that arrives
 * on the due date has already made the document late.
 */
const LEAD_DAYS = 14;

/** Emails go through the fleet's single choke point, never a raw gog call. */
const SEND_EMAIL = path.resolve(ROOT, '..', '..', 'workspace', 'scripts', 'email', 'send-email.js');

/** The judgement half: an attended Workflow Raj launches from this brief (decided 2026-10-06). */
const WORKFLOW = path.join(ROOT, 'workflows', 'quarterly-refresh.workflow.js');
const SOP = path.join(ROOT, 'SOP-quarterly-refresh.md');
const SUGGESTIONS = path.join(ROOT, 'data', 'suggestions.json');
const FORM_ACCOUNT = 'natarajan.rajaraman@gmail.com';

/**
 * NEW READER SUBMISSIONS, FOR RAJ'S TRIAGE (decided 2026-10-06: he triages first, and the refresh
 * researchers read only what he accepts). "New" = a form response whose responseId is in neither
 * data/suggestions.json suggestions[] (accepted) nor declined[]. It stays on the brief until he
 * decides, so nothing ages off unseen.
 *
 * The form's questions are matched by TITLE, not by opaque id; a missing question THROWS (the form
 * changed). An unrecognised or paginated response envelope THROWS too: "0 new" must mean zero, never
 * "could not read". The CONTACT EMAIL IS NEVER COPIED - only whether one was given - because this
 * brief is a file and an email, and the form promises the address is used for follow-up only.
 */
const QUESTION_TITLES = {
  text: /^Your suggestion, correction, or addition/i,
  section: /^Which part of the document/i,
  source: /^A source or link/i,
  ownEntry: /^Is this a request about your own organi[sz]ation/i,
  name: /^Your name/i,
  org: /^Organi[sz]ation/i,
  contact: /^Contact email/i,
};

function questionMap(formJson) {
  const f = formJson && (formJson.form || formJson);
  if (!f || !Array.isArray(f.items)) throw new Error('form JSON has no items[]');
  const map = {};
  for (const it of f.items) {
    const qid = it.questionItem && it.questionItem.question && it.questionItem.question.questionId;
    if (!qid) continue;
    for (const [k, re] of Object.entries(QUESTION_TITLES)) if (re.test(it.title || '')) map[k] = qid;
  }
  for (const k of Object.keys(QUESTION_TITLES)) {
    if (!map[k]) throw new Error(`the form has no "${k}" question any more - refusing to read submissions against a changed form`);
  }
  return map;
}

function triagedIds(sug) {
  const ids = new Set();
  for (const s of (sug.suggestions || [])) if (s && s.responseId) ids.add(s.responseId);
  for (const d of (sug.declined || [])) if (d && d.responseId) ids.add(d.responseId);
  return ids;
}

/**
 * Strip email- and phone-shaped text from a stranger-written field. The contact question is never read,
 * but submitters type addresses into the suggestion, the name and the source too (review, 2026-10-10),
 * and this brief is a file and an email. Biased to OVER-match: a lost digit run costs nothing here.
 */
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/(?:mailto:)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email removed]')
    .replace(/(?<![\w/=.%-])\+?\d[\d\s().-]{6,}\d(?![\w/%])/g, '[phone removed]');
}

function parseSubmissions(formJson, respJson, triaged) {
  const qm = questionMap(formJson);
  const formId = (formJson.form || formJson).formId;
  // gog serialises an EMPTY list as `"responses": null` (a Go nil slice - observed 2026-10-10). Accept that
  // as zero only when the key is present AND the envelope names this very form; anything else is a
  // shape this parser does not know, and "could not read" must never render as "0 new".
  if (!respJson || !('responses' in respJson)) throw new Error('responses JSON has no responses key');
  if (!formId || respJson.form_id !== formId) throw new Error(`responses envelope is for form ${JSON.stringify(respJson.form_id)}, not ${JSON.stringify(formId)}`);
  if (respJson.responses === null) respJson = Object.assign({}, respJson, { responses: [] });
  if (!Array.isArray(respJson.responses)) throw new Error('responses is neither a list nor null');
  if (respJson.nextPageToken) throw new Error('responses are paginated - refusing to list one page as the whole');
  const ans = (r, k) => {
    const a = r.answers && r.answers[qm[k]];
    const v = a && a.textAnswers && a.textAnswers.answers;
    return v && v.length ? v.map((x) => String(x.value)).join('; ').replace(/\s+/g, ' ').trim() : '';
  };
  return respJson.responses
    .filter((r) => !triaged.has(r.responseId))
    .map((r) => ({
      responseId: r.responseId,
      submitted: String(r.lastSubmittedTime || r.createTime || '').slice(0, 10),
      section: redact(ans(r, 'section')) || null,
      text: redact(ans(r, 'text')).slice(0, 600),
      source: redact(ans(r, 'source')) || null,
      ownEntry: redact(ans(r, 'ownEntry')) || null,
      name: redact(ans(r, 'name')) || null,
      org: redact(ans(r, 'org')) || null,
      contactGiven: ans(r, 'contact') !== '',
    }))
    .sort((a, b) => a.submitted.localeCompare(b.submitted));
}

function readSubmissions(meta) {
  const formId = meta.corrections && meta.corrections.formId;
  if (!formId) return { ok: false, error: '_meta.json corrections.formId is missing' };
  try {
    const gog = (args) => JSON.parse(execFileSync('gog', args.concat(['-a', FORM_ACCOUNT, '--json', '--no-input']),
      { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }));
    const form = gog(['forms', 'get', formId]);
    const resp = gog(['forms', 'responses', 'list', formId]);
    const sug = JSON.parse(fs.readFileSync(SUGGESTIONS, 'utf8'));
    const list = parseSubmissions(form, resp, triagedIds(sug));
    return { ok: true, list, total: (resp.responses || []).length, editUrl: form.edit_url || null };
  } catch (e) {
    return { ok: false, error: String((e.stderr && String(e.stderr).trim()) || e.message || e).slice(0, 300) };
  }
}

function submissionsSection(sub) {
  const L = ['## New reader submissions - yours to triage before the refresh'];
  if (!sub || !sub.ok) {
    L.push(`⚠️ The suggestions form could NOT be read (${sub ? sub.error : 'not run'}). That is not "no submissions" -`);
    L.push('check the responses by hand in the form before launching the refresh.');
    return L;
  }
  if (!sub.list.length) {
    L.push(`No new submissions (${sub.total} response(s) in total, all already triaged).`);
    return L;
  }
  L.push(`**${sub.list.length} new** (of ${sub.total} in total). The refresh researchers see ONLY what you accept:`);
  L.push('- accept: add it to `data/suggestions.json` `suggestions[]` with a status and its `responseId`;');
  L.push('- decline: add `{ "responseId": "...", "on": "YYYY-MM-DD" }` to `declined[]`.');
  L.push('The contact field is never read into this brief, and email addresses and phone numbers are removed from every' +
    ' other field - read them in the form if you need to follow up' + (sub.editUrl ? ` (${sub.editUrl}).` : '.'));
  sub.list.forEach((s, i) => {
    L.push('');
    L.push(`${i + 1}. ${s.submitted} · ${s.section || 'no section given'} · ${s.name || 'anonymous'}${s.org ? ', ' + s.org : ''} · responseId \`${s.responseId}\``);
    L.push(`   > ${s.text || '(empty)'}`);
    L.push(`   source: ${s.source || 'none'} · own-entry request: ${s.ownEntry || 'no'} · contact email given: ${s.contactGiven ? 'yes' : 'no'}`);
  });
  return L;
}

function launchSection() {
  return [
    '## To run the refresh (attended)',
    '1. Triage the new submissions above first - the researchers read only what you accept.',
    '2. In an attended Claude Code session in `C:\\Users\\natar\\Agents\\projects\\tl-health-scan`, paste:',
    '',
    `   Run the Workflow at ${WORKFLOW} with args {"cycle": "today"} - follow ${SOP}.`,
    '',
    '   Researchers fan out by angle; ONE writer applies each finding; each change must pass the',
    '   deterministic gate (scripts/refresh-change.js: scope, stamps, build, facts register, new',
    '   citations) and 2 of 3 refuters, or it is stashed as REFUSED. Verified changes are committed',
    '   LOCALLY. It never publishes. (A dry cycle on a scratch clone first: see the SOP.)',
    '3. Review (`git log -p`, `git stash list`), do the attended checks it lists, then publish yourself:',
    '```',
    'cd C:\\Users\\natar\\Agents\\projects\\tl-health-scan',
    'node scripts/build.js              # content -> docs/index.html',
    'node scripts/publish.js            # dry run',
    'node scripts/publish.js --apply    # the ONLY publisher',
    'node scripts/archive.js            # snapshot the edition you just shipped',
    '```',
  ];
}

function today() { return new Date(); }
function ymd(d) { return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.floor((b - a) / 86400000); }

function readMeta() {
  let m;
  try { m = JSON.parse(fs.readFileSync(META, 'utf8')); }
  catch (e) { throw new Error(`_meta.json unreadable (${e.message}) - refusing to guess a cadence`); }
  const r = m.refresh || {};
  if (!Number.isFinite(r.cadenceDays)) throw new Error('_meta.json refresh.cadenceDays missing - refusing to invent one');
  if (!m.lastUpdatedByAI) throw new Error('_meta.json lastUpdatedByAI missing - cannot compute staleness');
  return m;
}

function readState() {
  if (!fs.existsSync(STATE)) return { lastBriefFor: null, lastBriefOn: null, runs: [] };
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); }
  catch (e) { throw new Error(`refresh-preflight.json unreadable (${e.message})`); }
}

/**
 * The cadence decision, kept pure so the self-test can drive it without touching disk or clock.
 * Returns { due, dueOn, ageDays, daysUntilDue, reason }.
 */
function assess(meta, state, now) {
  const cadence = meta.refresh.cadenceDays;
  const base = new Date(meta.lastUpdatedByAI + 'T00:00:00Z');
  const ageDays = daysBetween(base, now);
  const dueOn = new Date(base.getTime() + cadence * 86400000);
  const daysUntilDue = daysBetween(now, dueOn);
  const cycleKey = `${meta.edition}@${meta.lastUpdatedByAI}`;

  if (state.lastBriefFor === cycleKey) {
    return { due: false, dueOn: ymd(dueOn), ageDays, daysUntilDue, cycleKey,
      reason: `already briefed for this cycle on ${state.lastBriefOn} - one notice per cycle, not one per day` };
  }
  if (daysUntilDue > LEAD_DAYS) {
    return { due: false, dueOn: ymd(dueOn), ageDays, daysUntilDue, cycleKey,
      reason: `not due for ${daysUntilDue} days (lead time is ${LEAD_DAYS})` };
  }
  return { due: true, dueOn: ymd(dueOn), ageDays, daysUntilDue, cycleKey,
    reason: daysUntilDue >= 0 ? `due in ${daysUntilDue} days` : `OVERDUE by ${-daysUntilDue} days` };
}

function runCollector(script, args) {
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, script), ...(args || [])],
      { cwd: ROOT, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e.stdout || '') + (e.stderr || '') || e.message) };
  }
}

function buildBrief(meta, verdict, results) {
  const L = [];
  L.push(`# TL Health Scan — quarterly refresh ${verdict.daysUntilDue >= 0 ? 'due soon' : 'OVERDUE'}`);
  L.push('');
  L.push(`Edition **${meta.edition}** · text last changed **${meta.lastUpdatedByAI}** · last human review **${meta.lastReviewedByHuman || 'none (published as unreviewed)'}**`);
  L.push(`Refresh due **${verdict.dueOn}** (${verdict.reason}). Page: ${meta.canonicalUrl}`);
  L.push('');
  L.push('The deterministic groundwork below has already been done. What is left is judgement:');
  L.push('updating prose around any changed figure, and checking the sources an automated client');
  L.push('cannot reach. **The AI does not publish — `publish.js` is the sole publisher.**');
  L.push('');

  const links = results.links;
  if (links && links.report) {
    const c = links.report.counts;
    L.push('## Citations');
    L.push(`ok ${c.ok} · changed ${c.changed} · dead ${c.dead} · blocked ${c.blocked} · unreachable ${c.unreachable} · suspect ${c.suspect} · new ${c.new}`);
    const flag = (state, title) => {
      const rows = links.report.results.filter((r) => r.state === state);
      if (!rows.length) return;
      L.push('');
      L.push(`**${title}**`);
      for (const r of rows) L.push(`- ${r.url}\n  ${r.detail}`);
    };
    flag('suspect', 'SUSPECT — a live domain now serving something else (the healthpolicyplus.com case)');
    flag('dead', 'DEAD — genuinely gone');
    flag('blocked', 'BLOCKED — needs a human in a browser. Per your 2026-08-25 rule this STOPS the refresh; it is not a skip');
    flag('changed', 'CHANGED — the cited page moved; check it still supports the sentence');
  } else {
    L.push('## Citations');
    L.push('⚠️ The link check FAILED to run. That is not a clean result — treat every citation as unchecked.');
  }
  L.push('');

  L.push('## Indicators');
  L.push('```');
  L.push((results.data && results.data.out ? results.data.out : 'pull-data FAILED — figures are unchecked').trim());
  L.push('```');
  L.push('');
  if (results.comparators) {
    L.push('## ASEAN comparators');
    if (!results.comparators.ok) L.push('⚠️ The comparator pull FAILED. The charts still use the last complete pull; do not treat the ranks as re-checked.');
    L.push('```');
    L.push((results.comparators.out || 'no output').trim());
    L.push('```');
    L.push('');
  }
  for (const l of videos.briefLines(ymd(today()))) L.push(l);
  L.push('');
  L.push('## Archive');
  L.push('```');
  L.push((results.archive && results.archive.out ? results.archive.out : 'archive step not run').trim());
  L.push('```');
  L.push('');
  L.push('## The one source no automation can reach');
  L.push('The **Ministry of Health Facebook page** is the most current health-policy source in');
  L.push('Timor-Leste and is unreachable to an unattended agent (login wall, virtualised feed,');
  L.push('decoy characters in post text). It has to be read by hand in this refresh.');
  L.push('');
  for (const l of submissionsSection(results.submissions)) L.push(l);
  L.push('');
  for (const l of launchSection()) L.push(l);
  return L.join('\n');
}

function sendBrief(subject, body, dryRun) {
  if (dryRun) return { ok: true, dryRun: true };
  if (!fs.existsSync(SEND_EMAIL)) return { ok: false, error: `send-email.js not found at ${SEND_EMAIL}` };
  const tmp = path.join(BRIEF_DIR, `refresh-brief-${ymd(today())}.md`);
  fs.writeFileSync(tmp, body, 'utf8');
  try {
    execFileSync(process.execPath, [
      SEND_EMAIL, '--routing', 'personal', '--artifact', 'tl-scan-refresh-due',
      '--subject', subject, '--body-file', tmp,
    ], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, briefPath: tmp };
  } catch (e) {
    return { ok: false, error: String((e.stderr || e.stdout || e.message)).slice(0, 500), briefPath: tmp };
  }
}

function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const force = argv.includes('--force');
  const meta = readMeta();
  const state = readState();
  const verdict = assess(meta, state, today());

  if (argv.includes('--status')) {
    console.log(`edition           ${meta.edition}`);
    console.log(`lastUpdatedByAI   ${meta.lastUpdatedByAI}  (age ${verdict.ageDays} days)`);
    console.log(`cadenceDays       ${meta.refresh.cadenceDays}   leadDays ${LEAD_DAYS}`);
    console.log(`refresh due on    ${verdict.dueOn}  (${verdict.daysUntilDue} days away)`);
    console.log(`briefed already   ${state.lastBriefFor === verdict.cycleKey ? 'yes, on ' + state.lastBriefOn : 'no'}`);
    console.log(`verdict           ${verdict.due ? 'DUE' : 'not due'} - ${verdict.reason}`);
    return 0;
  }

  if (argv.includes('--submissions')) {
    const sub = readSubmissions(meta);
    console.log(submissionsSection(sub).join('\n'));
    return sub.ok ? 0 : 1;
  }

  if (!verdict.due && !force) {
    console.log(`refresh-preflight: not due - ${verdict.reason} (due ${verdict.dueOn})`);
    return 0;   // the cheap path: one JSON read, no network, no model, no mail
  }

  console.log(`refresh-preflight: ${verdict.reason}. Running the deterministic groundwork ...`);
  const results = {};
  results.data = runCollector('pull-data.js', []);
  console.log(`  pull-data:        ${results.data.ok ? 'ok' : 'FAILED'}`);
  results.comparators = runCollector('pull-comparators.js', []);
  console.log(`  pull-comparators: ${results.comparators.ok ? 'ok' : 'FAILED'}`);
  const linkRun = runCollector('check-links.js', []);
  console.log(`  check-links:      ${linkRun.ok ? 'ok' : 'FAILED'}`);
  results.links = { ok: linkRun.ok, out: linkRun.out };
  try {
    results.links.report = JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'link-check-latest.json'), 'utf8'));
  } catch (_) { results.links.report = null; }
  results.archive = runCollector('archive.js', ['--check']);
  console.log(`  archive --check:  ${results.archive.ok ? 'ok' : 'reported a gap'}`);
  results.submissions = readSubmissions(meta);
  console.log(`  form submissions: ${results.submissions.ok ? results.submissions.list.length + ' new for triage' : 'COULD NOT READ - ' + results.submissions.error}`);

  const body = buildBrief(meta, verdict, results);
  const subject = verdict.daysUntilDue >= 0
    ? `DECIDE: TL Health Scan refresh due ${verdict.dueOn} (in ${verdict.daysUntilDue} days)`
    : `DECIDE: TL Health Scan refresh OVERDUE by ${-verdict.daysUntilDue} days`;

  const sent = sendBrief(subject, body, dryRun);
  if (dryRun) {
    console.log('\n--- DRY RUN, brief not sent, nothing stamped ---\n');
    console.log(body);
    return 0;
  }
  if (!sent.ok) {
    console.error(`refresh-preflight: FAILED to send the brief - ${sent.error}`);
    console.error(`  brief written to ${sent.briefPath} - NOT stamping, so tomorrow's run retries.`);
    return 1;   // no stamp on the failure path: a lost notice must not consume the cycle
  }

  // Stamp on the SUCCESS path only.
  state.lastBriefFor = verdict.cycleKey;
  state.lastBriefOn = ymd(today());
  state.runs = (state.runs || []).slice(-11);
  state.runs.push({ on: state.lastBriefOn, cycleKey: verdict.cycleKey, dueOn: verdict.dueOn });
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n', 'utf8');
  console.log(`refresh-preflight: brief sent and stamped for cycle ${verdict.cycleKey}`);
  return 0;
}

// -- self-test (offline; assert the FAILURE count) ---------------------------
function selfTest() {
  let failed = 0, passed = 0;
  const t = (name, cond, detail) => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); }
  };
  const meta = (lastUpdated, cadence = 90) => ({
    edition: 'E1', lastUpdatedByAI: lastUpdated, lastReviewedByHuman: lastUpdated,
    canonicalUrl: 'https://x.test/', refresh: { cadenceDays: cadence },
  });
  const at = (s) => new Date(s + 'T00:00:00Z');

  t('not due long before the cadence elapses',
    assess(meta('2026-08-25'), {}, at('2026-09-02')).due === false);
  t('DUE once inside the 14-day lead window',
    assess(meta('2026-08-25'), {}, at('2026-11-12')).due === true);
  t('still not due one day outside the lead window',
    assess(meta('2026-08-25'), {}, at('2026-11-08')).due === false);
  t('DUE and reported OVERDUE past the due date', (() => {
    const v = assess(meta('2026-08-25'), {}, at('2026-12-01'));
    return v.due === true && /OVERDUE/.test(v.reason);
  })());

  // One notice per cycle, not one per day - the property that keeps a daily trigger quiet.
  t('already briefed for this cycle -> not due again', (() => {
    const m = meta('2026-08-25');
    const v1 = assess(m, {}, at('2026-11-12'));
    const v2 = assess(m, { lastBriefFor: v1.cycleKey, lastBriefOn: '2026-11-12' }, at('2026-11-13'));
    return v1.due === true && v2.due === false;
  })());

  // ...but a NEW edition must re-arm, or a refreshed page never gets its next notice.
  t('a new edition re-arms the notice', (() => {
    const v1 = assess(meta('2026-08-25'), {}, at('2026-11-12'));
    const v2 = assess(meta('2026-11-12'), { lastBriefFor: v1.cycleKey }, at('2027-02-01'));
    return v2.due === true;
  })());

  t('the cycle key changes when the text changes',
    assess(meta('2026-08-25'), {}, at('2026-11-12')).cycleKey
      !== assess(meta('2026-08-26'), {}, at('2026-11-12')).cycleKey);

  t('a missing cadenceDays THROWS rather than defaulting', (() => {
    try { readMetaLike({ lastUpdatedByAI: '2026-08-25', refresh: {} }); return false; }
    catch (_) { return true; }
  })());
  function readMetaLike(m) {
    const r = m.refresh || {};
    if (!Number.isFinite(r.cadenceDays)) throw new Error('missing');
    if (!m.lastUpdatedByAI) throw new Error('missing');
    return m;
  }
  t('a missing lastUpdatedByAI THROWS rather than defaulting', (() => {
    try { readMetaLike({ refresh: { cadenceDays: 90 } }); return false; } catch (_) { return true; }
  })());

  t('the live _meta.json is readable and drives a real verdict', (() => {
    const v = assess(readMeta(), readState(), today());
    return typeof v.due === 'boolean' && /^\d{4}-\d{2}-\d{2}$/.test(v.dueOn);
  })());

  t('LEAD_DAYS gives an attended session real notice', LEAD_DAYS >= 7);

  // -- new reader submissions (the form) ------------------------------------
  const FORM = { form: { formId: 'f', items: [
    ['Your suggestion, correction, or addition', 'q1'], ['Which part of the document does it concern?', 'q2'],
    ['A source or link that supports it (if any)', 'q3'], ['Is this a request about your own organisation’s directory entry?', 'q4'],
    ['Your name, as you would like it shown if published (leave blank to stay anonymous)', 'q5'],
    ['Organisation (optional - shown if given)', 'q6'], ['Contact email - NEVER published; only used if we need to follow up', 'q7'],
  ].map(([title, questionId]) => ({ title, questionItem: { question: { questionId } } })) } };
  const A = (v) => ({ textAnswers: { answers: [{ value: v }] } });
  const RESP = (rs) => ({ form_id: 'f', responses: rs });
  const r1 = { responseId: 'R1', lastSubmittedTime: '2026-10-01T03:00:00Z',
    answers: { q1: A('SAMES is now\nINFPM'), q2: A('§4 Governance'), q3: A('https://x.test/a'), q5: A('Ana'), q6: A('An NGO'), q7: A('ana@example.org') } };
  const r2 = { responseId: 'R2', lastSubmittedTime: '2026-09-20T03:00:00Z', answers: { q1: A('Add HAMNASA TB work') } };

  t('submissions: an empty response list is 0 new, not an error',
    parseSubmissions(FORM, RESP([]), new Set()).length === 0);
  t('submissions: a missing responses key THROWS (could-not-read is not zero)', (() => {
    try { parseSubmissions(FORM, { form_id: 'f' }, new Set()); return false; } catch (_) { return true; }
  })());
  t('submissions: gog\'s empty shape ("responses": null, nextPageToken "") for THIS form is 0 new',
    parseSubmissions(FORM, { form_id: 'f', nextPageToken: '', responses: null }, new Set()).length === 0);
  t('submissions: an envelope for a DIFFERENT form THROWS', (() => {
    try { parseSubmissions(FORM, { form_id: 'other', responses: null }, new Set()); return false; } catch (e) { return /not "f"/.test(e.message); }
  })());
  t('submissions: a paginated envelope THROWS rather than listing one page as the whole', (() => {
    try { parseSubmissions(FORM, Object.assign(RESP([r1]), { nextPageToken: 'x' }), new Set()); return false; } catch (_) { return true; }
  })());
  t('submissions: a form that lost a question THROWS', (() => {
    const f = JSON.parse(JSON.stringify(FORM)); f.form.items.pop();
    try { parseSubmissions(f, RESP([r1]), new Set()); return false; } catch (e) { return /contact/.test(e.message); }
  })());
  const subs = parseSubmissions(FORM, RESP([r1, r2]), new Set());
  t('submissions: both listed, oldest first, text collapsed to one line',
    subs.length === 2 && subs[0].responseId === 'R2' && subs[1].text === 'SAMES is now INFPM');
  t('submissions: the CONTACT EMAIL is never carried - only whether one was given',
    !JSON.stringify(subs).includes('ana@example.org') && subs[1].contactGiven === true && subs[0].contactGiven === false);
  const leaky = { responseId: 'R9', lastSubmittedTime: '2026-10-02T03:00:00Z', answers: {
    q1: A('Please call me on +670 332 2608 or write to ana@example.org about §8'), q3: A('mailto:ana@example.org'),
    q5: A('Ana (ana@example.org)'), q6: A('NGO, tel 7723 4567'), q7: A('ana@example.org') } };
  const lk = JSON.stringify(parseSubmissions(FORM, RESP([leaky]), new Set()));
  t('submissions: an email or phone typed into ANY field is removed, not only the contact field',
    !/ana@example\.org|332 2608|7723 4567/.test(lk) && /\[email removed\]/.test(lk) && /\[phone removed\]/.test(lk), lk);
  t('submissions: redaction keeps URLs, years and section numbers intact',
    redact('https://iris.who.int/handle/10665/385106 (2025-26), 92% in 2020, §08b') === 'https://iris.who.int/handle/10665/385106 (2025-26), 92% in 2020, §08b');
  t('submissions: anything accepted (suggestions[].responseId) or declined[] is no longer new',
    parseSubmissions(FORM, RESP([r1, r2]), triagedIds({ suggestions: [{ responseId: 'R1' }], declined: [{ responseId: 'R2' }] })).length === 0);
  const sec = submissionsSection({ ok: true, list: subs, total: 2, editUrl: 'https://docs.google.com/forms/d/x/edit' }).join('\n');
  t('brief: lists each new submission with its responseId, and never the contact email',
    /2 new/.test(sec) && /`R1`/.test(sec) && /contact email given: yes/.test(sec) && !sec.includes('ana@example.org'));
  const failSec = submissionsSection({ ok: false, error: 'gog: token expired' }).join('\n');
  t('brief: a form that could not be read says so - it never renders as "no submissions"',
    /could NOT be read/.test(failSec) && !/No new submissions/.test(failSec));
  t('brief: an empty triage queue says "No new submissions"',
    /No new submissions/.test(submissionsSection({ ok: true, list: [], total: 3 }).join('\n')));
  const brief = buildBrief(meta('2026-08-25'), assess(meta('2026-08-25'), {}, at('2026-11-12')), { submissions: { ok: true, list: [], total: 0 } });
  t('brief: carries the paste-ready Workflow launch line', brief.includes(`Run the Workflow at ${WORKFLOW}`) && brief.includes('"cycle": "today"'));
  t('brief: carries the new-submissions section', /## New reader submissions/.test(brief));
  t('brief: says how many of the recent videos need replacing', /## Recent videos \(Section 5c\)\n\d+ listed, \d+ to replace/.test(brief));
  t('brief: no stale .openclaw path survives', !/\.openclaw/.test(brief));
  t('the Workflow and SOP the brief points at exist', fs.existsSync(WORKFLOW) && fs.existsSync(SOP));

  console.log(`\nrefresh-preflight: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  else {
    try { process.exit(main(process.argv.slice(2))); }
    catch (e) { console.error('refresh-preflight FAILED:', e.message); process.exit(2); }
  }
}

module.exports = { assess, LEAD_DAYS, readMeta, readState, parseSubmissions, triagedIds, submissionsSection, buildBrief };
