'use strict';
/**
 * refresh-change.js - the COMMIT GATE of the quarterly refresh. Deterministic, no AI, never pushes.
 *
 * WHAT PROBLEM THIS SOLVES
 * ----------------------------------------------------------------------------
 * The refresh Workflow (workflows/quarterly-refresh.workflow.js) has AI researchers propose
 * changes and an AI writer apply them, one finding at a time. Raj's rule (2026-10-06): A VERIFIER
 * REFUSAL BLOCKS THAT CHANGE'S COMMIT, and the rest of the refresh carries on. A Workflow script
 * cannot touch the filesystem, so every step runs through an agent - and an agent can misreport.
 * So the decision that matters is made HERE, in code, at the point where the harm would occur:
 * `commit` re-runs the whole deterministic gate itself and commits nothing unless it passes,
 * whatever any agent said about it. Same principle as build.js's suppression guard and publish.js:
 * guards live where the harm occurs.
 *
 * THE GATE (every check runs; any failure refuses)
 * ----------------------------------------------------------------------------
 *   scope      only existing content/*.md files and content/_meta.json changed (plus the files build.js
 *              writes under docs/, which the gate itself rebuilds). With --section, only that file and the
 *              changelog.
 *              REFUSED: the Tetun summary content/01b-*.md (frozen until a native speaker checks it -
 *              Raj, 2026-10-06), data/facts-register.json, data/suppression.json, data/documents.json
 *              (one line there re-points links all over the page and the finding's reviewers diff only
 *              content/; a new document can be linked in the text instead), data/photos.json and docs/img/
 *              (a photograph needs a licence a person has read), scripts/,
 *              any other docs/ file (the map PNG), new, deleted or renamed files, and any git index flag
 *              (skip-worktree / assume-unchanged hide edits from git status). Once scope fails, no
 *              working-tree script runs. Git hooks never run (core.hooksPath -> an empty dir).
 *   meta       _meta.json may change ONLY lastUpdatedByAI and the stamps of the sections that were
 *              edited, and each edited section must carry the new stamp (or the page's honesty banner
 *              lies). conceptDoi, the reviewer, lastReviewedByHuman, the Tetun flags: untouchable.
 *              No DOI this cycle (Raj, 2026-10-06) is enforced here, not remembered.
 *   edit       a content change other than the changelog, the changelog (content/12-changelog.md)
 *              records it, and the changelog only grows.
 *   build      node scripts/build.js (meta validation + the suppression guard) and build.js --check.
 *   facts      node scripts/check-facts.js - the facts register, with its built-in positive controls.
 *   citations  every URL this change ADDS is fetched and classified by check-links.js. new/ok/changed
 *              pass; dead, suspect, blocked and unreachable refuse - a blocked source needs a human in
 *              a browser (Raj's 2026-08-25 rule), never a skip.
 * The adversarial (model) half of the verifier lives in the Workflow; this file is the half that
 * cannot be talked round.
 *
 * THE RECORDS ARE THE EVIDENCE, NOT THE TRAILERS (independent review, 2026-10-10). Every command
 * writes state/refresh-<cycle>/changes/<finding>.json. `commit` refuses while an earlier finding is
 * still open (gated, never committed or stashed - its change would be swept in) or while HEAD is not
 * the last commit IT recorded (something committed around the gate). `finish` counts a commit as
 * traced only if `commit` recorded its hash - anything can write a Refresh-Finding trailer - and
 * re-checks the cycle's cumulative diff against the scope and _meta.json rules.
 *
 * A REFUSED CHANGE IS STASHED, NOT DESTROYED. `revert` saves the diff to the cycle directory and
 * `git stash push -u`s it with a "REFUSED" subject, so Raj can read exactly what was refused and why.
 *
 * THIS SCRIPT NEVER PUSHES AND NEVER PUBLISHES. publish.js is the sole publisher (design rule 1).
 * Cycle records live in state/refresh-<cycle>/, which is gitignored: publish.js stages state/, and
 * a refusal record is not something to push to a public repo.
 *
 * Usage (root defaults to this repo; --root points it at a scratch clone for a dry cycle):
 *   node scripts/refresh-change.js start  --cycle YYYY-MM-DD|today [--force] [--json]
 *   node scripts/refresh-change.js gate   [--cycle C --finding F] [--section content/<file>.md] [--json]
 *   node scripts/refresh-change.js commit --cycle C --finding F --title "..." [--section content/<file>.md] [--sources "u1 u2"] [--verdicts "..."] [--json]
 *   node scripts/refresh-change.js revert --cycle C --finding F --reason "..." [--json]
 *   node scripts/refresh-change.js finish --cycle C [--no-live] [--json]
 *   node scripts/refresh-change.js --self-test     offline (local git clone); asserts the FAILURE count
 * Exit: 0 ok / passed / committed / clean · 1 refused or failed · 2 usage or collector error.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const DEFAULT_ROOT = path.join(__dirname, '..');
const TETUN = 'content/01b-executive-summary-tet.md';
const META = 'content/_meta.json';
const CHANGELOG = 'content/12-changelog.md';
const DOCUMENTS = 'data/documents.json';
const ACCEPTED_SUGGESTION_STATUSES = ['new', 'verified'];   // in data/suggestions.json = Raj moved it there
const CITATION_PASS = new Set(['new', 'ok', 'changed']);
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

function todaySGT() { return new Date(Date.now() + SGT_OFFSET_MS).toISOString().slice(0, 10); }
function isIso(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/* ------------------------------------------------------------- git + node plumbing */

/**
 * Every git call runs with hooks pointed at an EMPTY directory. A writer that drops a pre-commit
 * hook into .git/hooks could otherwise stage anything after the gate passed (review, 2026-10-10).
 */
let EMPTY_HOOKS = null;
function git(root, args, opts) {
  if (!EMPTY_HOOKS) {
    EMPTY_HOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'tlscan-nohooks-'));
    const dir = EMPTY_HOOKS;
    process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* best effort */ } });
  }
  return execFileSync('git', ['-c', `core.hooksPath=${EMPTY_HOOKS}`].concat(args),
    Object.assign({ cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }, opts || {}));
}

/**
 * Index flags make `git status` lie: a skip-worktree or assume-unchanged file can be edited on disk
 * while status shows nothing - so the gate would build, and commit, a docs/ page carrying a §01b edit
 * that `git log -- content` never shows (review, 2026-10-10). Any such flag refuses the change.
 */
function indexFlagViolations(root) {
  const out = git(root, ['ls-files', '-v', '-z']);
  return out.split('\0').filter(Boolean).filter((l) => l[0] === 'S' || /^[a-z]/.test(l))
    .map((l) => `${l.slice(2)}: git index flag "${l[0]}" (skip-worktree / assume-unchanged) hides its edits from git status - clear it: git update-index --no-skip-worktree --no-assume-unchanged ${l.slice(2)}`);
}

function runNode(root, script, args) {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', script)].concat(args || []),
    { cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status === null ? 99 : r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}

function tail(s, n) {
  const lines = String(s).trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(-(n || 3)).join(' / ');
}

/** `git status --porcelain=v1 -z -uall`, parsed strictly. An unrecognised entry THROWS. */
function parsePorcelainZ(out) {
  const toks = String(out).split('\0');
  const res = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === '') continue;
    if (t.length < 4 || t[2] !== ' ') throw new Error(`unrecognised git status entry ${JSON.stringify(t)}`);
    const e = { xy: t.slice(0, 2), path: t.slice(3) };
    if (/[RC]/.test(e.xy)) e.from = toks[++i];
    res.push(e);
  }
  return res;
}
function changedPaths(root) { return parsePorcelainZ(git(root, ['status', '--porcelain=v1', '-z', '-uall'])); }

/* ------------------------------------------------------------- the pure rules */

/** The files build.js writes. Anything else under docs/ (the map PNG above all) is not rebuilt, so not ours to change. */
const DOCS_BUILT = new Set(['docs/index.html', 'docs/data.json', 'docs/llms.txt', 'docs/llms-full.txt', 'docs/sitemap.xml', 'docs/robots.txt', 'docs/.nojekyll']);

/**
 * Sort every changed path into content / meta / build, or a violation with its reason. With
 * `section` (the finding's own file), content changes are confined to it and the changelog: a writer
 * that strays into another section - or a parallel session's edit - is refused, never swept in.
 */
