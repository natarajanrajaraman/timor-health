'use strict';
/**
 * publish.js - the SOLE publisher for this document.
 *
 * WHY THIS EXISTS AS A SEPARATE SCRIPT
 * ----------------------------------------------------------------------------
 * The AI agent that writes the content is not allowed to publish it. That boundary is the whole
 * basis of the review model: an agent can propose text, a deterministic script commits it, and a
 * named human reviews. If the agent could push, the disclosure on the page would be decorative.
 *
 * So this script does no judgement. It verifies, commits, pushes, and stamps liveness. Every
 * decision it makes is a refusal, never an interpretation.
 *
 * DRY RUN IS THE DEFAULT. Pass --apply to actually write.
 *
 * Usage:
 *   node scripts/publish.js                  show what would happen, change nothing
 *   node scripts/publish.js --apply          commit what changed, and push it with any commits already waiting
 *   node scripts/publish.js --apply --no-push  commit locally only
 *   node scripts/publish.js --self-test      git behaviour is tested in a temporary repo with a local remote
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function git(args, root) {
  return execFileSync('git', args, { cwd: root || ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function tryGit(args, root) {
  try { return { ok: true, out: git(args, root) }; }
  catch (e) { return { ok: false, out: String((e.stderr || e.stdout || e.message) || '').trim() }; }
}

/**
 * Commits waiting to be pushed, oldest last. A clean tree says nothing about these: text committed
 * by hand or by refresh-change.js is not published until it is pushed (this script once reported
 * "nothing to publish" with 14 commits waiting). Compared with the last known state of the upstream;
 * nothing is fetched, and a push that the remote has moved past fails on its own.
 */
function waiting(root) {
  const up = tryGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], root);
  if (!up.ok) return { ok: false, why: up.out };
  const log = tryGit(['log', '--format=%h %s', '@{upstream}..HEAD'], root);
  if (!log.ok) return { ok: false, why: log.out };
  return { ok: true, upstream: up.out, commits: log.out.split(/\r?\n/).filter(Boolean) };
}

/**
 * Refusals. Each returns a string reason, or null if the check passes.
 * Deliberately a list rather than inline ifs, so a new refusal is one entry and cannot be
 * accidentally short-circuited by an early return above it.
 */
function preflight(opts) {
  const o = opts || {};
  const reasons = [];

  // 1. The rendered page must match the content. Otherwise we publish a page whose text does not
  //    match the sources it claims, which is the exact failure this whole design is built to avoid.
  const chk = tryGit(['--version']); // cheap probe that git exists at all
  if (!chk.ok) reasons.push('git is not available: ' + chk.out);

  try {
    execFileSync(process.execPath, [path.join(__dirname, 'build.js'), '--check'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    reasons.push('docs/index.html is out of date relative to content/ - run: node scripts/build.js');
  }

  // 1b. The regional rank claims in the chart notes must be what the cached figures say.
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'lib', 'charts.js'), '--self-test'],
      { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    reasons.push('a chart or its rank claims no longer match the data - run: node scripts/lib/charts.js --self-test');
  }

  // 2. Publishing an UNREVIEWED edition is legitimate - as long as the page says so.
  //
  //    This was a REFUSAL until 2026-08-25 and that was wrong, so the reasoning is recorded rather
  //    than quietly changed. The harm being guarded against is a page CLAIMING a review that never
  //    happened. meta.js already makes that structurally impossible: with no review date it forces
  //    the banner to read "This edition has not yet been reviewed by a human" and downgrades the
  //    document's self-description to "automated compilation of cited sources". The harm is blocked
  //    at the point it would occur, which is rendering.
  //
  //    Refusing to publish as well did not prevent any false claim - it only blocked shipping an
  //    honestly-labelled edition. That is a workflow gate wearing a safety guard's clothes. So it is
  //    a loud warning now.
  //
  //    ⚠️ Do NOT re-promote this to a refusal without first checking that meta.js still enforces the
  //    self-description switch - THAT is the guard that matters, and it is mutation-tested.
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', '_meta.json'), 'utf8'));
  const warnings = [];
  if (meta.reviewer && meta.reviewer.named === true && !meta.lastReviewedByHuman) {
    warnings.push('This edition has NOT been reviewed by ' + (meta.reviewer.name || 'the named editor') +
      '. It will publish with the unreviewed banner and will describe itself as an "automated ' +
      'compilation of cited sources", not a landscape scan. That is honest - but if a review HAS ' +
      'happened, set lastReviewedByHuman before publishing.');
  }

  // 3. A prototype must not be published to a public URL by accident.
  if (meta.status === 'prototype' && !o.allowPrototype) {
    reasons.push('meta.status is "prototype" - pass --allow-prototype to publish it anyway');
  }

  return { reasons, warnings, meta };
}

