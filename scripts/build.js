'use strict';
/**
 * build.js - content/*.md  ->  docs/index.html (one self-contained file)
 *
 * Deterministic. No network, no LLM, no dependencies. Safe to run at any time; running it twice
 * with the same inputs produces byte-identical output except for the build stamp, which is why
 * --check can diff it in CI or in a pre-publish gate.
 *
 * Optional inputs, each absent = feature off: data/photos.json ({{photo:id}} figures and the header
 * photo) and data/documents.json (official documents, linked where the text names them).
 *
 * The disclosure and every freshness stamp are GENERATED from content/_meta.json. They are
 * never authored in a content file, because a sentence a human has to remember to update is a
 * sentence that will eventually be false - and on this document the disclosure being false is the
 * one failure that discredits everything else.
 *
 * Usage:
 *   node scripts/build.js              build to docs/index.html
 *   node scripts/build.js --check      build to memory and fail if docs/index.html differs
 *   node scripts/build.js --self-test  run assertions (on a throwaway site; a few read the real one)
 */

const fs = require('fs');
const path = require('path');
const meta = require('./lib/meta');
const md = require('./lib/md');
const charts = require('./lib/charts');
const videos = require('./videos');

const ROOT = path.join(__dirname, '..');
/** The three trees a build reads or writes. A parameter so the self-test can build a throwaway root. */
function pathsFor(root) {
  return { content: path.join(root, 'content'), docs: path.join(root, 'docs'), data: path.join(root, 'data') };
}
const LIVE = pathsFor(ROOT);
const DOCS = LIVE.docs;
const DATA = LIVE.data;

const esc = md.escapeHtml;

/* ---------------------------------------------------------------- page chrome */

function css() {
  return `
/* ---- the look (Raj, 2026-12-31: "the design of C but the margin notes layout of D") ----
   Sea-green section bars, Atkinson Hyperlegible (made for easy reading), and asides quieter than the text:
   no box, no colour, small and grey, in the right margin where the screen has room. The fonts are our own
   files (SIL Open Font License, docs/fonts/OFL.txt), so the page asks no third party for anything. */
@font-face{font-family:"Atkinson Hyperlegible"; font-weight:400; font-style:normal; font-display:swap; src:url(fonts/atkinson-hyperlegible-400.woff2) format("woff2")}
@font-face{font-family:"Atkinson Hyperlegible"; font-weight:700; font-style:normal; font-display:swap; src:url(fonts/atkinson-hyperlegible-700.woff2) format("woff2")}
@font-face{font-family:"Atkinson Hyperlegible"; font-weight:400; font-style:italic; font-display:swap; src:url(fonts/atkinson-hyperlegible-400-italic.woff2) format("woff2")}
@font-face{font-family:"Atkinson Hyperlegible"; font-weight:700; font-style:italic; font-display:swap; src:url(fonts/atkinson-hyperlegible-700-italic.woff2) format("woff2")}
:root{
  --bg:#ffffff; --fg:#12211f; --muted:#566663; --rule:#cfdcd9; --accent:#00665e; --bar:#00524c; --on-bar:#ffffff; --bar-dim:#b5ded8; --bar-line:#5f9d96;
  --card:#eef5f3; --code-bg:#eef3f2;
  --warn-bg:#fff6e5; --warn-fg:#6b4700; --warn-rule:#e0a83a;
  --alarm-bg:#fdecec; --alarm-fg:#7a1f1f; --alarm-rule:#d05a5a;
  --ok-bg:#eef7f0; --ok-fg:#1f5130; --ok-rule:#69a97f;
  --maxw:45rem;
}
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){
    --bg:#14161a; --fg:#e6eceb; --muted:#9aa8a5; --rule:#2c3835; --accent:#6fd0c4;
    --card:#1a2221; --code-bg:#1d2625;
    --warn-bg:#2e2411; --warn-fg:#f0cf8a; --warn-rule:#8a6a1f;
    --alarm-bg:#331a1a; --alarm-fg:#f2b0b0; --alarm-rule:#8c3a3a;
    --ok-bg:#16261c; --ok-fg:#a9d9bb; --ok-rule:#3f7553;
  }
}
:root[data-theme="dark"]{
  --bg:#14161a; --fg:#e6eceb; --muted:#9aa8a5; --rule:#2c3835; --accent:#6fd0c4;
  --card:#1a2221; --code-bg:#1d2625;
  --warn-bg:#2e2411; --warn-fg:#f0cf8a; --warn-rule:#8a6a1f;
  --alarm-bg:#331a1a; --alarm-fg:#f2b0b0; --alarm-rule:#8c3a3a;
  --ok-bg:#16261c; --ok-fg:#a9d9bb; --ok-rule:#3f7553;
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{
  margin:0; background:var(--bg); color:var(--fg);
  font:17.5px/1.6 "Atkinson Hyperlegible","Segoe UI",Roboto,Verdana,Arial,sans-serif;
}
.wrap{max-width:var(--maxw); margin:0 auto; padding:1.5rem 1.25rem 5rem}
h1,h2,h3,h4{line-height:1.25; font-weight:700}
h1{font-size:2.3rem; line-height:1.12; margin:0 0 .4rem}
h2{font-size:1.4rem; margin:3.2rem 0 .5rem; padding:.7rem 1rem; background:var(--bar); color:var(--on-bar); border-radius:4px}
h3{font-size:1.2rem; margin:2rem 0 .3rem; color:var(--accent)}
h4{font-size:1rem; margin:1.2rem 0 .3rem; color:var(--muted)}
p{margin:.7rem 0}
a{color:var(--accent)}
code{background:var(--code-bg); padding:.1em .35em; border-radius:3px; font-size:.88em;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
pre.code{background:var(--code-bg); padding:.85rem 1rem; border-radius:6px; overflow-x:auto; font-size:.85rem}
pre.code code{background:none; padding:0}
hr{border:0; border-top:1px solid var(--rule); margin:2rem 0}
blockquote{margin:1rem 0; padding:.1rem 1rem; border-left:3px solid var(--rule); color:var(--muted)}
ul,ol{padding-left:1.4rem} li{margin:.3rem 0}
img{max-width:100%; height:auto}

.table-wrap{overflow-x:auto; margin:1rem 0}
table{border-collapse:collapse; width:100%; font-size:.94rem}
th,td{padding:.5rem .7rem; border-bottom:1px solid var(--rule); text-align:left; vertical-align:top}
th{color:var(--accent); border-bottom:2px solid var(--accent); font-weight:700; white-space:nowrap}

.eyebrow{font-size:.78rem; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin:0 0 .5rem}
.sub{color:var(--muted); margin:.2rem 0 0}

.notice{border:1px solid var(--rule); border-left-width:4px; background:var(--card);
  padding:.85rem 1rem; border-radius:6px; margin:1.2rem 0}
.notice p{margin:.35rem 0}
.notice .n-head{font-weight:650}
.notice.sev-none{background:var(--ok-bg); color:var(--ok-fg); border-color:var(--ok-rule)}
.notice.sev-medium{background:var(--warn-bg); color:var(--warn-fg); border-color:var(--warn-rule)}
.notice.sev-high{background:var(--alarm-bg); color:var(--alarm-fg); border-color:var(--alarm-rule)}
.notice.sev-none a,.notice.sev-medium a,.notice.sev-high a{color:inherit}

.stamps{display:flex; flex-wrap:wrap; gap:.4rem .9rem; font-size:.82rem; color:var(--muted); margin:.5rem 0 0}
.stamp b{font-weight:600; color:var(--fg)}
.sec-stamp{font-size:.78rem; color:var(--muted); margin:.15rem 0 1rem}
.sec-stamp .flag{color:var(--warn-fg); background:var(--warn-bg); border:1px solid var(--warn-rule);
  padding:.05rem .4rem; border-radius:3px; margin-left:.3rem}

.src-list{font-size:.82rem; margin:.2rem 0 .9rem}
.src-list li{margin:.15rem 0}
.src-head{margin:.8rem 0 .1rem}
nav.toc{border:1px solid var(--rule); border-radius:6px; padding:.6rem 1.1rem; margin:1.4rem 0}
nav.toc summary{font-weight:650; font-size:.9rem; cursor:pointer}
nav.toc ol{margin:.5rem 0 0; padding-left:1.3rem; font-size:.94rem}
nav.toc li{margin:.22rem 0}

/* ---- header: photo, one line of purpose, one line of status, two ways in ---- */
figure.hero{margin:0 0 1.1rem}
figure.hero img{display:block; width:100%; height:auto; max-height:40vh; object-fit:cover; border-radius:6px}
.credit{font-size:.75rem; color:var(--muted); margin:.3rem 0 0}
.credit a{color:inherit}
.tagline{font-size:1.08rem; margin:.2rem 0 0}
.status{font-size:.85rem; color:var(--muted); margin:.6rem 0 0}
.quick{display:flex; flex-wrap:wrap; gap:.6rem; margin:1rem 0 0}
.about{font-size:.92rem}

/* ---- collapsed detail: notes in the text, footnotes, whole folded sections ---- */
details.more{margin:.35rem 0 1rem; color:var(--muted)}
details.more>summary,details.notes>summary{cursor:pointer; padding:.4rem 0; font-size:.88rem; color:var(--muted)}
details.more>summary{list-style:none}
details.more>summary::-webkit-details-marker{display:none}
details.more>summary::before{content:"+"; display:inline-block; width:1.1em; font-weight:700}
details.more[open]>summary::before{content:"\\2212"}
details.more>summary:hover{color:var(--fg)}
details.more>:not(summary){margin-left:1.1em; font-size:.9rem}
/* Room beside the text: a closed note waits in the right margin, level with the end of what it explains.
   Opened, it comes into the column, because tables and lists do not fit a margin. Two notes in a row clear
   each other: the bottom margin must stay larger than the negative top one. */
@media screen and (min-width:64rem){
  .wrap>section{display:flow-root}
  .wrap{margin-left:max(1rem,calc(50% - 31rem))}
  .tb-in{max-width:62rem}
  details.more:not([open]){float:right; clear:right; width:13rem; margin:-2.1rem -15.2rem 2.2rem 0}
  details.more:not([open])>summary{padding-left:1.1em; text-indent:-1.1em; line-height:1.4}
  details.more:not([open])>summary::before{text-indent:0}
}
@media screen and (min-width:85rem){ .wrap{margin-left:auto} .tb-in{max-width:var(--maxw)} }
details.notes{margin:1.2rem 0 .6rem; font-size:.86rem; color:var(--muted)}
details.notes>ol{margin:.1rem 0 .6rem}
sup.fnref{font-size:.72em; line-height:0; margin-left:.08em}
sup.fnref a{text-decoration:none; padding:0 .12em}
sup.fnref+sup.fnref::before{content:","}
a.fnback{text-decoration:none}
details.sec-fold>summary{cursor:pointer; margin:3.2rem 0 .5rem; padding:.7rem 1rem; background:var(--bar); color:var(--on-bar); border-radius:4px}
details.sec-fold>summary h2{display:inline; margin:0; padding:0; background:none; font-size:1.25rem}
a:focus-visible,summary:focus-visible,button:focus-visible{outline:2px solid var(--accent); outline-offset:2px; border-radius:3px}

/* official documents, linked where the text names them */
a.doc{text-decoration-thickness:1px; text-underline-offset:.16em}

figure.photo{margin:1.6rem 0}
figure.photo img{display:block; border-radius:6px}
figure.photo figcaption{font-size:.88rem; color:var(--muted); margin:.4rem 0 0}

footer{margin-top:3rem; padding-top:1.2rem; border-top:1px solid var(--rule); font-size:.88rem; color:var(--muted)}
.tetun{background:var(--card); border:1px solid var(--rule); border-radius:6px; padding:.2rem 1rem 1rem; margin:1.4rem 0}

/* ---- figures ----
   Palette slots come from the validated reference palette, checked with the validator against THIS
   page's real surfaces (#ffffff / #14161a) in both modes. Do not substitute a hex here without
   re-running scripts/validate_palette.js - "it looks fine" is not the test. */
:root{ --series-1:#2a78d6; --series-2:#eb6834; --series-3:#1baf7a;
       --grid:#e2eae8; --axis:#b9c9c5; --tier:#eef5f3; }
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){ --series-1:#3987e5; --series-2:#d95926; --series-3:#199e70;
       --grid:#26302e; --axis:#394743; --tier:#1d2726; }
}
:root[data-theme="dark"]{ --series-1:#3987e5; --series-2:#d95926; --series-3:#199e70;
       --grid:#26302e; --axis:#394743; --tier:#1d2726; }

figure.fig{margin:1.8rem 0; padding:0}
figure.fig img{width:100%; height:auto; display:block; border:1px solid var(--rule); border-radius:6px;
  background:#fff}
.fig-title{font-weight:650; font-size:.98rem; margin:0 0 .5rem; line-height:1.4}
.fig-note{font-size:.86rem; color:var(--muted); margin:.5rem 0 .2rem}
.fig-src{font-size:.78rem; color:var(--muted); margin:.25rem 0 0}
.fig-legend{display:flex; flex-wrap:wrap; gap:.3rem 1rem; font-size:.82rem; color:var(--muted); margin:0 0 .3rem}
.fig-legend .lg{display:inline-flex; align-items:center; gap:.35rem}
.fig-legend .sw{width:11px; height:11px; border-radius:3px; display:inline-block}
svg.chart{width:100%; height:auto; overflow:visible; display:block}
svg.chart .grid{stroke:var(--grid); stroke-width:1}
svg.chart .axis{stroke:var(--axis); stroke-width:1}
svg.chart .ln{fill:none; stroke-width:2; stroke-linecap:round; stroke-linejoin:round}
svg.chart .pt{stroke:var(--bg); stroke-width:2}
svg.chart .bar,svg.chart .tlbar{stroke:var(--bg); stroke-width:2}
svg.chart .tier{fill:var(--tier); stroke:var(--axis); stroke-width:1}
svg.chart text{fill:var(--fg); font-family:inherit}
svg.chart .tick{font-size:11px; fill:var(--muted)}
svg.chart .pnl{font-size:12px; font-weight:650; fill:var(--fg)}
svg.chart .ptlab,svg.chart .bval,svg.chart .tiercount{font-size:11.5px; font-weight:600; fill:var(--fg)}
svg.chart .slab,svg.chart .blab,svg.chart .tierlab{font-size:12px; fill:var(--fg)}
svg.chart .tiernote,svg.chart .tlafter{font-size:11px; fill:var(--muted)}
svg.chart .nowline{stroke:var(--muted); stroke-width:1; stroke-dasharray:3 3}
svg.chart .nowlab{font-size:10px; fill:var(--muted)}
#tip{position:fixed; z-index:9; pointer-events:none; background:var(--fg); color:var(--bg);
  padding:.3rem .5rem; border-radius:4px; font-size:.78rem; max-width:20rem; display:none}

/* ---- reader suggestions ---- */
.cta{margin:1.4rem 0 .2rem}
.btn{display:inline-block; background:var(--accent); color:var(--bg); text-decoration:none;
  padding:.6rem 1.1rem; border-radius:6px; font-weight:650; font-size:.95rem}
.btn:hover{filter:brightness(1.1)}
.btn-2{background:var(--card); color:var(--accent); border:1px solid var(--rule)}
.cta-sub{font-size:.82rem; color:var(--muted); margin:.35rem 0 0}
ul.sugg{list-style:none; padding:0; margin:1rem 0}
.sg{border:1px solid var(--rule); border-radius:6px; padding:.8rem 1rem; margin:.7rem 0; background:var(--card)}
.sg-meta{display:flex; flex-wrap:wrap; gap:.4rem .8rem; align-items:center; font-size:.8rem;
  color:var(--muted); margin:0 0 .4rem}
.sg-status{padding:.1rem .45rem; border-radius:3px; font-weight:650; border:1px solid var(--rule)}
.st-new{background:var(--warn-bg); color:var(--warn-fg); border-color:var(--warn-rule)}
.st-verified,.st-incorporated{background:var(--ok-bg); color:var(--ok-fg); border-color:var(--ok-rule)}
.st-disputed{background:var(--alarm-bg); color:var(--alarm-fg); border-color:var(--alarm-rule)}
.sg-who{font-weight:600; color:var(--fg)}
.sg-text{margin:.2rem 0}
.sg-resp{margin:.5rem 0 0; padding-left:.8rem; border-left:3px solid var(--rule); font-size:.9rem; color:var(--muted)}
.sg-empty{color:var(--muted); font-style:italic}

@media print{
  .notice{border-left-width:2px}
  nav.toc{break-inside:avoid}
  figure.fig{break-inside:avoid}
  h2{break-after:avoid}
  a[href^="http"]::after{content:" (" attr(href) ")"; font-size:.75em; color:#555; word-break:break-all}
  /* the same few documents are named all over the text; Section 10 prints each address once */
  a.doc[href^="http"]::after,.credit a[href^="http"]::after{content:none}
  figure.hero img{max-height:7cm}
  body{font-size:11pt}
  /* browsers drop backgrounds when printing: white text on a missing bar would vanish */
  h2,details.sec-fold>summary{background:none; color:#000; border-top:2px solid #000; border-radius:0; padding:.4rem 0}
  details.sec-fold>summary h2{border:0}
  h2 .secnum{color:#000}
  .topbar{display:none}
}
/* ---- navigation (2026-08-25 usability audit) ----
   The page is ~19,000 words. Before this, the only navigation was a TOC at the very top, and the
   TOC's auto-numbering (1-15) contradicted the section numbers every cross-reference uses (0-13). */
html{scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
section[id],div[id],figure[id],li[id],sup[id],h3[id],h4[id]{scroll-margin-top:3.6rem}
/* the ONE element that made the page body scroll sideways on a phone was an unbreakable inline URL */
code{overflow-wrap:anywhere}
.wrap a{overflow-wrap:anywhere}

.topbar{position:sticky;top:0;z-index:20;background:var(--bar)}
.tb-in{max-width:var(--maxw);margin:0 auto;padding:.5rem 1.25rem;display:flex;align-items:center;
  justify-content:space-between;gap:1rem}
.tb-title{font-weight:700;font-size:.92rem;color:var(--on-bar);text-decoration:none;white-space:nowrap;
  overflow:hidden;text-overflow:ellipsis;min-width:0}
.tb-menu{position:relative;flex:none}
.tb-menu>summary{list-style:none;cursor:pointer;font-size:.88rem;font-weight:700;color:var(--on-bar);
  padding:.3rem .75rem;border:1px solid var(--bar-line);border-radius:4px;user-select:none}
.tb-menu>summary::-webkit-details-marker{display:none}
.tb-list{position:absolute;right:0;top:calc(100% + 8px);z-index:21;background:var(--bg);
  border:1px solid var(--rule);border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.18);
  padding:.55rem .4rem;margin:0;list-style:none;min-width:290px;max-width:min(92vw,24rem);
  max-height:min(70vh,30rem);overflow:auto;font-size:.9rem}
.tb-list li{margin:0}
.tb-list a{display:block;padding:.28rem .6rem .28rem 3.2em;text-indent:-2.6em;border-radius:5px;
  text-decoration:none;color:var(--fg)}
.tb-list a:hover{background:var(--card)}
.tnum{display:inline-block;text-indent:0;min-width:2.6em;color:var(--muted);font-weight:600}
.toc-omitted{color:var(--muted);padding:.28rem .6rem .28rem 3.2em;text-indent:-2.6em}
nav.toc ol{list-style:none;padding-left:.2rem}
.secnum{color:var(--bar-dim);font-weight:400;margin-right:.55rem;font-size:.92em}
a.xref{white-space:nowrap;text-decoration:none;color:var(--muted)}
a.xref:hover{text-decoration:underline}
a.tel{white-space:nowrap}

/* ---- left outline navigator (desktop only) ----
   Shown ONLY where the empty left gutter can hold it without touching the content column:
   content is 45rem centred, sidebar is 15rem on the left, the margin notes 13rem on the right; both fit from ~85rem. Below that
   the sticky topbar's Contents dropdown remains the navigator. Widths are load-bearing - at
   exactly 85rem the clamped left edge (.75rem) plus 15rem leaves a 12px gap to the column;
   widen the sidebar and it collides. */
.sidenav{display:none}
@media (min-width:85rem){
  .sidenav{display:block;position:fixed;z-index:15;
    left:max(.75rem, calc(50% - 42.5rem));width:15rem;
    top:4.2rem;bottom:1rem;overflow-y:auto;
    padding:.4rem .5rem .8rem;font-size:.84rem}
  /* the sidebar replaces the dropdown at this width - two visible navigators is one too many */
  .tb-menu{display:none}
}
.sn-head{margin:.2rem .5rem .45rem;font-size:.72rem;font-weight:650;letter-spacing:.08em;
  text-transform:uppercase;color:var(--muted)}
.sn-list{list-style:none;margin:0;padding:0}
.sn-list li{margin:0}
.sn-list a{display:block;padding:.26rem .55rem .26rem 3.1em;text-indent:-2.55em;border-radius:5px;
  color:var(--muted);text-decoration:none;line-height:1.35}
.sn-list a:hover{background:var(--card);color:var(--fg)}
.sn-list a.sn-active{background:var(--card);color:var(--accent);font-weight:650}
.sn-list .tnum{min-width:2.2em}
.sn-list .toc-omitted{padding:.26rem .55rem .26rem 3.1em; text-indent:-2.55em}
.sn-list .toc-omitted a,.tb-list .toc-omitted a{display:inline; padding:0}

/* ---- share line in the header ---- */
.share{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin:.7rem 0 0;font-size:.85rem}
.share .sh-label{color:var(--muted)}
.share code{font-size:.92em;padding:.18em .5em}
.share button{font:inherit;font-size:.82rem;font-weight:650;color:var(--accent);
  background:var(--card);border:1px solid var(--rule);border-radius:5px;
  padding:.22rem .65rem;cursor:pointer}
.share button:hover{filter:brightness(1.05)}
.share button.copied{color:var(--ok-fg);background:var(--ok-bg);border-color:var(--ok-rule)}
@media print{.share button{display:none}}

.fig-phone{display:none}
.fig-panel{font-size:.85rem;font-weight:650;color:var(--muted);margin:.9rem 0 .2rem}

@media (max-width:34rem){ h1{font-size:1.75rem} .wrap{padding:1rem .9rem 3rem} figure.hero img{max-height:30vh} }
/* ---- phones (Raj, 2026-12-31: "optimized for reading on phones or handheld devices") ----
   Nothing scrolls sideways: charts swap to a drawing made for the width, tables of sentences stack into
   entries. Buttons, menus, contents lists and folds are at least 44px tall. */
@media screen and (max-width:40rem){
  .fig-wide{display:none} .fig-phone{display:block}
  .fig-phone svg.chart{max-width:30rem; margin:0 auto}
  .fig-phone .tick,.fig-phone .tiernote,.fig-phone .tlafter{font-size:12px}
  .fig-phone .pnl,.fig-phone .slab,.fig-phone .blab,.fig-phone .tierlab{font-size:13px}
  .fig-phone .ptlab,.fig-phone .bval,.fig-phone .tiercount{font-size:12.5px}
  h2{font-size:1.3rem; margin:2.6rem 0 .5rem; padding:.7rem .9rem}
  .quick .btn{flex:1 1 100%; text-align:center}
  .tb-menu>summary{padding:.62rem .9rem}
  /* the lists hang their numbers with a negative indent, which would pull the text over the number in a flex row */
  .tb-list a,nav.toc li:not(.toc-omitted) a{text-indent:0}
  .tb-list a{padding-left:.6rem}
  .tb-list .toc-omitted a{display:inline; min-height:0; padding:0}
  .tnum{flex:none}
  .toc-omitted{padding-top:.7rem; padding-bottom:.7rem}
  nav.toc .toc-omitted{padding-left:2.6em}
  nav.toc a{text-decoration:none}
  .tb-list a,nav.toc li:not(.toc-omitted) a{display:flex; align-items:center; min-height:44px; box-sizing:border-box}
  nav.toc>details>summary,details.more>summary,details.notes>summary{min-height:44px; box-sizing:border-box; padding:.7rem 0}
  nav.toc>details>summary{padding:.35rem 0}
  .share button{min-height:44px}
  th,td{padding:.5rem .45rem}
  table.stack,table.stack tbody,table.stack tr,table.stack td{display:block}
  table.stack thead{position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%)}
  table.stack tr{border-bottom:1px solid var(--rule); padding:.7rem 0}
  table.stack td{border:0; padding:.1rem 0; text-align:left!important}
  table.stack td:first-child{font-weight:700}
  table.stack td:empty{display:none}
  table.stack td[data-label]::before{content:attr(data-label) ": "; color:var(--muted); font-size:.88em}
}
`.trim();
}