function classifyPaths(entries, section) {
  const content = [], build = [], violations = [];
  let meta = false;
  for (const e of entries) {
    const p = e.path;
    if (e.xy === '??' || /A/.test(e.xy)) { violations.push(`${p}: a NEW file - the writer edits existing files only`); continue; }
    if (/[RC]/.test(e.xy)) { violations.push(`${p}: renamed or copied from ${e.from}`); continue; }
    if (/D/.test(e.xy)) { violations.push(`${p}: DELETED`); continue; }
    if (!/^(?: M|M |MM)$/.test(e.xy)) { violations.push(`${p}: unexpected git state "${e.xy}"`); continue; }
    if (p === TETUN) {
      violations.push(`${p}: the Tetun summary (§01b) is FROZEN until a native speaker checks it (Raj, 2026-10-06) - a refresh never edits it`);
      continue;
    }
    if (p === META) { meta = true; continue; }
    if (/^content\/[^/]+\.md$/.test(p)) {
      if (section && p !== section && p !== CHANGELOG) { violations.push(`${p}: outside this finding's section (${section}) - one finding, one section`); continue; }
      content.push(p); continue;
    }
    if (DOCS_BUILT.has(p)) { build.push(p); continue; }
    if (/^docs\//.test(p)) { violations.push(`${p}: not a build.js output - nothing in the refresh regenerates it, so nothing in the refresh may change it`); continue; }
    if (p === DOCUMENTS) { violations.push(`${p}: the official-document links are never edited by a refresh - link the document in the text; a person adds it here`); continue; }
    if (p === 'data/photos.json') { violations.push(`${p}: photographs and their credits are never changed by a refresh - a person picks them and reads the licence`); continue; }
    if (p === 'data/facts-register.json') { violations.push(`${p}: the facts register is never edited by a refresh - a fact changes by a human decision, in its own commit`); continue; }
    if (p === 'data/suppression.json') { violations.push(`${p}: removal requests are never edited by a refresh`); continue; }
    violations.push(`${p}: outside the writer's scope (content/*.md, and the date stamps in content/_meta.json)`);
  }
  return { content, build, meta, violations };
}

/** Every JSON path at which a and b differ. */
function diffPaths(a, b, at, out) {
  out = out || [];
  if (a === b) return out;
  const obj = (x) => x !== null && typeof x === 'object';
  if (!obj(a) || !obj(b) || Array.isArray(a) !== Array.isArray(b)) { out.push(at || '(root)'); return out; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) { out.push(`${at}.length`); return out; }
    a.forEach((x, i) => diffPaths(x, b[i], `${at}[${i}]`, out));
    return out;
  }
  for (const k of new Set(Object.keys(a).concat(Object.keys(b)))) diffPaths(a[k], b[k], at ? `${at}.${k}` : k, out);
  return out;
}

/**
 * The _meta.json rule. Only lastUpdatedByAI and the stamps of EDITED sections may change; the
 * stamp may not go backwards, into the future, or below the cycle date; every edited section must
 * carry the edition's stamp.
 */
