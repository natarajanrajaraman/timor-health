'use strict';
/**
 * md.js - a small, dependency-free Markdown subset renderer.
 *
 * WHY NOT A LIBRARY
 * ----------------------------------------------------------------------------
 * This document is meant to still build and still be citable years from now, maintained by whoever
 * inherits it, on a machine nobody has configured. Every npm dependency is a thing that can rot,
 * change its API, or pull a supply chain behind it. The subset below is all this document uses, and
 * it is ~200 lines that anyone can read.
 *
 * SUPPORTED: headings, paragraphs, bold/italic/code, links, images, unordered + ordered lists,
 * tables, blockquotes, horizontal rules, fenced code, collapsible notes, footnotes.
 * NOT SUPPORTED (deliberately): raw HTML passthrough, nested lists beyond one level, reference
 * links. If a content file needs one of these, extend this file rather than reaching for a
 * dependency - and add a case to the self-test.
 *
 * COLLAPSIBLE NOTES
 *   :::note Title text
 *   any of the Markdown above, including headings, tables, footnote references and {{placeholders}}
 *   :::
 * Both markers start in column 0. An empty title becomes "More detail". Notes do not nest and do not
 * go inside a blockquote. Headings inside one are rendered but not returned in `headings`, so they
 * never reach a table of contents.
 *
 * FOOTNOTES
 *   Running text[^id], a list item, a table cell or a note may carry a reference.
 *   [^id]: the note's text, starting in column 0, which may
 *     continue on indented lines.
 * Numbered by order of first use, per render() call (that is, per section). The notes come out as one
 * collapsed list at the end. opts.footnotePrefix keeps the anchors unique across a page.
 *
 * Every malformed form of the two THROWS: an unterminated or nested note, a reference with no
 * definition, a definition nobody references, a duplicate id. The alternative is raw ":::" or "[^x]"
 * on the published page. Inside code, both are left alone.
 *
 * plain() gives the same document as ordinary Markdown with neither syntax in it, for llms-full.txt.
 *
 * SECURITY: all text is HTML-escaped before any inline formatting is applied, and link hrefs are
 * scheme-checked. Content is authored by an AI agent from scraped sources, so treating it as
 * untrusted is not paranoia - a javascript: URL landing in a citation would be a real defect.
 */

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http, https and mailto may appear in a rendered href. Everything else becomes inert text. */
function safeHref(url) {
  const u = String(url).trim();
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (/^#/.test(u)) return u;
  if (/^\//.test(u)) return u;
  return null;
}

const FN_ID = '[A-Za-z0-9_-]+';

/**
 * `fn` is the footnote state of the render() in progress. Without it (inline() called on its own)
 * a footnote reference is ordinary text.
 */
function inline(src, fn) {
  let s = escapeHtml(String(src).replace(/\u0000/g, ''));

  // code spans first - their content must not be further formatted
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (m, c) => {
    codes.push(c);
    return '\u0000CODE' + (codes.length - 1) + '\u0000';
  });

  // Footnote references before images and links: "2023[^a](x)" would otherwise read as a link.
  const refs = [];
  if (fn) {
    s = s.replace(new RegExp('[ \\t]*\\[\\^(' + FN_ID + ')\\]', 'g'), (m, id) => {
      refs.push(fn.use(id));
      return '\u0000FN' + (refs.length - 1) + '\u0000';
    });
    const bad = /\[\^[^\]]*\]?/.exec(s);
    if (bad) throw new Error(`malformed footnote reference "${bad[0]}" - an id may hold only letters, digits, - and _`);
    if (s.includes(':::')) throw new Error(`":::" inside running text: "${String(src).slice(0, 80)}" - a note marker must stand on its own line, in column 0`);
  }
  const noRef = (text, what) => {
    if (text.includes('\u0000FN')) throw new Error(`a footnote reference cannot sit inside ${what}: "${String(src).slice(0, 80)}" - put it after`);
  };

  // images before links (same bracket shape)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (m, alt, url, title) => {
    noRef(m, 'an image');
    const h = safeHref(url);
    if (!h) return alt;
    return `<img src="${h}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy">`;
  });

  // links
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, url) => {
    noRef(m, 'a link');
    const h = safeHref(url);
    if (!h) return text;
    const ext = /^https?:/i.test(h);
    return `<a href="${h}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text}</a>`;
  });

  // Bold, then italic - bold first so ** is not eaten by *.
  //
  // The content class deliberately allows nested single asterisks, so **A - *B*** works. An earlier
  // [^*]+ version silently failed on every bold span containing an italic, leaving raw ** in the
  // rendered page (8 of them, including in the actor map). The closing (?!\*) is what makes the
  // trailing *** of "**A - *B***" bind as italic-close + bold-close rather than the reverse.
  s = s.replace(/\*\*(.+?)\*\*(?!\*)/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  // restore code spans
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (m, i) => `<code>${escapeHtml(codes[+i])}</code>`);

  return s.replace(/\u0000FN(\d+)\u0000/g, (m, i) => refs[+i]);
}