function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const noPush = args.includes('--no-push');
  const allowPrototype = args.includes('--allow-prototype');
  process.exitCode = publish({ apply, noPush, allowPrototype });
}

/** The whole run; returns the exit code. `root` and `check` exist so the self-test can use a throwaway repo. */
function publish({ apply, noPush, allowPrototype, root = ROOT, check = preflight }) {
  const { reasons, warnings, meta } = check({ allowPrototype });
  if (reasons.length) {
    console.error('PUBLISH REFUSED:');
    for (const r of reasons) console.error('  - ' + r);
    return 2;
  }
  for (const w of (warnings || [])) console.log('\n  !! ' + w + '\n');

  const status = tryGit(['status', '--porcelain'], root);
  if (!status.ok) { console.error('git status failed: ' + status.out); return 1; }
  const changed = status.out.split('\n').filter(Boolean);
  const ahead = waiting(root);

  // Before anything is committed: a push from here could carry commits nobody has been shown.
  if (!ahead.ok && !(noPush && changed.length)) {
    console.error('CANNOT TELL which commits are waiting to be published: the upstream branch is unknown or unreadable (' + ahead.why + '). Nothing was committed or pushed.');
    console.error('Fix it with: git fetch origin, then git branch --set-upstream-to=origin/<branch>, and re-run.');
    return 1;
  }
  if (!changed.length && !ahead.commits.length) { console.log('nothing to publish - working tree is clean'); return 0; }

  if (changed.length) {
    console.log(`edition ${meta.edition} - ${changed.length} changed path(s):`);
    for (const c of changed.slice(0, 40)) console.log('  ' + c);
    if (changed.length > 40) console.log(`  ... and ${changed.length - 40} more`);
  }
  if (ahead.ok && ahead.commits.length) {
    console.log(`${ahead.commits.length} commit(s) already made and waiting to be pushed to ${ahead.upstream}:`);
    for (const c of ahead.commits) console.log('  ' + c);
  }

  const msg = `Publish edition ${meta.edition} (text updated ${meta.lastUpdatedByAI})`;

  if (!apply) {
    console.log('\nDRY RUN - nothing written.' + (changed.length ? ' Would commit with message:\n  ' + msg : ''));
    console.log(noPush ? '  (and not push)' : `  --apply will push ${changed.length ? 'that commit' + (ahead.ok && ahead.commits.length ? ' and the waiting ones' : '') : 'the waiting commits'} to origin`);
    console.log('\nRe-run with --apply to publish.');
    return 0;
  }

  if (changed.length) {
    // Stage deliberately: content, docs, data, scripts, the refresh workflow + SOP, and the repo files. Never `git add -A`.
    for (const p of ['content', 'docs', 'data', 'scripts', 'state', 'workflows', 'README.md', 'SOP-quarterly-refresh.md', '.gitignore']) {
      if (fs.existsSync(path.join(root, p))) tryGit(['add', '--', p], root);
    }

    const commit = tryGit(['commit', '-m', msg], root);
    if (!commit.ok && !/nothing to commit/i.test(commit.out)) {
      console.error('commit failed: ' + commit.out); return 1;
    }
    console.log('committed.');
  }

  if (noPush) {
    console.log('not pushed (--no-push).');
    if (!changed.length) return 0;
  } else {
    const push = tryGit(['push'], root);
    if (!push.ok) {
      console.error('PUSH FAILED (the commit is safe locally): ' + push.out);
      console.error('If no remote is configured yet, add one and re-run, or use --no-push.');
      return 1;
    }
    console.log('pushed.');
  }

  // Liveness stamp. A quarterly job is invisible for 89 days at a time; something has to be able to
  // notice that it stopped. Written on the SUCCESS path only, so a failed publish does not look live.
  const liveness = path.join(root, 'state', 'last-publish.json');
  fs.mkdirSync(path.dirname(liveness), { recursive: true });
  const prev = fs.existsSync(liveness) ? JSON.parse(fs.readFileSync(liveness, 'utf8')) : {};
  fs.writeFileSync(liveness, JSON.stringify({
    lastPublish: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10), // SGT-pinned
    edition: meta.edition,
    lastUpdatedByAI: meta.lastUpdatedByAI,
    lastReviewedByHuman: meta.lastReviewedByHuman,
    previousPublish: prev.lastPublish || null,
  }, null, 2));
  console.log('liveness stamped: state/last-publish.json');
  return 0;
}