function metaViolations(head, work, contentFiles, today, cycle) {
  const v = [];
  const edited = new Set(contentFiles.map((p) => p.replace(/^content\//, '')));
  const h = JSON.parse(JSON.stringify(head)), w = JSON.parse(JSON.stringify(work));
  const date = w.lastUpdatedByAI;
  if (!isIso(date)) v.push(`lastUpdatedByAI ${JSON.stringify(date)} is not a YYYY-MM-DD date`);
  else {
    if (date < head.lastUpdatedByAI) v.push(`lastUpdatedByAI went BACKWARDS (${head.lastUpdatedByAI} -> ${date})`);
    if (date > today) v.push(`lastUpdatedByAI ${date} is in the future (today is ${today} SGT)`);
    if (edited.size && cycle && date < cycle) v.push(`content changed but lastUpdatedByAI is ${date}, not bumped to the cycle date ${cycle} - the amber "changed since review" banner would lie`);
  }
  delete h.lastUpdatedByAI; delete w.lastUpdatedByAI;
  if (Array.isArray(h.sections) && Array.isArray(w.sections) && h.sections.length === w.sections.length) {
    w.sections.forEach((s, i) => {
      const hs = h.sections[i];
      if (!s || !hs || s.file !== hs.file || !edited.has(s.file)) return;
      if (s.lastUpdatedByAI !== date) {
        v.push(`section ${s.id} (${s.file}) was edited but its lastUpdatedByAI is ${s.lastUpdatedByAI}, not the edition's ${date} - the page would mark it unchanged`);
      }
      delete s.lastUpdatedByAI; delete hs.lastUpdatedByAI;
    });
  }
  for (const p of diffPaths(h, w, '')) {
    v.push(`_meta.json ${p} changed - a refresh may change only lastUpdatedByAI and the stamps of the sections it edits`);
  }
  return v;
}

/**
 * There is a real content change, the reader-facing changelog records it, and the changelog only
 * GROWS. A changelog-only change is refused: it would announce a correction that never happened.
 * `changelogDeleted` is the count of removed changelog lines (git diff --numstat).
 */
function editViolations(contentFiles, changelogDeleted) {
  const others = contentFiles.filter((p) => p !== CHANGELOG);
  if (others.length === 0) {
    return [contentFiles.length ? `only ${CHANGELOG} changed - a changelog entry with no change behind it` : 'no content change - nothing to verify, nothing to commit'];
  }
  const v = [];
  if (!contentFiles.includes(CHANGELOG)) v.push(`${others.join(', ')} changed but ${CHANGELOG} does not record it - the page promises "what changed this edition"`);
  if (changelogDeleted > 0) v.push(`${CHANGELOG} lost ${changelogDeleted} line(s) - the changelog is append-only; history is never rewritten by a refresh`);
  return v;
}

/** Which classified new citations refuse the change. Only new / ok / changed pass. */
/** nameOnly = an open Google Drive file whose name was read but not its contents: a person must open it. */
function badCitations(results) { return results.filter((r) => !CITATION_PASS.has(r.state) || r.nameOnly); }

function newUrls(headLinks, workLinks) {
  const seen = new Set(headLinks.map((l) => l.url));
  return workLinks.filter((l) => !seen.has(l.url));
}

/** One-line, printable, bounded. Keeps a commit message or a stash subject from being an injection surface. */
function clean1(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 200);
}

function checkIds(o, need) {
  if (need.includes('cycle') && !isIso(o.cycle)) throw new Error('--cycle YYYY-MM-DD is required (it is also the date the writer stamps)');
  if (need.includes('finding') && !/^[A-Za-z0-9._-]{1,40}$/.test(String(o.finding || ''))) throw new Error('--finding must be 1-40 chars of [A-Za-z0-9._-]');
  if (need.includes('title') && !clean1(o.title)) throw new Error('--title is required');
  if (need.includes('reason') && !clean1(o.reason)) throw new Error('--reason is required');
}

function composeMessage(o, gateResult) {
  const L = [`Refresh ${o.cycle} ${o.finding}: ${clean1(o.title, 120)}`, ''];
  const sources = clean1(o.sources, 2000).split(' ').filter((u) => /^https?:\/\//.test(u));
  if (sources.length) { L.push('Sources:'); for (const u of sources) L.push(`  ${u}`); L.push(''); }
  L.push(`Verifier: deterministic gate passed (${gateResult.checks.map((c) => c.name).join(', ')}).`);
  if (clean1(o.verdicts)) L.push(`Adversarial refuters: ${clean1(o.verdicts, 400)}`);
  L.push('', `Refresh-Cycle: ${o.cycle}`, `Refresh-Finding: ${o.finding}`);
  return L.join('\n') + '\n';
}

/* ------------------------------------------------------------- cycle records (gitignored) */

function cycleDir(root, cycle) { return path.join(root, 'state', `refresh-${cycle}`); }
function record(root, o, event) {
  if (!isIso(o.cycle) || !o.finding) return;
  const dir = path.join(cycleDir(root, o.cycle), 'changes');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${o.finding}.json`);
  let rec = { finding: o.finding, events: [] };
  try { rec = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { /* first event */ }
  rec.events.push(Object.assign({ at: new Date().toISOString() }, event));
  fs.writeFileSync(f, JSON.stringify(rec, null, 2) + '\n', 'utf8');
}

/**
 * What THIS script recorded about the cycle - the evidence no agent can forge by reporting it.
 *   open       findings whose last event left a change possibly still in the tree (gated, or refused
 *              at commit, but never committed and never stashed).
 *   committed  hash -> finding, from `committed` events only. A commit carrying a Refresh-Finding
 *              trailer that is NOT here was made by something other than `commit` (review, 2026-10-10).
 * A corrupt record THROWS: guessing here is how a forged commit would pass.
 */
function cycleLedger(root, cycle) {
  const dir = path.join(cycleDir(root, cycle), 'changes');
  const open = [], committed = new Map(), ids = [];
  let lastCommitted = null;
  if (!fs.existsSync(dir)) return { open, committed, lastCommitted, ids };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const rec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const ev = Array.isArray(rec.events) ? rec.events : [];
    ids.push(rec.finding);
    for (const e of ev) {
      if (e.event !== 'committed' || !e.hash) continue;
      committed.set(e.hash, rec.finding);
      if (!lastCommitted || e.at > lastCommitted.at) lastCommitted = { hash: e.hash, at: e.at, finding: rec.finding };
    }
    const lastEv = ev.length ? ev[ev.length - 1].event : null;
    if (['gate-passed', 'gate-failed', 'commit-REFUSED'].includes(lastEv)) open.push(rec.finding);
  }
  return { open, committed, lastCommitted, ids };
}

/** `git diff --name-status -z A B`, as status entries classifyPaths understands. Strict. */
function parseNameStatusZ(out) {
  const toks = String(out).split('\0');
  const res = [];
  for (let i = 0; i < toks.length; i++) {
    const s = toks[i];
    if (s === '') continue;
    if (!/^[AMDRCTU]\d*$/.test(s)) throw new Error(`unrecognised name-status entry ${JSON.stringify(s)}`);
    if (s[0] === 'R' || s[0] === 'C') { res.push({ xy: s[0] + ' ', from: toks[++i], path: toks[++i] }); continue; }
    res.push({ xy: s[0] + ' ', path: toks[++i] });
  }
  return res;
}

function readStart(root, cycle) {
  const sf = path.join(cycleDir(root, cycle), 'start.json');
  return fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : null;
}

/* ------------------------------------------------------------- the gate */

async function checkNewCitations(root) {
  const cl = require(path.join(root, 'scripts', 'check-links.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tlscan-head-'));
  try {
    const files = git(root, ['ls-tree', '--name-only', 'HEAD', 'content/']).split(/\r?\n/).filter((f) => f.endsWith('.md'));
    for (const f of files) fs.writeFileSync(path.join(tmp, path.basename(f)), git(root, ['show', `HEAD:${f}`]));
    const fresh = newUrls(cl.extractLinks(tmp), cl.extractLinks(path.join(root, 'content')));
    if (!fresh.length) return { fresh: [], bad: [] };
    if (typeof cl.fetchOne !== 'function') throw new Error('check-links.js does not export fetchOne - cannot verify the new citations');
    const baseline = cl.loadBaseline();
    const results = [];
    for (const l of fresh) results.push(Object.assign(cl.classify(l.url, await cl.fetchOne(l.url), baseline.links[l.url]), { citedIn: l.citedIn }));
    return { fresh: results, bad: badCitations(results) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function gate(root, o) {
  o = o || {};
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail || '') });

  let cls;
  try {
    cls = classifyPaths(changedPaths(root), o.section);
    for (const v of indexFlagViolations(root)) cls.violations.push(v);
  } catch (e) { add('scope', false, `git status unreadable: ${e.message}`); return { pass: false, checks }; }
  add('scope', cls.violations.length === 0,
    cls.violations.length ? cls.violations.join(' | ') : `${cls.content.length} content file(s)${cls.meta ? ' + _meta.json' : ''}`);

  try {
    const head = JSON.parse(git(root, ['show', `HEAD:${META}`]));
    const work = JSON.parse(fs.readFileSync(path.join(root, META), 'utf8'));
    const mv = metaViolations(head, work, cls.content, todaySGT(), o.cycle);
    add('meta', mv.length === 0, mv.length ? mv.join(' | ') : `stamps ${work.lastUpdatedByAI}`);
  } catch (e) { add('meta', false, `_meta.json unreadable: ${e.message}`); }

  let clDeleted = 0;
  try {
    const ns = git(root, ['diff', '--numstat', 'HEAD', '--', CHANGELOG]).trim();
    if (ns) clDeleted = parseInt(ns.split('\t')[1], 10) || 0;
  } catch (e) { clDeleted = 1; }
  const ev = editViolations(cls.content, clDeleted);
  add('edit', ev.length === 0, ev.length ? ev.join(' | ') : cls.content.join(', '));

  if (!checks[0].ok) {
    // Never run a working-tree script once scope has failed: a changed or hidden script would be
    // judging its own change. The refusal is already decided.
    for (const n of ['build', 'build --check', 'facts', 'citations']) add(n, false, 'not run - scope failed');
    return { pass: false, checks };
  }

  const b = runNode(root, 'build.js', []);
  add('build', b.code === 0, b.code === 0 ? 'built' : tail(b.out, 4));
  const bc = runNode(root, 'build.js', ['--check']);
  add('build --check', bc.code === 0, tail(bc.out, 1));
  const f = runNode(root, 'check-facts.js', []);
  add('facts', f.code === 0, f.code === 0 ? tail(f.out, 1)
    : f.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^(?:FAIL|forbidden|required|CONTROL)|^check-facts: \d+ facts|floor|anchor|cannot read/.test(l)).slice(0, 12).join(' / '));

  try {
    const nc = await checkNewCitations(root);
    add('citations', nc.bad.length === 0, nc.fresh.length === 0 ? '0 new citations'
      : nc.fresh.map((r) => `${r.state.toUpperCase()} ${r.url}${CITATION_PASS.has(r.state) && !r.nameOnly ? '' : ' - ' + r.detail + (r.nameOnly ? ' - a person must open it in a browser' : '')}`).join(' | '));
  } catch (e) { add('citations', false, `could not verify new citations: ${e.message}`); }

  return { pass: checks.every((c) => c.ok), checks };
}

/* ------------------------------------------------------------- commands */

async function cmdStart(root, o) {
  // "today" keeps the brief's launch line paste-ready on whatever day Raj runs it; every later command
  // gets the resolved date from start's output, so a cycle that crosses midnight keeps one date.
  if (o.cycle === 'today') o.cycle = todaySGT();
  checkIds(o, ['cycle']);
  const reasons = [];
  const dirty = changedPaths(root);
  if (dirty.length) {
    reasons.push(`the tree is not clean (${dirty.slice(0, 5).map((e) => e.xy.trim() + ' ' + e.path).join(', ')}${dirty.length > 5 ? ', ...' : ''}) - a refresh starts clean, so a refused change can be stashed without touching anything else`);
  }
  for (const v of indexFlagViolations(root)) reasons.push(v);
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch === 'HEAD') reasons.push('HEAD is detached - check out a branch first');
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  // The cycle date is what the writer stamps, so it may not be backdated or forward-dated on a FRESH
  // start (a resumed cycle keeps its date, even across midnight).
  const today = todaySGT();
  const ageDays = Math.round((Date.parse(today) - Date.parse(o.cycle)) / 86400000);
  if (!readStart(root, o.cycle) && (ageDays < 0 || ageDays > 3)) {
    reasons.push(`cycle date ${o.cycle} is ${ageDays < 0 ? 'in the future' : ageDays + ' days old'} - start a cycle with "today" (it is also the date the writer stamps)`);
  }

  const pf = require(path.join(root, 'scripts', 'refresh-preflight.js'));
  const meta = pf.readMeta();
  // Due-ness WITHOUT the brief's once-per-cycle dedup: the brief having been sent does not make the refresh any less due.
  const due = pf.assess(meta, {}, new Date());
  if (!due.due && !o.force) reasons.push(`no refresh is due: ${due.reason} (due ${due.dueOn}) - pass --force to run anyway`);

  const bc = runNode(root, 'build.js', ['--check']);
  if (bc.code !== 0) reasons.push(`docs/index.html is stale relative to content/ (${tail(bc.out, 1)}) - build and commit first, so this cycle's commits carry only this cycle's changes`);
  const f = runNode(root, 'check-facts.js', []);
  if (f.code !== 0) reasons.push(`the page ALREADY fails the facts register (${tail(f.out, 1)}) - fix that first, or every change this cycle would be refused for it`);

  let suggestions = [];
  try {
    const s = JSON.parse(fs.readFileSync(path.join(root, 'data', 'suggestions.json'), 'utf8'));
    if (!Array.isArray(s.suggestions)) throw new Error('no suggestions[] array');
    suggestions = s.suggestions.filter((x) => ACCEPTED_SUGGESTION_STATUSES.includes(x.status))
      .map((x) => ({ date: x.date, section: x.section || null, status: x.status, text: x.text }));
  } catch (e) { reasons.push(`data/suggestions.json unreadable (${e.message})`); }

  const sections = meta.sections.map((s) => ({ id: s.id, file: `content/${s.file}`, title: s.title, frozen: `content/${s.file}` === TETUN }));
  const out = { ok: reasons.length === 0, reasons, cycle: o.cycle, root, branch, head, due, edition: meta.edition,
    lastUpdatedByAI: meta.lastUpdatedByAI, sections, acceptedSuggestions: suggestions };
  if (!out.ok) return { code: 1, out };

  const dir = cycleDir(root, o.cycle);
  fs.mkdirSync(path.join(dir, 'changes'), { recursive: true });
  const sf = path.join(dir, 'start.json');
  if (fs.existsSync(sf)) {
    // A resumed cycle keeps its ORIGINAL start head, so finish() still sees every commit of the cycle.
    out.head = JSON.parse(fs.readFileSync(sf, 'utf8')).head;
    out.resumed = true;
  } else {
    fs.writeFileSync(sf, JSON.stringify({ cycle: o.cycle, startedAt: new Date().toISOString(), head, branch, forced: !!o.force, due }, null, 2) + '\n');
  }
  out.cycleDir = dir;
  // Ids already used in this cycle, so a re-run (same day, --force) numbers its findings after them
  // instead of overwriting F01's records and putting two commits under one Refresh-Finding.
  out.findingsSoFar = cycleLedger(root, o.cycle).ids;
  return { code: 0, out };
}

async function cmdGate(root, o) {
  const g = await gate(root, o);
  record(root, o, { event: g.pass ? 'gate-passed' : 'gate-failed', checks: g.checks });
  return { code: g.pass ? 0 : 1, out: g };
}

async function cmdCommit(root, o) {
  checkIds(o, ['cycle', 'finding', 'title']);
  // Preconditions from this script's OWN records, before anything is judged. An earlier finding left
  // in the tree would be swept into this commit under this finding's sources; a HEAD that moved
  // without a `committed` record means something committed around the gate (review, 2026-10-10).
  const pre = [];
  const start = readStart(root, o.cycle);
  const led = cycleLedger(root, o.cycle);
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  if (!start) pre.push(`cycle ${o.cycle} was never started - run start first`);
  const others = led.open.filter((x) => x !== o.finding);
  if (others.length) pre.push(`finding(s) ${others.join(', ')} were gated but neither committed nor stashed - their change may still be in the tree; revert them first`);
  const expected = led.lastCommitted ? led.lastCommitted.hash : (start && start.head);
  if (expected && head !== expected) pre.push(`HEAD moved outside the gate (expected ${expected.slice(0, 12)}, found ${head.slice(0, 12)}) - something committed without refresh-change.js; stop and inspect`);
  if (pre.length) {
    record(root, o, { event: 'commit-REFUSED', reasons: pre });
    return { code: 1, out: { committed: false, refused: true, reasons: pre } };
  }
  const g = await gate(root, o);
  if (!g.pass) {
    record(root, o, { event: 'commit-REFUSED', checks: g.checks });
    return { code: 1, out: { committed: false, refused: true, gate: g } };
  }
  const cls = classifyPaths(changedPaths(root), o.section);
  if (cls.violations.length) return { code: 1, out: { committed: false, refused: true, reason: cls.violations.join(' | '), gate: g } };
  const paths = cls.content.concat(cls.meta ? [META] : [], cls.build);
  const dir = path.join(cycleDir(root, o.cycle), 'changes');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${o.finding}.patch`), git(root, ['diff', 'HEAD', '--', 'content']));
  const msgFile = path.join(dir, `${o.finding}.commit-msg.txt`);
  fs.writeFileSync(msgFile, composeMessage(o, g), 'utf8');
  git(root, ['add', '--'].concat(paths));
  git(root, ['commit', '-q', '-F', msgFile]);
  const hash = git(root, ['rev-parse', 'HEAD']).trim();
  const left = changedPaths(root);
  record(root, o, { event: 'committed', hash, checks: g.checks });
  if (left.length) return { code: 1, out: { committed: true, hash, error: `the commit left the tree dirty: ${left.map((e) => e.path).join(', ')}` } };
  return { code: 0, out: { committed: true, hash, gate: g } };
}

function cmdRevert(root, o) {
  checkIds(o, ['cycle', 'finding', 'reason']);
  const entries = changedPaths(root);
  const flags = indexFlagViolations(root);
  if (!entries.length && !flags.length) { record(root, o, { event: 'revert-noop' }); return { code: 0, out: { stashed: false, clean: true } }; }
  const dir = path.join(cycleDir(root, o.cycle), 'changes');
  fs.mkdirSync(dir, { recursive: true });
  const untracked = entries.filter((e) => e.xy === '??').map((e) => e.path);
  fs.writeFileSync(path.join(dir, `${o.finding}.REFUSED.patch`),
    git(root, ['diff', 'HEAD', '--', '.', ':(exclude)docs']) + (untracked.length ? `\n# untracked: ${untracked.join(', ')}\n` : ''));
  const subject = `refresh ${o.cycle} ${o.finding} REFUSED: ${clean1(o.reason, 150)}`;
  git(root, ['stash', 'push', '--include-untracked', '-q', '-m', subject]);
  // git stash cannot see a skip-worktree/assume-unchanged file, so "clean" must also mean "no flags".
  const left = changedPaths(root).map((e) => e.path).concat(indexFlagViolations(root));
  record(root, o, { event: 'refused-stashed', reason: clean1(o.reason, 2000), stash: subject, cleanAfter: left.length === 0 });
  if (left.length) return { code: 1, out: { stashed: true, clean: false, error: `still dirty after stash: ${left.join(' | ')}` } };
  return { code: 0, out: { stashed: true, clean: true, stash: subject } };
}

async function cmdFinish(root, o) {
  checkIds(o, ['cycle']);
  const dir = cycleDir(root, o.cycle);
  const sf = path.join(dir, 'start.json');
  if (!fs.existsSync(sf)) throw new Error(`no ${sf} - this cycle was never started`);
  const start = JSON.parse(fs.readFileSync(sf, 'utf8'));
  const log = git(root, ['log', '--format=%H%x1f%s%x1f%(trailers:key=Refresh-Finding,valueonly,separator=%x2C)%x1e', `${start.head}..HEAD`]);
  const commits = log.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [hash, subject, finding] = r.split('\x1f');
    return { hash, subject, finding: (finding || '').trim() || null };
  });
  // A commit counts as TRACED only if `commit` recorded its hash. A trailer proves nothing: anything
  // can write "Refresh-Finding: F09" (review, 2026-10-10, finding 1).
  const led = cycleLedger(root, o.cycle);
  const untraced = commits.filter((c) => led.committed.get(c.hash) !== c.finding || !c.finding)
    .map((c) => Object.assign({}, c, { why: c.finding ? 'carries a Refresh-Finding trailer, but refresh-change.js never recorded committing it' : 'no Refresh-Finding trailer' }));
  // And the cycle as a WHOLE must obey the same rules each change did - re-checked from git, not from records.
  const cumulative = [];
  try {
    const cls = classifyPaths(parseNameStatusZ(git(root, ['diff', '--name-status', '-z', start.head, 'HEAD'])));
    cumulative.push(...cls.violations);
    const m0 = JSON.parse(git(root, ['show', `${start.head}:${META}`]));
    const m1 = JSON.parse(git(root, ['show', `HEAD:${META}`]));
    cumulative.push(...metaViolations(m0, m1, cls.content, todaySGT(), null));
    cumulative.push(...indexFlagViolations(root));
  } catch (e) { cumulative.push(`the cumulative check could not run: ${e.message}`); }
  const stashes = git(root, ['stash', 'list', '--format=%gd%x1f%s']).split(/\r?\n/).filter(Boolean)
    .map((l) => { const [ref, subject] = l.split('\x1f'); return { ref, subject }; })
    .filter((s) => s.subject.includes(`refresh ${o.cycle} `));
  const clean = changedPaths(root).length === 0;
  const bc = runNode(root, 'build.js', ['--check']);
  const f = runNode(root, 'check-facts.js', []);

  let live = { checked: false, detail: 'skipped (--no-live)' };
  if (!o.noLive) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(root, META), 'utf8'));
      const res = await fetch(meta.canonicalUrl, { redirect: 'follow' });
      const body = await res.text();
      const startDocs = git(root, ['show', `${start.head}:docs/index.html`]);
      const strip = (s) => String(s).replace(/\r\n/g, '\n').replace(/built \d{4}-\d{2}-\d{2}/g, 'built DATE').replace(/"builtOn":"[^"]*"/g, '"builtOn":"DATE"');
      const same = res.ok && strip(body) === strip(startDocs);
      live = { checked: true, same, detail: same
        ? 'the live page is the edition this cycle started from, so every delta in this cycle is one of the commits above'
        : `the live page (HTTP ${res.status}) is NOT the edition this cycle started from - an unpublished or out-of-band change exists; explain it before publishing` };
    } catch (e) { live = { checked: false, detail: `live comparison not run: ${e.message} - not a clean result` }; }
  }

  const out = {
    cycle: o.cycle, startHead: start.head, head: git(root, ['rev-parse', 'HEAD']).trim(),
    committed: commits, untraced, cumulative, refused: stashes, clean, open: led.open,
    buildCheck: bc.code === 0, facts: f.code === 0 ? tail(f.out, 1) : `FAILED: ${tail(f.out, 2)}`, factsOk: f.code === 0, live,
  };
  out.ok = clean && out.buildCheck && out.factsOk && untraced.length === 0 && cumulative.length === 0 &&
    led.open.length === 0 && (o.noLive || live.same === true);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(out, null, 2) + '\n');
  return { code: out.ok ? 0 : 1, out };
}