/* ------------------------------------------------------------- footnotes */

/**
 * Lift the definitions out of the source. Returns the lines without them (a blank line stays where
 * each was, so the text on either side never runs together) and a Map of id -> text.
 */
function liftFootnotes(lines) {
  const defs = new Map();
  const rest = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^```/.test(lines[i])) fence = !fence;
    const m = fence ? null : new RegExp('^\\[\\^(' + FN_ID + ')\\]:[ \\t]*(.*)$').exec(lines[i]);
    if (!m) { rest.push(lines[i]); continue; }
    const text = [m[2].trim()];
    while (i + 1 < lines.length && /^(?: {2,}|\t)\s*\S/.test(lines[i + 1])) text.push(lines[++i].trim());
    if (defs.has(m[1])) throw new Error(`footnote [^${m[1]}] is defined twice`);
    const body = text.join(' ').trim();
    if (!body) throw new Error(`footnote [^${m[1]}] has an empty definition`);
    defs.set(m[1], body);
    rest.push('');
  }
  return { lines: rest, defs };
}

/** Numbering state for one render(): hands out numbers in order of first use, and unique anchor ids. */
function footnoteState(defs, prefix) {
  const p = prefix ? slug(prefix) + '-' : '';
  const order = [];                       // [{ id, n, uses }]
  const byId = new Map();
  return {
    order,
    use(id) {
      if (!defs.has(id)) throw new Error(`footnote [^${id}] is used but never defined - add a line starting "[^${id}]: " in column 0`);
      let f = byId.get(id);
      if (!f) { f = { id, n: order.length + 1, uses: 0 }; order.push(f); byId.set(id, f); }
      f.uses++;
      const refId = `fnref-${p}${f.n}${f.uses > 1 ? '-' + f.uses : ''}`;
      return `<sup class="fnref" id="${refId}"><a href="#fn-${p}${f.n}" aria-label="Note ${f.n}">${f.n}</a></sup>`;
    },
    /** The collapsed list. Definitions are rendered here, so one may itself reference another. */
    list() {
      if (!order.length && !defs.size) return '';
      const items = [];
      for (let k = 0; k < order.length; k++) items.push(inline(defs.get(order[k].id), this));
      for (const id of defs.keys()) {
        if (!byId.has(id)) throw new Error(`footnote [^${id}] is defined but never referenced`);
      }
      const li = items.map((html, k) => {
        const f = order[k];
        const back = Array.from({ length: f.uses }, (_, j) =>
          `<a class="fnback" href="#fnref-${p}${f.n}${j ? '-' + (j + 1) : ''}" aria-label="Back to the text">\u21a9\ufe0e</a>`).join(' ');
        return `<li id="fn-${p}${f.n}">${html} ${back}</li>`;
      }).join('');
      return `<details class="notes"><summary>Notes (${order.length})</summary><ol>${li}</ol></details>`;
    },
  };
}

function slug(text) {
  return String(text).toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim().replace(/\s+/g, '-').slice(0, 80);
}

function splitRow(line) {
  return line.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
}

function render(md, opts) {
  const o = opts || {};
  const headingOffset = o.headingOffset || 0;
  // The outermost call owns the footnotes; blockquotes and notes render recursively and share its state.
  const top = !o._fn;
  let lines = String(md).replace(/\r\n?/g, '\n').split('\n');
  let fn = o._fn;
  if (top) {
    const lifted = liftFootnotes(lines);
    lines = lifted.lines;
    fn = footnoteState(lifted.defs, o.footnotePrefix);
  }
  const text2html = (x) => inline(x, fn);
  const out = [];
  const headings = [];
  let i = 0;

  const flushPara = (buf) => {
    if (!buf.length) return;
    out.push('<p>' + text2html(buf.join(' ')) + '</p>');
    buf.length = 0;
  };

  let para = [];

  while (i < lines.length) {
    const line = lines[i];

    // fenced code
    if (/^```/.test(line)) {
      flushPara(para);
      const lang = line.slice(3).trim();
      const body = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { body.push(lines[i]); i++; }
      i++;
      out.push(`<pre class="code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ''}><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }

    // collapsible note
    if (/^\s*:::/.test(line)) {
      flushPara(para);
      const open = /^:::note(?:[ \t]+(.*))?$/.exec(line);
      if (!open) {
        throw new Error(/^:::\s*$/.test(line) ? 'a closing ":::" with no :::note open before it'
          : `unrecognised note marker "${line.trim().slice(0, 80)}" - write ":::note Title" in column 0, and ":::" to close`);
      }
      const title = (open[1] || '').trim() || 'More detail';
      if (o._inside) throw new Error(`:::note "${title}" is inside ${o._inside} - a note cannot be nested`);
      if (new RegExp('\\[\\^' + FN_ID + '\\]').test(title)) throw new Error(`:::note "${title}" has a footnote reference in its title - put it in the text`);
      const body = [];
      let fence = false, closed = false;
      for (i++; i < lines.length; i++) {
        if (/^```/.test(lines[i])) fence = !fence;
        if (!fence && /^:::\s*$/.test(lines[i])) { closed = true; i++; break; }
        if (!fence && /^\s*:::\s*note\b/.test(lines[i])) throw new Error(`"${lines[i].trim().slice(0, 80)}" opens inside :::note "${title}" - a note cannot be nested (is a closing ":::" missing?)`);
        body.push(lines[i]);
      }
      if (!closed) throw new Error(`:::note "${title}" is never closed - add a line ":::"`);
      const inner = render(body.join('\n'), Object.assign({}, o, { _fn: fn, _inside: `:::note "${title}"` })).html;
      out.push(`<details class="more"><summary>${text2html(title)}</summary>\n${inner}\n</details>`);
      continue;
    }

    // horizontal rule
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara(para); out.push('<hr>'); i++; continue;
    }

    // heading
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushPara(para);
      const level = Math.min(6, h[1].length + headingOffset);
      const text = h[2].trim();
      const bare = text.replace(new RegExp('\\s*\\[\\^' + FN_ID + '\\]', 'g'), '');
      const id = o.slugPrefix ? `${o.slugPrefix}-${slug(bare)}` : slug(bare);
      headings.push({ level, text: bare.replace(/\*\*/g, ''), id });
      out.push(`<h${level} id="${id}">${text2html(text)}</h${level}>`);
      i++; continue;
    }

    // blockquote
    if (/^>\s?/.test(line)) {
      flushPara(para);
      const body = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { body.push(lines[i].replace(/^>\s?/, '')); i++; }
      const innerHtml = render(body.join('\n'), Object.assign({}, o, { _fn: fn, _inside: 'a blockquote' })).html;
      out.push(`<blockquote>${innerHtml}</blockquote>`);
      continue;
    }

    // table - a header row followed by a separator row
    if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && /-/.test(lines[i + 1])) {
      flushPara(para);
      const header = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map(c => {
        const l = c.startsWith(':'), r = c.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      i += 2;
      const rows = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim() !== '') { rows.push(splitRow(lines[i])); i++; }
      // On a phone a table of sentences becomes a tall thin strip. Tables whose cells hold more than a few
      // words are marked so the stylesheet can stack them, each cell carrying its column name; tables of
      // short values stay tables. The roles keep it a table for screen readers once it is stacked.
      const plain = c => String(c === undefined ? '' : c).replace(/\]\([^)]*\)/g, '').replace(/[*`[\]]/g, '');
      const long = n => Math.max(...rows.map(r => plain(r[n]).length));
      const stack = rows.length > 0 && (header.length > 2 ? header.some((_, n) => n > 0 && long(n) > 24) : long(0) > 50 && long(1) > 50);
      const role = r => stack ? ` role="${r}"` : '';
      const name = n => stack && n > 0 && plain(header[n]).trim() ? ` data-label="${escapeHtml(plain(header[n]).trim())}"` : '';
      const th = header.map((c, n) => `<th${role('columnheader')}${aligns[n] ? ` style="text-align:${aligns[n]}"` : ''}>${text2html(c)}</th>`).join('');
      const tb = rows.map(r => '<tr' + role('row') + '>' + header.map((_, n) =>
        `<td${role('cell')}${name(n)}${aligns[n] ? ` style="text-align:${aligns[n]}"` : ''}>${text2html(r[n] === undefined ? '' : r[n])}</td>`).join('') + '</tr>').join('');
      out.push(`<div class="table-wrap"><table${stack ? ' class="stack" role="table"' : ''}><thead${role('rowgroup')}><tr${role('row')}>${th}</tr></thead><tbody${role('rowgroup')}>${tb}</tbody></table></div>`);
      continue;
    }

    // lists
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara(para);
      const ordered = !!ol;
      const items = [];
      while (i < lines.length) {
        const m2 = ordered ? /^\s*\d+[.)]\s+(.*)$/.exec(lines[i]) : /^\s*[-*+]\s+(.*)$/.exec(lines[i]);
        if (!m2) {
          // continuation line, indented
          if (items.length && /^\s{2,}\S/.test(lines[i])) { items[items.length - 1] += ' ' + lines[i].trim(); i++; continue; }
          break;
        }
        items.push(m2[1]);
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered && ol[1] !== '1' ? ` start="${parseInt(ol[1], 10)}"` : '';
      out.push(`<${tag}${start}>` + items.map(it => `<li>${text2html(it)}</li>`).join('') + `</${tag}>`);
      continue;
    }

    // blank
    if (/^\s*$/.test(line)) { flushPara(para); i++; continue; }

    para.push(line.trim());
    i++;
  }
  flushPara(para);

  if (top) {
    const list = fn.list();
    if (list) out.push(list);
  }
  return { html: out.join('\n'), headings, footnotes: top ? fn.order.map(f => ({ id: f.id, n: f.n })) : [] };
}

/**
 * The same document as ordinary Markdown, with no note or footnote syntax left in it: a note becomes
 * a bold title line followed by its text, a reference becomes "(note 3)", and the definitions become
 * a numbered list at the end. Numbers come from render(), so they match the page. render() also
 * throws on anything malformed, so plain() never has to guess.
 */
function plain(src) {
  const numbers = new Map(render(src).footnotes.map(f => [f.id, f.n]));
  const lifted = liftFootnotes(String(src).replace(/\r\n?/g, '\n').split('\n'));
  const refs = (line) => line.replace(new RegExp('`[^`]+`|[ \\t]*\\[\\^(' + FN_ID + ')\\]', 'g'),
    (m, id) => (id && numbers.has(id) ? ` (note ${numbers.get(id)})` : m));
  const out = [];
  const gap = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };
  let fence = false;
  for (const line of lifted.lines) {
    if (/^```/.test(line)) { fence = !fence; out.push(line); continue; }
    if (fence) { out.push(line); continue; }
    const open = /^:::note(?:[ \t]+(.*))?$/.exec(line);
    if (open) { gap(); out.push('**' + ((open[1] || '').replace(/\*\*/g, '').trim() || 'More detail') + '**', ''); continue; }
    if (/^:::\s*$/.test(line) || line.trim() === '') { gap(); continue; }
    out.push(refs(line));
  }
  if (numbers.size) {
    gap();
    out.push('Notes:', '');
    for (const [id, n] of numbers) out.push(`${n}. ${refs(lifted.defs.get(id))}`);
  }
  const text = out.join('\n').trim();
  const leak = /^\s*:::|\[\^[A-Za-z0-9_-]+\]/m.exec(text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`]+`/g, ''));
  if (leak) throw new Error(`"${leak[0].trim()}" survived into the plain-text copy - check for an unbalanced backtick near it`);
  return text;
}

module.exports = { render, plain, inline, escapeHtml, safeHref, slug };

/* ------------------------------------------------------------------ self-test */
if (require.main === module && process.argv.includes('--self-test')) {
  let pass = 0, fail = 0;
  const t = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.error('FAIL: ' + name + '\n      ' + e.message); } };
  const has = (h, needle, m) => { if (!h.includes(needle)) throw new Error((m || '') + ' expected to contain ' + JSON.stringify(needle) + '\n      in: ' + h.slice(0, 400)); };
  const hasnt = (h, needle, m) => { if (h.includes(needle)) throw new Error((m || '') + ' expected NOT to contain ' + JSON.stringify(needle) + '\n      in: ' + h.slice(0, 400)); };
  const R = (s, o) => render(s, o).html;

  t('escapes HTML in ordinary text', () => {
    has(R('a <script>alert(1)</script> b'), '&lt;script&gt;');
    hasnt(R('a <script>alert(1)</script> b'), '<script>');
  });
  t('headings get ids and are collected', () => {
    const r = render('## Health status');
    has(r.html, '<h2 id="health-status">');
    if (r.headings.length !== 1) throw new Error('expected 1 heading');
  });
  t('headingOffset shifts levels', () => { has(R('# Top', { headingOffset: 1 }), '<h2 '); });
  t('bold and italic', () => {
    has(R('**b** and *i*'), '<strong>b</strong>');
    has(R('**b** and *i*'), '<em>i</em>');
  });
  t('code spans are not further formatted', () => {
    has(R('`**not bold**`'), '<code>**not bold**</code>');
  });
  t('links render with rel=noopener for external', () => {
    has(R('[WHO](https://who.int)'), 'rel="noopener noreferrer"');
    has(R('[WHO](https://who.int)'), 'href="https://who.int"');
  });
  t('SECURITY: javascript: hrefs are neutralised to plain text', () => {
    const h = R('[click](javascript:alert(1))');
    hasnt(h, 'javascript:', 'must not emit a javascript: href');
    hasnt(h, '<a ', 'must not emit a link at all');
    has(h, 'click');
  });
  t('SECURITY: data: hrefs are neutralised', () => {
    hasnt(R('[x](data:text/html,<script>1</script>)'), '<a ');
  });
  t('anchor and root-relative links are allowed', () => {
    has(R('[a](#sec)'), 'href="#sec"');
    has(R('[b](/docs/x)'), 'href="/docs/x"');
  });
  t('unordered list', () => { has(R('- one\n- two'), '<ul><li>one</li><li>two</li></ul>'); });
  t('ordered list', () => { has(R('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>'); });
  t('table with alignment and a wrapper for horizontal scroll', () => {
    const h = R('| A | B |\n|---|--:|\n| 1 | 2 |');
    has(h, '<div class="table-wrap">');
    has(h, '<th>A</th>');
    has(h, 'style="text-align:right"');
    has(h, '<td>1</td>');
  });
  t('table with a short row does not crash and pads cells', () => {
    const h = R('| A | B |\n|---|---|\n| 1 |');
    has(h, '<td></td>');
  });
  t('blockquote renders nested markdown', () => {
    has(R('> **bold** quote'), '<blockquote>');
    has(R('> **bold** quote'), '<strong>bold</strong>');
  });
  t('fenced code is escaped and not formatted', () => {
    const h = R('```\n<b>**x**</b>\n```');
    has(h, '&lt;b&gt;');
    hasnt(h, '<strong>');
  });
  t('horizontal rule', () => { has(R('---'), '<hr>'); });
  t('paragraphs join wrapped lines', () => {
    has(R('one\ntwo\n\nthree'), '<p>one two</p>');
    has(R('one\ntwo\n\nthree'), '<p>three</p>');
  });
  t('image renders with lazy loading', () => {
    has(R('![alt](https://x/y.png)'), '<img src="https://x/y.png" alt="alt"');
    has(R('![alt](https://x/y.png)'), 'loading="lazy"');
  });
  t('image with an unsafe src degrades to alt text', () => {
    hasnt(R('![alt](javascript:1)'), '<img');
  });
  t('quotes inside text are escaped so attributes cannot break out', () => {
    has(R('say "hi"'), '&quot;hi&quot;');
  });
  t('REGRESSION: bold containing italic renders both, leaving no raw asterisks', () => {
    const h = R("**RHTO - *Ra'es Hadomi Timor Oan*** - disability association.");
    hasnt(h, '*', 'no raw asterisk may survive');
    has(h, '<strong>');
    has(h, '<em>');
  });
  t('REGRESSION: bold with a parenthesised italic inside', () => {
    const h = R('a **textbook (*Matadalan*)**, a **trainer manual**');
    hasnt(h, '*');
    has(h, '<em>Matadalan</em>');
    has(h, '<strong>trainer manual</strong>');
  });
  t('REGRESSION: bold spanning an italic mid-sentence', () => {
    const h = R('**Community health centres (CHCs, *Sentru Sercen* - SSK)** operate at three levels');
    hasnt(h, '*');
    has(h, 'operate at three levels');
  });
  t('two separate bold spans do not merge into one', () => {
    const h = R('**a** and **b**');
    has(h, '<strong>a</strong> and <strong>b</strong>');
  });
  t('bold does not swallow across a paragraph boundary', () => {
    const h = R(['**a** one', '', 'two **b**'].join(String.fromCharCode(10)));
    has(h, '<strong>a</strong>');
    has(h, '<strong>b</strong>');
  });
  t('slugPrefix namespaces heading ids across sections', () => {
    has(R('## Overview', { slugPrefix: 's03' }), 'id="s03-overview"');
  });

  // --- collapsible notes
  const throws = (f, re) => {
    let msg = null;
    try { f(); } catch (e) { msg = e.message; }
    if (msg === null) throw new Error('expected a throw, got none');
    if (!re.test(msg)) throw new Error('throw did not match ' + re + ': ' + msg);
  };
  const count = (h, needle) => h.split(needle).length - 1;
  const L = (...a) => a.join('\n');
  t('note: renders closed details with its title, and its markdown', () => {
    const h = R(L('before', ':::note How *this* was counted', 'one **two**', '', '- a', '- b', '', '| A | B |', '|---|---|', '| 1 | 2 |', '', '{{chart:x}}', ':::', 'after'));
    has(h, '<p>before</p>\n<details class="more"><summary>How <em>this</em> was counted</summary>');
    has(h, '<strong>two</strong>'); has(h, '<ul><li>a</li>'); has(h, '<td>1</td>'); has(h, '<p>{{chart:x}}</p>');
    has(h, '</details>\n<p>after</p>'); hasnt(h, ':::'); hasnt(h, '<details class="more" open');
  });
  t('note: an empty title becomes "More detail"', () => {
    has(R(L(':::note', 'x', ':::')), '<summary>More detail</summary>');
    has(R(L(':::note   ', 'x', ':::')), '<summary>More detail</summary>');
  });
  t('note: the title is escaped', () => { has(R(L(':::note <b>x</b>', 'y', ':::')), '<summary>&lt;b&gt;x&lt;/b&gt;</summary>'); });
  t('note: headings inside render but never enter the table of contents', () => {
    const r = render(L('## Outside', ':::note N', '## Inside', ':::', '## After'), { slugPrefix: 's05' });
    has(r.html, '<h2 id="s05-inside">');
    if (r.headings.map(x => x.text).join() !== 'Outside,After') throw new Error('headings: ' + r.headings.map(x => x.text));
  });
  t('note: unterminated, nested, stray, misspelt and indented markers all THROW, naming the title', () => {
    throws(() => R(L(':::note Budget lines', 'x')), /"Budget lines" is never closed/);
    throws(() => R(L(':::note A', ':::note B', 'x', ':::', ':::')), /cannot be nested/);
    throws(() => R(L('x', '', ':::')), /no :::note open/);
    throws(() => R(L(':::warning A', 'x', ':::')), /unrecognised note marker/);
    throws(() => R(L('  :::note A', 'x', ':::')), /unrecognised note marker/);
    throws(() => R(L('> :::note A', '> x', '> :::')), /inside a blockquote/);
    throws(() => R('text ::: more'), /inside running text/);
  });
  t('note: ::: inside fenced code is left alone, inside or outside a note', () => {
    has(R(L('```', ':::note x', '```')), '<code>:::note x</code>');
    has(R(L(':::note A', '```', ':::', '```', 'tail', ':::')), '<p>tail</p>');
  });

  // --- footnotes
  t('footnote: numbered by first use, linked both ways, collapsed at the end', () => {
    const r = render(L('One[^b] two[^a] again[^b].', '', '[^a]: About a, see [WHO](https://who.int).', '[^b]: About b,', '  continued.', '', 'last'), { footnotePrefix: '05' });
    const h = r.html;
    has(h, 'One<sup class="fnref" id="fnref-05-1"><a href="#fn-05-1" aria-label="Note 1">1</a></sup> two');
    has(h, 'id="fnref-05-2"><a href="#fn-05-2"');
    has(h, 'again<sup class="fnref" id="fnref-05-1-2"><a href="#fn-05-1"');
    has(h, '<p>last</p>\n<details class="notes"><summary>Notes (2)</summary><ol><li id="fn-05-1">About b, continued. ');
    has(h, 'href="#fnref-05-1"'); has(h, 'href="#fnref-05-1-2"');
    has(h, 'href="https://who.int" target="_blank" rel="noopener noreferrer"');
    hasnt(h, '[^');
    if (JSON.stringify(r.footnotes) !== '[{"id":"b","n":1},{"id":"a","n":2}]') throw new Error(JSON.stringify(r.footnotes));
  });
  t('footnote: works in lists, tables, headings, quotes and notes, sharing one numbering', () => {
    const h = R(L('## H[^a]', '- item[^b]', '', '| A[^c] |', '|---|', '| x[^d] |', '', '> q[^e]', '', ':::note N', 'in[^f]', ':::', '',
      '[^a]: 1', '[^b]: 2', '[^c]: 3', '[^d]: 4', '[^e]: 5', '[^f]: 6'));
    has(h, '<h2 id="h">H<sup');
    for (let n = 1; n <= 6; n++) has(h, `id="fnref-${n}"`);
    if (count(h, '<details class="notes">') !== 1) throw new Error('expected exactly one notes list');
    if (h.indexOf('class="notes"') < h.indexOf('class="more"')) throw new Error('the notes list must come last, outside the note');
  });
  t('footnote: a definition inside a note is still collected at the end of the section', () => {
    has(R(L(':::note N', 'x[^a]', '', '[^a]: def', ':::')), '</details>\n<details class="notes"><summary>Notes (1)</summary>');
  });
  t('footnote: a definition may reference another', () => {
    has(R(L('x[^a]', '', '[^a]: see[^b]', '[^b]: deep')), '<li id="fn-2">deep ');
  });
  t('footnote: undefined, unreferenced, duplicate, empty, malformed and misplaced all THROW', () => {
    throws(() => R('x[^nope]'), /\[\^nope\] is used but never defined/);
    throws(() => R(L('x', '', '[^a]: y')), /\[\^a\] is defined but never referenced/);
    throws(() => R(L('x', '', '[^a]: only itself[^a]')), /never referenced/);
    throws(() => R(L('x[^a]', '', '[^a]: y', '[^a]: z')), /defined twice/);
    throws(() => R(L('x[^a]', '', '[^a]:')), /empty definition/);
    throws(() => R('x[^two words]'), /malformed footnote/);
    throws(() => R(L('[x[^a]](https://a.b)', '', '[^a]: y')), /cannot sit inside a link/);
    throws(() => R(L(':::note T[^a]', 'x', ':::', '[^a]: y')), /in its title/);
  });
  t('footnote: inside code it is left alone and needs no definition', () => {
    has(R('`[^x]`'), '<code>[^x]</code>');
    has(R(L('```', '[^x]: y', '```')), '[^x]: y');
  });
  t('footnote: followed by a bracket it does not turn into a link', () => {
    has(R(L('rate[^a](2023)', '', '[^a]: y')), '</sup>(2023)');
  });
  t('SECURITY: footnote text is escaped and its links scheme-checked', () => {
    const h = R(L('x[^a]', '', '[^a]: <img src=x onerror=1> [c](javascript:1)'));
    hasnt(h, '<img'); hasnt(h, 'javascript:');
  });
  t('plain: no note or footnote syntax survives, numbers match the page', () => {
    const src = L('Intro[^b] and[^a].', ':::note How it was **counted**', 'Body[^a]', '- i', ':::', 'Tail', '', '[^a]: Aye,', '  more', '[^b]: Bee[^c]', '[^c]: Sea');
    const p = plain(src);
    if (p !== L('Intro (note 1) and (note 2).', '', '**How it was counted**', '', 'Body (note 2)', '- i', '', 'Tail', '', 'Notes:', '', '1. Bee (note 3)', '2. Aye, more', '3. Sea')) throw new Error(p);
  });
  t('plain: code keeps its literal markers, and ordinary markdown is untouched', () => {
    has(plain('use `[^x]` here'), '`[^x]`');
    if (plain('# A\n\n| a | b |\n|---|---|\n| 1 | 2 |') !== '# A\n\n| a | b |\n|---|---|\n| 1 | 2 |') throw new Error('changed');
  });
  t('plain: throws on the same malformed input as render', () => { throws(() => plain('x[^a]'), /never defined/); throws(() => plain(':::note A'), /never closed/); });

  console.log(`md: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