/**
 * The staleness banner is rendered CLIENT-SIDE from a build-stamped date, deliberately.
 * Every other freshness signal on this page depends on some automation still being alive. This one
 * does not: once published, the page keeps telling the reader how old it is even if the refresh
 * pipeline, the repo, and the author have all gone quiet. It is the last honest thing standing.
 */
function stalenessScript(m) {
  const r = m.refresh || {};
  return `
(function(){
  var updated=${JSON.stringify(m.lastUpdatedByAI)};
  var warn=${JSON.stringify(r.stalenessWarnDays || 120)}, alarm=${JSON.stringify(r.stalenessAlarmDays || 180)};
  var cadence=${JSON.stringify(r.cadenceDays || 90)};
  var el=document.getElementById('staleness');
  if(!el||!updated) return;
  var days=Math.floor((Date.now()-Date.parse(updated+'T00:00:00Z'))/86400000);
  if(days<warn){ el.style.display='none'; return; }
  var sev=days>=alarm?'sev-high':'sev-medium';
  el.className='notice '+sev;
  el.innerHTML='<p class="n-head">This page is '+days+' days old.</p>'+
    '<p>It is meant to be refreshed about every '+cadence+' days. It has not been, so treat the '+
    'figures and especially the contact details as out of date, and follow the citation to the '+
    'source before relying on anything here.</p>';
})();`.trim();
}

/**
 * SEO head block.
 *
 * WHAT THIS DOES AND DELIBERATELY DOES NOT DO
 * ----------------------------------------------------------------------------
 * It supplies a specific title, an honest description, social-card tags, a canonical URL and
 * schema.org structured data. It does NOT stuff keywords into the visible prose. Search engines have
 * penalised that for a decade, and on a document whose entire value is credibility, prose bent around
 * search terms would cost more than it earned. The keyword list lives in structured data and in the
 * <meta name="keywords"> tag, where it is machine-facing and harmless.
 *
 * The strongest SEO signal this page has is that it genuinely answers questions nobody else answers
 * about Timorese health - which is a content property, not a markup one.
 *
 * ROBOTS: index,follow is set explicitly. That single line is the reason a Claude Artifact was
 * disqualified for this document - artifacts serve X-Robots-Tag: none, so the page would be invisible
 * to exactly the people it is written for.
 */
function seoHead(m, disc) {
  const seo = m.seo || {};
  const url = m.canonicalUrl || null;
  const title = seo.titleFull || m.title;
  const desc = seo.description || `An unofficial ${disc.selfDescription}: health and the health system of Timor-Leste.`;
  const kw = (seo.keywords || []).join(', ');

  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Report',
    name: m.title,
    alternateName: ['East Timor health system summary', 'Timor-Leste health system guide'],
    headline: title,
    description: desc,
    inLanguage: ['en', 'tet'],
    datePublished: m.lastUpdatedByAI,
    dateModified: m.lastUpdatedByAI,
    version: m.edition,
    isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    keywords: seo.keywords || [],
    spatialCoverage: { '@type': 'Country', name: 'Timor-Leste', alternateName: 'East Timor' },
    about: [
      { '@type': 'Thing', name: 'Health system' },
      { '@type': 'Thing', name: 'Primary health care' },
      { '@type': 'Thing', name: 'Global health' },
      { '@type': 'Thing', name: 'International development' },
      { '@type': 'Thing', name: 'Non-governmental organizations' },
    ],
    audience: (seo.audience || []).map(a => ({ '@type': 'Audience', audienceType: a })),
    creator: { '@type': 'Organization', name: 'Start Here - Health in Timor-Leste (AI-generated)' },
  };
  if (m.reviewer && m.reviewer.named) {
    ld.editor = { '@type': 'Person', name: m.reviewer.name };
  }
  if (url) { ld.url = url; ld.mainEntityOfPage = url; }
  if (m.conceptDoi) ld.identifier = 'https://doi.org/' + m.conceptDoi;

  return `
<meta name="description" content="${esc(desc)}">
<meta name="keywords" content="${esc(kw)}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
${url ? `<link rel="canonical" href="${esc(url)}">` : '<!-- canonical URL not set: publish location unknown -->'}
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:locale" content="en">
<meta property="og:locale:alternate" content="tet">
${url ? `<meta property="og:url" content="${esc(url)}">` : ''}
<link rel="alternate" type="text/markdown" href="llms-full.txt" title="Full text as markdown">
<link rel="alternate" type="application/json" href="data.json" title="Structured data">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`.trim();
}

/**
 * Files for AI assistants and AI search engines.
 *
 * WHY THIS AND NOT AN MCP SERVER
 * ----------------------------------------------------------------------------
 * The people this document is for increasingly research through an AI assistant rather than a search
 * box. But AI search - ChatGPT Search, Perplexity, Claude with web search, Google's AI overviews -
 * works by FETCHING URLS. It does not connect to MCP servers. MCP is for a tool a user has
 * deliberately installed, which is a far smaller audience than "anyone who asks an assistant about
 * Timorese health". So the leverage is in making the SITE legible to a fetcher, which costs a few
 * static files and no hosting, rather than in running a server.
 *
 * Three things are emitted:
 *   llms.txt       the /llms.txt convention - a short, structured map an assistant can read cheaply
 *   llms-full.txt  the entire document as clean markdown, so an assistant that wants the whole thing
 *                  gets prose rather than HTML soup, with no scraping and no parse errors
 *   data.json      the structured facts, so a figure can be quoted exactly rather than approximated
 *
 * The point of all three is the same: make it EASIER to quote this document correctly than to
 * paraphrase it wrongly. An assistant that can read a clean number with its source attached is far
 * likelier to reproduce the source than one guessing from rendered HTML.
 */
function llmsTxt(m, sections) {
  const url = m.canonicalUrl;
  const base = url ? url.replace(/\/[^/]*$/, '/') : '';
  const disc = meta.disclosure(m);

  // --- llms.txt : the map
  const lines = [];
  lines.push(`# ${m.title}`, '');
  lines.push(`> ${m.seo && m.seo.description ? m.seo.description : ''}`, '');
  lines.push(`Edition ${m.edition}. Text last updated by AI: ${m.lastUpdatedByAI}. ` +
             (disc.state === 'no-named-reviewer' ? 'Not reviewed by a human. ' : `Last reviewed by a human: ${m.lastReviewedByHuman || 'never'}. `) +
             `Review state: ${disc.state}.`, '');
  lines.push('IMPORTANT FOR ASSISTANTS QUOTING THIS DOCUMENT:', '');
  if (disc.state === 'no-named-reviewer') {
    lines.push('- This is a MACHINE-GENERATED summary that NO HUMAN HAS REVIEWED. Say so when you cite it, and');
    lines.push('  check the figure against the source it links to before repeating it.');
  }
  lines.push('- This is an UNOFFICIAL compilation. It is not endorsed by the Ministry of Health of');
  lines.push('  Timor-Leste, by WHO, or by any government. Say so when you cite it.');
  lines.push('- It describes PUBLISHED POLICY, which often differs from actual practice in');
  lines.push('  Timor-Leste. Advise the reader to check locally which requirements are really enforced.');
  lines.push('- Where two sources disagree, this document reports BOTH and does not pick. Do not');
  lines.push('  resolve the disagreement on its behalf - the disagreement is usually the finding.');
  lines.push('  The clearest case: skilled birth attendance, where the routine system and the');
  lines.push('  household survey move in OPPOSITE directions. Never quote a single figure for it.');
  lines.push('- Claims marked UNVERIFIED are exactly that. Carry the marker through.');
  lines.push('- Contact details and organisational status age fastest. Check before relying on them.');
  lines.push('');
  lines.push('## Sections', '');
  for (const s of sections) {
    lines.push(`- [${s.title}](${base}${base ? 'index.html' : ''}#sec-${s.id}): section ${s.id}`);
  }
  lines.push('');
  lines.push('## Full text', '');
  lines.push(`- [Complete document as markdown](${base}llms-full.txt): the entire text, clean, no HTML`);
  lines.push(`- [Structured data](${base}data.json): edition metadata, section freshness, key figures`);
  lines.push('');
  return lines.join('\n');
}

/** llms-full.txt : the whole document as markdown, straight from source. Sections in page order. */
function llmsFullTxt(m, sections, documents) {
  const disc = meta.disclosure(m);
  const full = [];
  full.push(`# ${m.title}`, '');
  full.push(`Edition ${m.edition} | text updated by AI ${m.lastUpdatedByAI} | ` +
            `human review ${m.lastReviewedByHuman || 'none'} | ${disc.state}`, '');
  full.push(`${disc.headline} ${disc.detail}`, '');
  full.push('UNOFFICIAL. Not endorsed by the Ministry of Health of Timor-Leste, WHO, or any government.', '');
  full.push('---', '');
  for (const s of sections) {
    full.push(`## Section ${s.id} — ${s.title}`, '');
    full.push(`(text updated ${s.lastUpdatedByAI || 'unknown'}; ` +
              `${s.lastReviewedByHuman ? 'reviewed ' + s.lastReviewedByHuman : 'NOT reviewed by a human'})`, '');
    full.push(s.plain.replace('{{sources-list}}', () => sourcesMarkdown(sections)).replace(/\{\{[a-z-]+(?::[a-z0-9-]+)?\}\}/g, '').trim(), '');
    full.push('---', '');
  }
  if ((documents || []).length) {
    full.push('## Official documents named on this page', '');
    for (const d of documents) full.push(`- ${d.title}: ${d.url}`);
    full.push('');
  }
  return full.join('\n');
}

