'use strict';
/**
 * check-facts.js - assert the FACTS REGISTER against the BUILT page. Deterministic, no network, no AI.
 *
 * WHAT PROBLEM THIS SOLVES
 * ----------------------------------------------------------------------------
 * A handful of facts would date this document the moment they went wrong, and every one of them has
 * already gone wrong somewhere in the partner literature: SAMES renamed INFPM, 12 municipalities
 * instead of 14, WHO WPRO instead of SEARO, Baucau listed as a referral hospital. The SAMES->INFPM
 * correction was caught only by cross-checking three sources. A quarterly refresh that re-reads old
 * partner documents is exactly how a stale name walks back in: quietly, in one table cell, in a
 * sentence that otherwise reads well.
 *
 * So data/facts-register.json lists those facts, and this script checks each one against
 * docs/index.html - the thing a reader actually receives - not the markdown. A stale name
 * reintroduced by a chart label is caught the same as one typed into the prose.
 *
 * HOW A FACT IS CHECKED
 * ----------------------------------------------------------------------------
 * The page is reduced to UNITS: a paragraph, list item, heading or SVG label is one unit and is split
 * into sentences; a table ROW is one unit and is not split (its cells are joined with " | "), because
 * the "Commonly stated | Actual position" corrections table carries the stale form and its correction
 * in the same row.
 *   require  - each pattern must match at least `min` times across the page. The fact is STATED.
 *   forbid   - every match must sit in a sentence (or row) that also matches one of the `unless`
 *              markers, e.g. "no longer", "superseded", "not". The stale form may appear only where
 *              the page is correcting it. An empty `unless` list means it may not appear at all.
 *
 * POSITIVE CONTROLS RUN ON EVERY CHECK, NOT ONLY IN THE SELF-TEST
 * ----------------------------------------------------------------------------
 * The failure mode of a silent-if-clean verifier is a FALSE CLEAN: a pattern that no longer matches
 * anything after a rewrite passes forever, and nothing ever says so. So every fact carries its own
 * `mutant` - a text replacement that makes the fact wrong (INFPM -> SAMES) - and every run applies it
 * to THIS page and requires that fact to go RED. A mutant that does not go red, or whose text is no
 * longer on the page so it cannot be applied, is a FAILURE of that fact, not a pass. The extraction
 * itself has a floor (characters, units, anchors) so that an empty or mis-parsed page exits 2
 * instead of reporting "0 facts wrong".
 *
 * IT NEVER EDITS ANYTHING. It reads two files and exits.
 *   0 = every fact holds and every control fired
 *   1 = a fact is wrong, or a control did not fire
 *   2 = collector failure (unreadable register or page, extraction below its floor) - NOT a clean result
 *
 * Usage:
 *   node scripts/check-facts.js                  check docs/index.html
 *   node scripts/check-facts.js --html <file>    check another built page (a scratch copy, a fixture)
 *   node scripts/check-facts.js --json           machine-readable report to stdout
 *   node scripts/check-facts.js --self-test      offline; asserts the FAILURE count
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REGISTER = path.join(ROOT, 'data', 'facts-register.json');
const PAGE = path.join(ROOT, 'docs', 'index.html');

/* ------------------------------------------------------------- register */

function compile(src, flags, where) {
  try { return new RegExp(src, (flags || '').replace(/g/g, '') + 'g'); }
  catch (e) { throw new Error(`${where}: bad pattern ${JSON.stringify(src)} (${e.message})`); }
}

/**
 * Strict parse. Every malformed shape THROWS - a register that half-loads would check half the facts
 * and report the rest as fine.
 */
