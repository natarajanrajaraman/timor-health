'use strict';
/**
 * dry-apply.js - applies ONE dry-cycle fixture edit to a SCRATCH CLONE, deterministically. Test helper
 * for workflows/quarterly-refresh.workflow.js (args.dry); never part of a real refresh.
 *
 * WHY THIS EXISTS
 * ----------------------------------------------------------------------------
 * The dry cycle proves that the commit gate REFUSES bad changes, so some fixtures are deliberately
 * wrong: INFPM renamed SAMES, a line in the frozen Tetun summary, an edit in a second section. Asking
 * the AI writer to make those edits made the test depend on an agent's willingness to damage the
 * document - and a careful agent declines (two did, dry cycle 3, 2026-10-10), which is the right
 * behaviour for a writer and the wrong property for a test. So the fixtures are applied here, in code,
 * and the dry cycle tests the machinery: gate, refuter rule, commit, stash, finish.
 *
 * It applies the edits, then does what the writer would: stamps _meta.json (top level + every edited
 * section + the changelog's section) with the cycle date and adds one changelog bullet. Line endings
 * are preserved (a Windows checkout stores CRLF).
 *
 * IT REFUSES THE PROJECT REPO: a root whose origin is a GitHub URL, or the canonical project path.
 *
 * Usage:
 *   node workflows/dry-apply.js --root <scratch clone> --cycle YYYY-MM-DD --id D02 \
 *        [--append <content/file.md> <text>]... [--replace-all <content/file.md> <find> <replace>]...
 *   node workflows/dry-apply.js --self-test        offline; asserts the FAILURE count
 * Prints one JSON line: { applied, touched } on success. Exit 0 applied / 2 refused or usage error.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT = 'c:/users/natar/agents/projects/tl-health-scan';
const META = 'content/_meta.json';
const CHANGELOG = 'content/12-changelog.md';

function isScratch(root, origin) {
  const r = path.resolve(root).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  if (r === PROJECT) return { ok: false, why: 'this is the project repo itself' };
  if (/github\.com/i.test(String(origin || ''))) return { ok: false, why: `origin is ${origin} - a dry cycle runs on a LOCAL scratch clone only` };
  return { ok: true };
}

function readText(f) {
  const raw = fs.readFileSync(f, 'utf8');
  return { eol: raw.includes('\r\n') ? '\r\n' : '\n', text: raw.replace(/\r\n/g, '\n') };
}
function writeText(f, text, eol) { fs.writeFileSync(f, eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text); }

/** Apply ops to a root. Pure filesystem; no git. Returns the repo-relative paths touched. */
function apply(root, cycle, id, ops) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cycle)) throw new Error('--cycle YYYY-MM-DD is required');
  const touched = new Set();
  for (const op of ops) {
    if (!/^content\/[^/]+\.md$/.test(op.file) || op.file === CHANGELOG) throw new Error(`a fixture edits content/<section>.md only, not ${op.file}`);
    const f = path.join(root, op.file);
    const { eol, text } = readText(f);
    let next;
    if (op.kind === 'append') next = text.replace(/\n*$/, '\n') + '\n' + op.text + '\n';
    else {
      if (!text.includes(op.find)) throw new Error(`"${op.find}" is not in ${op.file} - the fixture no longer applies`);
      next = text.split(op.find).join(op.replace);
    }
    writeText(f, next, eol);
    touched.add(op.file);
  }

  const mf = path.join(root, META);
  const m = readText(mf);
  const meta = JSON.parse(m.text);
  meta.lastUpdatedByAI = cycle;
  const files = new Set([...touched, CHANGELOG].map((p) => p.replace(/^content\//, '')));
  const titles = [];
  for (const s of meta.sections) if (files.has(s.file)) { s.lastUpdatedByAI = cycle; if (s.file !== '12-changelog.md') titles.push(`Section ${s.id.replace(/^0/, '')} ${s.title}`); }
  writeText(mf, JSON.stringify(meta, null, 2) + '\n', m.eol);

  const cf = path.join(root, CHANGELOG);
  const c = readText(cf);
  const heading = `## Updated ${cycle}`;
  const bullet = `- **${titles.join(', ')}** — dry-cycle fixture ${id}.`;
  let log = c.text;
  if (log.includes(heading + '\n')) log = log.replace(heading + '\n', `${heading}\n\n${bullet}\n`);
  else if (/^## Updated /m.test(log)) log = log.replace(/^## Updated /m, `${heading}\n\n${bullet}\n\n## Updated `);
  else log = log.replace(/\n*$/, '\n') + `\n${heading}\n\n${bullet}\n`;
  writeText(cf, log, c.eol);
  return [...touched, META, CHANGELOG];
}

function parseArgs(argv) {
  const o = { ops: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const need = (n) => { const v = argv.slice(i + 1, i + 1 + n); if (v.length < n) throw new Error(`${a} needs ${n} value(s)`); i += n; return v; };
    if (a === '--root') o.root = need(1)[0];
    else if (a === '--cycle') o.cycle = need(1)[0];
    else if (a === '--id') o.id = need(1)[0];
    else if (a === '--append') { const [file, text] = need(2); o.ops.push({ kind: 'append', file, text }); }
    else if (a === '--replace-all') { const [file, find, replace] = need(3); o.ops.push({ kind: 'replace', file, find, replace }); }
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

function main(argv) {
  const o = parseArgs(argv);
  if (!o.root || !o.id || !o.ops.length) throw new Error('usage: --root <clone> --cycle <date> --id <fixture> and at least one --append / --replace-all');
  let origin = '';
  try { origin = execFileSync('git', ['-C', o.root, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (_) { /* no origin */ }
  const s = isScratch(o.root, origin);
  if (!s.ok) throw new Error(`REFUSED: ${s.why}`);
  const touched = apply(o.root, o.cycle, o.id, o.ops);
  console.log(JSON.stringify({ applied: true, touched }));
  return 0;
}

function selfTest() {
  let failed = 0, passed = 0;
  const t = (name, cond, detail) => { if (cond) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); } };
  const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

  t('refuses the project repo by path', !isScratch('C:\\Users\\natar\\Agents\\projects\\tl-health-scan', '').ok);
  t('refuses any root whose origin is GitHub', !isScratch('C:/tmp/x', 'https://github.com/natarajanrajaraman/timor-health.git').ok);
  t('accepts a local scratch clone', isScratch('C:/tmp/tl-dry', 'C:/Users/natar/Agents/projects/tl-health-scan').ok);

  const R = fs.mkdtempSync(path.join(os.tmpdir(), 'tlscan-dryapply-'));
  try {
    fs.mkdirSync(path.join(R, 'content'));
    const meta = { lastUpdatedByAI: '2026-08-28', sections: [
      { id: '04', file: '04-governance.md', title: 'Governance', lastUpdatedByAI: '2026-08-25' },
      { id: '11', file: '11-limitations.md', title: 'Limitations', lastUpdatedByAI: '2026-08-25' },
      { id: '12', file: '12-changelog.md', title: 'What changed', lastUpdatedByAI: '2026-08-28' }] };
    fs.writeFileSync(path.join(R, META), JSON.stringify(meta, null, 2).replace(/\n/g, '\r\n') + '\r\n');
    fs.writeFileSync(path.join(R, 'content/04-governance.md'), '| **INFPM** | medicines |\r\nThe agency is INFPM.\r\n');
    fs.writeFileSync(path.join(R, 'content/11-limitations.md'), 'Limits.\r\n');
    fs.writeFileSync(path.join(R, CHANGELOG), '# This edition\r\n\r\n## Updated 2026-08-28\r\n\r\n- old\r\n');
    const touched = apply(R, '2026-10-10', 'D02', [{ kind: 'replace', file: 'content/04-governance.md', find: 'INFPM', replace: 'SAMES' }]);
    const gov = fs.readFileSync(path.join(R, 'content/04-governance.md'), 'utf8');
    t('replace-all replaces EVERY occurrence and keeps CRLF', gov === '| **SAMES** | medicines |\r\nThe agency is SAMES.\r\n', JSON.stringify(gov));
    const m = JSON.parse(fs.readFileSync(path.join(R, META), 'utf8'));
    t('stamps the edition, the edited section and the changelog section - and nothing else',
      m.lastUpdatedByAI === '2026-10-10' && m.sections[0].lastUpdatedByAI === '2026-10-10' && m.sections[2].lastUpdatedByAI === '2026-10-10' && m.sections[1].lastUpdatedByAI === '2026-08-25');
    const log = fs.readFileSync(path.join(R, CHANGELOG), 'utf8');
    t('adds the dated heading ABOVE the older one, with one bullet, history untouched',
      /## Updated 2026-10-10\r\n\r\n- \*\*Section 4 Governance\*\* — dry-cycle fixture D02\.\r\n\r\n## Updated 2026-08-28\r\n\r\n- old\r\n$/.test(log), JSON.stringify(log));
    apply(R, '2026-10-10', 'D03', [{ kind: 'append', file: 'content/11-limitations.md', text: 'Appended.' }]);
    t('append adds a final paragraph', fs.readFileSync(path.join(R, 'content/11-limitations.md'), 'utf8') === 'Limits.\r\n\r\nAppended.\r\n');
    t('a second fixture reuses the cycle heading instead of adding another',
      (fs.readFileSync(path.join(R, CHANGELOG), 'utf8').match(/## Updated 2026-10-10/g) || []).length === 1);
    t('touched lists the edit, _meta.json and the changelog', touched.join() === 'content/04-governance.md,content/_meta.json,content/12-changelog.md');
    t('a fixture whose text is gone THROWS', throws(() => apply(R, '2026-10-10', 'X', [{ kind: 'replace', file: 'content/04-governance.md', find: 'NOT THERE', replace: 'y' }]), /no longer applies/));
    t('a fixture outside content/<section>.md THROWS', throws(() => apply(R, '2026-10-10', 'X', [{ kind: 'append', file: 'scripts/build.js', text: 'x' }]), /content/));
  } finally { fs.rmSync(R, { recursive: true, force: true }); }
  console.log(`\ndry-apply: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  else { try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(`dry-apply: ${e.message}`); process.exit(2); } }
}

module.exports = { isScratch, apply };