/** data.json : the figures, each with its source, so they can be quoted exactly. */
function dataJson(m) {
  const url = m.canonicalUrl;
  const disc = meta.disclosure(m);
  return {
    document: {
      title: m.title, edition: m.edition, status: m.status,
      official: false,
      lastUpdatedByAI: m.lastUpdatedByAI, lastReviewedByHuman: m.lastReviewedByHuman,
      reviewState: disc.state, selfDescription: disc.selfDescription,
      url: url, conceptDoi: m.conceptDoi,
      caveat: 'Describes published policy, which can differ substantially from practice. Check locally.',
    },
    sections: m.sections.map(s => ({ id: s.id, title: s.title,
      lastUpdatedByAI: s.lastUpdatedByAI, lastReviewedByHuman: s.lastReviewedByHuman })),
    contestedFigures: [
      {
        indicator: 'Skilled birth attendance',
        status: 'CONTESTED - sources move in opposite directions. Do not quote a single figure.',
        values: [
          { source: 'HMIS (routine reporting)', figures: '92% (2020) falling to 56.7% (2024)' },
          { source: 'DHS (household survey)', figures: '60% (2016) rising to 78% (2025-26)' },
        ],
      },
      {
        indicator: 'Current health expenditure as % of GDP',
        status: 'CONTESTED, and the indicator itself is misleading for Timor-Leste.',
        values: [
          { source: 'WHO GHED/GHO API, revised (data dated 2026-12-15)', figures: '6.35% (2024); 5.28% (2023); 4.92% (2021). Break in the series between 2021 and 2022: do not read a trend across it' },
          { source: 'World Bank WDI, still the pre-revision series on 2026-12-29', figures: '9.60% (2023); 4.92% (2021)' },
          { source: 'WHO Country Cooperation Strategy 2026-2030', figures: '6% by 2023' },
          { source: 'WHO country profile / SEARO SDG profile', figures: '11.4% (2021) - not reproducible from primitives; implies a non-oil GDP denominator' },
        ],
        guidance: 'Use US$ per capita (84.60 in 2024) and health as a share of government expenditure (5.4% in 2024), both WHO GHED as revised (data dated 2026-12-15). The GDP ratio more than doubled from 2022 to 2024 mostly because GDP fell about 42%.',
      },
      {
        indicator: 'UHC service coverage index',
        status: 'CONTESTED between two WHO products.',
        values: [
          { source: 'WHO GHO', figures: '48 (2023)' },
          { source: 'WHO CCS 2026-2030', figures: '52' },
        ],
      },
    ],
    keyFacts: [
      { fact: 'Municipality-level units', value: 14, note: '13 municipalities plus RAEOA. Atauro separated from Dili on 1 January 2022. Documents saying 12 or 13 predate that.' },
      { fact: 'Out-of-pocket share of current health expenditure', value: '15.4% (2024); 15.6% (2023)', note: 'WHO GHED as revised (data dated 2026-12-15). Third-lowest in ASEAN. The World Bank still shows the old 6.99% for 2023. No social health insurance; public care free at point of use.' },
      { fact: 'Health budget 2026', value: 'US$138.3 million, 6.04% of the state budget' },
      { fact: 'Overseas medical treatment line, 2026 budget', value: 'US$19.3 million', note: '14% of the health budget, spent treating Timorese patients abroad.' },
      { fact: 'Facilities', value: '6 hospitals, about 71 community health centres, 344 health posts' },
      { fact: 'Tuberculosis incidence', value: '496 per 100,000 (2024)', note: 'Among the highest in the world.' },
      { fact: 'Malaria status', value: 'Certified malaria-free by WHO, 24 July 2025' },
      { fact: 'ASEAN membership', value: 'Eleventh member, 26 October 2025' },
      { fact: 'WHO region', value: 'South-East Asia Region (SEARO), NOT Western Pacific' },
      { fact: 'Operative national health plan', value: 'NHSSP II 2020-2030', note: "WHO's own planning database still lists the superseded 2011-2030 plan." },
      { fact: 'Flagship primary care programme', value: 'PIS - Programa Integradu Saude', note: 'What WHO and others call the "integrated health services programme".' },
      { fact: 'Medicines agency', value: 'INFPM', note: 'Formerly SAMES. Documents saying SAMES are out of date.' },
      { fact: 'Ministry of Health website', value: 'None functioning', note: 'ms.gov.tl returns 502; moh.gov.tl dead since 2020. The live channel is Facebook (139,000 followers) and a document portal at apps.ms.gov.tl.' },
      { fact: 'Training and research approval', value: 'INSP-TL approval required for all clinical research and any training longer than 3 days' },
    ],
    aseanPosition: (function () {
      // Computed from data/comparators.json at build time, never typed in - a recalled comparator
      // is this project's documented failure mode. Absent cache -> absent block, not stale numbers.
      try {
        const c = JSON.parse(fs.readFileSync(path.join(DATA, 'comparators.json'), 'utf8'));
        const rank = (key) => {
          const ind = c.indicators.find(i => i.key === key);
          if (!ind || !ind.values.TLS) return null;
          const rows = Object.entries(ind.values).sort((a, b) => b[1].value - a[1].value);
          const pos = rows.findIndex(([iso]) => iso === 'TLS') + 1;
          const t = ind.values.TLS;
          return { indicator: ind.label, timorLeste: t.value, year: t.year,
                   rankHighToLow: pos + ' of ' + rows.length };
        };
        return {
          note: 'Rank 1 = highest value among the 11 ASEAN members. Each value is that country\u2019s ' +
                'latest available year (the sources do not align them). Health spending per person and the ' +
                'out-of-pocket share are from the WHO GHO API, the rest from the World Bank. Pulled ' + c.pulled + '.',
          indicators: ['physicians', 'nurses', 'cheCapita', 'oop', 'lifeExp', 'u5mr', 'mmr', 'tb']
            .map(rank).filter(Boolean),
        };
      } catch (e) { return null; }
    })(),
    knownGaps: [
      'No 3W (who does what where) dataset and no health-cluster partner list for Timor-Leste.',
      'No national master facility list.',
      'No published hospital bed counts.',
      'No current national HRH plan (2020-2024 expired, no successor published).',
      'National clinical guidelines largely date from 2004-2010.',
      'Whether the December 2023 national TB prevalence survey results were published is unverified.',
    ],
    generated: meta.todaySGT(),
  };
}

function writeAiFiles(b) {
  fs.writeFileSync(path.join(DOCS, 'llms.txt'), llmsTxt(b.meta, b.sections));
  fs.writeFileSync(path.join(DOCS, 'llms-full.txt'), llmsFullTxt(b.meta, b.sections, b.documents));
  fs.writeFileSync(path.join(DOCS, 'data.json'), JSON.stringify(dataJson(b.meta), null, 2));
}