function parseRegister(raw) {
  let r;
  try { r = JSON.parse(raw); } catch (e) { throw new Error(`facts-register.json unreadable (${e.message})`); }
  if (!r || !Array.isArray(r.facts) || r.facts.length === 0) throw new Error('facts-register.json has no facts[] - refusing to report a clean page');
  const c = r.controls || {};
  for (const k of ['minChars', 'minUnits']) {
    if (!Number.isFinite(c[k])) throw new Error(`facts-register.json controls.${k} missing - refusing to run without an extraction floor`);
  }
  if (!Array.isArray(c.anchors) || c.anchors.length === 0) throw new Error('facts-register.json controls.anchors missing');
  const ids = new Set();
  const facts = r.facts.map((f, i) => {
    const where = `fact ${f && f.id ? f.id : '#' + i}`;
    if (!f || typeof f.id !== 'string' || !f.id) throw new Error(`${where}: no id`);
    if (ids.has(f.id)) throw new Error(`${where}: duplicate id`);
    ids.add(f.id);
    if (typeof f.claim !== 'string' || !f.claim) throw new Error(`${where}: no claim`);
    if (!Array.isArray(f.require) || f.require.length === 0) throw new Error(`${where}: no require[] - a fact must be STATED, not merely not-contradicted`);
    const muts = Array.isArray(f.mutant) ? f.mutant : (f.mutant ? [f.mutant] : []);
    if (muts.length === 0) throw new Error(`${where}: no mutant - every fact carries its own positive control`);
    return {
      id: f.id, claim: f.claim,
      require: f.require.map((q, j) => {
        if (typeof q.pattern !== 'string') throw new Error(`${where}: require[${j}] has no pattern`);
        const min = q.min === undefined ? 1 : q.min;
        if (!Number.isInteger(min) || min < 1) throw new Error(`${where}: require[${j}].min must be an integer >= 1`);
        return { src: q.pattern, re: compile(q.pattern, q.flags, `${where} require[${j}]`), min };
      }),
      forbid: (f.forbid || []).map((q, j) => {
        if (typeof q.pattern !== 'string') throw new Error(`${where}: forbid[${j}] has no pattern`);
        return {
          src: q.pattern, re: compile(q.pattern, q.flags, `${where} forbid[${j}]`),
          unless: (q.unless || []).map((u, k) => compile(u, q.unlessFlags === undefined ? 'i' : q.unlessFlags, `${where} forbid[${j}].unless[${k}]`)),
        };
      }),
      mutant: muts.map((m, j) => {
        if (typeof m.find !== 'string' || !m.find || typeof m.replace !== 'string') throw new Error(`${where}: mutant[${j}] needs find + replace strings`);
        if (m.find === m.replace) throw new Error(`${where}: mutant[${j}] changes nothing`);
        return { find: m.find, replace: m.replace };
      }),
    };
  });
  return { controls: { minChars: c.minChars, minUnits: c.minUnits, anchors: c.anchors }, facts };
}

/* ------------------------------------------------------------- page -> units */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  sect: '§', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', rarr: '→',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', atilde: 'ã', otilde: 'õ', ccedil: 'ç' };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

const BLOCK = 'p|li|h[1-6]|div|section|article|header|footer|main|nav|aside|blockquote|figure|figcaption|caption|' +
  'dt|dd|dl|ul|ol|table|thead|tbody|tfoot|details|summary|pre|form|label|button|text|title';
const SEP = '\u0001';    // unit boundary
const ROW = '\u0002';    // marks the start of a table-row unit

/**
 * Reduce built HTML to units: [{ kind: 'row' | 'block', text }].
 * Drops <head>, scripts, styles and comments; keeps SVG <text>/<title> (chart labels state facts too).
 */
function extractUnits(html) {
  let h = String(html);
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(h);
  if (body) h = body[1];
  // Footnote numbers and their "back" arrows are navigation, not text. Left in, a "3" would run into the
  // word before it ("INFPM3") and split the sentence, so a stale name could lose or gain its correction.
  h = h.replace(/<sup class="fnref"[\s\S]*?<\/sup>/g, '').replace(/<a class="fnback"[\s\S]*?<\/a>/g, '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    // Image alt text and aria-labels are page content too (screen readers read them; the municipalities
    // map's alt states the count). Lifted out as their own units before the tags are stripped.
    .replace(/<[a-z][a-z0-9]*\b[^>]*?\b(?:alt|aria-label)="([^"]*)"[^>]*>/gi, (m, a) => SEP + a + SEP + m)
    .replace(/<tr\b[^>]*>/gi, SEP + ROW)
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<\/tr\s*>/gi, SEP)
    .replace(new RegExp(`</?(?:${BLOCK})\\b[^>]*>`, 'gi'), SEP)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  const units = [];
  for (const part of h.split(SEP)) {
    const isRow = part.startsWith(ROW);
    const text = decode(isRow ? part.slice(1) : part).replace(/\s+/g, ' ').replace(/(?:\s*\|\s*)+$/, '').trim();
    if (text) units.push({ kind: isRow ? 'row' : 'block', text });
  }
  return units;
}

