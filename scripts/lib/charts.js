'use strict';
/**
 * charts.js - inline SVG figures, generated at build time.
 *
 * WHY SVG GENERATED AT BUILD TIME
 * ----------------------------------------------------------------------------
 * Same reason the rest of this repo has no dependencies: a chart library is a thing that rots. These
 * are plain SVG strings baked into the page, so every figure still renders in 2031 with no runtime,
 * no CDN and no build toolchain. The optional hover layer is ~20 lines of vanilla JS; with JS off,
 * every figure is still fully readable because every series is DIRECTLY LABELLED.
 *
 * COLOR
 * ----------------------------------------------------------------------------
 * Slots come from the validated reference palette and were checked with the validator against THIS
 * page's actual surfaces (#ffffff light, #14161a dark), not eyeballed:
 *   light  #2a78d6 #eb6834 #1baf7a   dark  #3987e5 #d95926 #199e70
 * All hard gates pass in both modes. The one WARN - aqua at 2.82:1 on white - is covered by the
 * relief rule: every series carries a visible direct label, and every figure is paired with its
 * source table in the surrounding text.
 *
 * RULES OBEYED (see anti-patterns.md)
 * ----------------------------------------------------------------------------
 * - Never a dual y-axis. Where two measures of different scale must be compared, they become SMALL
 *   MULTIPLES sharing an x-axis - which is exactly the financing figure, whose whole point is that
 *   the ratio and the dollars move in opposite directions.
 * - Categorical hues in fixed order, never cycled.
 * - Colour follows the entity, not its rank.
 * - Recessive grid and axes; thin marks; text in ink tokens, never the series colour.
 * - Every figure carries its source. Raj's instruction, 2026-08-25: cited and sourced if external.
 */

const esc = s => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const N = n => (Math.round(n * 100) / 100);

/** true while render() draws the phone version: 340 units wide, shown at about its real size */
let phone = false;
const PW = 340;
const textW = (str, px) => String(str).length * px * 0.56;     // close enough to reserve room for a label

/** figure wrapper: title, the svg, an optional note, and a mandatory source line */
function figure(opts) {
  const { id, title, desc, svg, source, note } = opts;
  // Every chart is drawn twice, 720 units wide and 340 units wide, and the stylesheet shows one of them.
  // Shrinking the wide drawing onto a phone gives 5px text; scrolling it sideways (the rule until
  // 2026-12-31) hides half the chart. render() puts the two drawings side by side.
  const body = svg.includes('<svg') ? `<div class="fig-wide">${svg}</div><!--fig-->` : svg;
  return `<figure class="fig" id="fig-${esc(id)}">
  <figcaption class="fig-title">${esc(title)}</figcaption>
  ${body}
  ${note ? `<p class="fig-note">${note}</p>` : ''}
  <p class="fig-src">Source: ${source}</p>
</figure>`;
}

function legend(items) {
  return `<div class="fig-legend">` + items.map(it =>
    `<span class="lg"><span class="sw" style="background:var(--series-${it.slot})"></span>${esc(it.label)}</span>`
  ).join('') + `</div>`;
}

/* ------------------------------------------------------------------ line / slope */

/**
 * Multi-series line chart on a numeric x axis. Points are direct-labelled at the ends, which is what
 * makes the figure readable with JS off and satisfies the relief rule for the low-contrast slot.
 */
function lineChart(o) {
  const W = phone ? PW : 720, H = phone ? 250 : o.height || 300;
  const M = phone ? { t: 20, r: 22, b: 30, l: 38 } : { t: 18, r: 116, b: 40, l: 48 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const [x0, x1] = o.xDomain, [y0, y1] = o.yDomain;
  const sx = v => M.l + ((v - x0) / (x1 - x0)) * iw;
  const sy = v => M.t + ih - ((v - y0) / (y1 - y0)) * ih;

  const yTicks = o.yTicks || 5;
  let grid = '';
  for (let i = 0; i <= yTicks; i++) {
    const v = y0 + (i / yTicks) * (y1 - y0), y = sy(v);
    grid += `<line class="grid" x1="${M.l}" y1="${N(y)}" x2="${M.l + iw}" y2="${N(y)}"/>`;
    grid += `<text class="tick" x="${M.l - 8}" y="${N(y + 4)}" text-anchor="end">${esc(o.yFmt ? o.yFmt(v) : N(v))}</text>`;
  }
  let xg = '';
  for (const t of (o.xTicks || [])) {
    xg += `<text class="tick" x="${N(sx(t))}" y="${M.t + ih + 22}" text-anchor="middle">${esc(String(t))}</text>`;
  }

  let marks = '';
  o.series.forEach(s => {
    const pts = s.points.map(p => `${N(sx(p[0]))},${N(sy(p[1]))}`).join(' ');
    marks += `<polyline class="ln" points="${pts}" style="stroke:var(--series-${s.slot})"/>`;
    s.points.forEach((p, pi) => {
      marks += `<circle class="pt" cx="${N(sx(p[0]))}" cy="${N(sy(p[1]))}" r="5" style="fill:var(--series-${s.slot})"` +
        ` data-tip="${esc(s.label + ' - ' + (o.tipFmt ? o.tipFmt(p) : p[0] + ': ' + p[1]))}"><title>${esc(s.label + ', ' + p[0] + ': ' + p[1])}</title></circle>`;
      if (o.labelPoints !== false && !(phone && pi === s.points.length - 1)) {
        marks += `<text class="ptlab" x="${N(sx(p[0]))}" y="${N(sy(p[1]) - 12)}" text-anchor="middle">${esc(o.ptFmt ? o.ptFmt(p[1]) : String(p[1]))}</text>`;
      }
    });
    // direct label at the series end - identity is never colour-alone
    const last = s.points[s.points.length - 1];
    const lastText = s.label + (o.labelPoints !== false ? ' ' + (o.ptFmt ? o.ptFmt(last[1]) : last[1]) : '');
    marks += phone   // no room beside the last point: name and value go under it, clear of a falling line
      ? `<text class="slab" x="${N(Math.min(sx(last[0]), W - textW(lastText, 13) / 2))}" y="${N(sy(last[1]) + 20)}" text-anchor="middle">${esc(lastText)}</text>`
      : `<text class="slab" x="${N(sx(last[0]) + 12)}" y="${N(sy(last[1]) + 4)}">${esc(s.label)}</text>`;
  });

  const svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || o.title || '')}</title>
  ${grid}${xg}
  <line class="axis" x1="${M.l}" y1="${M.t + ih}" x2="${M.l + iw}" y2="${M.t + ih}"/>
  ${marks}