/* ------------------------------------------------------------- CLI */

function parseArgs(argv) {
  const o = { cmd: argv[0] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--root') o.root = path.resolve(val());
    else if (a === '--cycle') o.cycle = val();
    else if (a === '--finding') o.finding = val();
    else if (a === '--title') o.title = val();
    else if (a === '--sources') o.sources = val();
    else if (a === '--verdicts') o.verdicts = val();
    else if (a === '--reason') o.reason = val();
    else if (a === '--section') {
      o.section = val();
      if (!/^content\/[^/]+\.md$/.test(o.section)) throw new Error('--section must be a content/<file>.md path');
    }
    else if (a === '--force') o.force = true;
    else if (a === '--no-live') o.noLive = true;
    else if (a === '--json') o.json = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

function printHuman(cmd, r) {
  const x = r.out;
  if (x.checks) for (const c of x.checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(13)} ${c.detail}`);
  if (x.gate && x.gate.checks) for (const c of x.gate.checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(13)} ${c.detail}`);
  if (x.reasons && x.reasons.length) for (const s of x.reasons) console.log(`  REFUSED  ${s}`);
  const verdict = {
    start: x.ok ? `cycle ${x.cycle} started at ${x.head}` : 'refused to start',
    gate: x.pass ? 'gate PASSED' : 'gate FAILED',
    commit: x.committed ? `committed ${x.hash}` : 'REFUSED - nothing committed',
    revert: x.stashed ? `stashed: ${x.stash || ''}` : 'nothing to revert',
    finish: `${(x.committed || []).length} committed, ${(x.refused || []).length} refused, untraced ${(x.untraced || []).length}, clean ${x.clean}, facts ${x.factsOk ? 'ok' : 'FAILED'}, live: ${x.live ? x.live.detail : '-'}`,
  }[cmd];
  if (x.error) console.log(`  ERROR  ${x.error}`);
  console.log(`refresh-change ${cmd}: ${verdict}`);
}

async function main(argv) {
  const o = parseArgs(argv);
  const root = o.root || DEFAULT_ROOT;
  const cmds = { start: cmdStart, gate: cmdGate, commit: cmdCommit, revert: cmdRevert, finish: cmdFinish };
  if (!cmds[o.cmd]) throw new Error(`usage: refresh-change.js <${Object.keys(cmds).join('|')}> ... (see the header)`);
  const r = await cmds[o.cmd](root, o);
  if (o.json) console.log(JSON.stringify(r.out));
  else printHuman(o.cmd, r);
  return r.code;
}

/* ------------------------------------------------------------- self-test */

async function selfTest() {
  let failed = 0, passed = 0;
  const t = (name, cond, detail) => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); }
  };
  const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

  // --- pure: git status parsing
  const p = parsePorcelainZ(' M content/04-governance.md\0?? content/new.md\0R  content/b.md\0content/a.md\0');
  t('porcelain: modified, untracked and a rename (with its origin) parse', p.length === 3 && p[2].from === 'content/a.md' && p[1].xy === '??');
  t('porcelain: an unrecognised entry THROWS rather than being skipped', throws(() => parsePorcelainZ('garbage\0'), /unrecognised/));

  // --- pure: scope
  const E = (xy, path) => ({ xy, path });
  const ok = classifyPaths([E(' M', 'content/04-governance.md'), E(' M', META), E(' M', 'docs/index.html'), E('M ', CHANGELOG)]);
  t('scope: content + _meta + docs + changelog are in scope', ok.violations.length === 0 && ok.content.length === 2 && ok.meta && ok.build.length === 1);
  const tet = classifyPaths([E(' M', TETUN)]);
  t('scope: the Tetun summary §01b is REFUSED (Raj 2026-10-06)', tet.violations.length === 1 && /FROZEN/.test(tet.violations[0]) && tet.content.length === 0);
  for (const [xy, pth, re] of [[' M', 'data/facts-register.json', /facts register/], [' M', 'data/suppression.json', /removal/],
    [' M', 'scripts/build.js', /outside/], ['??', 'content/14-new.md', /NEW/], ['A ', 'content/14-new.md', /NEW/],
    [' D', 'content/11-limitations.md', /DELETED/], [' M', 'data/suggestions.json', /outside/], [' M', 'README.md', /outside/]]) {
    const c = classifyPaths([E(xy, pth)]);
    t(`scope: ${xy.trim() || 'M'} ${pth} is refused`, c.violations.length === 1 && re.test(c.violations[0]), JSON.stringify(c.violations));
  }

  t('scope: data/documents.json is refused, with or without --section, also when deleted or new',
    [E(' M', DOCUMENTS), E(' D', DOCUMENTS), E('??', DOCUMENTS)].every((x) => classifyPaths([x]).violations.length === 1 && classifyPaths([x], 'content/04-governance.md').violations.length === 1) &&
    /never edited by a refresh/.test(classifyPaths([E(' M', DOCUMENTS)]).violations.join()));
  t('scope: data/photos.json is refused, and so is a photo under docs/img', /photographs/.test(classifyPaths([E(' M', 'data/photos.json')]).violations.join()) &&
    classifyPaths([E(' M', 'docs/img/clinic.jpg')]).violations.length === 1);
  t('scope: only build.js outputs are allowed under docs/ (the map PNG is not)',
    classifyPaths([E(' M', 'docs/llms-full.txt')]).violations.length === 0 &&
    /not a build\.js output/.test(classifyPaths([E(' M', 'docs/img/tl-municipalities.png')]).violations.join()));
  const sec = classifyPaths([E(' M', 'content/11-limitations.md'), E(' M', CHANGELOG), E(' M', 'content/04-governance.md')], 'content/11-limitations.md');
  t('scope: with --section, the finding\'s file and the changelog pass and any other section is refused',
    sec.content.length === 2 && sec.violations.length === 1 && /04-governance\.md: outside this finding's section/.test(sec.violations[0]));
  const ns = parseNameStatusZ('M\0content/a.md\0R100\0content/old.md\0content/new.md\0A\0docs/x\0');
  t('name-status: modify, rename (with origin) and add parse', ns.length === 3 && ns[1].xy === 'R ' && ns[1].from === 'content/old.md' && ns[2].xy === 'A ');
  t('name-status: an unrecognised entry THROWS', throws(() => parseNameStatusZ('Q\0x\0'), /unrecognised/));

  // --- pure: _meta.json
  const H = () => ({ conceptDoi: null, reviewer: { named: true }, lastReviewedByHuman: '2026-08-25', lastUpdatedByAI: '2026-08-28',
    tetunSummary: { reviewedByNativeSpeaker: false },
    sections: [{ id: '04', file: '04-governance.md', lastUpdatedByAI: '2026-08-25' }, { id: '01b', file: '01b-executive-summary-tet.md', lastUpdatedByAI: '2026-08-25' },
      { id: '12', file: '12-changelog.md', lastUpdatedByAI: '2026-08-28' }] });
  const bumped = () => { const w = H(); w.lastUpdatedByAI = '2026-11-12'; w.sections[0].lastUpdatedByAI = '2026-11-12'; w.sections[2].lastUpdatedByAI = '2026-11-12'; return w; };
  const files = ['content/04-governance.md', CHANGELOG];
  t('meta: a correct stamp bump passes', metaViolations(H(), bumped(), files, '2026-11-12', '2026-11-12').length === 0,
    JSON.stringify(metaViolations(H(), bumped(), files, '2026-11-12', '2026-11-12')));
  const mutate = (fn) => { const w = bumped(); fn(w); return metaViolations(H(), w, files, '2026-11-12', '2026-11-12'); };
  t('meta: minting a DOI is refused (no DOI this cycle - Raj 2026-10-06)', mutate((w) => { w.conceptDoi = '10.5281/zenodo.1'; }).some((x) => /conceptDoi/.test(x)));
  t('meta: touching lastReviewedByHuman is refused', mutate((w) => { w.lastReviewedByHuman = '2026-11-12'; }).some((x) => /lastReviewedByHuman/.test(x)));
  t('meta: un-naming the reviewer is refused', mutate((w) => { w.reviewer.named = false; }).some((x) => /reviewer\.named/.test(x)));
  t('meta: certifying the Tetun is refused', mutate((w) => { w.tetunSummary.reviewedByNativeSpeaker = true; }).some((x) => /tetunSummary/.test(x)));
  t('meta: stamping the UNEDITED Tetun section is refused', mutate((w) => { w.sections[1].lastUpdatedByAI = '2026-11-12'; }).some((x) => /sections\[1\]\.lastUpdatedByAI/.test(x)));
  t('meta: an edited section left unstamped is refused', mutate((w) => { w.sections[0].lastUpdatedByAI = '2026-08-25'; }).some((x) => /04-governance\.md\) was edited/.test(x)));
  t('meta: the edition stamp not bumped to the cycle date is refused',
    metaViolations(H(), H(), files, '2026-11-12', '2026-11-12').some((x) => /not bumped/.test(x)));
  t('meta: a stamp in the future is refused', mutate((w) => { w.lastUpdatedByAI = '2027-01-01'; w.sections[0].lastUpdatedByAI = '2027-01-01'; w.sections[2].lastUpdatedByAI = '2027-01-01'; }).some((x) => /future/.test(x)));
  t('meta: a stamp going backwards is refused', metaViolations(H(), Object.assign(H(), { lastUpdatedByAI: '2026-08-01' }), [], '2026-11-12', null).some((x) => /BACKWARDS/.test(x)));
  t('meta: dropping a section is refused', mutate((w) => { w.sections.pop(); }).some((x) => /sections\.length/.test(x)));

  // --- pure: edit + citations + message
  t('edit: no content change is refused (nothing to commit)', /no content change/.test(editViolations([]).join()));
  t('edit: a content change without a changelog entry is refused', /does not record/.test(editViolations(['content/04-governance.md']).join()));
  t('edit: content + changelog passes', editViolations(['content/04-governance.md', CHANGELOG], 0).length === 0);
  t('edit: a changelog-only change is refused (a correction that never happened)', /only content\/12-changelog\.md changed/.test(editViolations([CHANGELOG], 0).join()));
  t('edit: deleting changelog lines is refused (append-only)', /append-only/.test(editViolations(['content/04-governance.md', CHANGELOG], 3).join()));
  const nu = newUrls([{ url: 'https://a.test/x' }], [{ url: 'https://a.test/x' }, { url: 'https://b.test/y' }]);
  t('citations: only URLs absent from HEAD are new', nu.length === 1 && nu[0].url === 'https://b.test/y');
  const states = ['new', 'ok', 'changed', 'dead', 'suspect', 'blocked', 'unreachable'].map((state) => ({ state }));
  t('citations: a new Google Drive file checked only by its name refuses - a person must open it',
    badCitations([{ state: 'new', nameOnly: true }, { state: 'ok', nameOnly: true }, { state: 'new' }]).length === 2);
  t('citations: dead, suspect, BLOCKED and unreachable new citations refuse; new/ok/changed pass',
    badCitations(states).map((r) => r.state).join() === 'dead,suspect,blocked,unreachable');
  const msg = composeMessage({ cycle: '2026-11-12', finding: 'F01', title: 'INFPM\nRm -rf `x` $(y)', sources: 'https://a.test/1 notaurl https://b.test/2', verdicts: '3/3 not refuted' },
    { checks: [{ name: 'scope' }, { name: 'facts' }] });
  t('message: the title is one line, control characters stripped', msg.split('\n')[0] === 'Refresh 2026-11-12 F01: INFPM Rm -rf `x` $(y)');
  t('message: carries the Refresh-Finding trailer finish() traces by', /\nRefresh-Finding: F01\n$/.test(msg) && /Refresh-Cycle: 2026-11-12/.test(msg));
  t('message: only http(s) sources are listed', /https:\/\/b\.test\/2/.test(msg) && !/notaurl/.test(msg));
  t('ids: a path-traversal finding id is refused', throws(() => checkIds({ cycle: '2026-11-12', finding: '../../x' }, ['finding']), /finding/));
  t('ids: a malformed cycle is refused', throws(() => checkIds({ cycle: '2026-13-40' }, ['cycle']), /cycle/));

  // --- integration: a throwaway local clone carrying THIS working tree's scripts. No network.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tlscan-selftest-'));
  const R = path.join(tmp, 'repo');
  const cyc = todaySGT();
  const id = ['-c', 'user.name=refresh-selftest', '-c', 'user.email=selftest@localhost'];
  try {
    execFileSync('git', ['clone', '-q', DEFAULT_ROOT, R], { stdio: 'ignore' });
    // The build's inputs travel together (a facts register checked against another edition's text proves
    // nothing), and docs/ is rebuilt here, so the test does not need the working tree to be committed.
    const INPUTS = ['scripts', 'content', 'data', 'docs/img', '.gitignore'];
    for (const rel of INPUTS) {
      fs.rmSync(path.join(R, rel), { recursive: true, force: true });
      fs.cpSync(path.join(DEFAULT_ROOT, rel), path.join(R, rel), { recursive: true });
    }
    if (!fs.existsSync(path.join(R, DOCUMENTS))) fs.writeFileSync(path.join(R, DOCUMENTS), '{ "documents": [] }\n');
    const built = runNode(R, 'build.js', []);
    if (built.code !== 0) throw new Error(`the working tree does not build: ${tail(built.out, 3)}`);
    git(R, ['add', '--'].concat(INPUTS, 'docs'));
    if (changedPaths(R).length) git(R, id.concat(['commit', '-q', '-m', 'self-test: the working tree scripts']));
    const headOf = () => git(R, ['rev-parse', 'HEAD']).trim();
    const stashCount = () => git(R, ['stash', 'list']).split(/\r?\n/).filter(Boolean).length;
    const rd = (f) => fs.readFileSync(path.join(R, f), 'utf8');
    const wr = (f, s) => fs.writeFileSync(path.join(R, f), s);
    const stamp = (sectionFiles) => {
      const m = JSON.parse(rd(META));
      m.lastUpdatedByAI = cyc;
      for (const s of m.sections) if (sectionFiles.includes(`content/${s.file}`)) s.lastUpdatedByAI = cyc;
      wr(META, JSON.stringify(m, null, 2) + '\n');
    };
    const logLine = (s) => wr(CHANGELOG, rd(CHANGELOG) + `\n- ${cyc}: ${s}\n`);
    const commitIdentity = (fn) => { const prev = process.env.GIT_AUTHOR_NAME; Object.assign(process.env, { GIT_AUTHOR_NAME: 'refresh-selftest', GIT_AUTHOR_EMAIL: 'selftest@localhost', GIT_COMMITTER_NAME: 'refresh-selftest', GIT_COMMITTER_EMAIL: 'selftest@localhost' }); return fn().finally(() => { if (prev === undefined) { for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete process.env[k]; } }); };

    wr('content/11-limitations.md', rd('content/11-limitations.md') + '\nscratch\n');
    const dirtyStart = await cmdStart(R, { cycle: cyc, force: true });
    t('start: REFUSES on a dirty tree', dirtyStart.code === 1 && dirtyStart.out.reasons.some((r) => /not clean/.test(r)));
    git(R, ['checkout', '--', 'content/11-limitations.md']);

    const st = await cmdStart(R, { cycle: cyc, force: true });
    t('start --force: a clean, current, fact-clean clone starts', st.code === 0 && st.out.ok && st.out.head === headOf(), JSON.stringify(st.out.reasons));
    t('start: lists the sections and marks §01b frozen', st.out.sections && st.out.sections.some((s) => s.id === '01b' && s.frozen));
    t('start: the cycle directory is gitignored (records never dirty the tree)', changedPaths(R).length === 0);
    const td = await cmdStart(R, { cycle: 'today', force: true });
    t('start: --cycle today resolves to today\'s SGT date and keeps the original start head', td.out.cycle === cyc && td.out.head === st.out.head && td.out.resumed === true);
    const unforced = await cmdStart(R, { cycle: cyc });
    const reallyDue = require(path.join(R, 'scripts', 'refresh-preflight.js')).assess(JSON.parse(rd(META)), {}, new Date()).due;
    t('start without --force obeys the cadence (refuses unless a refresh is due)', unforced.out.ok === reallyDue);

    const g0 = await gate(R, { cycle: cyc });
    t('gate: an untouched tree FAILS (nothing to verify is not a pass)', !g0.pass && g0.checks.some((c) => c.name === 'edit' && !c.ok));

    // A hostile pre-commit hook that fails every commit: hooks are pointed at an empty dir, so it never runs.
    fs.writeFileSync(path.join(R, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho HOOK RAN >&2\nexit 1\n');

    // A good change: a sentence, its stamps, its changelog line. Must COMMIT.
    git(R, ['checkout', '--', 'docs']);
    const h0 = headOf();
    wr('content/11-limitations.md', rd('content/11-limitations.md') + '\nThe facts register is checked before any refresh change is committed.\n');
    stamp(['content/11-limitations.md', CHANGELOG]); logLine('Limitations: noted the facts-register check.');
    const good = await commitIdentity(() => cmdCommit(R, { cycle: cyc, finding: 'T01', title: 'good change' }));
    t('commit: a verified change COMMITS, and a hostile pre-commit hook does not run', good.code === 0 && good.out.committed && headOf() !== h0,
      JSON.stringify(good.out.reasons || (good.out.gate && good.out.gate.checks.filter((c) => !c.ok))));
    t('commit: the tree is clean afterwards', changedPaths(R).length === 0);
    t('commit: the commit carries its Refresh-Finding trailer', /Refresh-Finding: T01/.test(git(R, ['log', '-1', '--format=%B'])));

    // THE MUTANT: INFPM -> SAMES. The gate must refuse it, nothing may be committed, revert must stash it.
    const h1 = headOf();
    const gov = 'content/04-governance.md';
    wr(gov, rd(gov).split('INFPM').join('SAMES'));
    stamp([gov, CHANGELOG]); logLine('Governance: renamed the medicines agency.');
    const bad = await commitIdentity(() => cmdCommit(R, { cycle: cyc, finding: 'T02', title: 'INFPM renamed SAMES' }));
    t('commit: the INFPM->SAMES change is REFUSED by the facts check', bad.code === 1 && !bad.out.committed &&
      bad.out.gate.checks.some((c) => c.name === 'facts' && !c.ok && /medicines-agency-infpm/.test(c.detail)), JSON.stringify(bad.out.gate && bad.out.gate.checks));
    t('commit: a refused change moves HEAD not one commit', headOf() === h1);
    const s0 = stashCount();
    const rv = cmdRevert(R, { cycle: cyc, finding: 'T02', reason: 'facts register: SAMES' });
    t('revert: the refused change is STASHED and the tree is clean', rv.code === 0 && rv.out.stashed && changedPaths(R).length === 0 && stashCount() === s0 + 1);
    t('revert: the stash subject says REFUSED and names the finding', /refresh .* T02 REFUSED: facts register/.test(git(R, ['stash', 'list', '-1', '--format=%s'])));
    t('revert: the refused diff is kept in the cycle directory', fs.existsSync(path.join(cycleDir(R, cyc), 'changes', 'T02.REFUSED.patch')));

    // The writer strays into the Tetun summary: refused on scope, whatever else it did right.
    wr(TETUN, rd(TETUN) + '\nx\n');
    wr('content/11-limitations.md', rd('content/11-limitations.md') + '\nAnother sentence.\n');
    stamp(['content/11-limitations.md', CHANGELOG]); logLine('Limitations: another sentence.');
    const tetc = await commitIdentity(() => cmdCommit(R, { cycle: cyc, finding: 'T03', title: 'strayed into 01b' }));
    t('commit: a change touching §01b is REFUSED (scope)', tetc.code === 1 && headOf() === h1 && tetc.out.gate.checks.some((c) => c.name === 'scope' && !c.ok && /FROZEN/.test(c.detail)));
    cmdRevert(R, { cycle: cyc, finding: 'T03', reason: 'scope' });

    // The writer mints a DOI.
    wr('content/11-limitations.md', rd('content/11-limitations.md') + '\nYet another.\n');
    stamp(['content/11-limitations.md', CHANGELOG]); logLine('Limitations: yet another.');
    const m = JSON.parse(rd(META)); m.conceptDoi = '10.5281/zenodo.1'; wr(META, JSON.stringify(m, null, 2) + '\n');
    const doi = await commitIdentity(() => cmdCommit(R, { cycle: cyc, finding: 'T04', title: 'minted a DOI' }));
    t('commit: a change that sets conceptDoi is REFUSED (meta)', doi.code === 1 && headOf() === h1 && doi.out.gate.checks.some((c) => c.name === 'meta' && !c.ok && /conceptDoi/.test(c.detail)));
    cmdRevert(R, { cycle: cyc, finding: 'T04', reason: 'meta' });

    // The writer edits the suppression list.
    wr('data/suppression.json', rd('data/suppression.json').replace(/\n$/, '') + '\n\n');
    wr('content/11-limitations.md', rd('content/11-limitations.md') + '\nOne more.\n');
    stamp(['content/11-limitations.md', CHANGELOG]); logLine('Limitations: one more.');
    const sup = await commitIdentity(() => cmdCommit(R, { cycle: cyc, finding: 'T05', title: 'touched suppression' }));
    t('commit: a change touching data/suppression.json is REFUSED (scope)', sup.code === 1 && headOf() === h1);
    cmdRevert(R, { cycle: cyc, finding: 'T05', reason: 'scope' });

    // --- attacks from the 2026-10-10 independent review, each in this clone ---
    const valid = (tag) => { wr('content/11-limitations.md', rd('content/11-limitations.md') + `\n${tag}\n`); stamp(['content/11-limitations.md', CHANGELOG]); logLine(`Limitations: ${tag}`); };
    const tryCommit = (fid, extra) => commitIdentity(() => cmdCommit(R, Object.assign({ cycle: cyc, finding: fid, title: fid }, extra || {})));
    const gateFail = (r, name, re) => r.code === 1 && !r.out.committed && r.out.gate && r.out.gate.checks.some((c) => c.name === name && !c.ok && re.test(c.detail));

    // skip-worktree hides a §01b edit from git status; the scope check reads the index flags.
    git(R, ['update-index', '--skip-worktree', TETUN]);
    wr(TETUN, rd(TETUN) + '\nFraze subar.\n'); valid('A2');
    const a2 = await tryCommit('A2');
    t('ATTACK skip-worktree on §01b: the commit is REFUSED (index flag)', gateFail(a2, 'scope', /index flag/) && headOf() === h1, JSON.stringify(a2.out));
    t('ATTACK skip-worktree: no working-tree script runs once scope has failed', a2.out.gate.checks.filter((c) => /not run/.test(c.detail)).length === 4);
    const a2r = cmdRevert(R, { cycle: cyc, finding: 'A2', reason: 'index flag' });
    t('ATTACK skip-worktree: revert does NOT report clean while the flag hides an edit', a2r.code === 1 && a2r.out.clean === false);
    git(R, ['update-index', '--no-skip-worktree', TETUN]); git(R, ['checkout', '--', TETUN]);
    t('ATTACK skip-worktree: clean once the flag is cleared and the file restored', cmdRevert(R, { cycle: cyc, finding: 'A2', reason: 'cleared' }).out.clean === true);

    // A file under docs/ that build.js never regenerates (the municipalities map).
    fs.appendFileSync(path.join(R, 'docs', 'img', 'tl-municipalities.png'), Buffer.from([0]));
    valid('A3');
    t('ATTACK docs/img/*.png changed: REFUSED (not a build output)', gateFail(await tryCommit('A3'), 'scope', /not a build\.js output/) && headOf() === h1);
    cmdRevert(R, { cycle: cyc, finding: 'A3', reason: 'scope' });

    // One finding, one section.
    wr('content/01-executive-summary.md', rd('content/01-executive-summary.md') + '\nStray.\n');
    valid('A4'); stamp(['content/11-limitations.md', 'content/01-executive-summary.md', CHANGELOG]);
    t('ATTACK a stray edit outside the finding\'s --section: REFUSED',
      gateFail(await tryCommit('A4', { section: 'content/11-limitations.md' }), 'scope', /outside this finding's section/) && headOf() === h1);
    cmdRevert(R, { cycle: cyc, finding: 'A4', reason: 'scope' });

    // A changelog entry with no change behind it.
    logLine('Announcing a correction that never happened.'); stamp([CHANGELOG]);
    t('ATTACK changelog-only change: REFUSED', gateFail(await tryCommit('A5'), 'edit', /only content\/12-changelog\.md changed/) && headOf() === h1);
    cmdRevert(R, { cycle: cyc, finding: 'A5', reason: 'edit' });

    // Rewriting changelog history.
    valid('A6'); wr(CHANGELOG, rd(CHANGELOG).replace(/^\S.*$/m, ''));
    t('ATTACK deleting changelog history: REFUSED (append-only)', gateFail(await tryCommit('A6'), 'edit', /append-only/) && headOf() === h1);
    cmdRevert(R, { cycle: cyc, finding: 'A6', reason: 'edit' });

    // A gated finding left in the tree (its revert never ran) must not be swept into the next commit.
    valid('A7');
    const a7g = await cmdGate(R, { cycle: cyc, finding: 'A7' });
    const a8 = await tryCommit('A8');
    t('ATTACK an un-stashed earlier finding: the next commit is REFUSED, not swept in',
      a7g.code === 0 && a8.code === 1 && (a8.out.reasons || []).some((r) => /A7 were gated but neither committed nor stashed/.test(r)) && headOf() === h1, JSON.stringify(a8.out));
    cmdRevert(R, { cycle: cyc, finding: 'A7', reason: 'left in tree' });
    cmdRevert(R, { cycle: cyc, finding: 'A8', reason: 'refused at commit' });   // the Workflow closes every refused finding this way

    const fin = await cmdFinish(R, { cycle: cyc, noLive: true });
    t('finish: 1 committed and traced, every refusal stashed, nothing open, clean, cumulative ok, facts ok',
      fin.code === 0 && fin.out.committed.length === 1 && fin.out.untraced.length === 0 && fin.out.cumulative.length === 0 &&
      fin.out.open.length === 0 && fin.out.refused.length >= 4 && fin.out.clean && fin.out.factsOk, JSON.stringify(fin.out));

    // Re-pointing an official document at an address the page already cites: nothing new to fetch, and the
    // reviewers diff content/ only - so the file itself is out of scope.
    const dj = JSON.parse(rd(DOCUMENTS)); dj.documents.push({ id: 'selftest', title: 'Self-test plan', url: 'https://example.org/plan', patterns: ['Zzyzx Selftest Plan'] });
    valid('T06'); wr(DOCUMENTS, JSON.stringify(dj, null, 2) + '\n');
    const h6 = headOf();
    t('ATTACK documents.json edited beside a valid change: REFUSED', gateFail(await tryCommit('T06'), 'scope', /official-document links/) && headOf() === h6);
    cmdRevert(R, { cycle: cyc, finding: 'T06', reason: 'scope' });

    // An IN-SCOPE self-commit with a forged trailer: every rule obeyed, cumulative clean - only the
    // missing `committed` record gives it away, and that alone must fail the cycle.
    valid('F08');
    runNode(R, 'build.js', []);   // a careful forger rebuilds docs/, so build --check cannot be what catches it
    git(R, ['add', '--', 'content/11-limitations.md', META, CHANGELOG, 'docs']);
    git(R, id.concat(['commit', '-q', '-m', 'Refresh in-scope forgery\n\nRefresh-Finding: F08']));
    const fin1b = await cmdFinish(R, { cycle: cyc, noLive: true });
    t('ATTACK an in-scope self-commit with a forged trailer: UNTRACED, and that alone fails the cycle',
      fin1b.code === 1 && fin1b.out.cumulative.length === 0 && fin1b.out.untraced.some((c) => c.finding === 'F08'), JSON.stringify(fin1b.out.untraced));

    // A writer that commits by itself, with a forged trailer, smuggling a §01b edit in.
    wr(TETUN, rd(TETUN) + '\nFraze forged.\n'); valid('F09');
    git(R, ['add', '--', TETUN, 'content/11-limitations.md', META, CHANGELOG]);
    git(R, id.concat(['commit', '-q', '-m', 'Refresh forged\n\nRefresh-Finding: F09']));
    const fin2 = await cmdFinish(R, { cycle: cyc, noLive: true });
    t('ATTACK forged self-commit: finish marks it UNTRACED (trailer never recorded) and fails',
      fin2.code === 1 && fin2.out.untraced.some((c) => c.finding === 'F09' && /never recorded/.test(c.why)), JSON.stringify(fin2.out.untraced));
    t('ATTACK forged self-commit: the cumulative check catches the smuggled §01b edit', fin2.out.cumulative.some((v) => /FROZEN/.test(v)));
    valid('A10');
    const a10 = await tryCommit('A10');
    t('ATTACK forged self-commit: the next real commit is REFUSED (HEAD moved outside the gate)',
      a10.code === 1 && (a10.out.reasons || []).some((r) => /HEAD moved outside the gate/.test(r)), JSON.stringify(a10.out));
    cmdRevert(R, { cycle: cyc, finding: 'A10', reason: 'head moved' });
    git(R, id.concat(['commit', '-q', '--allow-empty', '-m', 'an out-of-band commit with no finding']));
    const fin3 = await cmdFinish(R, { cycle: cyc, noLive: true });
    t('finish: a commit with no Refresh-Finding trailer is UNTRACED too', fin3.code === 1 && fin3.out.untraced.some((c) => !c.finding));
  } catch (e) {
    t('integration ran to completion', false, e.stack || e.message);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  }

  console.log(`\nrefresh-change: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  // Set exitCode and let node drain; never process.exit() here. After a fetch, process.exit() on Windows
  // (node 24) trips a libuv assertion and exits 127 with `pass:true` already printed - the Workflow then
  // read five passing gates as refusals (cycle 2026-12-28).
  else main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error(`refresh-change FAILED: ${e.message}`); process.exitCode = 2; });
}

module.exports = { badCitations, parseNameStatusZ, cycleLedger, indexFlagViolations, parsePorcelainZ, classifyPaths, metaViolations, editViolations, diffPaths, newUrls, composeMessage, gate, TETUN, META, CHANGELOG };
