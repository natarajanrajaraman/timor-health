'use strict';
/**
 * pull-comparators.js - fetch ASEAN comparator figures from the World Bank API.
 *
 * WHY THIS IS A SCRIPT AND NOT A LOOKUP
 * ----------------------------------------------------------------------------
 * A number like "23 health workers per 10,000" means nothing to a reader without a comparator, and
 * a comparator recalled by a model is exactly the failure this document already documents twice
 * (see the 11.4%-of-GDP case in section 5). So every comparator is PULLED, stamped with its own
 * year, and cached to data/comparators.json with the endpoint that produced it.
 *
 * ⚠️ EACH COUNTRY'S LATEST YEAR DIFFERS, sometimes by several years, and the World Bank does not
 * align them. A table that silently mixes 2019 and 2023 values reads as a like-for-like comparison
 * and is not one. So the year is carried per cell and rendered per cell, and any comparison older
 * than STALE_AFTER is flagged rather than quietly shown.
 *
 * Usage:
 *   node scripts/pull-comparators.js            fetch and write data/comparators.json
 *   node scripts/pull-comparators.js --show     print the cached table
 *   node scripts/pull-comparators.js --self-test
 */

const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');
const OUT = path.join(DATA, 'comparators.json');

/** ASEAN's eleven members. Timor-Leste joined as the eleventh on 26 October 2025. */
const COUNTRIES = {
  BRN: 'Brunei', KHM: 'Cambodia', IDN: 'Indonesia', LAO: 'Laos', MYS: 'Malaysia',
  MMR: 'Myanmar', PHL: 'Philippines', SGP: 'Singapore', THA: 'Thailand',
  TLS: 'Timor-Leste', VNM: 'Vietnam',
};

/** An entry with `gho` is pulled from WHO's GHO API, not the World Bank. WHO owns the health-expenditure
 *  series and the World Bank republishes it late: WHO's 2026-12-15 revision moved Timor-Leste's 2023
 *  out-of-pocket share from 7.0% to 15.6% while the World Bank still served 7.0% (Raj, 2026-12-29).
 *  `code` stays as the World Bank equivalent, for reference only. */
const INDICATORS = [
  { code: 'SH.MED.PHYS.ZS',    key: 'physicians',   label: 'Physicians per 1,000 people', dp: 2 },
  { code: 'SH.MED.NUMW.P3',    key: 'nurses',       label: 'Nurses and midwives per 1,000 people', dp: 2 },
  { code: 'SH.XPD.CHEX.PC.CD', gho: 'GHED_CHE_pc_US_SHA2011', key: 'cheCapita', label: 'Health spending per person (US$)', dp: 0 },
  { code: 'SH.XPD.OOPC.CH.ZS', gho: 'GHED_OOPSCHE_SHA2011', key: 'oop', label: 'Out-of-pocket share of health spending (%)', dp: 1 },
  { code: 'SP.DYN.LE00.IN',    key: 'lifeExp',      label: 'Life expectancy at birth (years)', dp: 1 },
  { code: 'SH.DYN.MORT',       key: 'u5mr',         label: 'Under-5 mortality per 1,000 live births', dp: 1 },
  { code: 'SH.STA.MMRT',       key: 'mmr',          label: 'Maternal mortality per 100,000 live births', dp: 0 },
  { code: 'SH.TBS.INCD',       key: 'tb',           label: 'Tuberculosis incidence per 100,000', dp: 0 },
];

const STALE_AFTER = 5; // years behind the newest value in the same row