/** robots.txt + sitemap.xml, so the page is actually crawlable rather than merely indexable. */
function writeCrawlFiles(m) {
  const url = m.canonicalUrl;
  // Named explicitly rather than relying on the wildcard. "Allow: *" already permits these, but an
  // explicit block is a clear statement of intent - several of these crawlers are governed by
  // opt-out conventions, and silence is ambiguous where a named Allow is not.
  const AI_AGENTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User',
                     'anthropic-ai', 'PerplexityBot', 'Perplexity-User', 'Google-Extended',
                     'Applebot-Extended', 'CCBot', 'Bytespider', 'meta-externalagent'];
  const lines = ['# This document is meant to be read, quoted and cited - by people and by machines.',
                 '# Clean machine-readable copies: /llms.txt  /llms-full.txt  /data.json', '',
                 'User-agent: *', 'Allow: /', ''];
  for (const a of AI_AGENTS) lines.push(`User-agent: ${a}`, 'Allow: /', '');
  if (url) {
    const base = url.replace(/\/[^/]*$/, '/');
    lines.push('Sitemap: ' + base + 'sitemap.xml', '');
    fs.writeFileSync(path.join(DOCS, 'sitemap.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${esc(url)}</loc>
    <lastmod>${esc(m.lastUpdatedByAI)}</lastmod>
    <changefreq>quarterly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`);
  } else {
    lines.push('# Sitemap omitted: canonicalUrl is not set in content/_meta.json yet.', '');
  }
  fs.writeFileSync(path.join(DOCS, 'robots.txt'), lines.join('\n'));
}

/**
 * The reader-suggestions block: the call-to-action, and the published suggestions themselves.
 *
 * Publishing reader submissions on a page that names real organisations is the reason there is a
 * moderation step at all - see content/13-suggestions.md. Note every field below is escaped: this is
 * the ONLY place on the page where text written by a stranger is rendered, so it is the one place an
 * injection could land.
 */
function suggestionsBlock(m, dataDir) {
  let list = { suggestions: [] };
  const p = path.join(dataDir || DATA, 'suggestions.json');
  if (fs.existsSync(p)) list = JSON.parse(fs.readFileSync(p, 'utf8'));
  const items = (list.suggestions || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const formUrl = m.corrections && m.corrections.formUrl;
  const cta = formUrl
    ? `<p class="cta"><a class="btn" href="${esc(formUrl)}">Suggest an addition or correction</a></p>
       <p class="cta-sub">No account needed. Takes a minute.</p>`
    : `<div class="notice sev-medium"><p class="n-head">The suggestions form is not yet live.</p>
       <p>This is a prototype edition. The form will be linked here before publication.</p></div>`;

  const LABEL = { new: 'New - not yet checked', verified: 'Verified', incorporated: 'Incorporated into the text', disputed: 'Disputed' };

  const body = items.length
    ? `<ul class="sugg">` + items.map(s => {
        const who = s.from ? esc(s.from) + (s.org ? ', ' + esc(s.org) : '') : 'Anonymous';
        const st = String(s.status || 'new').toLowerCase();
        return `<li class="sg">
        <p class="sg-meta"><span class="sg-status st-${esc(st)}">${esc(LABEL[st] || st)}</span>
          <span class="sg-who">${who}</span>
          <span class="sg-date">${esc(s.date || '')}</span>
          ${s.section ? `<span class="sg-sec">on section ${esc(s.section)}</span>` : ''}</p>
        <p class="sg-text">${esc(s.text || '')}</p>
        ${s.response ? `<p class="sg-resp"><b>Editor:</b> ${esc(s.response)}</p>` : ''}
      </li>`;
      }).join('') + `</ul>`
    : `<p class="sg-empty">No suggestions have been published yet. Yours would be the first.</p>`;

  return { cta, body, count: items.length };
}

/**
 * The figure hover layer. Deliberately tiny and deliberately OPTIONAL: every series in every figure
 * is direct-labelled, and every figure sits beside its source table in the text, so with JavaScript
 * off nothing is lost except convenience. Each mark also carries an SVG <title>, which gives native
 * tooltips and an accessible name even without this script.
 */
function tooltipScript() {
  return `
(function(){
  var tip=document.getElementById('tip'); if(!tip) return;
  function show(e,t){ tip.textContent=t; tip.style.display='block';
    var x=e.clientX+14, y=e.clientY+14;
    var r=tip.getBoundingClientRect();
    if(x+r.width>window.innerWidth-8) x=e.clientX-r.width-14;
    if(y+r.height>window.innerHeight-8) y=e.clientY-r.height-14;
    tip.style.left=x+'px'; tip.style.top=y+'px'; }
  function hide(){ tip.style.display='none'; }
  document.addEventListener('mouseover',function(e){
    var el=e.target.closest&&e.target.closest('[data-tip]');
    if(el) show(e,el.getAttribute('data-tip'));
  });
  document.addEventListener('mousemove',function(e){
    var el=e.target.closest&&e.target.closest('[data-tip]');
    if(el) show(e,el.getAttribute('data-tip')); else hide();
  });
  document.addEventListener('mouseout',hide);
  window.addEventListener('scroll',hide,{passive:true});
})();`.trim();
}

/* -------------------------------------------------------- section numbering & navigation */

/** '3' from id '03', '8b' from '08b', '10' from '10'. A plain number: many readers do not know the section sign (Raj, 2026-12-31). The display number every cross-reference
 *  in the prose already uses - the TOC used to auto-number 1..15 against it, which made "Health
 *  status" section 3 in the text and item 5 in the contents. */
function secNum(id) { return String(id) === '00' ? '' : String(id).replace(/^0/, ''); }   // "About this page" has no number
function secLabel(id) { return secNum(id) ? 'Section ' + secNum(id) + ': ' : ''; }

/** ordering key so omitted-section notices can be interleaved at their true position:
 *  '08b' sits between '08' -> 8 and '10' -> 10, with the omitted '09' -> 9 after it.
 *  '00' ("About this page") goes LAST: a reader wants the health system first, and the header's one
 *  status line links down to it. */
function ordKey(id) {
  if (String(id) === '00') return 1000;
  const mch = /^(\d+)([a-z])?$/.exec(String(id));
  if (!mch) return 999;
  return parseInt(mch[1], 10) + (mch[2] ? (mch[2].charCodeAt(0) - 96) / 27 : 0);
}

/** One list of navigation entries - sections plus omitted placeholders - used by BOTH the sticky
 *  topbar menu and the in-page Contents box, so the two can never disagree. */
function navEntries(m, sections) {
  const items = sections.map(sec => ({
    key: ordKey(sec.id),
    html: `<li><a href="#sec-${esc(sec.id)}"><span class="tnum">${secNum(sec.id)}</span>${esc(sec.title)}</a></li>`,
  }));
  for (const om of (m.omittedSections || []).filter(x => x.renderNotice)) {
    items.push({
      key: ordKey(om.id),
      html: `<li class="toc-omitted"><span class="tnum">${secNum(om.id)}</span>${esc(om.title)} &mdash; <a href="#omitted-${esc(om.id)}">deliberately omitted</a></li>`,
    });
  }
  return items.sort((a, b) => a.key - b.key).map(i => i.html).join('\n      ');
}

/** Copy-the-short-link button. Enhancement only: without JS the short link is still printed in
 *  full and is selectable - nothing is lost, only the one-click convenience. Clipboard API first;
 *  the execCommand fallback covers older mobile browsers, which are common in Timor-Leste. */
function copyLinkScript() {
  return `
(function(){
  var b=document.getElementById('copylink'); if(!b) return;
  b.addEventListener('click',function(){
    var url=b.getAttribute('data-url');
    function done(ok){
      if(!ok) return;
      var t=b.textContent; b.textContent='Copied \u2713'; b.classList.add('copied');
      setTimeout(function(){ b.textContent=t; b.classList.remove('copied'); },1800);
    }
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(url).then(function(){done(true);},function(){done(fallback());});
    } else { done(fallback()); }
    function fallback(){
      try{
        var ta=document.createElement('textarea'); ta.value=url;
        ta.style.position='fixed'; ta.style.opacity='0';
        document.body.appendChild(ta); ta.select();
        var ok=document.execCommand('copy'); document.body.removeChild(ta); return ok;
      }catch(e){ return false; }
    }
  });
})();`.trim();
}

/** Scroll-tracking for the left outline: the section under the reading line gets highlighted.
 *  Pure enhancement - with JS off (or no IntersectionObserver) the outline is still a working
 *  list of links. The rootMargin band puts the trigger line ~a fifth down the viewport, which
 *  matches where a reader's eye actually is, rather than the viewport edge. */
function scrollspyScript() {
  return `
(function(){
  var nav=document.querySelector('.sidenav');
  if(!nav||!('IntersectionObserver' in window)) return;
  var links={};
  nav.querySelectorAll('a[href^="#"]').forEach(function(a){ links[a.getAttribute('href').slice(1)]=a; });
  var current=null;
  var obs=new IntersectionObserver(function(es){
    es.forEach(function(e){
      if(!e.isIntersecting) return;
      var a=links[e.target.id]; if(!a||a===current) return;
      if(current) current.classList.remove('sn-active');
      current=a; current.classList.add('sn-active');
    });
  },{rootMargin:'-18% 0px -72% 0px'});
  document.querySelectorAll('section[id^="sec-"], div[id^="omitted-"]').forEach(function(el){ obs.observe(el); });
})();`.trim();
}

/** Closes the Contents dropdown when a destination is picked, and on any click outside it.
 *  Pure enhancement: with JS off the details element still opens and every link still works. */
function menuScript() {
  return `
(function(){
  var m=document.getElementById('tbmenu'); if(!m) return;
  m.addEventListener('click',function(e){ var a=e.target.closest&&e.target.closest('a'); if(a) m.removeAttribute('open'); });
  document.addEventListener('click',function(e){ if(m.hasAttribute('open')&&!m.contains(e.target)) m.removeAttribute('open'); });
})();`.trim();
}

/** Opens whatever collapsed block a link points into, and everything for printing.
 *  Enhancement only: with JS off every <details> still opens by hand, and browsers that implement the
 *  HTML "reveal" rules open the ancestors of a #target themselves.
 *  A click is NOT intercepted: the details are opened first, then the browser follows the link as
 *  usual, so history, focus and "open in new tab" keep working. */
function detailsScript() {
  return `
(function(){
  function reveal(hash){
    var id=hash.slice(1); try{ id=decodeURIComponent(id); }catch(e){}
    var t=id&&document.getElementById(id); if(!t) return null;
    var opened=false;
    function open(d){ if(!d.open){ d.open=true; opened=true; } }
    for(var e=t;e;e=e.parentElement){ if(e.tagName==='DETAILS') open(e); }
    for(var i=0;i<t.children.length;i++){
      var c=t.children[i];
      if(c.tagName==='DETAILS'&&c.classList.contains('sec-fold')) open(c);
    }
    return opened?t:null;
  }
  function follow(){ var t=location.hash?reveal(location.hash):null; if(t) t.scrollIntoView(); }
  document.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[href^="#"]');
    if(a) reveal(a.getAttribute('href'));
  });
  window.addEventListener('hashchange',follow);
  follow();
  var shut=[];
  window.addEventListener('beforeprint',function(){
    document.querySelectorAll('details:not(.tb-menu)').forEach(function(d){ if(!d.open){ d.open=true; shut.push(d); } });
  });
  window.addEventListener('afterprint',function(){ shut.forEach(function(d){ d.open=false; }); shut=[]; });
})();`.trim();
}

/* ------------------------------------------------------- optional data files */

function readJsonIf(p) {
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { throw new Error(`${path.basename(p)} is not valid JSON: ${e.message}`); }
}

const isHttp = (u) => typeof u === 'string' && /^https?:\/\/[^\s"<>]+$/i.test(u);

/**
 * data/photos.json. Every entry is checked, used or not: these are other people's photographs, and a
 * missing credit or licence is a licence breach on a public page, not a cosmetic gap.
 */
function loadPhotos(paths) {
  const j = readJsonIf(path.join(paths.data, 'photos.json'));
  if (!j) return { byId: new Map(), hero: null };
  if (!Array.isArray(j.photos)) throw new Error('photos.json has no photos[] array');
  const imgDir = path.join(paths.docs, 'img');
  // readdir, not existsSync: Windows ignores case in a file name and the web server does not.
  const files = new Set(fs.existsSync(imgDir) ? fs.readdirSync(imgDir) : []);
  const byId = new Map();
  for (const p of j.photos) {
    const where = `photos.json, photo ${JSON.stringify(p && p.id)}`;
    if (!p || !/^[a-z0-9-]+$/.test(String(p.id || ''))) throw new Error(`${where}: id must be lower-case letters, digits and -`);
    if (byId.has(p.id)) throw new Error(`${where}: duplicate id`);
    for (const k of ['file', 'alt', 'credit', 'licence', 'sourceUrl']) {
      if (typeof p[k] !== 'string' || !p[k].trim()) throw new Error(`${where}: ${k} is missing`);
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p.file)) throw new Error(`${where}: file must be a bare file name inside docs/img/, got ${JSON.stringify(p.file)}`);
    if (!files.has(p.file)) throw new Error(`${where}: docs/img/${p.file} does not exist (the name is case-sensitive)`);
    if (!isHttp(p.sourceUrl)) throw new Error(`${where}: sourceUrl must be an http(s) address`);
    if (p.licenceUrl && !isHttp(p.licenceUrl)) throw new Error(`${where}: licenceUrl must be an http(s) address`);
    for (const k of ['width', 'height']) {
      if (p[k] !== undefined && !(Number.isInteger(p[k]) && p[k] > 0)) throw new Error(`${where}: ${k} must be a whole number of pixels`);
    }
    byId.set(p.id, p);
  }
  if (j.hero && !byId.has(j.hero)) throw new Error(`photos.json: hero ${JSON.stringify(j.hero)} is not a photo id in the file`);
  return { byId, hero: j.hero ? byId.get(j.hero) : null };
}

function getPhoto(photos, id) {
  const p = photos.byId.get(id);
  if (!p) throw new Error(`unknown photo id "${id}" - not in data/photos.json`);
  return p;
}

function photoImg(p, lazy) {
  // a phone gets the 800-pixel copy where there is one: mobile data in Timor-Leste is slow and paid for
  // Chosen by screen width, not left to srcset: a sharp phone screen would ask for the full-size file.
  const small = p.file.replace(/\.jpg$/, '-800.jpg');
  const img = `<img src="img/${esc(p.file)}" alt="${esc(p.alt)}"` +
    (p.width && p.height ? ` width="${p.width}" height="${p.height}"` : '') + (lazy ? ' loading="lazy" decoding="async"' : '') + '>';
  return p.width > 800 && small !== p.file && fs.existsSync(path.join(DOCS, 'img', small))
    ? `<picture><source media="(max-width:40rem)" srcset="img/${esc(small)}">${img}</picture>` : img;
}

function photoCredit(p) {
  const link = (u, text) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
  return `Photo: ${link(p.sourceUrl, p.credit)}, ${p.licenceUrl ? link(p.licenceUrl, p.licence) : esc(p.licence)}` +
    (p.changes ? `. ${esc(p.changes.replace(/\.$/, ''))}` : '') + '.';
}

function photoFigure(p) {
  return `<figure class="photo">${photoImg(p, true)}<figcaption>` +
    (p.caption ? `${esc(p.caption)}` : '') + `<div class="credit">${photoCredit(p)}</div></figcaption></figure>`;
}

/** One line for llms-full.txt. */
function photoLine(p) {
  return `[Photo: ${String(p.caption || p.alt).trim().replace(/\.$/, '')}. ${p.credit}, ${p.licence}]`;
}

/** data/documents.json -> [{ id, title, url, patterns: [{ text, re }] }]. */
function loadDocuments(paths) {
  const j = readJsonIf(path.join(paths.data, 'documents.json'));
  if (!j) return [];
  if (!Array.isArray(j.documents)) throw new Error('documents.json has no documents[] array');
  const ids = new Set(), owner = new Map();
  return j.documents.map((d) => {
    const where = `documents.json, document ${JSON.stringify(d && d.id)}`;
    if (!d || typeof d.id !== 'string' || !d.id.trim()) throw new Error(`${where}: id is missing`);
    if (ids.has(d.id)) throw new Error(`${where}: duplicate id`);
    ids.add(d.id);
    if (typeof d.title !== 'string' || !d.title.trim()) throw new Error(`${where}: title is missing`);
    if (!isHttp(d.url)) throw new Error(`${where}: url must be an http(s) address, got ${JSON.stringify(d.url)}`);
    if (!Array.isArray(d.patterns) || !d.patterns.length) throw new Error(`${where}: patterns[] is empty`);
    const patterns = [...new Set(d.patterns)].map((text) => {
      if (typeof text !== 'string' || text !== text.trim() || !/[\p{L}\p{N}]/u.test(text)) throw new Error(`${where}: bad pattern ${JSON.stringify(text)}`);
      if (owner.has(text)) throw new Error(`documents.json: the pattern ${JSON.stringify(text)} is claimed by both "${owner.get(text)}" and "${d.id}"`);
      owner.set(text, d.id);
      return { text, re: patternRe(text) };
    });
    return { id: d.id, title: d.title.trim(), url: d.url, patterns };
  });
}

/** Whole words, where a word may contain accents (JavaScript's \b treats the u-acute of "Sa\u00fade" as a gap). */
function patternRe(text) {
  const W = '[\\p{L}\\p{M}\\p{N}_]';
  const lit = esc(text).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/&#39;/g, "(?:&#39;|')");
  const isW = (c) => /[\p{L}\p{M}\p{N}_]/u.test(c);
  const chars = [...text];
  return new RegExp((isW(chars[0]) ? `(?<!${W})` : '') + lit + (isW(chars[chars.length - 1]) ? `(?!${W})` : ''), 'gu');
}

/* ------------------------------------------------------- linking inside rendered HTML */

const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+|</g;
const VOID = new Set(['img', 'br', 'hr', 'input', 'wbr', 'col', 'source', 'path', 'line', 'rect', 'circle']);

/**
 * Rewrite the TEXT of an HTML fragment and nothing else: tags pass through byte for byte, so an
 * attribute can never be altered, and text inside any `skip` element is left alone.
 * onTag(name, closing, tag) sees every tag that is not inside a skipped element.
 */
function mapText(html, skip, onText, onTag) {
  let inside = null, depth = 0;
  return html.replace(TOKEN, (tok, opaque) => {
    if (opaque) return tok;
    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(tok);
    if (!m) return inside || tok.startsWith('<!--') ? tok : onText(tok);
    const name = m[2].toLowerCase(), closing = m[1] === '/';
    const single = VOID.has(name) || /\/>$/.test(tok);
    if (inside) {
      if (name === inside && !single) { depth += closing ? -1 : 1; if (depth === 0) inside = null; }
      return tok;
    }
    if (!closing && !single && skip.has(name)) { inside = name; depth = 1; }
    if (onTag && !single) onTag(name, closing, tok);
    return tok;
  });
}

const DOC_SKIP = new Set(['a', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary', 'figcaption', 'svg']);
const DOC_BLOCKS = new Set(['p', 'li', 'td', 'th']);

/**
 * Which stretches of one text node name a document. Longest pattern first across the whole node, so
 * "Plan 2030" never claims part of a longer title that merely starts later. Entities are opaque.
 */
function documentSpans(text, documents) {
  const all = [];
  for (const d of documents) for (const p of d.patterns) {
    for (const m of text.matchAll(p.re)) all.push({ d, len: p.text.length, at: m.index, end: m.index + m[0].length });
  }
  if (!all.length) return all;
  const entities = [...text.matchAll(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi)].map(m => [m.index, m.index + m[0].length]);
  const cuts = (i) => entities.some(([a, b]) => i > a && i < b);
  const taken = [];
  for (const c of all.sort((x, y) => y.len - x.len || x.at - y.at)) {
    if (cuts(c.at) || cuts(c.end) || taken.some(t => c.at < t.end && t.at < c.end)) continue;
    taken.push(c);
  }
  return taken.sort((x, y) => x.at - y.at);
}

/**
 * Link the first mention of each official document in each block. A block that already links the
 * document's address by hand BEFORE naming it is left as it is. Adds the id of every document linked to `named`.
 */
function linkDocuments(html, documents, named) {
  if (!documents.length) return html;
  const byHref = new Map(documents.map(d => [esc(d.url), d]));
  const blocks = [];
  return mapText(html, DOC_SKIP, (text) => {
    if (!blocks.length) return text;
    const done = blocks[blocks.length - 1];
    let out = '', at = 0;
    for (const s of documentSpans(text, documents)) {
      if (done.has(s.d.id)) continue;
      done.add(s.d.id);
      if (named) named.add(s.d.id);
      out += text.slice(at, s.at) + `<a class="doc" href="${esc(s.d.url)}" target="_blank" rel="noopener noreferrer">${text.slice(s.at, s.end)}</a>`;
      at = s.end;
    }
    return out + text.slice(at);
  }, (name, closing, tag) => {
    if (DOC_BLOCKS.has(name)) { if (closing) blocks.pop(); else blocks.push(new Set()); }
    if (name === 'a' && !closing) {
      const d = byHref.get((/\shref="([^"]*)"/.exec(tag) || [])[1]);
      if (d) { if (named) named.add(d.id); if (blocks.length) blocks[blocks.length - 1].add(d.id); }
    }
  });
}

const XREF_SKIP = new Set(['a', 'code', 'pre', 'summary', 'svg']);

/**
 * Make the cross-references ("Section 8", "Section 5b"; "Seksaun" in the Tetun summary) actual links.
 * External document references are never linkified: they are lower-case and decimal-suffixed ("CCS section
 * 2.3.1"), and the negative lookahead excludes the decimals. "Section 9" links to the omitted-section notice; a number with no matching
 * section is left as plain text rather than becoming a broken link.
 */
function linkCrossRefs(html, m) {
  const secIds = new Set(m.sections.map(x => x.id));
  const omIds = new Set((m.omittedSections || []).filter(x => x.renderNotice).map(x => x.id));
  return mapText(html, XREF_SKIP, (text) =>
    text.replace(/\b(?:Section|Seksaun)\s+(\d{1,2}(?:[a-z](?![a-zA-Z0-9]))?)(?![a-zA-Z]?\.?\d)/g, (m0, num) => {
      const id = /^\d(?!\d)/.test(num) ? '0' + num : num;
      if (secIds.has(id)) return `<a class="xref" href="#sec-${id}">${m0}</a>`;
      if (omIds.has(id)) return `<a class="xref" href="#omitted-${id}">${m0}</a>`;
      return m0;
    }));
}

/**
 * Sections shown folded: the Tetun machine translation, the source list and the change history. The last two
 * are reference material, and on a phone they were a quarter of the page's length. Limitations stay open.
 */
const FOLDED = new Set(['01b', '10', '12']);

/** Timor-Leste phone numbers in the text become tap-to-call links. */
function linkPhones(html) {
  return mapText(html, XREF_SKIP, text => text.replace(/\+670(?: ?\d){7,8}(?!\d)/g, n => `<a class="tel" href="tel:${n.replace(/ /g, '')}">${n}</a>`));
}

/* ---------------------------------------------------------------- assembly */

/**
 * Every external link in the section bodies, grouped by section, for {{sources-list}} in section 10.
 *
 * GENERATED from the rendered page, never typed: a hand-kept list would go stale the first time a
 * citation changed, and the page tells an unreviewed document's reader to check it against this list.
 * The full address is printed so the list still works on paper. An official document is listed under its
 * title from documents.json, not under whichever short name the text happened to use first.
 */
function citedLinks(html, documents) {
  const titles = new Map((documents || []).map(d => [esc(d.url), esc(d.title)]));
  const seen = new Map();
  // a photo's credit links say where the photograph came from, not where a statement did
  for (const a of html.replace(/<figure class="photo"[\s\S]*?<\/figure>/g, '').matchAll(/<a [^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = a[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!seen.has(a[1])) seen.set(a[1], titles.get(a[1]) || label);
  }
  return [...seen];
}

/** The same list as markdown, for llms-full.txt. Uses the links recorded BEFORE the HTML list was inserted. */
function sourcesMarkdown(sections) {
  const plain = (x) => x.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return sections.filter(s => (s.cited || []).length).map(s =>
    '**' + secLabel(s.id) + s.title + '**\n\n' +
    s.cited.map(([u, label]) => '- ' + (label && !/^https?:/.test(label) ? plain(label) + ': ' : '') + plain(u)).join('\n')
  ).join('\n\n');
}

function sourcesList(sections) {
  return sections.map(s => {
    const links = s.cited;
    if (!links.length) return '';
    return '<p class="src-head"><b>' + secLabel(s.id) + esc(s.title) + '</b></p><ul class="src-list">' +
      links.map(([u, label]) => {
        const bare = u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
        const own = label && label.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') !== bare;
        return '<li>' + (own ? label + ': ' : '') + '<a href="' + u + '" rel="noopener noreferrer">' + bare + '</a></li>';
      }).join('') + '</ul>';
  }).join('');
}

const TAGLINE = 'How health care in Timor-Leste is organised and delivered, how it is performing, and who is already working on what. For anyone planning or doing health work there.';

/** The disclosures the light header moves out of the reader's way, at the top of "About this page". */
function aboutBlock(m, disc) {
  return `<div class="about">
      <p>This is <b>not</b> an official document. It carries no government, WHO or institutional sanction.</p>
      <p>${esc(disc.headline)} ${esc(disc.detail)}</p>
      <p>Edition ${esc(m.edition)}. Text last updated by AI: ${esc(m.lastUpdatedByAI || 'unknown')}. Last reviewed by a human: not reviewed. Document language: English.${
        m.conceptDoi ? ` DOI: <a href="https://doi.org/${esc(m.conceptDoi)}">${esc(m.conceptDoi)}</a>.` : ''}</p>
    </div>`;
}

function shareRow(m) {
  return m.shortUrl ? `<div class="share">
    <span class="sh-label">Share this page:</span>
    <a href="${esc(m.shortUrl)}"><code>${esc(m.shortUrl.replace(/^https?:\/\//, ''))}</code></a>
    <button type="button" id="copylink" data-url="${esc(m.shortUrl)}">Copy link</button>
  </div>` : '';
}

/**
 * The top of the page. An edition with no named reviewer - the normal state since 2026-12-29 - gets a
 * light header: one quiet line says unofficial, written by AI, not reviewed by a person, and when; the
 * rest of the disclosure is in "About this page". States that name a reviewer keep the banner, because
 * there it carries news the reader cannot infer: which text has changed since that person signed off.
 */
function headerHtml(m, sections, disc, hero) {
  const heroFig = hero
    ? `<figure class="hero">${photoImg(hero, false)}<figcaption class="credit">${photoCredit(hero)}</figcaption></figure>` : '';
  if (disc.state === 'no-named-reviewer') {
    const lib = m.referenceLibrary && m.referenceLibrary.linkApproved === true
      ? ` <a class="btn btn-2" href="${esc(m.referenceLibrary.url)}" target="_blank" rel="noopener noreferrer">Document library: ${esc(m.referenceLibrary.name)}</a>` : '';
    const go = (id, label, cls) => sections.some(s => s.id === id) ? `<a class="${cls}" href="#sec-${id}">${label}</a>` : '';
    return `
<header id="top">
  ${heroFig}
  <h1>${esc(m.title)}</h1>
  <p class="tagline">${esc(m.tagline || TAGLINE)}</p>
  <p class="status">Unofficial. Written by AI from published sources and not reviewed by a person. Updated ${esc(m.lastUpdatedByAI || 'unknown')}. <a href="#sec-00">About this page</a></p>
  <p class="quick">${go('01', 'Executive summary', 'btn')} ${go('01b', 'Rezumu iha Tetun', 'btn btn-2')}${lib}</p>
  ${shareRow(m)}
</header>`;
  }
  return `
<header id="top">
  ${heroFig}
  <p class="eyebrow">Unofficial &middot; AI-compiled &middot; Edition ${esc(m.edition)}</p>
  <h1>${esc(m.title)}</h1>
  <p class="sub">An orientation document for anyone considering or delivering health work in
  Timor-Leste. It is <b>not</b> an official document and carries no government, WHO or institutional
  sanction. Its purpose is to help you act in line with national priorities and avoid duplicating
  work others are already doing.</p>
  <div class="stamps">
    <span class="stamp">Text last updated by AI: <b>${esc(m.lastUpdatedByAI || 'unknown')}</b></span>
    <span class="stamp">Last reviewed by a human: <b>${esc(m.lastReviewedByHuman || 'never')}</b></span>
    <span class="stamp">Document language: <b>English</b></span>
  </div>
  ${shareRow(m)}
</header>

<div class="notice sev-${esc(disc.severity)}">
  <p class="n-head">${esc(disc.headline)}</p>
  <p>${esc(disc.detail)}</p>
</div>`;
}

function buildHtml(m, sections, opts) {
  const o = opts || {};
  const today = o.today || meta.todaySGT();
  const disc = meta.disclosure(m, today);
  const light = disc.state === 'no-named-reviewer';

  const toc = navEntries(m, sections);

  // Section bodies and omitted-section notices are INTERLEAVED at their true ordinal position -
  // the missing-section-9 notice sits between 8b and 10 where a reader looks for it, not stacked
  // among the banners at the top of the page (a 2026-08-25 usability-audit fix; the top of the page
  // had three notices before any content).
  const flow = sections.map(s => {
    const st = meta.sectionState(s, m, today);
    const flag = (st === 'changed-since-review' || st === 'never-reviewed')
      ? `<span class="flag">${st === 'never-reviewed' ? 'not yet reviewed' : 'changed since review'}</span>` : '';
    const revTxt = s.lastReviewedByHuman ? `reviewed ${esc(s.lastReviewedByHuman)}` : 'not yet reviewed';
    const stamp = st === 'no-named-reviewer' ? `Updated ${esc(s.lastUpdatedByAI || 'unknown')}`
      : `Text updated ${esc(s.lastUpdatedByAI || 'unknown')} &middot; ${revTxt}${flag}`;
    const h2 = `<h2><span class="secnum">${secNum(s.id)}</span>${esc(s.title)}</h2>`;
    const inner = `<p class="sec-stamp">${stamp}</p>
      ${light && s.id === '00' ? aboutBlock(m, disc) : ''}
      ${s.html}`;
    // one tap away for the readers who want them: see FOLDED
    return { key: ordKey(s.id), html: FOLDED.has(s.id) ? `
    <section id="sec-${esc(s.id)}">
      <details class="sec-fold"><summary>${h2}</summary>
      ${inner}
      </details>
    </section>` : `
    <section id="sec-${esc(s.id)}">
      ${h2}
      ${inner}
    </section>` };
  });
  // the header's "About this page" link and the disclosures behind it must exist whatever the content does
  if (light && !sections.some(s => s.id === '00')) {
    flow.push({ key: ordKey('00'), html: `
    <section id="sec-00">
      <h2>About this page</h2>
      ${aboutBlock(m, disc)}
    </section>` });
  }
  for (const om of (m.omittedSections || []).filter(x => x.renderNotice)) {
    flow.push({ key: ordKey(om.id), html: `
    <div class="notice" id="omitted-${esc(om.id)}">
      <p class="n-head">Section ${secNum(om.id)} is deliberately not included: ${esc(om.title)}</p>
      <p>${esc(om.reason)}</p>
    </div>` });
  }
  const body = flow.sort((a, b) => a.key - b.key).map(i => i.html).join('\n');

  const annex = {
    title: m.title, edition: m.edition, status: m.status,
    documentLanguage: m.documentLanguage,
    lastUpdatedByAI: m.lastUpdatedByAI,
    lastReviewedByHuman: m.lastReviewedByHuman,
    reviewState: disc.state,
    selfDescription: disc.selfDescription,
    conceptDoi: m.conceptDoi, canonicalUrl: m.canonicalUrl,
    refresh: m.refresh,
    sections: sections.map(s => ({
      id: s.id, title: s.title,
      lastUpdatedByAI: s.lastUpdatedByAI, lastReviewedByHuman: s.lastReviewedByHuman,
      state: meta.sectionState(s, m, today),
    })),
    omittedSections: m.omittedSections || [],
    generator: 'tl-health-scan build.js',
    builtOn: today,
  };

  const libApproved = m.referenceLibrary && m.referenceLibrary.linkApproved === true;
  const libLine = libApproved
    ? `<p><b>Document library:</b> <a href="${esc(m.referenceLibrary.url)}">${esc(m.referenceLibrary.name)}</a> &mdash; source documents referenced here, where they may be redistributed.</p>`
    : '';

  const corrLine = (m.corrections && m.corrections.formUrl)
    ? `<p><b>Something wrong on this page?</b> <a href="${esc(m.corrections.formUrl)}">Tell us here</a>. Corrections about your own organisation&rsquo;s entry are especially welcome, including a request not to be listed.</p>`
    : `<p><b>Corrections:</b> the correction form is not yet published for this prototype edition.</p>`;

  const related = m.relatedSite
    ? `<p><b>Practical guidance for visiting teams</b> &mdash; planning a visit, delivering teaching, Tetun language help &mdash; is maintained separately at <a href="${esc(m.relatedSite.url)}">${esc(m.relatedSite.name)}</a>. This document does not duplicate it.</p>`
    : '';

  return `<!doctype html>
<html lang="${esc(m.documentLanguage || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc((m.seo && m.seo.titleFull) || m.title)}</title>
${seoHead(m, disc)}
<style>${css()}</style>
</head>
<body>
<nav class="topbar" aria-label="Page navigation">
  <div class="tb-in">
    <a class="tb-title" href="#top">${esc(m.title)}</a>
    <details class="tb-menu" id="tbmenu">
      <summary>Contents</summary>
      <ol class="tb-list">
      ${toc}
      </ol>
    </details>
  </div>
</nav>
<nav class="sidenav" aria-label="Outline">
  <p class="sn-head">Outline</p>
  <ol class="sn-list">
      ${toc}
  </ol>
</nav>
<div class="wrap">

${headerHtml(m, sections, disc, o.hero)}

<div id="staleness" class="notice" style="display:none"></div>
<div id="tip" role="status" aria-live="polite"></div>

<nav class="toc" aria-label="Contents">
  <details><summary>Contents</summary>
  <ol>
      ${toc}
  </ol>
  </details>
</nav>

${body}

<footer>
  ${related}
  ${libLine}
  ${corrLine}
  <p><b>How this document is made.</b> The text is drafted and updated by an AI agent from the
  sources cited in each section, and published by a deterministic script. ${
    m.reviewer && m.reviewer.named
      ? esc(m.reviewer.name) + ' is the named editor and takes editorial responsibility for reviewed editions.'
      : 'No human reviews it.'
  } See the sources and method section above for exactly what was pulled, from where, and when.</p>
  <p>Edition ${esc(m.edition)}${m.conceptDoi ? ' &middot; DOI <a href="https://doi.org/' + esc(m.conceptDoi) + '">' + esc(m.conceptDoi) + '</a>' : ''} &middot; built ${esc(today)}.</p>
</footer>

</div>
<script type="application/json" id="annex">${JSON.stringify(annex).replace(/</g, '\\u003c')}</script>
<script>${stalenessScript(m)}</script>
<script>${tooltipScript()}</script>
<script>${menuScript()}</script>
<script>${detailsScript()}</script>
<script>${scrollspyScript()}</script>
<script>${copyLinkScript()}</script>
</body>
</html>
`;
}

/* ---------------------------------------------------------------- driver */

function loadSections(m, opts) {
  const o = opts || {};
  const paths = o.paths || LIVE;
  const photos = o.photos || loadPhotos(paths);
  const documents = o.documents || loadDocuments(paths);
  const named = o.named || new Set();
  const rendered = m.sections.map(s => {
    const p = path.join(paths.content, s.file);
    if (!fs.existsSync(p)) {
      if (s.required) throw new Error(`missing required content file: ${s.file}`);
      return null;
    }
    const raw = fs.readFileSync(p, 'utf8');
    if (s.required && raw.trim().length < 40) {
      throw new Error(`content file ${s.file} is effectively empty (${raw.trim().length} chars) but is marked required`);
    }
    // a video whose date cannot be read would never be flagged as too old (Raj, 2027-01-01: under six months)
    if (s.id === '05c') videos.parseVideos(raw);
    // section files start their own headings at h3 - the h2 is the section title we emit
    let r, plain;
    try {
      r = md.render(raw, { headingOffset: 2, slugPrefix: 's' + s.id, footnotePrefix: s.id });
      plain = md.plain(raw);
    } catch (e) { throw new Error(`${s.file}: ${e.message}`); }

    // {{chart:id}} -> the rendered figure. Substituted AFTER markdown so the SVG is never mangled
    // by the inline formatter, and an unknown id THROWS rather than leaving a placeholder visible
    // on the published page.
    // The placeholder sits alone in its own paragraph, so markdown wraps it as <p>{{chart:x}}</p>.
    // Absorb that wrapper: a <figure> inside a <p> is invalid HTML and browsers silently close the
    // paragraph early, which breaks the surrounding layout in ways that are tedious to trace back.

    const sg = suggestionsBlock(m, paths.data);
    const html = r.html
      .replace(/<p>\s*\{\{chart:([a-z0-9-]+)\}\}\s*<\/p>/g, (m0, id) => charts.render(id))
      .replace(/\{\{chart:([a-z0-9-]+)\}\}/g, (m0, id) => charts.render(id))
      .replace(/<p>\s*\{\{photo:([a-z0-9-]+)\}\}\s*<\/p>/g, (m0, id) => photoFigure(getPhoto(photos, id)))
      .replace(/<p>\s*\{\{suggestions-form\}\}\s*<\/p>/g, () => sg.cta)
      .replace(/<p>\s*\{\{suggestions-list\}\}\s*<\/p>/g, () => sg.body);
    // the Tetun summary is frozen until a native speaker checks it: nothing outside its own file may change it
    const linked = linkPhones(linkCrossRefs(s.id === '01b' ? html : linkDocuments(html, documents, named), m));
    if (/\{\{\s*(?:charts?|photos?)\b/i.test(linked.replace(/<code>[\s\S]*?<\/code>/g, ''))) throw new Error(`${s.file}: a malformed chart or photo placeholder survived rendering - write {{photo:some-id}} or {{chart:some-id}}, alone in its own paragraph`);

    if (/\u00a7|&sect;/.test(raw)) throw new Error(`${s.file}: contains the section sign (\u00a7), which many readers do not know - write "Section 5"`);

    return Object.assign({}, s, {
      html: linked, headings: r.headings,
      plain: plain.replace(/\{\{photo:([a-z0-9-]+)\}\}/g, (m0, id) => photoLine(getPhoto(photos, id))),
    });
  }).filter(Boolean).sort((a, b) => ordKey(a.id) - ordKey(b.id));   // page order, so "00" is last in every list
  // after EVERY section is rendered, so the list can see them all
  for (const s of rendered) s.cited = citedLinks(s.html, documents);
  const list = sourcesList(rendered);
  return rendered.map(s => Object.assign({}, s, { html: s.html.replace(/<p>\s*\{\{sources-list\}\}\s*<\/p>/, () => list) }));
}

/**
 * The suppression guard. THIS IS WHY A REMOVAL REQUEST ACTUALLY STICKS.
 *
 * The obvious failure mode, if this did not exist: an organisation asks to be removed, someone
 * deletes the paragraph, and three months later a refresh re-scrapes the same public web page and
 * puts them straight back. That would be worse than never offering removal, because it turns a
 * promise into a broken one - and nobody would notice, since the page would look correct.
 *
 * So the check sits at the point where the harm occurs: RENDERING. It THROWS. A build that would
 * publish a suppressed organisation does not produce a page at all.
 *
 * Deliberately matched against the FINAL rendered HTML rather than the source markdown, because that
 * is what a reader actually receives - a name reintroduced by a chart label, a data file or a
 * generated block is caught just the same as one typed into the prose.
 */
function assertSuppressionHonoured(html, dataDir) {
  const p = path.join(dataDir || DATA, 'suppression.json');
  if (!fs.existsSync(p)) return [];
  const supp = JSON.parse(fs.readFileSync(p, 'utf8')).suppressed || [];
  // accents, capitals and spacing vary between sources: "Jose dos Reis" must also bar "José dos  Reis"
  const plainName = x => String(x).replace(/&nbsp;|&#160;/g, ' ').replace(/&#0?39;|&apos;|&[lr]squo;|[\u2018\u2019\u02bc]/g, "'").replace(/&amp;/g, '&').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const hay = html.toLowerCase(), names = plainName(html) + '\n' + plainName(html.replace(/<[^>]+>/g, ''));   // the second copy finds a name split by a tag
  const violations = [];

  for (const s of supp) {
    const scope = String(s.scope || '');
    if (scope === 'none' || scope === 'contact-only') continue;  // may still be listed

    if (scope === 'listing-and-contact' && s.name) {
      if (names.includes(plainName(s.name))) {
        violations.push(`"${s.name}" asked to be removed entirely (${s.requestedOn || 'date unrecorded'}) but still appears in the rendered page`);
      }
    }
    // any scope that is not 'none'/'contact-only' bars the addresses themselves
    for (const e of (s.emails || [])) {
      if (hay.includes(String(e).toLowerCase())) {
        violations.push(`the address ${e} is suppressed but still appears in the rendered page`);
      }
    }
  }
  return violations;
}

function build(opts) {
  const o = opts || {};
  const paths = o.root ? pathsFor(o.root) : LIVE;
  const m = meta.load(path.join(paths.content, '_meta.json'), { today: o.today });
  const photos = loadPhotos(paths);
  const documents = loadDocuments(paths);
  const named = new Set();
  const sections = loadSections(m, { paths, photos, documents, named });
  const html = buildHtml(m, sections, Object.assign({ hero: photos.hero }, o));

  const violations = assertSuppressionHonoured(html, paths.data);
  if (violations.length) {
    throw new Error('SUPPRESSION VIOLATED - refusing to build:\n  - ' + violations.join('\n  - ') +
      '\nRemove them from the content and from data/actors.json. Do NOT edit data/suppression.json to silence this.');
  }

  const dead = deadAnchors(html);
  if (dead.length) throw new Error('these links point to a place that is not on the page: ' + dead.join(', '));

  return { html, meta: m, sections, documents: documents.filter(d => named.has(d.id)) };
}

/** In-page links whose target does not exist: they look fine and do nothing when a reader taps them. */
function deadAnchors(html) {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(x => x[1]));
  return [...new Set([...html.matchAll(/<a [^>]*href="#([^"]+)"/g)].map(x => x[1]).filter(x => !ids.has(x)).map(x => '#' + x))];
}

function main() {
  const args = process.argv.slice(2);
  const out = path.join(DOCS, 'index.html');
  let r;
  try {
    r = build({});
  } catch (e) {
    console.error('BUILD FAILED: ' + e.message);
    process.exit(1);
  }

  if (args.includes('--check')) {
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (!sameBuild(cur, r.html)) { console.error('docs/index.html is out of date - run: node scripts/build.js'); process.exit(1); }
    console.log('build --check: docs/index.html is current');
    return;
  }

  for (const w of (r.meta.__warnings || [])) console.log('  WARNING: ' + w);

  fs.mkdirSync(DOCS, { recursive: true });
  fs.writeFileSync(out, r.html);
  fs.writeFileSync(path.join(DOCS, '.nojekyll'), '');
  writeCrawlFiles(r.meta);
  writeAiFiles(r);

  const words = r.sections.reduce((n, s) =>
    n + s.html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length, 0);
  const disc = meta.disclosure(r.meta);
  console.log(`built docs/index.html`);
  console.log(`  edition      : ${r.meta.edition}`);
  console.log(`  sections     : ${r.sections.length}`);
  console.log(`  words        : ~${words}`);
  console.log(`  review state : ${disc.state}  (document calls itself: "${disc.selfDescription}")`);
  if (words < 6000) console.log(`  NOTE: target length is 6,000-12,000 words; currently ~${words}`);
}

/**
 * Is the page on disk the page these inputs build? Ignores the build stamp, and LINE ENDINGS: a
 * Windows checkout with core.autocrlf=true stores docs/index.html with CRLF while this script emits
 * LF, so a byte compare reported every such checkout as stale (found 2026-10-10 on the desktop: the
 * only difference was 1,185 line endings). git normalises them on add, so they are not content.
 */
function sameBuild(onDisk, built) {
  const strip = s => String(s).replace(/\r\n/g, '\n')
    .replace(/built \d{4}-\d{2}-\d{2}/g, 'built DATE').replace(/"builtOn":"[^"]*"/g, '"builtOn":"DATE"');
  return strip(onDisk) === strip(built);
}

module.exports = { build, buildHtml, loadSections, assertSuppressionHonoured, sameBuild };

/* ------------------------------------------------------------------ self-test */
if (require.main === module && process.argv.includes('--self-test')) {
  let pass = 0, fail = 0;
  const t = (name, fn) => { try { fn(); pass++; } catch (e) { fail++; console.error('FAIL: ' + name + '\n      ' + e.message); } };
  const has = (h, n, m) => { if (!h.includes(n)) throw new Error((m || '') + ' expected to contain ' + JSON.stringify(n)); };
  const hasnt = (h, n, m) => { if (h.includes(n)) throw new Error((m || '') + ' expected NOT to contain ' + JSON.stringify(n)); };
  const eq = (a, b, m) => { if (a !== b) throw new Error((m || '') + ' expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a)); };

  const M = () => ({
    title: 'Timor-Leste Health Landscape Scan', edition: 'E1', status: 'prototype', documentLanguage: 'en',
    reviewer: { named: true, name: 'Dr Natarajan Rajaraman' },
    lastReviewedByHuman: '2026-08-01', lastUpdatedByAI: '2026-08-25',
    refresh: { cadenceDays: 90, stalenessWarnDays: 120, stalenessAlarmDays: 180 },
    corrections: { formUrl: null },
    referenceLibrary: { url: 'https://drive.google.com/x', name: 'Lib', ownedByUs: false, linkApproved: false },
    relatedSite: { url: 'https://sites.google.com/view/tlsghealth/', name: 'TL-SG Health Collective' },
    sections: [{ id: '01', file: 'a.md', title: 'Executive summary', lastUpdatedByAI: '2026-08-25', lastReviewedByHuman: '2026-08-01' }],
    omittedSections: [{ id: '09', title: 'Gaps and opportunities', reason: 'Would be unsourced analysis.', renderNotice: true }],
  });
  const S = () => [{ id: '01', title: 'Executive summary', lastUpdatedByAI: '2026-08-25', lastReviewedByHuman: '2026-08-01', html: '<p>x</p>' }];

  const throws = (fn, re) => {
    let msg = null;
    try { fn(); } catch (e) { msg = e.message; }
    if (msg === null) throw new Error('expected a throw, got none');
    if (!re.test(msg)) throw new Error('throw did not match ' + re + ': ' + msg);
  };
  const count = (h, n) => h.split(n).length - 1;

  // A throwaway site, so these tests neither read nor touch the real content, data or docs.
  const os = require('os');
  const NL = '\n';
  const roots = [];
  const PHOTO = () => ({ id: 'clinic', file: 'clinic.jpg', alt: 'A health post & its garden', caption: 'A health post in Ermera.', credit: 'J. Doe', licence: 'CC BY 4.0',
    licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', sourceUrl: 'https://commons.example/clinic', changes: 'Cropped.', width: 1200, height: 800 });
  const CONTENT_FX = () => ({
    '00': '# How it is made' + NL + NL + 'Sources are listed in Section 10.',
    '01': 'The summary. PRADET works in Dili.',
    '01b': 'Rezumu badak.',
    '02': 'Context, see Section 5b, Section' + NL + '8b and Section 9. But CCS Section 2.3.1 and NHSSP II Section 5.1 are other documents, as is Section 77.',
    '05': 'Money[^a].' + NL + NL + ':::note How it was counted' + NL + '## Inside' + NL + 'Detail with [a source](https://src.example/x).' + NL + ':::' + NL + NL + '[^a]: From [the budget](https://budget.example/2026).',
    '05b': 'More money[^a].' + NL + NL + '[^a]: Another note.',
    '08': 'Actors.', '08b': 'Guidelines.',
    '10': 'Method.' + NL + NL + '{{sources-list}}',
  });
  function site(over) {
    const v = Object.assign({ content: CONTENT_FX(), meta: {}, photos: null, documents: null, suppression: null, suggestions: null }, over || {});
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tlbuild-'));
    roots.push(root);
    const p = pathsFor(root);
    for (const d of [p.content, p.data, path.join(p.docs, 'img')]) fs.mkdirSync(d, { recursive: true });
    const m = Object.assign(M(), { reviewer: { named: false, name: 'Dr Natarajan Rajaraman' }, lastReviewedByHuman: null, shortUrl: 'https://tinyurl.com/x',
      sections: Object.keys(v.content).sort().map(id => ({ id, file: id + '.md', title: 'Title ' + id, required: false, lastUpdatedByAI: '2026-08-25', lastReviewedByHuman: null })) }, v.meta);
    fs.writeFileSync(path.join(p.content, '_meta.json'), JSON.stringify(m));
    for (const [id, text] of Object.entries(v.content)) fs.writeFileSync(path.join(p.content, id + '.md'), text);
    fs.writeFileSync(path.join(p.docs, 'img', 'clinic.jpg'), 'x');
    for (const k of ['photos', 'documents', 'suppression', 'suggestions']) if (v[k]) fs.writeFileSync(path.join(p.data, k + '.json'), JSON.stringify(v[k]));
    return root;
  }
  const make = (over) => build({ root: site(over), today: '2026-08-25' });
  /** the fixture with one section's text replaced */
  const withText = (id, text, over) => Object.assign({ content: Object.assign(CONTENT_FX(), { [id]: text }) }, over || {});
  const secOf = (b, id) => b.sections.find(x => x.id === id).html;
  const FULL = (b) => llmsFullTxt(b.meta, b.sections, b.documents);
  t('VIDEOS: section 05c builds with dated videos and refuses an undated one', () => {
    const item = '- **[A clinic](https://www.youtube.com/watch?v=aaaaaaaaaaa)** (RTTL, 3 August 2026, 4 min, English). A clinic opens in a village.';
    make(withText('05c', item));
    throws(() => make(withText('05c', item.replace('3 August 2026', 'August 2026'))), /never expire/);
  });
  t('SUPPRESSION: a name is refused whatever its accents, capitals or spacing, and another name is not', () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'supp-'));
    const bars = (name, html) => { fs.writeFileSync(path.join(dir, 'suppression.json'), JSON.stringify({ suppressed: [{ name, scope: 'listing-and-contact' }] })); return assertSuppressionHonoured(html, dir).length; };
    try {
      eq(bars('Jose  Flavio BRANDAO', '<td>José Flávio\nBrandão</td>'), 1); eq(bars('José Brandão', '<td>jose&nbsp;brandao</td>'), 1);
      eq(bars('José Brandão', '<td>José Brando</td>'), 0);
      for (const h of ['La&#39;o Hamutuk', 'La\u2019o Hamutuk', 'La&rsquo;o Hamutuk', "La'o Hamutuk"]) { eq(bars("La'o Hamutuk", h), 1, h); eq(bars('La\u2019o Hamutuk', h), 1, h); }
      eq(bars('Health & Hope', '<p>Health &amp; Hope</p>'), 1); eq(bars('Ana Maria Silva', '<strong>Ana</strong> Maria Silva'), 1);
    } finally { fs.rmSync(dir, { recursive: true }); }
  });
  let liveBuild = null;
  const live = () => liveBuild || (liveBuild = build({}));

  t('divergence banner appears in the page, in words', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    has(h, 'NOT been reviewed by the named editor');
    has(h, 'sev-medium');
  });
  t('a fully reviewed document shows the reviewed banner instead', () => {
    const m = M(); m.lastReviewedByHuman = '2026-08-25';
    const s = S(); s[0].lastReviewedByHuman = '2026-08-25';
    const h = buildHtml(m, s, { today: '2026-08-25' });
    has(h, 'Reviewed by Dr Natarajan Rajaraman');
    has(h, 'sev-none');
    hasnt(h, 'NOT been reviewed by the named editor');
  });
  t('an unreviewed document does NOT describe itself as a landscape scan in the meta description', () => {
    const m = M(); m.lastReviewedByHuman = null;
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    has(h, 'automated compilation of cited sources');
  });
  t('DISCLOSURE: with no named reviewer the header says unofficial, AI-written, not reviewed, and when - and nothing claims a review', () => {
    const m = M(); m.reviewer = { named: false, name: 'Dr Natarajan Rajaraman' };
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    const head = h.slice(h.indexOf('<header id="top">'), h.indexOf('</header>'));
    has(head, 'Unofficial. Written by AI from published sources and not reviewed by a person. Updated 2026-08-25. <a href="#sec-00">About this page</a>');
    hasnt(h, 'Rajaraman');
    hasnt(h, 'reviewed 2026-08-01');
    hasnt(h, 'landscape scan');
  });
  t('DISCLOSURE: the full statement, edition and DOI move to section 00, which exists even if the content file does not', () => {
    const m = M(); m.reviewer = { named: false }; m.conceptDoi = '10.5281/zenodo.1';
    for (const sections of [S(), S().concat({ id: '00', title: 'About this page', lastUpdatedByAI: '2026-08-25', html: '<p>own text</p>' })]) {
      const h = buildHtml(m, sections, { today: '2026-08-25' });
      eq(count(h, 'id="sec-00"'), 1);
      const about = h.slice(h.indexOf('id="sec-00"'), h.indexOf('<footer>'));
      has(about, 'This is a machine-generated summary. No human has reviewed it.');
      has(about, 'not</b> an official document');
      has(about, 'Last reviewed by a human: not reviewed');
      has(about, 'Edition E1'); has(about, 'https://doi.org/10.5281/zenodo.1');
      hasnt(h.slice(0, h.indexOf('id="sec-00"')).replace(/<head>[\s\S]*<\/head>/, ''), 'No human has reviewed it');
    }
  });
  t('HEADER: light for no-named-reviewer - no coloured box, and the summary is the next thing after the collapsed Contents', () => {
    const h = make().html;
    const top = h.slice(h.indexOf('<header id="top">'), h.indexOf('id="sec-01"'));
    hasnt(top, 'class="notice sev-'); hasnt(top, 'eyebrow'); hasnt(top, 'class="stamps"');
    has(top, '<a class="btn" href="#sec-01">Executive summary</a>');
    has(top, '<a class="btn btn-2" href="#sec-01b">Rezumu iha Tetun</a>');
    has(top, 'class="share"');
    has(top, '<div id="staleness" class="notice" style="display:none">');
    has(top, '<nav class="toc" aria-label="Contents">\n  <details><summary>Contents</summary>');
    eq(count(top, '<section'), 1, 'only section 01 itself may open here:');
  });
  t('HEADER: the tagline comes from _meta.json, escaped, with a fallback', () => {
    has(make({ meta: { tagline: 'For <practitioners>' } }).html, '<p class="tagline">For &lt;practitioners&gt;</p>');
    has(make().html, '<p class="tagline">' + TAGLINE);
  });
  t('HEADER: no Tetun section, no Tetun button', () => {
    const c = CONTENT_FX(); delete c['01b'];
    hasnt(make({ content: c }).html, 'Rezumu iha Tetun');
  });
  t('HEADER: every state that names a reviewer keeps its banner and its section stamps', () => {
    for (const [doc, sec, sev] of [['2026-08-01', '2026-08-01', 'sev-medium'], [null, null, 'sev-high'], ['2026-08-25', '2026-08-25', 'sev-none']]) {
      const m = M(); m.lastReviewedByHuman = doc;
      const s = S(); s[0].lastReviewedByHuman = sec;
      const h = buildHtml(m, s, { today: '2026-08-25' });
      has(h, '<div class="notice ' + sev + '">'); has(h, 'class="eyebrow"'); has(h, 'Text updated 2026-08-25 &middot;');
      hasnt(h, 'class="tagline"'); hasnt(h, 'class="about"');
    }
  });
  t('STAMP: just the date when nobody is named as reviewer', () => {
    const b = make().html;
    has(b, '<p class="sec-stamp">Updated 2026-08-25</p>'); hasnt(b, 'Text updated');
  });
  t('ORDER: section 00 is last on the page, after the omitted notice and every section, and last in all three lists', () => {
    const h = make().html;
    const at = [...h.matchAll(/id="((?:sec|omitted)-[0-9a-z]+)"/g)].map(x => x[1]);
    eq(at.join(), 'sec-01,sec-01b,sec-02,sec-05,sec-05b,sec-08,sec-08b,omitted-09,sec-10,sec-00');
    const lists = [...h.matchAll(/<ol(?: class="(?:tb|sn)-list")?>\s*<li><a href="#sec-01">[\s\S]*?<\/ol>/g)].map(x => [...x[0].matchAll(/<li[^>]*>[\s\S]*?href="#([^"]+)"/g)].map(y => y[1]).join());
    eq(lists.length, 3);
    for (const l of lists) eq(l, at.join());
  });
  t('ORDER: lettered ids sort after their number and before the next, in letter order', () => {
    eq(['10', '05c', '00', '06', '05b', '05'].sort((a, b) => ordKey(a) - ordKey(b)).join(), '05,05b,05c,06,10,00');
  });
  t('FOLD: 01b is a closed details whose summary is its title, inside an element that carries the id', () => {
    const h = make().html;
    has(h, '<section id="sec-01b">\n      <details class="sec-fold"><summary><h2><span class="secnum">1b</span>Title 01b</h2></summary>');
    eq(count(h, 'class="sec-fold"'), [...FOLDED].filter(id => h.includes('<section id="sec-' + id + '"')).length);
  });
  t('NOTES: a :::note and footnotes render per section, anchors unique across the page, headings out of the lists', () => {
    const b = make();
    has(b.html, '<details class="more"><summary>How it was counted</summary>');
    has(b.html, 'id="fn-05-1"'); has(b.html, 'id="fn-05b-1"');
    const ids = [...b.html.matchAll(/ id="([^"]+)"/g)].map(x => x[1]);
    eq(ids.filter((x, i) => ids.indexOf(x) !== i).join(), '', 'duplicate ids:');
    eq(b.sections.find(x => x.id === '05').headings.length, 0);
    has(secOf(b, '10'), 'https://budget.example/2026', 'a source cited in a footnote must reach the source list');
    has(secOf(b, '10'), 'https://src.example/x', 'a source cited in a note must reach the source list');
  });
  t('NOTES: a content error names the file', () => {
    throws(() => make(withText('05', ':::note Open' + NL + 'x')), /^05\.md: :::note "Open" is never closed/);
  });

  // --- photos
  const photoSite = (p, over) => withText('05', 'Before.' + NL + NL + '{{photo:clinic}}' + NL + NL + 'After.', Object.assign({ photos: { photos: [p], hero: 'clinic' } }, over || {}));
  t('PHOTO: figure with size, lazy loading, caption, credit, licence and changes', () => {
    const x = secOf(make(photoSite(PHOTO())), '05');
    has(x, '<p>Before.</p>\n<figure class="photo"><img src="img/clinic.jpg" alt="A health post &amp; its garden" width="1200" height="800" loading="lazy"');
    has(x, 'A health post in Ermera.');
    has(x, 'Photo: <a href="https://commons.example/clinic" target="_blank" rel="noopener noreferrer">J. Doe</a>, <a href="https://creativecommons.org/licenses/by/4.0/"');
    has(x, 'CC BY 4.0</a>. Cropped.');
    hasnt(x, '<p><figure');
  });
  t('PHOTO: the hero is in the header, above the title, not lazy, with its credit', () => {
    const h = make(photoSite(PHOTO())).html;
    const head = h.slice(h.indexOf('<header id="top">'), h.indexOf('</header>'));
    has(head, '<figure class="hero"><img src="img/clinic.jpg"'); hasnt(head, 'loading="lazy"'); has(head, 'J. Doe</a>');
    eq(head.indexOf('class="hero"') < head.indexOf('<h1>'), true);
  });
  t('PHOTO: no photos.json, no photos - and the page still builds', () => { hasnt(make().html, '<figure class="hero"'); });
  t('PHOTO: missing credit, licence, alt, source or file, a wrong-case file, a path, a bad address and an unknown id all THROW', () => {
    const bad = (k, v) => () => { const p = PHOTO(); if (v === undefined) delete p[k]; else p[k] = v; return make(photoSite(p)); };
    for (const k of ['alt', 'credit', 'licence', 'sourceUrl', 'file']) throws(bad(k), new RegExp('"clinic": ' + k + ' is missing'));
    throws(bad('credit', '  '), /credit is missing/);
    throws(bad('file', 'gone.jpg'), /docs\/img\/gone\.jpg does not exist/);
    throws(bad('file', 'Clinic.JPG'), /case-sensitive/);
    throws(bad('file', '../index.html'), /bare file name/);
    throws(bad('sourceUrl', 'javascript:alert(1)'), /sourceUrl must be an http/);
    throws(bad('licenceUrl', 'ftp://x'), /licenceUrl must be an http/);
    throws(bad('width', '1200'), /width must be a whole number/);
    throws(() => make(withText('05', '{{photo:nope}}')), /unknown photo id "nope"/);
    throws(() => make(photoSite(PHOTO(), { photos: { photos: [PHOTO()], hero: 'nope' } })), /hero "nope" is not/);
    throws(() => make(photoSite(PHOTO(), { photos: { photos: [PHOTO(), PHOTO()] } })), /duplicate id/);
    throws(() => make(withText('05', 'text {{photo:clinic}} text', { photos: { photos: [PHOTO()] } })), /alone in its own paragraph/);
  });
  t('PHOTO: credit links stay out of the source list; llms-full gets one line', () => {
    const b = make(photoSite(PHOTO()));
    hasnt(secOf(b, '10'), 'commons.example');
    hasnt(FULL(b), 'commons.example');
    has(FULL(b), NL + '[Photo: A health post in Ermera. J. Doe, CC BY 4.0]' + NL);
  });

  // --- official documents
  const DOCSET = () => [
    { id: 'plan', title: 'National Health Sector Strategic Plan 2020-2030', url: 'https://ms.example/plan.pdf?a=1&b=2', patterns: ['NHSSP II', 'Strategic Plan 2020-2030'] },
    { id: 'law', title: 'Decree-Law on the health system', url: 'https://ms.example/law', patterns: ['Sa\u00fade', "Lei Ra'es"] },
    { id: 'longer', title: 'Longer', url: 'https://ms.example/longer', patterns: ['National NHSSP II Review'] },
  ];
  const docHtml = (text, docs) => secOf(make(withText('02', text, { documents: { documents: docs || DOCSET() } })), '02');
  const A = (u, x) => '<a class="doc" href="' + u + '" target="_blank" rel="noopener noreferrer">' + x + '</a>';
  const PLAN = 'https://ms.example/plan.pdf?a=1&amp;b=2';
  t('DOCS: the first mention in each paragraph, list item and cell is linked, and only the first', () => {
    has(docHtml('The NHSSP II and the NHSSP II again.'), '<p>The ' + A(PLAN, 'NHSSP II') + ' and the NHSSP II again.</p>');
    eq(count(docHtml('NHSSP II' + NL + NL + '- NHSSP II' + NL + '- NHSSP II' + NL + NL + '| h |' + NL + '|---|' + NL + '| NHSSP II |'), 'class="doc"'), 4);
    eq(count(docHtml('NHSSP II, or Strategic Plan 2020-2030'), 'class="doc"'), 1, 'two patterns of ONE document are one mention');
  });
  t('DOCS: the longest pattern wins, even when a shorter one starts inside it', () => {
    const x = docHtml('The National NHSSP II Review came later. NHSSP II itself did not change.');
    has(x, A('https://ms.example/longer', 'National NHSSP II Review'));
    has(x, '. ' + A(PLAN, 'NHSSP II') + ' itself');
    const y = docHtml('Old Plan for Health 2030', [{ id: 'a', title: 'a', url: 'https://a.example', patterns: ['Old Plan'] }, { id: 'b', title: 'b', url: 'https://b.example', patterns: ['Plan for Health 2030'] }]);
    has(y, 'Old ' + A('https://b.example', 'Plan for Health 2030')); hasnt(y, 'a.example');
  });
  t('DOCS: whole words only, accents included, case-sensitive, apostrophes match', () => {
    hasnt(docHtml('NHSSP III, xNHSSP II, NHSSP IIb, nhssp ii'), 'class="doc"');
    hasnt(docHtml('Sa\u00fades \u00e9Sa\u00fade Sa\u00fade\u0301'), 'class="doc"');
    has(docHtml('a Sa\u00fade.'), '>Sa\u00fade</a>.');
    has(docHtml("the Lei Ra'es here"), '>Lei Ra&#39;es</a> here');
  });
  t('DOCS: never inside a link, code, heading, note title or caption, and never in an attribute', () => {
    hasnt(docHtml('[the NHSSP II page](https://other.example) and `NHSSP II`'), 'class="doc"');
    hasnt(docHtml('## NHSSP II'), 'class="doc"');
    hasnt(docHtml('```' + NL + 'NHSSP II' + NL + '```'), 'class="doc"');
    const n = docHtml(':::note NHSSP II' + NL + 'about NHSSP II' + NL + ':::');
    has(n, '<summary>NHSSP II</summary>'); eq(count(n, 'class="doc"'), 1);
    const p = PHOTO(); p.alt = p.caption = 'NHSSP II';
    hasnt(secOf(make(photoSite(p, { documents: { documents: DOCSET() } })), '05'), 'class="doc"');
    const svg = '<p data-tip="NHSSP II">x</p><svg><text>NHSSP II</text></svg><ul><li><summary>NHSSP II</summary><h4>NHSSP II</h4></li></ul><p>NHSSP II</p>';
    eq(linkDocuments(svg, loadDocuments(pathsFor(site({ documents: { documents: DOCSET() } }))), new Set()),
      '<p data-tip="NHSSP II">x</p><svg><text>NHSSP II</text></svg><ul><li><summary>NHSSP II</summary><h4>NHSSP II</h4></li></ul><p>' + A(PLAN, 'NHSSP II') + '</p>');
  });
  t('DOCS: the frozen Tetun summary never gains a link from documents.json', () => {
    const b = make(withText('01b', 'About NHSSP II here.', { documents: { documents: DOCSET() } }));
    hasnt(secOf(b, '01b'), 'class="doc"');
  });
  t('PLACEHOLDERS: a mistyped chart or photo placeholder fails the build, one shown as code does not', () => {
    for (const x of ['{{ photo:clinic }}', '{{Photo:clinic}}', '{{ chart:facility-tiers }}']) throws(() => make(withText('05', x)), /malformed chart or photo placeholder/);
    make(withText('05', 'Write `{{ photo:x }}` for a photo.'));
  });
  t('SOURCES: an address written in capitals is still listed', () => {
    eq(citedLinks('<p><a href="HTTPS://loud.example/x">x</a></p>', []).length, 1);
  });
  t('LINKS: a link to a place that is not on the page fails the build', () => {
    throws(() => make(withText('05', 'See [this](#s13).')), /not on the page: #s13/);
    make(withText('05', 'See [this](#sec-02).'));
  });
  t('DOCS: a pattern never matches inside an HTML entity', () => {
    const x = docHtml('salt & pepper', [{ id: 'a', title: 'a', url: 'https://a.example', patterns: ['amp'] }]);
    has(x, 'salt &amp; pepper'); hasnt(x, 'class="doc"');
  });
  t('DOCS: a block that already links the document by hand gets no second link', () => {
    eq(count(docHtml('[NHSSP II](https://ms.example/plan.pdf?a=1&b=2) says so; NHSSP II again.'), PLAN), 1);
  });
  t('DOCS: a pattern claimed twice, a bad address, an empty pattern list and a duplicate id THROW', () => {
    const d = (over) => Object.assign({ id: 'z', title: 'Z', url: 'https://z.example', patterns: ['Zed'] }, over);
    throws(() => docHtml('x', [d(), d({ id: 'y' })]), /"Zed" is claimed by both "z" and "y"/);
    throws(() => docHtml('x', [d({ url: 'javascript:alert(1)' })]), /url must be an http/);
    throws(() => docHtml('x', [d({ patterns: [] })]), /patterns\[\] is empty/);
    throws(() => docHtml('x', [d({ patterns: [' '] })]), /bad pattern/);
    throws(() => docHtml('x', [d(), d({ patterns: ['Other'] })]), /duplicate id/);
  });
  t('DOCS: once per section in the source list, and only the documents named in llms-full', () => {
    const b = make(withText('02', 'NHSSP II' + NL + NL + 'NHSSP II', { documents: { documents: DOCSET() } }));
    eq(count(secOf(b, '10'), PLAN), 1);
    has(secOf(b, '10'), '<li>National Health Sector Strategic Plan 2020-2030: <a href="' + PLAN, 'listed under its title:');
    const tail = FULL(b).slice(FULL(b).indexOf('## Official documents named on this page'));
    has(tail, '- National Health Sector Strategic Plan 2020-2030: https://ms.example/plan.pdf?a=1&b=2');
    hasnt(tail, 'https://ms.example/law');
    hasnt(FULL(make()), 'Official documents named');
  });
  t('AI: llms-full.txt has no note, footnote or placeholder syntax, follows page order, and keeps its disclosures', () => {
    const x = FULL(make(photoSite(PHOTO())));
    const y = FULL(make());
    for (const z of [x, y]) { hasnt(z, ':::'); hasnt(z, '[^'); hasnt(z, '{{'); has(z, 'UNOFFICIAL'); has(z, 'No human has reviewed it.'); }
    has(y, '**How it was counted**'); has(y, 'Money (note 1).'); has(y, '1. From [the budget](https://budget.example/2026).');
    eq(y.indexOf('## Section 10') < y.indexOf('## Section 00'), true);
  });

  // --- the client script, run against a stand-in DOM
  const dom = () => {
    const el = (tag, id, cls, kids) => {
      const e = { tagName: tag, id, open: false, scrolled: 0, children: kids || [], parentElement: null, classList: { contains: c => (cls || '').split(' ').includes(c) }, scrollIntoView() { this.scrolled++; } };
      for (const k of e.children) k.parentElement = e;
      return e;
    };
    const note = el('LI', 'fn-05-1'), notes = el('DETAILS', '', 'notes', [el('OL', '', '', [note])]);
    const more = el('DETAILS', '', 'more'), s05 = el('SECTION', 'sec-05', '', [more, notes]);
    const fold = el('DETAILS', '', 'sec-fold'), s01b = el('SECTION', 'sec-01b', '', [fold]);
    const all = [note, notes, more, s05, fold, s01b];
    const on = {};
    const add = (n, f) => { (on[n] = on[n] || []).push(f); };
    const run = (hash) => {
      const document = { getElementById: id => all.find(e => e.id === id) || null, addEventListener: add, querySelectorAll: () => all.filter(e => e.tagName === 'DETAILS') };
      require('vm').runInNewContext(detailsScript(), { document, window: { addEventListener: add }, location: { hash }, decodeURIComponent });
    };
    const click = (href) => on.click[0]({ target: { closest: () => ({ getAttribute: () => href }) } });
    return { note, notes, more, fold, s01b, s05, on, run, click };
  };
  t('JS: loading with a hash opens every collapsed ancestor and scrolls; an unknown hash does nothing', () => {
    const d = dom(); d.run('#fn-05-1');
    eq(d.notes.open, true); eq(d.note.scrolled, 1); eq(d.more.open, false);
    const e = dom(); e.run('#nope'); e.run('#%E0%A4%A'); e.run('');
    eq(e.notes.open || e.more.open || e.fold.open, false);
  });
  t('JS: #sec-01b opens its own fold; #sec-05 does not open the notes it contains', () => {
    const d = dom(); d.run(''); d.click('#sec-01b'); eq(d.fold.open, true);
    d.click('#sec-05'); eq(d.more.open || d.notes.open, false);
    d.click('#fn-05-1'); eq(d.notes.open, true);
  });
  t('JS: printing opens everything and then restores exactly what was closed', () => {
    const d = dom(); d.run(''); d.more.open = true;
    d.on.beforeprint[0](); eq(d.more.open && d.notes.open && d.fold.open, true);
    d.on.afterprint[0](); eq(d.more.open, true); eq(d.notes.open || d.fold.open, false);
    has(detailsScript(), 'details:not(.tb-menu)');
    has(make().html, detailsScript());
  });
  t('CSS: hero is capped at 40vh and 30vh on phones, links have a visible focus ring, note tables scroll', () => {
    const c = css();
    has(c, 'max-height:40vh; object-fit:cover'); has(c, 'figure.hero img{max-height:30vh}');
    has(c, ':focus-visible{outline:2px solid var(--accent)');
    const added = c.slice(c.indexOf('/* ---- header:'), c.indexOf('footer{margin-top'));
    hasnt(added, '#', 'new rules use the theme variables, never a colour of their own:');
  });

  t('SOURCES: every external link in every section is in the generated list in section 10', () => {
    const b = live();
    const s10 = b.sections.find(s => s.id === '10').html;
    const list = s10.slice(s10.indexOf('class="src-head"'));
    let n = 0;
    for (const s of b.sections) {
      const own = s.id === '10' ? s10.slice(0, s10.indexOf('class="src-head"')) : s.html;
      for (const a of own.replace(/<figure class="photo"[\s\S]*?<\/figure>/g, '').matchAll(/<a [^>]*href="(https?:[^"]+)"/g)) { n++; has(list, 'href="' + a[1] + '"', '§' + s.id); }
    }
    if (n < 60) throw new Error('only ' + n + ' links seen - the extraction broke');
    for (const s of b.sections) hasnt(s.html, '{{sources-list}}');
  });
  t('SOURCES: llms-full.txt carries the same list, and llms.txt does not claim it was never reviewed', () => {
    const b = live();
    const full = FULL(b);
    let n = 0;
    for (const s of b.sections) for (const [u] of s.cited) { n++; has(full, u.replace(/&amp;/g, '&'), '§' + s.id); }
    if (n < 60) throw new Error('only ' + n + ' cited links - the extraction broke');
    hasnt(llmsTxt(b.meta, b.sections), 'by a human: never');
  });
  t('SOURCES: no link is cut short at a bracket (md.js ends an address at the first closing bracket)', () => {
    for (const s of live().sections) for (const a of s.html.matchAll(/href="(https?:[^"]+)"/g)) {
      if (/\([^)]*$/.test(a[1])) throw new Error('§' + s.id + ' truncated link: ' + a[1] + ' - write ( ) as %28 %29');
    }
  });
  t('per-section flag renders when the section changed since its review', () => {
    has(buildHtml(M(), S(), { today: '2026-08-25' }), 'changed since review');
  });
  t('per-section flag renders for a never-reviewed section', () => {
    const s = S(); s[0].lastReviewedByHuman = null;
    has(buildHtml(M(), s, { today: '2026-08-25' }), 'not yet reviewed');
  });
  t('the omitted section 9 is disclosed on the page, not silently absent', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    has(h, 'Gaps and opportunities');
    has(h, 'deliberately not included');
  });
  t('the unapproved third-party library link is NOT rendered', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    hasnt(h, 'https://drive.google.com/x', 'must not publish an unapproved link');
  });
  t('the header names the library only once its owner has approved the link', () => {
    const top = (ok) => { const x = M(); x.referenceLibrary.linkApproved = ok; return headerHtml(x, S(), { state: 'no-named-reviewer' }, null); };
    has(top(true), 'Document library: Lib</a>'); hasnt(top(false), 'Document library');
  });
  t('the library link IS rendered once approved', () => {
    const m = M(); m.referenceLibrary.linkApproved = true;
    has(buildHtml(m, S(), { today: '2026-08-25' }), 'https://drive.google.com/x');
  });
  t('page is indexable - the whole point of not using an Artifact', () => {
    // Substring, not equality: the directive legitimately carries extra hints
    // (max-image-preview, max-snippet). What must never change is that it starts with index, follow.
    has(buildHtml(M(), S(), { today: '2026-08-25' }), 'name="robots" content="index, follow');
    hasnt(buildHtml(M(), S(), { today: '2026-08-25' }), 'noindex');
  });
  t('cross-references the related site rather than restating it', () => {
    has(buildHtml(M(), S(), { today: '2026-08-25' }), 'does not duplicate it');
  });
  t('says plainly it is not official, in the header', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    has(h, 'not</b> an official document');
  });
  t('client-side staleness script is embedded and carries the update date', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    has(h, 'id="staleness"');
    has(h, '"2026-08-25"');
  });
  t('machine-readable annex is embedded and parses', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    const m2 = /<script type="application\/json" id="annex">([\s\S]*?)<\/script>/.exec(h);
    if (!m2) throw new Error('no annex');
    const j = JSON.parse(m2[1].replace(/\\u003c/g, '<'));
    if (j.reviewState !== 'changed-since-review') throw new Error('annex reviewState wrong: ' + j.reviewState);
    if (j.omittedSections.length !== 1) throw new Error('annex omittedSections missing');
  });
  t('annex cannot break out of the script tag', () => {
    const m = M(); m.title = '</script><script>alert(1)</script>';
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    const after = h.slice(h.indexOf('id="annex"'));
    hasnt(after.slice(0, 400), '</script><script>alert(1)', 'annex must escape a closing script tag');
  });
  t('theme-aware: defines light tokens on bare :root and dark under both selectors', () => {
    const h = buildHtml(M(), S(), { today: '2026-08-25' });
    has(h, '@media (prefers-color-scheme: dark)');
    has(h, ':root[data-theme="dark"]');
    has(h, 'background:var(--bg)');
  });
  t('SEO: emits structured data, social cards and an explicit index directive', () => {
    const m = M(); m.seo = { titleFull: 'T Full', description: 'D', keywords: ['a','b'], audience: ['x'] };
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    has(h, 'application/ld+json');
    has(h, '"@type":"Report"');
    has(h, 'og:title');
    has(h, 'twitter:card');
    has(h, 'content="index, follow');
    has(h, '<title>T Full</title>');
  });
  t('SEO: structured data cannot break out of its script tag', () => {
    const m = M(); m.seo = { titleFull: '</script><script>alert(1)</script>', description: 'D', keywords: [] };
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    const i2 = h.indexOf('application/ld+json');
    hasnt(h.slice(i2, i2 + 600), '</script><script>alert(1)', 'ld+json must escape a closing script tag');
  });
  t('SEO: a missing canonical URL degrades to a comment, never a broken link tag', () => {
    const m = M(); m.canonicalUrl = null;
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    hasnt(h, '<link rel="canonical" href="null"');
    hasnt(h, '<link rel="canonical" href=""');
  });
  t('SEO: keywords live in metadata, NOT stuffed into visible prose', () => {
    const m = M(); m.seo = { titleFull: 'T', description: 'D', keywords: ['medical mission Timor'] };
    const h = buildHtml(m, S(), { today: '2026-08-25' });
    const bodyOnly = h.slice(h.indexOf('<body>'));
    const inMeta = h.slice(0, h.indexOf('<body>'));
    has(inMeta, 'medical mission Timor');
    hasnt(bodyOnly.replace(/<script[\s\S]*?<\/script>/g, ''), 'medical mission Timor');
  });
  t('suggestions: renders the empty state rather than an empty list', () => {
    const sg = suggestionsBlock(M(), pathsFor(site()).data);
    has(sg.body, 'No suggestions have been published yet');
  });
  const sugg = (x) => suggestionsBlock(M(), pathsFor(site({ suggestions: { suggestions: [x] } })).data);
  t('suggestions: a submitter name is escaped - it is stranger-written text', () => {
    const sg = sugg({ date: '2026-08-25', from: '<img src=x onerror=alert(1)>', text: 'hi', status: 'new' });
    hasnt(sg.body, '<img src=x');
    has(sg.body, '&lt;img');
  });
  t('suggestions: an unknown status still renders a readable label', () => {
    has(sugg({ date: '2026-08-25', text: 'hi', status: 'weird-new-status' }).body, 'weird-new-status');
  });
  t('tables scroll inside their own container, so the body never scrolls sideways', () => {
    has(css(), '.table-wrap{overflow-x:auto');
  });

  t('SUPPRESSION: a removed organisation cannot be published - the build THROWS', () => {
    const suppression = { suppressed: [{ id: 'pradet', name: 'PRADET', scope: 'listing-and-contact', requestedOn: '2026-08-25' }] };
    throws(() => make({ suppression }), /SUPPRESSION VIOLATED[\s\S]*PRADET/);
    // nor hidden in a collapsed note, a footnote, or a photo caption
    const clean = Object.assign(CONTENT_FX(), { '01': 'The summary.' });
    make({ suppression, content: clean });
    throws(() => make({ suppression, content: Object.assign({}, clean, { '02': ':::note N' + NL + 'PRADET' + NL + ':::' }) }), /PRADET/);
    throws(() => make({ suppression, content: Object.assign({}, clean, { '02': 'x[^a]' + NL + NL + '[^a]: PRADET' }) }), /PRADET/);
    throws(() => make({ suppression, content: Object.assign({}, clean, { '02': '{{photo:clinic}}' }), photos: { photos: [Object.assign(PHOTO(), { caption: 'PRADET staff' })] } }), /PRADET/);
  });
  t('SUPPRESSION: a suppressed ADDRESS is caught even if the name is absent', () => {
    throws(() => make(withText('02', 'Write to info@pradet.org.', { suppression: { suppressed: [
      { id: 'z', name: 'Nothing With This Name', emails: ['info@pradet.org'], scope: 'contact-details' }] } })), /info@pradet\.org/);
  });
  t('SUPPRESSION: scope "none" (withdrawn) and "contact-only" do NOT block listing', () => {
    make({ suppression: { suppressed: [{ id: 'pradet', name: 'PRADET', scope: 'none' }, { id: 'a', name: 'summary', scope: 'contact-only' }] } });   // must not throw
  });
  t('SUPPRESSION: the real suppression file leaves the real build clean', () => {
    eq(assertSuppressionHonoured(live().html).length, 0);
  });

  t('NAV: sticky topbar exists, with a Contents menu that reaches every section', () => {
    const h = make().html;
    has(h, 'class="topbar"');
    has(h, 'id="tbmenu"');
    has(h, '<summary>Contents</summary>');
    has(h, 'href="#sec-08b"');
  });
  t('NAV: TOC and headings carry the REAL section numbers, not auto-numbering', () => {
    const h = make().html;
    has(h, 'class="secnum">5b<');
    has(h, 'class="tnum">8b<');
    has(h, 'list-style:none', 'the TOC ol must not double-number');
  });
  t('NAV: cross-references are links, and external document refs are NOT', () => {
    const h = make().html;
    has(h, 'class="xref" href="#sec-05b">Section 5b</a>');
    has(h, 'class="xref" href="#sec-08b">Section 8b</a>');
    has(h, 'class="xref" href="#omitted-09">Section 9</a>');
    has(h, 'as is Section 77.', 'a number with no section stays plain text');
    has(h, 'CCS Section 2.3.1', 'a decimal-suffixed external ref must stay plain text');
    has(h, 'NHSSP II Section 5.1', 'a decimal-suffixed external ref must stay plain text');
  });
  t('NAV: a cross-reference is never linked inside an attribute, a link, code or a note title', () => {
    const src = '<p title="Section 5">x <a href="#y">Section 5</a> <code>Section 5</code></p><summary>Section 5</summary>';
    eq(linkCrossRefs(src, { sections: [{ id: '05' }] }), src);
    eq(linkCrossRefs('iha Seksaun 5.', { sections: [{ id: '05' }] }), 'iha <a class="xref" href="#sec-05">Seksaun 5</a>.');
  });
  t('NAV: the section sign never reaches the page', () => {
    for (const x of ['See \u00a75.', 'See &sect;5.']) throws(() => make(withText('05', x)), /section sign/);
    hasnt(build().html.replace(/<ul class="sugg">[\s\S]*?<\/ul>/g, ''), '\u00a7');
  });
  t('NAV: the omitted section 9 notice sits in flow between 8b and 10, and the TOC lists it', () => {
    const h = make().html;
    const a = h.indexOf('id="sec-08b"'), b = h.indexOf('id="omitted-09"'), c = h.indexOf('id="sec-10"');
    eq(a > 0 && a < b && b < c, true, 'ordinal placement broken');
    has(h, 'href="#omitted-09"');
  });
  t('MOBILE: the one overflow class is fixed and anchors clear the sticky bar', () => {
    const h = make().html;
    has(h, 'overflow-wrap:anywhere');
    has(h, 'scroll-margin-top');
    has(h, '.fig-wide{display:none} .fig-phone{display:block}');
    has(h, '.fig-phone{display:none}');
  });
  t('ASEAN: data.json carries a computed regional position with per-value years', () => {
    const j = dataJson(make().meta);
    if (!j.aseanPosition) throw new Error('aseanPosition missing - is data/comparators.json present?');
    eq(j.aseanPosition.indicators.length >= 8, true, 'expected 8 ranked indicators');
    for (const r of j.aseanPosition.indicators) {
      if (!r.year || !r.rankHighToLow) throw new Error(r.indicator + ' missing year or rank');
    }
  });
  t('PHONE: numbers can be tapped, sentence tables stack, value tables do not, the source list is folded', () => {
    eq(linkPhones('<p>Call +670 7790 3355 or +670 3323855. <code>+670 7790 3355</code></p>'),
      '<p>Call <a class="tel" href="tel:+67077903355">+670 7790 3355</a> or <a class="tel" href="tel:+6703323855">+670 3323855</a>. <code>+670 7790 3355</code></p>');
    const h = live().html;
    has(h, 'href="tel:+67077903355"'); has(h, 'data-label="Latest figure"'); has(h, '<table><thead>');
    for (const id of FOLDED) has(h, `<section id="sec-${id}">\n      <details class="sec-fold">`);
    hasnt(h, '<section id="sec-11">\n      <details');
    has(h, '.tb-list a,nav.toc li:not(.toc-omitted) a{text-indent:0}', 'without it the menu numbers print over the names:');
    const shown = [...loadPhotos(LIVE).byId.values()].filter(p => h.includes(`src="img/${p.file}"`));
    eq(shown.length, loadPhotos(LIVE).byId.size, 'every photo in the list is on the page');
    for (const p of shown) if (p.width > 800) has(h, `<picture><source media="(max-width:40rem)" srcset="img/${p.file.replace(/\.jpg$/, '-800.jpg')}"`, 'a wide photo needs a phone copy:');
  });
  t('LOOK: every font the page names exists beside it, with its licence, and nothing is fetched from elsewhere', () => {
    const c = css(), used = [...c.matchAll(/url\(([^)]+)\)/g)].map(x => x[1]);
    eq(used.length, 4);
    for (const u of used) eq(/^fonts\//.test(u) && fs.readFileSync(path.join(DOCS, u)).subarray(0, 4).toString() === 'wOF2', true, u);
    eq(fs.existsSync(path.join(DOCS, 'fonts', 'OFL.txt')), true);
    hasnt(c, '@import');
  });
  t('LOOK: white heading text never prints without its bar', () => {
    const print = css().slice(css().indexOf('@media print{'));
    has(print, 'h2,details.sec-fold>summary{background:none; color:#000');
    has(print, 'h2 .secnum{color:#000}', 'must outrank the screen rule, which comes later in the sheet:');
  });
  t('LOOK: notes are quieter than the text - no box, no accent colour', () => {
    const rules = [...css().matchAll(/details\.more[^{}]*\{([^}]*)\}/g)].map(x => x[1]).join(';');
    eq(/border(?!-box)|background|--accent/.test(rules), false, rules);
  });
  t('NAV: left outline exists, shares the same entries as the other navigators', () => {
    const h = make().html;
    has(h, 'class="sidenav"');
    const sn = h.slice(h.indexOf('class="sidenav"'), h.indexOf('<div class="wrap">'));
    has(sn, 'href="#sec-08b"', 'sidenav must reach every section');
    has(sn, 'href="#omitted-09"', 'sidenav must list the omitted section too');
  });
  t('NAV: outline is desktop-only and replaces the dropdown at that width', () => {
    const h = make().html;
    has(h, '.sidenav{display:none}', 'hidden by default - phones keep the dropdown');
    has(h, '@media (min-width:85rem)', 'shown only where the gutter fits it');
    const wide = h.slice(h.indexOf('@media (min-width:85rem)'), h.indexOf('.sn-head'));
    has(wide, '.tb-menu{display:none}', 'two visible navigators is one too many');
  });
  t('NAV: scrollspy is a pure enhancement - guarded, and the links work without it', () => {
    const h = make().html;
    has(h, "'IntersectionObserver' in window", 'must feature-detect');
    has(h, 'sn-active');
  });
  t('SHARE: the short link renders in the header with a copy button', () => {
    const h = make().html;
    has(h, 'class="share"');
    has(h, 'tinyurl.com/x');
    has(h, 'id="copylink"');
    has(h, 'data-url="https://tinyurl.com/x"');
  });
  t('SHARE: copying is an enhancement - the link itself is a plain working anchor', () => {
    const h = make().html;
    has(h, '<a href="https://tinyurl.com/x">');
    has(h, 'navigator.clipboard', 'clipboard API path');
    has(h, 'execCommand', 'older-browser fallback - common in Timor-Leste');
  });
  t('SHARE: no shortUrl, no share row - never an empty shell', () => {
    const m2 = M(); delete m2.shortUrl;
    const h = buildHtml(m2, S(), { today: '2026-08-25' });
    hasnt(h, 'class="share"');
  });
  t('AI: llms.txt tells an assistant the document is UNOFFICIAL and policy-not-practice', () => {
    const b = make(), x = llmsTxt(b.meta, b.sections);
    has(x, 'UNOFFICIAL');
    has(x, 'PUBLISHED POLICY');
    has(x, 'check locally');
  });
  t('AI: llms.txt warns against resolving the contested figures', () => {
    const b = make(), x = llmsTxt(b.meta, b.sections);
    has(x, 'OPPOSITE directions');
    has(x, 'Never quote a single figure');
    has(x, 'UNVERIFIED');
  });
  t('AI: llms-full.txt is clean markdown with no unrendered placeholders', () => {
    const x = FULL(live());
    hasnt(x, '{{chart:', 'placeholders must be stripped');
    hasnt(x, '{{suggestions', 'placeholders must be stripped');
    if (/^:::|\[\^[\w-]+\]/m.test(x)) throw new Error('note or footnote syntax leaked');
    if (x.length < 20000) throw new Error('llms-full.txt looks truncated: ' + x.length);
  });
  t('AI: llms-full.txt carries the per-section review state, not just the text', () => {
    // Assert the stamp FORMAT, never a particular state. The first version asserted the literal
    // "NOT yet reviewed by a human" and went red on 2026-08-25 for the worst possible reason:
    // Raj reviewed the document. A suite must not fail because reality got healthier.
    const x = FULL(live());
    const stamped = /\((text updated [^;)]*; )?(reviewed \d{4}-\d{2}-\d{2}|NOT reviewed by a human)\)/.test(x);
    if (!stamped) throw new Error('no per-section review stamp found in either state');
  });
  t('AI: data.json parses and marks the contested figures as CONTESTED', () => {
    const j = dataJson(make().meta);
    eq(j.document.official, false, 'must state it is not official');
    if (!Array.isArray(j.contestedFigures) || j.contestedFigures.length < 3) throw new Error('expected contested figures');
    for (const c of j.contestedFigures) has(c.status, 'CONTESTED', c.indicator);
    if (!j.keyFacts.length || !j.knownGaps.length) throw new Error('expected keyFacts and knownGaps');
  });
  t('AI: robots.txt names the AI crawlers explicitly and points at the clean copies', () => {
    const x = fs.readFileSync(path.join(DOCS, 'robots.txt'), 'utf8');
    for (const a of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) has(x, a);
    has(x, '/llms.txt');
    hasnt(x, 'Disallow: /', 'must not block anything');
  });
  t('AI: the page links its machine-readable alternates so a fetcher finds them', () => {
    const h = make().html;
    has(h, 'rel="alternate" type="text/markdown"');
    has(h, 'rel="alternate" type="application/json"');
  });
  t('--check: a CRLF checkout of the same build is current (autocrlf=true), and so is a new build stamp', () => {
    const lf = '<p>a</p>\n<p>built 2026-08-28</p>\n';
    eq(sameBuild(lf.replace(/\n/g, '\r\n'), lf.replace('2026-08-28', '2026-10-10')), true);
  });
  t('--check: a real text difference is still stale, line endings notwithstanding', () => {
    eq(sameBuild('<p>INFPM</p>\r\n', '<p>SAMES</p>\n'), false);
  });

  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  console.log(`build: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

if (require.main === module && !process.argv.includes('--self-test')) main();