</svg>`;
  return svg;
}

/* ------------------------------------------------------------------ horizontal bars */

function barChartH(o) {
  const rows = o.rows;
  const valText = r => r.valueText || (o.fmt ? o.fmt(r.value) : String(r.value));
  const longest = Math.max(...rows.map(r => textW(r.label, 12.5)));
  const above = phone && longest > 100;          // long names sit on their own line above the bar
  const rowH = phone ? (above ? 46 : 27) : o.rowH || 34, padT = phone ? 2 : 8, padB = phone ? 4 : 26;
  const W = phone ? PW : 720, labelW = phone ? (above ? 1 : Math.ceil(longest) + 10) : o.labelW || 210;
  const valW = phone ? Math.ceil(Math.max(...rows.map(r => textW(valText(r), 12)))) : 74;
  const H = padT + rows.length * rowH + padB;
  const iw = W - labelW - valW - 16;
  const max = o.max || Math.max(...rows.map(r => r.value));

  let bars = '';
  rows.forEach((r, i) => {
    const y = padT + i * rowH;
    const w = Math.max(2, (r.value / max) * iw);
    const slot = r.slot || 1;
    const top = above ? y + 22 : y + (phone ? 5 : 6), barH = phone ? 16 : rowH - 14, mid = top + barH / 2 + 4;
    bars += above ? `<text class="blab" x="0" y="${y + 16}">${esc(r.label)}</text>`
      : `<text class="blab" x="${labelW - 10}" y="${mid}" text-anchor="end">${esc(r.label)}</text>`;
    // 4px rounded data-end, anchored to the baseline at x=labelW
    const vtext = valText(r);
    bars += `<rect class="bar" x="${labelW}" y="${top}" width="${N(w)}" height="${barH}" rx="4"` +
      ` style="fill:var(--series-${slot})" data-tip="${esc(r.label + ': ' + vtext)}">` +
      `<title>${esc(r.label + ': ' + vtext)}</title></rect>`;
    bars += `<text class="bval" x="${N(labelW + w + 8)}" y="${mid}">${esc(vtext)}</text>`;
  });

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || o.title || '')}</title>
  ${above ? '' : `<line class="axis" x1="${labelW}" y1="${padT}" x2="${labelW}" y2="${padT + rows.length * rowH}"/>`}
  ${bars}
</svg>`;
}

/* ------------------------------------------------------------------ small multiples */

/**
 * Small multiples sharing an x axis. This is the correct answer to "two measures of different
 * scale", and NEVER a second y-axis. Each panel keeps its own y scale, which is legitimate precisely
 * because they are separate panels rather than overlaid lines.
 */
function smallMultiples(o) {
  const panels = o.panels;
  // side by side on a wide screen, one under the other on a phone
  const pw = phone ? PW : 232, gap = 12, ph = phone ? 160 : o.height || 190;
  const W = phone ? PW : panels.length * pw + (panels.length - 1) * gap, H = phone ? panels.length * ph : ph;
  const M = { t: 30, r: phone ? 18 : 10, b: 34, l: 44 };
  const iw = pw - M.l - M.r, ih = ph - M.t - M.b;

  let out = '';
  panels.forEach((p, pi) => {
    const ox = phone ? 0 : pi * (pw + gap), oy = phone ? pi * ph : 0;
    const ys = p.values.map(v => v[1]);
    const y0 = p.yMin !== undefined ? p.yMin : 0;
    const y1 = p.yMax !== undefined ? p.yMax : Math.max(...ys) * 1.25;
    const xs = p.values.map(v => v[0]);
    const xmin = Math.min(...xs), xmax = Math.max(...xs);
    const lead = phone ? 24 : 0;       // keeps the first value clear of the axis numbers
    const sx = v => ox + M.l + lead + ((v - xmin) / (xmax - xmin || 1)) * (iw - lead);
    const sy = v => oy + M.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

    out += `<text class="pnl" x="${ox + M.l}" y="${oy + 16}">${esc(p.title)}</text>`;
    for (let i = 0; i <= 2; i++) {
      const v = y0 + (i / 2) * (y1 - y0), y = sy(v);
      out += `<line class="grid" x1="${ox + M.l}" y1="${N(y)}" x2="${ox + M.l + iw}" y2="${N(y)}"/>`;
      out += `<text class="tick" x="${ox + M.l - 6}" y="${N(y + 4)}" text-anchor="end">${esc(p.fmt ? p.fmt(v) : N(v))}</text>`;
    }
    const pts = p.values.map(v => `${N(sx(v[0]))},${N(sy(v[1]))}`).join(' ');
    out += `<polyline class="ln" points="${pts}" style="stroke:var(--series-${o.slot || 1})"/>`;
    p.values.forEach(v => {
      out += `<circle class="pt" cx="${N(sx(v[0]))}" cy="${N(sy(v[1]))}" r="4.5" style="fill:var(--series-${o.slot || 1})"` +
        ` data-tip="${esc(p.title + ' ' + v[0] + ': ' + (p.fmt ? p.fmt(v[1]) : v[1]))}"><title>${esc(p.title + ' ' + v[0] + ': ' + v[1])}</title></circle>`;
      out += `<text class="ptlab" x="${N(sx(v[0]))}" y="${N(sy(v[1]) - 10)}" text-anchor="middle">${esc(p.fmt ? p.fmt(v[1]) : String(v[1]))}</text>`;
      out += `<text class="tick" x="${N(sx(v[0]))}" y="${oy + M.t + ih + 20}" text-anchor="middle">${esc(String(v[0]))}</text>`;
    });
    out += `<line class="axis" x1="${ox + M.l}" y1="${oy + M.t + ih}" x2="${ox + M.l + iw}" y2="${oy + M.t + ih}"/>`;
  });

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || '')}</title>${out}</svg>`;
}

/* ------------------------------------------------------------------ slope */

function slopeChart(o) {
  const W = phone ? PW : 720, H = phone ? 240 : o.height || 300;
  const M = phone ? { t: 34, r: 54, b: 12, l: 128 } : { t: 34, r: 150, b: 30, l: 150 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const all = o.series.flatMap(s => [s.from, s.to]);
  const y0 = 0, y1 = Math.max(...all) * 1.15;
  const sy = v => M.t + ih - ((v - y0) / (y1 - y0)) * ih;

  let out = `<text class="pnl" x="${M.l}" y="18" text-anchor="middle">${esc(o.fromLabel)}</text>`;
  out += `<text class="pnl" x="${M.l + iw}" y="18" text-anchor="middle">${esc(o.toLabel)}</text>`;
  out += `<line class="axis" x1="${M.l}" y1="${M.t}" x2="${M.l}" y2="${M.t + ih}"/>`;
  out += `<line class="axis" x1="${M.l + iw}" y1="${M.t}" x2="${M.l + iw}" y2="${M.t + ih}"/>`;

  o.series.forEach(s => {
    const ya = sy(s.from), yb = sy(s.to);
    out += `<line class="ln" x1="${M.l}" y1="${N(ya)}" x2="${M.l + iw}" y2="${N(yb)}" style="stroke:var(--series-${s.slot})"/>`;
    out += `<circle class="pt" cx="${M.l}" cy="${N(ya)}" r="5" style="fill:var(--series-${s.slot})" data-tip="${esc(s.label + ' ' + o.fromLabel + ': ' + s.from + '%')}"><title>${esc(s.label + ' ' + o.fromLabel + ': ' + s.from)}</title></circle>`;
    out += `<circle class="pt" cx="${M.l + iw}" cy="${N(yb)}" r="5" style="fill:var(--series-${s.slot})" data-tip="${esc(s.label + ' ' + o.toLabel + ': ' + s.to + '%')}"><title>${esc(s.label + ' ' + o.toLabel + ': ' + s.to)}</title></circle>`;
    out += `<text class="slab" x="${M.l - 12}" y="${N(ya + 4)}" text-anchor="end">${esc(s.label)} ${esc(String(s.from))}%</text>`;
    out += `<text class="slab" x="${M.l + iw + 12}" y="${N(yb + 4)}">${esc(String(s.to))}%</text>`;
  });

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || '')}</title>${out}</svg>`;
}