module.exports = { preflight, waiting, publish };

/* ------------------------------------------------------------------ self-test */
if (require.main === module && process.argv.includes('--self-test')) {
  let pass = 0, fail = 0;
  const t = (n, f) => { try { f(); pass++; } catch (e) { fail++; console.error('FAIL: ' + n + '\n      ' + e.message); } };
  const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); };
  const raw = fs.readFileSync(__filename, 'utf8');

  // Strip the self-test block and ALL comments before searching.
  //
  // Without this, every structural assertion below is self-referential: the string it greps for
  // appears in its own assertion, so the test passes by finding ITSELF. That is not a hypothetical
  // - the first version of this suite reported "never uses git add -A" as FAILING because the
  // phrase appears in this file's own comments, and a guard that matches comments would equally
  // pass a mutation that deleted the real code while leaving the comment behind.
  //
  // Match code, never prose.
  const CODE = (function () {
    let c = raw.slice(0, raw.indexOf('/* ---') > 0 ? raw.indexOf('/* ---') : raw.length);
    c = c.replace(/\/\*[\s\S]*?\*\//g, '');       // block comments
    const NL = String.fromCharCode(10);
    const SLASHES = '/' + '/';
    c = c.split(NL).map(function (l) {
      const k = l.indexOf(SLASHES);
      return k >= 0 ? l.slice(0, k) : l;
    }).join(NL);
    return c;
  })();
  const src = CODE;

  t('dry run is the DEFAULT - --apply is required to write', () => {
    eq(/const apply = args.includes\('--apply'\)/.test(src), true);
    eq(/if \(!apply\)/.test(src), true, 'must branch to dry-run when --apply is absent');
  });
  t('an UNREVIEWED edition warns loudly but is not refused - the render guard is the real one', () => {
    const r = preflight({ allowPrototype: true });
    const m = r.meta;
    if (m.reviewer && m.reviewer.named === true && !m.lastReviewedByHuman) {
      eq(r.warnings.some(w => /NOT been reviewed/.test(w)), true, 'must warn');
      eq(r.reasons.some(x => /lastReviewedByHuman/.test(x)), false, 'must NOT refuse');
    }
  });
  t('a prototype is refused unless explicitly allowed', () => {
    const r = preflight({ allowPrototype: false });
    const hit = r.reasons.some(x => /prototype/.test(x));
    eq(hit || r.meta.status !== 'prototype', true, 'prototype must be refused while status is prototype');
  });
  t('refuses when the rendered page is stale relative to content', () => {
    eq(/build.js'\), '--check'/.test(src) || /--check/.test(src), true, 'must run build --check');
    eq(/out of date relative to content/.test(src), true);
  });
  t('never uses git add -A', () => {
    eq(/['"]-A['"]/.test(src), false, 'must stage explicit paths only, never -A');
    eq(/\['add', '--', p\]/.test(src), true, 'must stage with an explicit path list');
  });
  t('liveness is stamped on the SUCCESS path only', () => {
    const i = src.indexOf('pushed.');
    const j = src.indexOf('liveness stamped');
    eq(i > 0 && j > i, true, 'the stamp must come after the push succeeds');
  });
  t('liveness date is SGT-pinned, not machine-local', () => {
    eq(/8 \* 3600 \* 1000/.test(src), true, 'must offset to SGT');
    eq(/toLocaleDateString/.test(src), false, 'must not use machine-local formatting');
    eq(/toISOString\(\)\.slice\(0, 10\)/.test(src), true, 'must format via ISO after the offset');
  });
  t('a failed push exits non-zero and says the commit is safe', () => {
    eq(/PUSH FAILED \(the commit is safe locally\)/.test(src), true);
  });
  t('refusals are collected, not short-circuited by an early return', () => {
    const fn = src.slice(src.indexOf('function preflight'), src.indexOf('function main'));
    // The intent: every check runs and every reason is gathered, so adding a check cannot be
    // silently defeated by an earlier one returning first. Assert the SHAPE (one exit, carrying
    // reasons) rather than a literal return line or a fixed count - both of those change whenever a
    // check is legitimately added or reclassified, which is exactly what happened on 2026-08-25 when
    // the unreviewed-edition refusal became a warning.
    eq((fn.match(/\breturn\b/g) || []).length, 1, 'preflight must have exactly one exit point');
    eq(/return \{[^}]*\breasons\b[^}]*\}/.test(fn), true, 'the single exit must carry reasons');
    eq((fn.match(/reasons\.push/g) || []).length >= 2, true, 'expected multiple independent refusals');
    eq((fn.match(/warnings\.push/g) || []).length >= 1, true, 'expected at least one non-blocking warning');
  });

  t('MUTATION GUARD: the comment stripper actually removes prose', () => {
    eq(/Never .git add -A./.test(raw), true, 'the phrase must exist in this file as prose');
    eq(/Never .git add -A./.test(CODE), false, 'and must NOT survive into the searched code');
  });

  // --- git behaviour, in a throwaway repo whose "origin" is a bare repo beside it. Never the real remote.
  {
    const os = require('os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tlpub-'));
    const bare = path.join(tmp, 'remote.git'), R = path.join(tmp, 'repo');
    const who = ['-c', 'user.name=t', '-c', 'user.email=t@localhost'];
    const meta = { edition: 'E1', lastUpdatedByAI: '2026-08-25', lastReviewedByHuman: null };
    const pass0 = () => ({ reasons: [], warnings: [], meta });
    const run = (o) => {
      const out = [], log = console.log, err = console.error;
      console.log = console.error = (x) => out.push(String(x));
      try { return { code: publish(Object.assign({ root: R, check: pass0 }, o)), out: out.join('\n') }; }
      finally { console.log = log; console.error = err; }
    };
    const has = (r, x) => { if (!r.out.includes(x)) throw new Error('expected ' + JSON.stringify(x) + ' in: ' + r.out); };
    const hasnt = (r, x) => { if (r.out.includes(x)) throw new Error('did not expect ' + JSON.stringify(x) + ' in: ' + r.out); };
    const remoteHead = () => git(['rev-parse', 'refs/heads/main'], bare);
    const head = () => git(['rev-parse', 'HEAD'], R);
    const commitFile = (name, subject) => {
      fs.writeFileSync(path.join(R, 'content', name), subject);
      git(['add', '--', 'content'], R); git(who.concat(['commit', '-q', '-m', subject]), R);
    };
    const NEVER = 'nothing to publish';
    try {
      fs.mkdirSync(path.join(R, 'content'), { recursive: true });
      git(['init', '-q', '--bare', '-b', 'main', bare], tmp);
      git(['init', '-q', '-b', 'main'], R);
      git(['config', 'user.name', 't'], R); git(['config', 'user.email', 't@localhost'], R);
      fs.writeFileSync(path.join(R, '.gitignore'), 'state/\n'); git(['add', '--', '.gitignore'], R);
      commitFile('a.md', 'first');

      t('git: no upstream -> says it cannot tell, exits non-zero, never "nothing to publish"', () => {
        for (const apply of [false, true]) { const r = run({ apply }); eq(r.code, 1); has(r, 'CANNOT TELL'); hasnt(r, NEVER); }
      });
      git(['remote', 'add', 'origin', bare], R); git(['push', '-q', '-u', 'origin', 'main'], R);
      t('git: clean and level with the upstream -> "nothing to publish", exit 0', () => {
        const r = run({ apply: true }); eq(r.code, 0); has(r, NEVER);
      });
      commitFile('a.md', 'second change'); commitFile('b.md', 'third change');
      const before = remoteHead();
      t('git: clean but AHEAD, dry run -> lists each waiting commit, says --apply pushes them, pushes nothing', () => {
        const r = run({}); eq(r.code, 0); hasnt(r, NEVER);
        has(r, '2 commit(s) already made and waiting'); has(r, git(['rev-parse', '--short', 'HEAD'], R) + ' third change'); has(r, 'second change');
        has(r, '--apply will push the waiting commits'); eq(remoteHead(), before);
      });
      t('git: clean but ahead, --apply with a failing pre-publish check -> refused, nothing pushed', () => {
        const r = run({ apply: true, check: () => ({ reasons: ['stale page'], warnings: [], meta }) });
        eq(r.code, 2); has(r, 'stale page'); eq(remoteHead(), before);
      });
      t('git: clean but ahead, --apply --no-push -> not pushed, and no liveness stamp', () => {
        const r = run({ apply: true, noPush: true }); eq(r.code, 0); eq(remoteHead(), before);
        eq(fs.existsSync(path.join(R, 'state', 'last-publish.json')), false);
      });
      t('git: clean but ahead, --apply -> PUSHES the waiting commits, adds none, stamps liveness', () => {
        const h = head(), r = run({ apply: true });
        eq(r.code, 0); eq(head(), h); eq(remoteHead(), h); has(r, 'pushed.');
        eq(JSON.parse(fs.readFileSync(path.join(R, 'state', 'last-publish.json'), 'utf8')).edition, 'E1');
      });
      commitFile('a.md', 'fourth'); fs.writeFileSync(path.join(R, 'content', 'c.md'), 'uncommitted');
      t('git: dirty AND ahead -> the dry run lists both, --apply commits and pushes both', () => {
        const d = run({}); has(d, 'content/c.md'); has(d, 'fourth'); has(d, 'and the waiting ones');
        const r = run({ apply: true }); eq(r.code, 0); eq(remoteHead(), head());
        eq(git(['log', '-1', '--format=%s'], R), 'Publish edition E1 (text updated 2026-08-25)');
      });
      commitFile('a.md', 'fifth'); git(['remote', 'set-url', 'origin', path.join(tmp, 'gone.git')], R);
      t('git: a push that fails exits non-zero and leaves the liveness stamp alone', () => {
        const f = path.join(R, 'state', 'last-publish.json'); fs.writeFileSync(f, '{"mark":1}');
        const r = run({ apply: true }); eq(r.code, 1); has(r, 'PUSH FAILED'); eq(fs.readFileSync(f, 'utf8'), '{"mark":1}');
      });
      git(['update-ref', '-d', 'refs/remotes/origin/main'], R);
      t('git: an upstream that is configured but unreadable -> non-zero, never "nothing to publish"', () => {
        const r = run({}); eq(r.code, 1); has(r, 'CANNOT TELL'); hasnt(r, NEVER);
      });
      git(['remote', 'set-url', 'origin', bare], R);
      git(['config', 'remote.origin.fetch', '+refs/heads/none:refs/remotes/origin/none'], R);
      fs.writeFileSync(path.join(R, 'content', 'd.md'), 'uncommitted');
      t('git: unknown upstream with a DIRTY tree -> refused before committing, nothing pushed', () => {
        const h = head(), rh = remoteHead();
        for (const apply of [false, true]) { const r = run({ apply }); eq(r.code, 1); has(r, 'CANNOT TELL'); }
        eq(head(), h, 'no commit'); eq(remoteHead(), rh, 'no push');
      });
      t('git: unknown upstream, dirty, --no-push -> may still commit locally', () => {
        const h = head(), rh = remoteHead(), r = run({ apply: true, noPush: true });
        eq(r.code, 0); eq(head() !== h, true); eq(remoteHead(), rh);
      });
    } catch (e) { t('git behaviour ran to completion', () => { throw e; }); }
    finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  console.log(`publish: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

if (require.main === module && !process.argv.includes('--self-test')) main();