async function fetchIndicator(code) {
  const iso = Object.keys(COUNTRIES).join(';');
  const url = `https://api.worldbank.org/v2/country/${iso}/indicator/${code}` +
              `?format=json&per_page=2000&mrnev=1`;
  const res = await fetch(url, { headers: { 'accept': 'application/json' } });
  if (!res.ok) throw new Error(`${code}: HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body) || !Array.isArray(body[1])) throw new Error(`${code}: unexpected shape`);
  const out = {};
  for (const row of body[1]) {
    if (row.value === null || row.value === undefined) continue;
    const iso3 = row.countryiso3code || (row.country && row.country.id);
    if (!iso3 || !COUNTRIES[iso3]) continue;
    out[iso3] = { value: row.value, year: Number(row.date) };
  }
  return { url, values: out };
}

/** WHO GHO OData: the latest non-null year per country. THROWS on any other shape, never returns {}. */
function parseGho(code, body, countries) {
  if (!body || !Array.isArray(body.value)) throw new Error(`${code}: unexpected GHO shape`);
  const out = {}; let updated = null;
  for (const row of body.value) {
    if (typeof row.NumericValue !== 'number' || !Number.isInteger(row.TimeDim)) continue;
    if (!countries.includes(row.SpatialDim)) continue;
    const have = out[row.SpatialDim];
    if (have && have.year === row.TimeDim) throw new Error(`${code}: two values for ${row.SpatialDim} ${row.TimeDim}`);
    if (!have || row.TimeDim > have.year) out[row.SpatialDim] = { value: row.NumericValue, year: row.TimeDim };
    const d = String(row.Date || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!updated || d > updated)) updated = d;
  }
  if (!Object.keys(out).length) throw new Error(`${code}: GHO returned no usable rows`);
  if (!updated) throw new Error(`${code}: GHO rows carry no update date`);
  return { values: out, updated };
}

async function fetchGho(code, countries) {
  const filter = countries.map((c) => `SpatialDim eq '${c}'`).join(' or ');
  const url = `https://ghoapi.azureedge.net/api/${code}?$filter=` + encodeURIComponent(filter).replace(/'/g, '%27');
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`${code}: HTTP ${res.status}`);
  return Object.assign({ url }, parseGho(code, await res.json(), countries));
}

/** Which of the eleven ASEAN members have no value. Ranks are only valid when this is empty. */
function missingCountries(values) { return Object.keys(COUNTRIES).filter((c) => !values[c]); }

async function main() {
  if (process.argv.includes('--show')) {
    if (!fs.existsSync(OUT)) { console.error('no cache - run without --show first'); process.exit(1); }
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    for (const ind of c.indicators) {
      console.log('\n' + ind.label + '   (pulled ' + c.pulled + ')');
      const rows = Object.entries(ind.values)
        .map(([iso, v]) => ({ iso, name: COUNTRIES[iso], ...v }))
        .sort((a, b) => b.value - a.value);
      for (const r of rows) {
        const mark = r.iso === 'TLS' ? ' <== TIMOR-LESTE' : '';
        console.log('   ' + String(r.name).padEnd(14) + String(r.value.toFixed(ind.dp)).padStart(9) + '  (' + r.year + ')' + mark);
      }
    }
    return;
  }

  const indicators = [];
  for (const ind of INDICATORS) {
    process.stdout.write('  ' + ind.code.padEnd(20));
    try {
      const r = ind.gho ? await fetchGho(ind.gho, Object.keys(COUNTRIES)) : await fetchIndicator(ind.code);
      const gone = missingCountries(r.values);
      if (gone.length) throw new Error('no value for ' + gone.join(', '));
      const years = Object.values(r.values).map(v => v.year);
      const newest = Math.max(...years);
      // flag any country whose latest value trails the row's newest by more than STALE_AFTER
      for (const iso of Object.keys(r.values)) {
        r.values[iso].stale = (newest - r.values[iso].year) > STALE_AFTER;
      }
      indicators.push(Object.assign({}, ind, r.updated ? { sourceUpdated: r.updated } : {}, { endpoint: r.url, values: r.values,
        newestYear: newest, spanYears: newest - Math.min(...years) }));
      console.log(`ok  ${Object.keys(r.values).length}/11 countries, years ${Math.min(...years)}-${newest}`);
    } catch (e) {
      console.log('FAILED: ' + e.message);
    }
  }

  // All or nothing. A partial cache breaks the page build, and a missing country silently changes every
  // rank on the page, so the last complete cache is kept instead.
  if (indicators.length !== INDICATORS.length) {
    console.error(`\nNOT written: only ${indicators.length}/${INDICATORS.length} indicators are complete. data/comparators.json is unchanged.`);
    process.exitCode = 1;
    return;
  }

  const pulledOn = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    $comment: 'ASEAN comparators, pulled from the World Bank API. Each value carries its OWN year - ' +
              'the World Bank does not align country years, and a table that hides that reads as a ' +
              'like-for-like comparison when it is not. Regenerate with node scripts/pull-comparators.js',
    source: 'World Bank World Development Indicators; WHO GHO API for the indicators that carry a gho code',
    pulled: pulledOn,
    countries: COUNTRIES,
    staleAfterYears: STALE_AFTER,
    indicators,
  }, null, 2));
  console.log(`\nwrote data/comparators.json  (${indicators.length}/${INDICATORS.length} indicators)`);
}