/* ------------------------------------------------------------------ tier diagram */

/** The same tiers on a phone: name and number on one line, the detail in small text under them. */
function tierList(o) {
  const rowH = 52;
  let out = '';
  o.tiers.forEach((t, i) => {
    const y = i * rowH, inset = i * 5;
    const [, name, rest] = /^(.*?)(?: - (.*)| \((.*)\))?$/.exec(t.label).map((x, n, m) => n === 2 ? m[2] || m[3] : x);
    out += `<rect class="tier" x="${inset + 1}" y="${y + 2}" width="${PW - 2 - inset * 2}" height="${rowH - 7}" rx="5"/>`;
    out += `<text class="tierlab" x="${inset + 12}" y="${y + 20}">${esc(name)}</text>`;
    out += `<text class="tiercount" x="${PW - inset - 12}" y="${y + 20}" text-anchor="end">${esc(t.count)}</text>`;
    const small = [rest, t.note].filter(Boolean).join('; ');
    if (small) out += `<text class="tiernote" x="${inset + 12}" y="${y + 37}">${esc(small)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${PW} ${o.tiers.length * rowH}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || '')}</title>${out}</svg>`;
}

/** Not a chart. The facility network's job here is STRUCTURE, not magnitude - 344 health posts
 *  against 1 national hospital on a linear bar would say nothing except "344 is bigger". */
function tierDiagram(o) {
  if (phone) return tierList(o);
  const W = 720, rowH = 46, padT = 6;
  const H = padT + o.tiers.length * rowH + 10;
  let out = '';
  o.tiers.forEach((t, i) => {
    const y = padT + i * rowH;
    const inset = i * 34;
    const w = W - 200 - inset * 2;
    out += `<rect class="tier" x="${inset}" y="${y + 4}" width="${w}" height="${rowH - 12}" rx="5"/>`;
    out += `<text class="tierlab" x="${inset + 14}" y="${y + rowH / 2 + 3}">${esc(t.label)}</text>`;
    out += `<text class="tiercount" x="${W - 186}" y="${y + rowH / 2 + 3}">${esc(t.count)}</text>`;
    if (t.note) out += `<text class="tiernote" x="${W - 120}" y="${y + rowH / 2 + 3}">${esc(t.note)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || '')}</title>${out}</svg>`;
}

/* ------------------------------------------------------------------ timeline */

function timeline(o) {
  const step = phone ? 62 : 46;
  const W = phone ? PW : 720, H = 40 + o.items.length * step + 34;
  const x0 = phone ? 14 : 150, x1 = phone ? W - 14 : W - 150;
  const [a, b] = o.domain;
  const sx = v => x0 + ((v - a) / (b - a)) * (x1 - x0);
  let out = '';
  for (let yr = Math.ceil(a); yr <= b; yr++) {
    if ((yr - Math.ceil(a)) % o.tickEvery !== 0) continue;
    out += `<line class="grid" x1="${N(sx(yr))}" y1="26" x2="${N(sx(yr))}" y2="${H - 30}"/>`;
    out += `<text class="tick" x="${N(sx(yr))}" y="${H - 12}" text-anchor="middle">${yr}</text>`;
  }
  if (o.now !== undefined) {
    out += `<line class="nowline" x1="${N(sx(o.now))}" y1="20" x2="${N(sx(o.now))}" y2="${H - 30}"/>`;
    out += `<text class="nowlab" x="${N(sx(o.now))}" y="14" text-anchor="middle">today</text>`;
  }
  o.items.forEach((it, i) => {
    const y = phone ? 74 + i * step : 40 + i * step;
    out += phone ? `<text class="blab" x="${x0}" y="${y - 34}">${esc(it.label)}</text>`
      : `<text class="blab" x="${x0 - 14}" y="${y + 4}" text-anchor="end">${esc(it.label)}</text>`;
    const xs = sx(it.start), xe = sx(it.end);
    out += `<rect class="tlbar" x="${N(xs)}" y="${y - 11}" width="${N(Math.max(3, xe - xs))}" height="16" rx="4"` +
      ` style="fill:var(--series-${it.slot || 1})" data-tip="${esc(it.tip || '')}"><title>${esc(it.tip || it.label)}</title></rect>`;
    if (it.after) out += `<text class="tlafter" x="${phone ? x0 : N(xe + 8)}" y="${phone ? y - 18 : y + 3}">${esc(it.after)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t-${esc(o.id)}">
  <title id="t-${esc(o.id)}">${esc(o.aria || '')}</title>${out}</svg>`;
}



/* ------------------------------------------------------------------ ASEAN comparators */

/**
 * ASEAN comparison bars, fed from data/comparators.json (written by scripts/pull-comparators.js).
 *
 * WHY FED FROM A CACHE AND NOT TYPED IN: a comparator recalled by a model is the documented failure
 * mode of this project (the 11.4%-of-GDP case, section 5). Every figure here traces to a World Bank
 * API call whose endpoint and pull date are recorded in the cache and rendered in the source line.
 *
 * EACH COUNTRY'S LATEST YEAR DIFFERS - the World Bank does not align them. Hiding that would make
 * the chart read as a like-for-like comparison it is not, so every bar carries its own year, and a
 * value more than 5 years behind the newest in its row is marked with an asterisk that the source
 * line explains. Do not "clean up" the years off the bars.
 */
const fsC = require('fs');
const pathC = require('path');
let _comp = null;
function comparators() {
  if (_comp) return _comp;
  const p = pathC.join(__dirname, '..', '..', 'data', 'comparators.json');
  if (!fsC.existsSync(p)) {
    throw new Error('data/comparators.json is missing - run: node scripts/pull-comparators.js');
  }
  _comp = JSON.parse(fsC.readFileSync(p, 'utf8'));
  return _comp;
}

function comparatorBar(indKey, opts) {
  const o = opts || {};
  const c = comparators();
  const ind = c.indicators.find(i => i.key === indKey);
  if (!ind) throw new Error('comparator indicator not cached: ' + indKey);
  const rows = Object.entries(ind.values)
    .map(([iso, v]) => Object.assign({ iso, name: c.countries[iso] }, v))
    .sort((a, b) => b.value - a.value)
    .map(r => ({
      label: r.name,
      value: r.value,
      // Timor-Leste keeps one colour across every comparison - colour follows the entity
      slot: r.iso === 'TLS' ? 2 : 1,
      valueText: r.value.toFixed(o.dp !== undefined ? o.dp : 1) + '  (' + r.year + (r.stale ? '*' : '') + ')',
    }));
  const svg = (o.panelTitle ? '<p class="fig-panel">' + esc(o.panelTitle) + '</p>' : '') +
    barChartH({ id: o.id || ('cmp-' + indKey), rows, labelW: 150, rowH: 30,
      aria: o.aria || (ind.label + ' across the eleven ASEAN countries, Timor-Leste highlighted.') });
  return { svg, ind, pulled: c.pulled };
}

/** The financing comparators come from WHO, not the World Bank: see INDICATORS in pull-comparators.js. */
function whoComparatorSource(keys) {
  const c = comparators();
  const inds = keys.map(k => c.indicators.find(i => i.key === k));
  if (inds.some(i => !i || !i.gho)) throw new Error('financing comparators are not from WHO GHO - run: node scripts/pull-comparators.js');
  return 'WHO Global Health Expenditure Database, queried ' + esc(c.pulled) + ' (' +
    inds.map(i => '<a href="' + esc(i.endpoint) + '">' + esc(i.gho) + '</a>, WHO update of ' + esc(i.sourceUpdated)).join('; ') +
    '). Each bar carries the year of that country&rsquo;s latest available value.';
}

function comparatorSource(parts) {
  const c = comparators();
  return 'World Bank World Development Indicators, queried ' + esc(c.pulled) + ' (' + parts + '). ' +
    'Each bar carries the year of that country&rsquo;s latest available value - the World Bank does ' +
    'not align them. * = more than 5 years older than the newest value in the row.';
}

/* ------------------------------------------------------------------ images */

/**
 * Third-party images.
 *
 * COMMITTED TO THE REPO, NEVER HOTLINKED. Three reasons, in order of importance: hotlinking
 * Wikimedia at scale is against their guidance; an external image breaks the page's
 * self-contained property, which is what lets it still render years from now; and a remote
 * image can be changed or deleted underneath us without the caption ceasing to claim it.
 *
 * ⚠️ EVERY image here is under a share-alike licence, so the attribution block is not optional
 * decoration - it is the licence condition. Author, licence name and a link to the licence text
 * must all render. Do not "tidy" the credit line away.
 */
function imageFigure(o) {
  return figure({
    id: o.id,
    title: o.title,
    svg: `<img src="${esc(o.src)}" alt="${esc(o.alt)}" loading="lazy" decoding="async">`,
    note: o.note,
    source: `${esc(o.author)}, via <a href="${esc(o.pageUrl)}">Wikimedia Commons</a> &mdash; ` +
            `licensed <a href="${esc(o.licenceUrl)}">${esc(o.licence)}</a>. ` +
            `Retrieved ${esc(o.retrieved)}.${o.sourceExtra ? ' ' + o.sourceExtra : ''}`,
  });
}

/* ------------------------------------------------------------------ the registry */

/** Percent of live births delivered in a health facility, TLDHS 2025-26 Table 9.7 (highest first). */
const FACILITY_BIRTHS = [
  ['Dili', 94.1], ['Aileu', 89.7], ['Atauro', 86.3], ['Covalima', 82.4], ['Lautem', 76.6], ['Baucau', 73.7],
  ['Timor-Leste', 71.6], ['Liquica', 71.6], ['Manatuto', 69.2], ['Ainaro', 65.7], ['Viqueque', 65.3],
  ['Manufahi', 65.1], ['Bobonaro', 52.1], ['Oecusse', 48.9], ['Ermera', 44.9],
];

const CHARTS = {

  'asean-workforce': () => {
    const phys = comparatorBar('physicians', { id: 'cmp-phys', dp: 2, panelTitle: 'Physicians per 1,000 people' });
    const nurs = comparatorBar('nurses', { id: 'cmp-nurs', dp: 2, panelTitle: 'Nurses and midwives per 1,000 people' });
    return figure({
      id: 'asean-workforce',
      title: 'Health workforce density: Timor-Leste against the other ten ASEAN members',
      svg: phys.svg + nurs.svg,
      note: 'Timor-Leste ranks <b>7th of 11 on both measures</b>, ahead of Thailand and Indonesia on doctors. ' +
        'National averages hide how unevenly staff are spread.',
      source: comparatorSource('indicators SH.MED.PHYS.ZS, SH.MED.NUMW.P3'),
    });
  },

  'asean-oop': () => {
    const oop = comparatorBar('oop', { id: 'cmp-oop', dp: 1, panelTitle: 'Out-of-pocket share of health spending (%)' });
    const che = comparatorBar('cheCapita', { id: 'cmp-che', dp: 0, panelTitle: 'Health spending per person (US$)' });
    return figure({
      id: 'asean-oop',
      title: 'Financial protection and spending: Timor-Leste against ASEAN',
      svg: oop.svg + che.svg,
      note: 'Households pay the third-lowest share in ASEAN, after Brunei and Thailand. Only Myanmar and Laos ' +
        'spend less per person.',
      source: whoComparatorSource(['oop', 'cheCapita']),
    });
  },

  'asean-outcomes': () => {
    const u5 = comparatorBar('u5mr', { id: 'cmp-u5', dp: 1, panelTitle: 'Under-5 mortality per 1,000 live births' });
    const mmr = comparatorBar('mmr', { id: 'cmp-mmr', dp: 0, panelTitle: 'Maternal mortality per 100,000 live births' });
    return figure({
      id: 'asean-outcomes',
      title: 'Child and maternal deaths: Timor-Leste against ASEAN',
      svg: u5.svg + mmr.svg,
      note: 'The highest in ASEAN on both. Laos and Myanmar spend less per person on health and have lower ' +
        'rates, so low spending does not explain all of the gap.',
      source: comparatorSource('indicators SH.DYN.MORT, SH.STA.MMRT'),
    });
  },

  'map-municipalities': () => imageFigure({
    id: 'map-municipalities',
    title: 'The 14 municipality-level units of Timor-Leste',
    src: 'img/tl-municipalities.png',
    alt: 'Political map of Timor-Leste showing its fourteen municipality-level units, each in a different colour: Oecusse as a separate enclave to the west, Atauro as an island to the north, and Dili, Liquica, Ermera, Bobonaro, Cova Lima, Ainaro, Aileu, Manufahi, Manatuto, Baucau, Viqueque and Lautem on the main territory.',
    author: 'J. Patrick Fischer, adapted by Smjg',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:Municipalities_of_Timor-Leste.png',
    licence: 'CC BY-SA 3.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    retrieved: '2026-08-25',
    note: '<b>Atauro</b> became a municipality on 1 January 2022, so older maps show it as part of Dili. <b>Oecusse (RAEOA)</b> is an enclave inside Indonesian West Timor.',
  }),

  /** THE headline finding: two authoritative sources moving in opposite directions. */
  'sba-contradiction': () => figure({
    id: 'sba-contradiction',
    title: 'Births with a skilled attendant: survey and routine reports disagree',
    svg: legend([{ slot: 1, label: 'DHS (household survey)' }, { slot: 2, label: 'HMIS (routine reporting)' }]) +
      lineChart({
        id: 'sba', aria: 'Line chart. The household survey series rises from 60 percent in 2016 to 78 percent in 2025-26. The routine reporting series falls from 92 percent in 2020 to 56.7 percent in 2024.',
        xDomain: [2015.5, 2026.5], yDomain: [40, 100], yTicks: 3,
        xTicks: [2016, 2018, 2020, 2022, 2024, 2026],
        yFmt: v => N(v) + '%', ptFmt: v => v + '%',
        series: [
          { slot: 1, label: 'DHS', points: [[2016, 60], [2025.5, 78]] },
          { slot: 2, label: 'HMIS', points: [[2020, 92], [2024, 56.7]] },
        ],
      }),
    note: 'The household survey rises while routine reports fall. This page uses the survey.',
    source: '<a href="https://iris.who.int/handle/10665/385106">WHO Country Cooperation Strategy 2026-2030</a>, section 2.4.1; <a href="https://dhsprogram.com/pubs/pdf/FR405/FR405.pdf">TLDHS 2025-26 final report</a>.',
  }),

  /** The denominator problem, as small multiples - never a dual axis. */
  'financing-denominator': () => figure({
    id: 'financing-denominator',
    title: 'Why "health spending as a share of GDP" misleads for Timor-Leste',
    svg: smallMultiples({
      id: 'fin', slot: 1,
      aria: 'Three panels sharing 2022 to 2024. Health spending as a share of GDP rises from 2.88 to 6.35 percent. Spending per person rises from 67 to 85 US dollars. Total health spending rises from about 92 to 118 million US dollars. The ratio more than doubles while spending rises by about a quarter.',
      panels: [
        { title: 'CHE as % of GDP', values: [[2022, 2.88], [2023, 5.28], [2024, 6.35]], yMin: 0, yMax: 10, fmt: v => N(v) + '%' },
        { title: 'CHE per capita (US$)', values: [[2022, 67], [2023, 79], [2024, 85]], yMin: 0, yMax: 110, fmt: v => '$' + Math.round(v) },
        { title: 'Total health spend (US$m)', values: [[2022, 92], [2023, 110], [2024, 118]], yMin: 0, yMax: 150, fmt: v => Math.round(v) },
      ],
    }),
    note: 'The ratio more than doubled while spending per person rose by about a quarter, because <b>GDP fell about 42% in two years</b>.',
    source: '<a href="https://ghoapi.azureedge.net/api/GHED_CHEGDP_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27">WHO Global Health Expenditure Database</a>, revised (data dated 2026-12-15), queried 2026-12-29. Totals are per-person spending multiplied by <a href="https://api.worldbank.org/v2/country/TLS/indicator/SP.POP.TOTL?format=json">World Bank population</a>.',
  }),

  'financing-shares': () => figure({
    id: 'financing-shares',
    title: 'Government pays for more than four-fifths of health care; households pay about 15%',
    svg: legend([{ slot: 1, label: 'Government share of health spending' }, { slot: 2, label: 'Out-of-pocket share' }]) +
      lineChart({
        id: 'shares', height: 260,
        aria: 'The government share of health spending is 80.9 percent in 2022, 83.6 in 2023 and 82.9 in 2024. The out-of-pocket share is 17.4, 15.6 and 15.4 percent.',
        xDomain: [2021.8, 2024.2], yDomain: [0, 100], yTicks: 4, xTicks: [2022, 2023, 2024],
        yFmt: v => N(v) + '%', ptFmt: v => v + '%',
        series: [
          { slot: 1, label: 'Government', points: [[2022, 80.9], [2023, 83.6], [2024, 82.9]] },
          { slot: 2, label: 'Out-of-pocket', points: [[2022, 17.4], [2023, 15.6], [2024, 15.4]] },
        ],
      }),
    note: 'WHO attributes the small remainder to external funding, a figure that looks too low.',
    source: 'WHO Global Health Expenditure Database, revised (data dated 2026-12-15), queried 2026-12-29: <a href="https://ghoapi.azureedge.net/api/GHED_GGHE-DCHE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27">government share</a>, <a href="https://ghoapi.azureedge.net/api/GHED_OOPSCHE_SHA2011?$filter=SpatialDim%20eq%20%27TLS%27">out-of-pocket share</a>.',
  }),

  'budget-2026': () => figure({
    id: 'budget-2026',
    title: 'The 2026 health budget: US$138.3 million, 6.04% of the state budget',
    svg: barChartH({
      id: 'budget', labelW: 260, fmt: v => 'US$' + N(v) + 'm',
      aria: 'Horizontal bars. Ministry of Health 76.8 million, national hospital 20.9, medicines agency 17.1, infrastructure fund 6.7, ambulance service 3.4 million.',
      rows: [
        { label: 'Ministry of Health', value: 76.8 },
        { label: 'HNGV (national hospital)', value: 20.9 },
        { label: 'INFPM (medicines)', value: 17.1 },
        { label: 'Infrastructure Fund', value: 6.7 },
        { label: 'SNAEM (ambulance)', value: 3.4 },
        { label: 'Overseas treatment (within the above)', value: 19.3, slot: 2 },
      ],
    }),
    note: 'The highlighted bar is not an institution. It is the <b>US$19.3 million for treatment overseas</b>, already counted inside the lines above it.',
    source: '<a href="https://www.laohamutuk.org/econ/OGE26/FinalBooks/Relatorio_ENG.pdf">General State Budget 2026, main report</a> (approved version), ¶2.35-2.37 - Ministry of Finance.',
  }),

  'facility-tiers': () => figure({
    id: 'facility-tiers',
    title: 'The public health service, from village to national hospital',
    svg: tierDiagram({
      id: 'tiers',
      aria: 'Five tiers: one national hospital, one regional hospital, four referral hospitals, about 71 community health centres, 344 health posts, plus community outreach.',
      tiers: [
        { label: 'National (tertiary) hospital - HNGV, Dili', count: '1' },
        { label: 'Regional hospital - Baucau', count: '1' },
        { label: 'Referral hospitals - Maliana, Maubisse, Suai, Oecusse', count: '4' },
        { label: 'Community health centres (SSK, levels I-III)', count: '~71', note: '9-10 are level III' },
        { label: 'Health posts (PS)', count: '344' },
        { label: 'SISCa community outreach', count: '~600', note: 'outposts' },
      ],
    }),
    note: '<b>Baucau is a <em>regional</em> hospital</b>; the other four are referral hospitals. <b>Municipal hospitals</b> are planned but do not exist yet.',
    source: '<a href="https://iris.who.int/handle/10665/385106">WHO Country Cooperation Strategy 2026-2030</a>, section 2.3; facility totals also in the <a href="https://iris.who.int/handle/10665/386866">WHO NCD and facility-readiness survey 2023</a>.',
  }),

  /** TLDHS 2025-26 final report, Table 9.7. Typed from the table; the self-test pins every value. */
  'facility-births': () => figure({
    id: 'facility-births',
    title: 'Births in a health facility, by municipality',
    svg: barChartH({
      id: 'facbirths', labelW: 150, rowH: 28, max: 100, fmt: v => Math.round(v) + '%',
      aria: 'Horizontal bars. Share of births in a health facility: Dili 94 percent, Aileu 90, Atauro 86, Covalima 82, Lautem 77, Baucau 74, Liquica 72, Manatuto 69, Ainaro 66, Viqueque 65, Manufahi 65, Bobonaro 52, Oecusse 49, Ermera 45. The national figure is 72.',
      rows: FACILITY_BIRTHS.map(([label, value]) => ({ label, value, slot: label === 'Timor-Leste' ? 2 : 1 })),
    }),
    note: 'Births in the two years before the survey. Municipal figures rest on small samples, especially for Atauro.',
    source: '<a href="https://dhsprogram.com/pubs/pdf/FR405/FR405.pdf">TLDHS 2025-26 final report</a>, Table 9.7.',
  }),

  /** WHO NCD and facility survey 2023, Table 3.12. */
  'facility-readiness': () => figure({
    id: 'facility-readiness',
    title: 'How ready facilities are to screen for chronic disease (score out of 100)',
    svg: barChartH({
      id: 'facready', labelW: 260, rowH: 30, max: 100, fmt: v => String(v),
      aria: 'Horizontal bars. Readiness score: national hospital 100, level-III health centres 80, regional and referral hospitals 57, level I and II health centres 56, health posts 42.',
      rows: [
        { label: 'National hospital (1)', value: 100 },
        { label: 'Regional and referral hospitals (5)', value: 57 },
        { label: 'Level-III health centres (7)', value: 80 },
        { label: 'Level I-II health centres (22)', value: 56 },
        { label: 'Health posts with a doctor (45)', value: 42 },
      ],
    }),
    note: 'The score combines trained staff and guidelines, equipment, and diagnostic tests. The number of facilities surveyed is in brackets.',
    source: '<a href="https://iris.who.int/handle/10665/386866">WHO survey of NCDs and facility readiness, 2023</a>, Table 3.12.',
  }),

  'nutrition-slope': () => figure({
    id: 'nutrition-slope',
    title: 'Child undernutrition in the 2013 and 2020 nutrition surveys',
    svg: slopeChart({
      id: 'nutr', fromLabel: '2013', toLabel: '2020', height: 280,
      aria: 'Slope chart. Stunting falls from 50.2 to 47.1 percent, underweight from 37.3 to 32.4, wasting from 11 to 8.6.',
      series: [
        { slot: 1, label: 'Stunting', from: 50.2, to: 47.1 },
        { slot: 2, label: 'Underweight', from: 37.3, to: 32.4 },
        { slot: 3, label: 'Wasting', from: 11, to: 8.6 },
      ],
    }),
    note: 'All three measures fell slowly between the two surveys.',
    source: '<a href="https://www.unicef.org/timorleste/media/4606/file/Digital_Eng_TL%20Food%20Nutrition%20Survey%202020_FINAL_20%204%202022.pdf">Timor-Leste Food and Nutrition Survey 2020</a>.',
  }),

  'medical-schools': () => figure({
    id: 'medical-schools',
    title: 'The three medical schools, and when each could first produce doctors',
    svg: timeline({
      id: 'medschools', domain: [2004, 2032], tickEvery: 4, now: 2026.65,
      items: [
        { slot: 1, label: "UNTL (public)", start: 2004, end: 2026.65, tip: 'Teaching since 2004. The only school with an established graduate output.', after: 'graduating since ~2010' },
        { slot: 2, label: 'Universidade Catolica Timorense', start: 2021, end: 2028, tip: 'Teaching since 2021. First 76 students finished the academic stage in October 2026 and go on to clinical training.', after: 'first doctors ~2027-28' },
        { slot: 3, label: 'Unpaz University', start: 2024, end: 2029.5, tip: 'Teaching since 2024. First cohort no earlier than about 2029.', after: 'first doctors ~2029' },
      ],
    }),
    note: 'Bars run from the start of teaching to the earliest likely first doctors.',
    source: '<a href="https://search.wdoms.org/">World Directory of Medical Schools</a> (WFME/FAIMER), country code 771, queried 2026-08-25. The UCT and UNPAZ end dates are this page\'s estimates and are <b>not</b> from the registry.',
  }),
};

function render(id) {
  const fn = CHARTS[id];
  if (!fn) throw new Error(`unknown chart id: ${id}`);
  const wide = fn();
  if (!wide.includes('<!--fig-->')) return wide;               // a picture, not a chart
  let small;
  phone = true;
  try { small = fn(); } finally { phone = false; }
  const body = /<div class="fig-wide">([\s\S]*)<\/div><!--fig-->/.exec(small)[1]
    .replace(/(id="|aria-labelledby=")t-/g, '$1tp-');          // both drawings are on the page: ids must differ
  return wide.replace('<!--fig-->', () => `<div class="fig-phone">${body}</div>`);
}

function ids() { return Object.keys(CHARTS); }

module.exports = { render, ids, figure, imageFigure, lineChart, barChartH, smallMultiples, slopeChart, tierDiagram, timeline, CHARTS };

/* ------------------------------------------------------------------ self-test */
if (require.main === module && process.argv.includes('--self-test')) {
  let pass = 0, fail = 0;
  const t = (n, f) => { try { f(); pass++; } catch (e) { fail++; console.error('FAIL: ' + n + '\n      ' + e.message); } };
  const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); };
  const has = (h, n, m) => { if (!h.includes(n)) throw new Error((m || '') + ' expected to contain ' + JSON.stringify(n)); };

  t('ASEAN: comparator charts render with Timor-Leste highlighted exactly once per panel', () => {
    for (const id of ['asean-workforce', 'asean-oop', 'asean-outcomes']) {
      const h = render(id);
      const highlights = (h.match(/--series-2/g) || []).length;
      eq(highlights, 4, id + ': expected exactly one highlighted bar in each of two panels, in both drawings');
      has(h, 'Timor-Leste');
    }
  });
  t('ASEAN: every bar carries its own year - the WB does not align country years', () => {
    const h = render('asean-workforce');
    const years = (h.match(/\(20[0-9][0-9]\*?\)/g) || []).length;
    if (years < 44) throw new Error('expected a year on all 22 bars (each appears in tip+label), saw ' + years);
  });
  t('ASEAN: a value more than 5y behind its row is starred, and the source explains the star', () => {
    const h = render('asean-workforce');   // Vietnam nurses 2016 vs newest 2023
    has(h, '(2016*)', 'the stale Vietnam nurses value must be starred');
    has(h, 'more than 5 years older', 'the source line must explain the star');
  });
  t('ASEAN: source line carries the pull date and the exact indicator codes', () => {
    const h = render('asean-workforce');
    has(h, 'World Bank World Development Indicators, queried 20');
    has(h, 'SH.MED.PHYS.ZS');
  });
  t('ASEAN: the financing comparators are WHO GHO figures, and say so with the date WHO updated them', () => {
    const h = render('asean-oop');
    has(h, 'WHO Global Health Expenditure Database, queried 20');
    has(h, 'GHED_OOPSCHE_SHA2011');
    has(h, 'WHO update of 20');
    if (h.includes('World Bank')) throw new Error('asean-oop must not credit the World Bank');
  });
  t('ASEAN: the rank claims written into the notes are what the cache says', () => {
    const at = (k) => comparators().indicators.find(i => i.key === k).values;
    const lower = (k) => Object.values(at(k)).filter(v => v.value < at(k).TLS.value).length;
    const lowerIsos = (k) => Object.entries(at(k)).filter(([, v]) => v.value < at(k).TLS.value).map(([i]) => i).sort().join();
    eq(lowerIsos('oop'), 'BRN,THA', 'out-of-pocket: third-lowest after Brunei and Thailand');
    eq(lowerIsos('cheCapita'), 'LAO,MMR', 'per person: only Laos and Myanmar spend less');
    eq(lowerIsos('lifeExp'), 'MMR', 'life expectancy: 10th of 11, above only Myanmar');
    eq(lower('tb'), 9, 'TB incidence: second only to the Philippines');
    eq(at('tb').PHL.value > at('tb').TLS.value, true, 'the Philippines is the one above on TB');
    eq(10 - lower('physicians') + 1, 7, 'physicians: 7th of 11');
    eq(10 - lower('nurses') + 1, 7, 'nurses: 7th of 11');
    eq(lower('u5mr'), 10, 'worst under-5 mortality');
    eq(lower('mmr'), 10, 'worst maternal mortality');
  });
  t('FACILITY BIRTHS: 14 units plus the country, highest first, and the extremes the text quotes', () => {
    eq(FACILITY_BIRTHS.length, 15);
    const v = FACILITY_BIRTHS.map(r => r[1]);
    eq(v.join(), [...v].sort((a, b) => b - a).join(), 'rows must be sorted');
    const at = Object.fromEntries(FACILITY_BIRTHS);
    eq(Object.keys(at).sort().map(k => k + ' ' + at[k]).join(),
      'Aileu 89.7,Ainaro 65.7,Atauro 86.3,Baucau 73.7,Bobonaro 52.1,Covalima 82.4,Dili 94.1,Ermera 44.9,Lautem 76.6,Liquica 71.6,Manatuto 69.2,Manufahi 65.1,Oecusse 48.9,Timor-Leste 71.6,Viqueque 65.3');
    eq((render('facility-births').match(/--series-2/g) || []).length, 2, 'only the national bar is highlighted, once in each drawing');
  });
  t('FACILITY READINESS: the scores are the ones in Table 3.12', () => {
    const h = render('facility-readiness');
    for (const x of ['National hospital (1): 100', '(5): 57', '(7): 80', '(22): 56', '(45): 42']) has(h, x);
  });
  t('every registered chart renders without throwing', () => {
    for (const id of ids()) { const s = render(id); if (!s || s.length < 200) throw new Error(id + ' produced nothing'); }
  });
  t('EVERY figure carries a source line - Raj 2026-08-25', () => {
    for (const id of ids()) has(render(id), '<p class="fig-src">Source:', id + ' is missing its source');
  });
  t('every figure has an accessible name - an SVG title, or img alt text', () => {
    for (const id of ids()) {
      const h = render(id);
      const ok = h.includes('role="img"') || /<img[^>]*\salt="[^"]+"/.test(h);
      if (!ok) throw new Error(id + ' has no accessible name');
    }
  });
  t('every svg scales via viewBox rather than a fixed width', () => {
    for (const id of ids()) {
      const h = render(id);
      if (!h.includes('<svg')) continue;          // image figures scale via CSS instead
      has(h, 'viewBox=', id);
      if (/<svg[^>]*\swidth="\d/.test(h)) throw new Error(id + ' has a hard-coded pixel width');
    }
  });
  t('PHONE: every chart has a second drawing 340 units wide, no id is used twice, and no text leaves it', () => {
    for (const id of ids()) {
      const h = render(id);
      if (!h.includes('<svg')) continue;
      const small = h.slice(h.indexOf('<div class="fig-phone">')), wide = h.slice(0, h.indexOf('<div class="fig-phone">'));
      eq((small.match(/<svg/g) || []).length, (wide.match(/<svg/g) || []).length, id);
      const seen = [...h.matchAll(/ id="([^"]*)"/g)].map(m => m[1]);
      eq(new Set(seen).size, seen.length, id + ': repeated id');
      for (const m of small.matchAll(/viewBox="0 0 (\S+) /g)) eq(m[1], '340', id);
      for (const m of small.matchAll(/<text class="(\w+)" x="([\d.-]+)" y="[\d.-]+"(?: text-anchor="(\w+)")?>([^<]*)</g)) {
        const w = textW(m[4].replace(/&[^;]+;/g, 'x'), /tick|tiernote|tlafter/.test(m[1]) ? 11 : 12), x = +m[2];
        const left = m[3] === 'end' ? x - w : m[3] === 'middle' ? x - w / 2 : x;
        if (left < -2 || left + w > 342) throw new Error(id + ': "' + m[4] + '" runs outside the phone drawing, ' + Math.round(left) + ' to ' + Math.round(left + w));
      }
    }
  });
  t('PHONE: the phone drawing holds exactly the same data as the wide one', () => {
    const data = h => [...h.matchAll(/data-tip="([^"]*)"|--series-(\d)/g)].map(m => m[0]).join('|');
    for (const id of ids()) {
      const h = render(id), at = h.indexOf('<div class="fig-phone">');
      if (at < 0) continue;
      eq(data(h.slice(at)), data(h.slice(0, at)), id);
      const tiers = x => [...x.matchAll(/class="tiercount"[^>]*>([^<]*)</g)].map(m => m[1]).join('|');
      eq(tiers(h.slice(at)), tiers(h.slice(0, at)), id);
    }
  });
  t('NO dual y-axis anywhere - the financing comparison uses small multiples', () => {
    const s = render('financing-denominator');
    has(s, 'class="pnl"', 'expected small-multiple panel titles');
    eq((s.match(/CHE as % of GDP|CHE per capita|Total health spend/g) || []).length >= 3, true, 'expected three separate panels');
  });
  t('multi-series figures carry a legend AND direct labels - identity is never colour-alone', () => {
    for (const id of ['sba-contradiction', 'financing-shares']) {
      const s = render(id);
      has(s, 'fig-legend', id + ' needs a legend');
      has(s, 'class="slab"', id + ' needs direct series labels');
    }
  });
  t('series colours come from the fixed palette slots, never inline hex', () => {
    for (const id of ids()) {
      const s = render(id);
      const inline = s.match(/(?:fill|stroke):\s*#[0-9a-f]{3,6}/gi);
      if (inline) throw new Error(id + ' hard-codes a colour: ' + inline[0]);
    }
  });
  t('slots used stay within the three validated categorical slots', () => {
    for (const id of ids()) {
      const s = render(id);
      const used = [...s.matchAll(/--series-(\d+)/g)].map(m => +m[1]);
      for (const u of used) if (u > 3) throw new Error(id + ' uses slot ' + u + ', beyond the 3 validated for all-pairs');
    }
  });
  t('IMAGE LICENCE: every image figure renders author, licence name and a licence LINK', () => {
    const h = render('map-municipalities');
    has(h, 'J. Patrick Fischer', 'author is a licence condition');
    has(h, 'CC BY-SA 3.0', 'licence name is a licence condition');
    has(h, 'creativecommons.org/licenses/by-sa/3.0/', 'licence link is a licence condition');
    has(h, 'commons.wikimedia.org', 'source page must be linked');
  });
  t('IMAGES are local, never hotlinked to a third-party host', () => {
    for (const id of ids()) {
      const h = render(id);
      const imgs = [...h.matchAll(/<img[^>]*src="([^"]*)"/g)].map(m => m[1]);
      for (const src of imgs) {
        if (/^https?:/i.test(src)) throw new Error(id + ' hotlinks an external image: ' + src);
      }
    }
  });
  t('IMAGES carry substantive alt text, not a filename', () => {
    const h = render('map-municipalities');
    const alt = (/<img[^>]*alt="([^"]*)"/.exec(h) || [])[1] || '';
    if (alt.length < 80) throw new Error('alt text too thin to be useful: ' + alt);
  });
  t('projected dates are labelled as this document arithmetic, not as source data', () => {
    has(render('medical-schools'), 'not</b> from the registry');
  });
  t('text content is escaped so a label cannot inject markup', () => {
    const s = barChartH({ id: 'x', rows: [{ label: '<script>alert(1)</script>', value: 1 }] });
    if (s.includes('<script>')) throw new Error('label was not escaped');
    has(s, '&lt;script&gt;');
  });
  t('unknown chart id throws rather than rendering an empty figure', () => {
    let threw = false;
    try { render('nope'); } catch (e) { threw = true; }
    eq(threw, true);
  });

  console.log(`charts: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