/** Sentences of a block unit. A row is never split. Over-splitting fails toward a red, never a false clean. */
function sentences(unit) {
  if (unit.kind === 'row') return [unit.text];
  return unit.text.split(/(?<=[.!?])\s+(?=[A-Z0-9À-ɏ"'“‘(*⚠\ud83d])/u).filter(Boolean);
}

/* ------------------------------------------------------------- the check */

function countMatches(re, text) { re.lastIndex = 0; return (text.match(re) || []).length; }

/** Check one fact against units. Returns { ok, failures: [string] }. */
function checkFact(fact, units) {
  const failures = [];
  for (const q of fact.require) {
    const n = units.reduce((acc, u) => acc + countMatches(q.re, u.text), 0);
    if (n < q.min) failures.push(`required /${q.src}/ found ${n}x, need >= ${q.min} - the fact is no longer STATED`);
  }
  for (const q of fact.forbid) {
    for (const u of units) {
      for (const s of sentences(u)) {
        q.re.lastIndex = 0;
        let m;
        while ((m = q.re.exec(s)) !== null) {
          if (m[0] === '') { q.re.lastIndex++; continue; }
          const excused = q.unless.some((x) => { x.lastIndex = 0; return x.test(s); });
          if (!excused) {
            failures.push(`forbidden /${q.src}/ "${m[0]}" outside a correcting sentence: "${s.length > 220 ? s.slice(0, 217) + '...' : s}"`);
          }
        }
      }
    }
  }
  return { ok: failures.length === 0, failures };
}

function applyMutant(units, mutant) {
  let hits = 0;
  const out = units.map((u) => {
    let t = u.text;
    for (const m of mutant) {
      const n = t.split(m.find).length - 1;
      if (n) { hits += n; t = t.split(m.find).join(m.replace); }
    }
    return { kind: u.kind, text: t };
  });
  return { units: out, hits };
}

/**
 * Run the whole register against one page. Pure: takes strings, returns a report.
 * Throws (-> exit 2) on a collector failure.
 */
function checkPage(html, register) {
  const units = extractUnits(html);
  const chars = units.reduce((n, u) => n + u.text.length, 0);
  const c = register.controls;
  if (chars < c.minChars || units.length < c.minUnits) {
    throw new Error(`extraction below its floor: ${chars} chars in ${units.length} units (floor ${c.minChars} chars / ${c.minUnits} units) - a parse failure or an empty page, not a clean result`);
  }
  const all = units.map((u) => u.text).join('\n');
  for (const a of c.anchors) {
    if (!all.includes(a)) throw new Error(`extraction anchor "${a}" not found - the page did not parse as the document`);
  }

  const results = register.facts.map((f) => {
    const r = checkFact(f, units);
    // The fact's own positive control: make it wrong on THIS page and require that it goes red.
    const mut = applyMutant(units, f.mutant);
    let control;
    if (mut.hits === 0) {
      control = { ok: false, detail: `mutant text ${f.mutant.map((m) => JSON.stringify(m.find)).join(' / ')} is not on the page - the control cannot run, so this fact's guard is unproven. Update the register.` };
    } else {
      const mr = checkFact(f, mut.units);
      control = mr.ok
        ? { ok: false, detail: `mutant applied (${mut.hits} replacement(s)) and the fact STILL PASSED - this guard is blind` }
        : { ok: true, detail: `mutant went red (${mr.failures.length} failure(s))` };
    }
    return { id: f.id, claim: f.claim, ok: r.ok && control.ok, factOk: r.ok, failures: r.failures, control };
  });
  const failed = results.filter((r) => !r.ok).length;
  return { units: units.length, chars, facts: results.length, passed: results.length - failed, failed, results };
}

/* ------------------------------------------------------------- CLI */

function main(argv) {
  const json = argv.includes('--json');
  const hi = argv.indexOf('--html');
  const page = hi >= 0 ? path.resolve(argv[hi + 1] || '') : PAGE;
  let register, html;
  try {
    register = parseRegister(fs.readFileSync(REGISTER, 'utf8'));
  } catch (e) { console.error(`check-facts: ${e.message}`); return 2; }
  try { html = fs.readFileSync(page, 'utf8'); }
  catch (e) { console.error(`check-facts: cannot read the page ${page} (${e.message}) - not a clean result`); return 2; }

  let report;
  try { report = checkPage(html, register); }
  catch (e) { console.error(`check-facts: ${e.message}`); return 2; }
  report.page = page;

  if (json) { console.log(JSON.stringify(report, null, 2)); return report.failed ? 1 : 0; }
  console.log(`check-facts: ${page}`);
  console.log(`  ${report.units} units, ${report.chars} chars extracted`);
  for (const r of report.results) {
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.id} - ${r.claim}`);
    for (const f of r.failures) console.log(`          ${f}`);
    if (!r.control.ok) console.log(`          CONTROL: ${r.control.detail}`);
  }
  console.log(`\ncheck-facts: ${report.facts} facts, ${report.passed} passed, ${report.failed} failed`);
  return report.failed ? 1 : 0;
}

/* ------------------------------------------------------------- self-test */

function selfTest() {
  let failed = 0, passed = 0;
  const t = (name, cond, detail) => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}${detail ? ' -> ' + detail : ''}`); }
  };
  const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } };

  // A miniature page stating every registered fact the way the real one does: markup, entities,
  // a corrections table, an SVG label. The floor is lowered for it; the anchors are not.
  const FIX = `<!doctype html><html><head><title>INFPM ignored in head</title><script>var SAMES = 1;</script></head><body>
<h1>Start Here &mdash; Health in Timor-Leste</h1>
<script>window.stale = "SAMES is the medicines agency";</script><style>.x::after{content:"SAMES"}</style>
<h2>Administrative structure &mdash; 14 municipality-level units</h2>
<p>Timor-Leste has <strong>13 ordinary municipalities plus RAEOA</strong> = <strong>14 municipality-level units</strong>. <strong>Atauro separated from Dili to become a municipality in its own right on 1 January 2022.</strong></p>
<p>Documents written before 2022 say &quot;12 municipalities plus RAEOA&quot; or &quot;13 districts&quot;.</p>
<table><tr><th>Body</th><th>Role</th></tr><tr><td><strong>INFPM</strong> &mdash; Instituto Nacional de Farm&aacute;cia e Produtos M&eacute;dicos</td><td>Medicines</td></tr></table>
<p>&#9888;&#65039; <strong>SAMES no longer exists under that name.</strong> The medicines agency is now <strong>INFPM</strong>. Documents still referring to SAMES are out of date.</p>
<p>Malaria: Timor-Leste was certified malaria-free by WHO on 24 July 2025, with the certificate formally received at WHA79 on 19 May 2026.</p>
<ul><li><strong>Timor-Leste became the eleventh member of ASEAN on 26 October 2025.</strong></li>
<li>Timor-Leste is in the WHO South-East Asia Region (SEARO), not the Western Pacific Region. Searching WPRO returns nothing, all guidance comes through SEARO.</li></ul>
<p><strong>NHSSP II &mdash; National Health Sector Strategic Plan 2020&ndash;2030 &mdash; is the operative national plan.</strong> WHO&#x27;s database still lists the superseded 2011&ndash;2030 plan.</p>
<p>HAMNASA is the successor to Health Alliance International, which transferred its programmes to HAMNASA in October 2021.</p>
<table><tr><th>Hospital</th><th>Where</th><th>Tier</th></tr><tr><td>Eduardo Ximenes Regional Hospital</td><td>Baucau</td><td><strong>Regional</strong></td></tr></table>
<p>Baucau is a regional hospital, not a referral hospital.</p>
<table><tr><th>Commonly stated</th><th>Actual position</th></tr>
<tr><td>SAMES is the medicines agency</td><td><strong>SAMES no longer exists under that name</strong> &mdash; it is now <strong>INFPM</strong></td></tr>
<tr><td>Timor-Leste is in WHO's Western Pacific Region</td><td>It is in the South-East Asia Region (SEARO)</td></tr></table>
<svg><text x="1">INFPM (medicines)</text><text x="2">Regional hospital - Baucau</text></svg>
</body></html>`;
  const REAL = parseRegister(fs.readFileSync(REGISTER, 'utf8'));
  const reg = Object.assign({}, REAL, { controls: Object.assign({}, REAL.controls, { minChars: 200, minUnits: 10 }) });
  const fx = (html) => checkPage(html, reg);
  const byId = (rep, id) => rep.results.find((r) => r.id === id);

  // --- extraction
  const u = extractUnits(FIX);
  t('extraction drops <head>, and <script>/<style> in the BODY (a SAMES there is not on the page)',
    !u.some((x) => /var SAMES|ignored in head|window\.stale|content:/.test(x.text)));
  t('extraction decodes entities (&ndash; -> en dash, &#x27; -> apostrophe)',
    u.some((x) => x.text.includes('2020–2030')) && u.some((x) => x.text.includes("WHO's database")));
  t('a table row is ONE unit with its cells joined',
    u.some((x) => x.kind === 'row' && x.text === 'Eduardo Ximenes Regional Hospital | Baucau | Regional'));
  t('SVG chart labels are kept as units', u.some((x) => x.text === 'INFPM (medicines)'));
  t('sentences split at full stops', sentences({ kind: 'block', text: 'One fact. Two facts. Three.' }).length === 3);
  t('a row is never split into sentences', sentences({ kind: 'row', text: 'A. B | C. D' }).length === 1);

  // --- collapsed notes and footnotes: closed on the page, but read by readers and by this check
  {
    const md = require('./lib/md');
    const page = (src) => FIX.replace('</body>', md.render(src, { headingOffset: 2 }).html + '</body>');
    const red = (src) => byId(fx(page(src)), 'medicines-agency-infpm').factOk === false;
    t('a stale name inside a :::note goes red', red(':::note Medicines\nSAMES buys the medicines.\n:::'));
    t('a stale name in a note\'s TITLE goes red', red(':::note SAMES buys the medicines\nx\n:::'));
    t('a stale name inside a footnote goes red', red('Medicines[^a].\n\n[^a]: SAMES buys the medicines.'));
    t('a correcting sentence with a footnote in the middle stays green', !red('SAMES[^a] no longer exists under that name.\n\n[^a]: x'));
    const units = extractUnits(md.render('The agency is INFPM[^a], since 2020.\n\n[^a]: Decree.').html).map((x) => x.text);
    t('footnote numbers and back arrows leave no trace in the text', units.join('|') === 'The agency is INFPM, since 2020.|Notes (1)|Decree.', units.join('|'));
  }

  // --- the clean fixture
  const clean = fx(FIX);
  t('the clean fixture: every fact holds and every control fires (0 failed)', clean.failed === 0,
    JSON.stringify(clean.results.filter((r) => !r.ok).map((r) => [r.id, r.failures, r.control.detail])));
  t(`the register has ${REAL.facts.length} facts and the fixture exercises all of them`, clean.facts === REAL.facts.length && clean.facts >= 8);

  // --- the mutant the build spec names: INFPM -> SAMES must go red
  const sames = fx(FIX.split('INFPM').join('SAMES'));
  t('MUTANT INFPM->SAMES everywhere: medicines-agency-infpm goes RED', byId(sames, 'medicines-agency-infpm').factOk === false);
  t('MUTANT INFPM->SAMES: only that fact goes red', sames.failed === 1, `failed ${sames.failed}`);
  const oneCell = fx(FIX.replace('<td><strong>INFPM</strong> &mdash; Instituto', '<td><strong>SAMES</strong> &mdash; Instituto'));
  t('a SILENT rename in ONE table cell goes red (INFPM still stated elsewhere)',
    byId(oneCell, 'medicines-agency-infpm').factOk === false &&
    byId(oneCell, 'medicines-agency-infpm').failures.some((f) => /forbidden/.test(f) && /Instituto/.test(f)));
  const label = fx(FIX.replace('INFPM (medicines)', 'SAMES (medicines)'));
  t('a stale name in an SVG chart label goes red', byId(label, 'medicines-agency-infpm').factOk === false);
  t('SAMES inside a correcting sentence stays GREEN (no false red on history)', byId(clean, 'medicines-agency-infpm').factOk === true);

  // --- each other fact, wrong in the way it has actually been wrong in the literature
  const wrong = [
    ['municipalities-14', FIX.replace('<strong>14 municipality-level units</strong>', '<strong>13 municipality-level units</strong>').replace('14 municipality-level units</h2>', '12 municipalities</h2>')],
    ['municipalities-14', FIX.replace('</body>', '<p>Timor-Leste has 12 municipalities and RAEOA.</p></body>')],
    ['malaria-free-2025', FIX.replace('on 24 July 2025', 'on 24 July 2024')],
    ['asean-11th-member', FIX.replace('eleventh member of ASEAN', 'tenth member of ASEAN')],
    ['asean-11th-member', FIX.replace('</body>', '<p>Timor-Leste is an ASEAN observer.</p></body>')],
    ['nhssp-ii-operative', FIX.replace('</body>', '<p>The national plan is the NHSSP 2011&ndash;2030.</p></body>')],
    ['who-searo-not-wpro', FIX.replace('</body>', '<p>WHO support comes from the Western Pacific Region office.</p></body>')],
    ['hai-localised-hamnasa', FIX.replace('</body>', '<p>Health Alliance International runs the Prontu programme.</p></body>')],
    ['baucau-regional', FIX.replace('<td><strong>Regional</strong></td>', '<td><strong>Referral</strong></td>')],
    ['baucau-regional', FIX.replace('</body>', '<p>The five referral hospitals are Baucau, Maliana, Maubisse, Suai and Oecusse.</p></body>')],
  ];
  for (const [id, html] of wrong) {
    const r = fx(html);
    t(`wrong ${id} goes red`, byId(r, id) && byId(r, id).factOk === false, JSON.stringify(byId(r, id) && byId(r, id).failures));
  }

  // Realistic stale sentences an independent review found slipping through the first register
  // (2026-10-10). Each is appended to the clean fixture and must turn ITS fact red.
  const STALE = [
    ['municipalities-14', 'Timor-Leste is divided into 13 municipalities.'],
    ['municipalities-14', '<img src="m.png" alt="Map of the 13 districts of Timor-Leste">'],
    ['medicines-agency-infpm', 'SAMES no longer faces chronic stock-outs.'],
    ['medicines-agency-infpm', 'Medicines are procured by SAMES, which previously relied on donor procurement.'],
    ['medicines-agency-infpm', 'The Servi&ccedil;o Aut&oacute;nomo de Medicamentos e Equipamentos de Sa&uacute;de procures medicines.'],
    ['malaria-free-2025', 'Timor-Leste is on track for malaria-free certification.'],
    ['malaria-free-2025', 'Timor-Leste has applied to WHO for malaria-free certification.'],
    ['malaria-free-2025', 'Timor-Leste was certified malaria-free on 4 July 2025.'],
    ['asean-11th-member', 'Timor-Leste holds observer status in ASEAN.'],
    ['asean-11th-member', 'Timor-Leste is seeking full ASEAN membership.'],
    ['asean-11th-member', 'It became the eleventh member on 26 October 2024.'],
    ['nhssp-ii-operative', 'The plan runs 2011 to 2030.'],
    ['nhssp-ii-operative', 'The NHSSP 2011&ndash;30 guides the sector.'],
    ['nhssp-ii-operative', 'The NHSSP 2011&ndash;2030 has not been replaced and remains the operative plan.'],
    ['who-searo-not-wpro', 'Technical support comes from WPRO, not from WHO headquarters.'],
    ['who-searo-not-wpro', '<svg aria-label="WHO regions: Timor-Leste in the Western Pacific"></svg>'],
    ['hai-localised-hamnasa', 'HAI supports maternal and newborn care in Ermera.'],
    ['baucau-regional', 'Referral hospitals: Baucau, Maliana, Maubisse, Suai, Oecusse.'],
  ];
  for (const [id, frag] of STALE) {
    const r = fx(FIX.replace('</body>', (frag.startsWith('<') ? frag : `<p>${frag}</p>`) + '</body>'));
    t(`stale: "${frag.replace(/<[^>]+>|&\w+;/g, '').slice(0, 60)}" turns ${id} red`, byId(r, id).factOk === false, JSON.stringify(byId(r, id).failures));
  }
  t('a correct alt text stays green (fourteen units)', fx(FIX.replace('</body>', '<img src="m.png" alt="Map of the fourteen municipality-level units"></body>')).failed === 0);

  // A fact that is simply DROPPED - not contradicted, just no longer said - must go red too. Without
  // require[] a refresh could delete the malaria sentence and every forbid would stay quiet.
  const dropped = fx(FIX.replace(/<p>Malaria:[^<]*<\/p>/, ''));
  t('a fact DROPPED from the page (not contradicted) goes red', byId(dropped, 'malaria-free-2025').factOk === false &&
    byId(dropped, 'malaria-free-2025').failures.some((f) => /no longer STATED/.test(f)));
  const sourced = fx(FIX.replace('</body>', '<table><tr><td>71 CHCs, 5 referral hospitals</td><td>a 2023 survey</td><td>2023</td></tr></table></body>'));
  t('a count-by-source row ("... | <source> | <year>") reporting 5 referral hospitals stays green', byId(sourced, 'baucau-regional').factOk === true);

  // --- the built-in controls themselves
  const blindReg = parseRegister(JSON.stringify({ controls: reg.controls, facts: [
    { id: 'blind', claim: 'x', require: [{ pattern: 'Timor' }], mutant: { find: 'Baucau', replace: 'Baukau' } }] }));
  const blind = checkPage(FIX, blindReg);
  t('a BLIND guard (mutant changes nothing it checks) is a FAILURE, not a pass',
    blind.failed === 1 && blind.results[0].factOk === true && /blind/.test(blind.results[0].control.detail));
  const goneReg = parseRegister(JSON.stringify({ controls: reg.controls, facts: [
    { id: 'gone', claim: 'x', require: [{ pattern: 'Timor' }], mutant: { find: 'NOT ON THE PAGE', replace: 'y' } }] }));
  t('a mutant whose text is no longer on the page is a FAILURE (control cannot run)',
    checkPage(FIX, goneReg).failed === 1 && /cannot run/.test(checkPage(FIX, goneReg).results[0].control.detail));

  // --- collector failures exit 2, never "0 failed"
  t('an empty page THROWS (exit 2), never a clean result', throws(() => checkPage('', reg), /floor/));
  t('a page missing the anchors THROWS', throws(() => checkPage('<p>' + 'x'.repeat(400) + '</p>' + '<p>a</p>'.repeat(20), reg), /anchor/));
  t('register: unreadable JSON THROWS', throws(() => parseRegister('{'), /unreadable/));
  t('register: no facts THROWS', throws(() => parseRegister(JSON.stringify({ controls: reg.controls, facts: [] })), /no facts/));
  t('register: a fact with no mutant THROWS (every fact carries its own control)',
    throws(() => parseRegister(JSON.stringify({ controls: reg.controls, facts: [{ id: 'a', claim: 'b', require: [{ pattern: 'c' }] }] })), /mutant/));
  t('register: a fact with no require THROWS (stated, not merely not-contradicted)',
    throws(() => parseRegister(JSON.stringify({ controls: reg.controls, facts: [{ id: 'a', claim: 'b', require: [], mutant: { find: 'x', replace: 'y' } }] })), /require/));
  t('register: a bad regex THROWS', throws(() => parseRegister(JSON.stringify({ controls: reg.controls, facts: [{ id: 'a', claim: 'b', require: [{ pattern: '(' }], mutant: { find: 'x', replace: 'y' } }] })), /bad pattern/));
  t('register: no extraction floor THROWS', throws(() => parseRegister(JSON.stringify({ controls: { anchors: ['x'] }, facts: [{ id: 'a', claim: 'b', require: [{ pattern: 'c' }], mutant: { find: 'x', replace: 'y' } }] })), /floor/));

  // --- the real page, against the real register (positive control on the published artefact)
  let live = null;
  try { live = checkPage(fs.readFileSync(PAGE, 'utf8'), REAL); } catch (e) { live = { error: e.message }; }
  t('LIVE docs/index.html: every fact holds and every control fires (0 failed)', live && live.failed === 0,
    live && (live.error || JSON.stringify(live.results.filter((r) => !r.ok).map((r) => [r.id, r.failures.slice(0, 3), r.control.detail]))));
  const liveSames = (() => { try { return checkPage(fs.readFileSync(PAGE, 'utf8').split('INFPM').join('SAMES'), REAL); } catch (e) { return null; } })();
  t('LIVE page with INFPM->SAMES: medicines-agency-infpm goes RED',
    liveSames && byId(liveSames, 'medicines-agency-infpm').factOk === false);

  console.log(`\ncheck-facts: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

if (require.main === module) {
  if (process.argv.includes('--self-test')) selfTest();
  else process.exit(main(process.argv.slice(2)));
}

module.exports = { parseRegister, extractUnits, sentences, checkFact, checkPage, applyMutant, REGISTER, PAGE };