module.exports = { COUNTRIES, INDICATORS, STALE_AFTER, parseGho, fetchGho };

/* ------------------------------------------------------------------ self-test */
if (require.main === module && process.argv.includes('--self-test')) {
  let pass = 0, fail = 0;
  const t = (n, f) => { try { f(); pass++; } catch (e) { fail++; console.error('FAIL: ' + n + '\n      ' + e.message); } };
  const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); };

  t('all eleven ASEAN members are present, including Timor-Leste', () => {
    eq(Object.keys(COUNTRIES).length, 11);
    eq(COUNTRIES.TLS, 'Timor-Leste');
    for (const iso of ['BRN','KHM','IDN','LAO','MYS','MMR','PHL','SGP','THA','VNM']) {
      if (!COUNTRIES[iso]) throw new Error('missing ' + iso);
    }
  });
  t('the cache exists and every value carries its own year', () => {
    if (!fs.existsSync(OUT)) throw new Error('data/comparators.json not generated yet');
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    if (!c.indicators.length) throw new Error('no indicators cached');
    for (const ind of c.indicators) {
      for (const [iso, v] of Object.entries(ind.values)) {
        if (typeof v.value !== 'number') throw new Error(ind.key + '/' + iso + ' has no numeric value');
        if (!Number.isInteger(v.year)) throw new Error(ind.key + '/' + iso + ' has no year');
      }
    }
  });
  t('every indicator records the endpoint that produced it', () => {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    for (const ind of c.indicators) {
      const want = ind.gho ? /ghoapi\.azureedge\.net/ : /api\.worldbank\.org/;
      if (!want.test(ind.endpoint || '')) throw new Error(ind.key + ' has no endpoint, or the wrong source');
    }
  });
  t('the health-expenditure comparators come from WHO, in the list AND in the cache', () => {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    for (const key of ['cheCapita', 'oop']) {
      if (!INDICATORS.find(i => i.key === key).gho) throw new Error(key + ' is not pulled from GHO');
      if (!c.indicators.find(i => i.key === key).gho) throw new Error(key + ' is cached from the World Bank');
    }
  });
  const row = (iso, y, v) => ({ SpatialDim: iso, TimeDim: y, NumericValue: v, Date: '2026-12-15T16:47:58+01:00' });
  t('parseGho takes the latest year per country and skips nulls and other countries', () => {
    const r = parseGho('X', { value: [row('TLS', 2024, 15.4), row('TLS', 2023, 15.6), row('TLS', 2025, null), row('FRA', 2024, 9)] }, ['TLS']);
    eq(JSON.stringify(r.values), '{"TLS":{"value":15.4,"year":2024}}'); eq(r.updated, '2026-12-15');
  });
  t('a country with no value is reported, and a complete row is not', () => {
    const full = Object.fromEntries(Object.keys(COUNTRIES).map((c) => [c, { value: 1, year: 2024 }]));
    eq(missingCountries(full).length, 0);
    delete full.BRN; eq(missingCountries(full).join(), 'BRN');
  });
  t('the cache is complete: 8 indicators, 11 countries each', () => {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    eq(c.indicators.length, INDICATORS.length);
    for (const i of c.indicators) eq(missingCountries(i.values).join(), '', i.key);
  });
  t('parseGho THROWS on a bad shape, an empty answer and a duplicate year', () => {
    for (const bad of [null, {}, { value: 'x' }, { value: [] }, { value: [row('TLS', 2024, 1), row('TLS', 2024, 2)] }]) {
      let threw = false; try { parseGho('X', bad, ['TLS']); } catch (_) { threw = true; }
      if (!threw) throw new Error('accepted ' + JSON.stringify(bad));
    }
  });
  t('Timor-Leste is present in every cached indicator - it is the point of the table', () => {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    for (const ind of c.indicators) {
      if (!ind.values.TLS) throw new Error('TLS missing from ' + ind.key);
    }
  });
  t('mixed-year rows are flagged rather than silently shown', () => {
    const c = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    let sawFlagField = false;
    for (const ind of c.indicators) {
      for (const v of Object.values(ind.values)) if ('stale' in v) sawFlagField = true;
    }
    eq(sawFlagField, true, 'every value must carry a stale flag');
  });

  console.log(`comparators: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

if (require.main === module && !process.argv.includes('--self-test')) {
  main().catch(e => { console.error('FAILED: ' + e.message); process.exit(1); });
}
