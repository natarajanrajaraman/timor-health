export const meta = {
  name: 'tl-health-scan-quarterly-refresh',
  description: 'TL Health Scan quarterly refresh: parallel researchers, then one writer per finding, each change gated by refresh-change.js + 3 refuters; commits verified changes locally, never publishes',
  whenToUse: 'Raj, attended, from the TL Health Scan refresh brief. Run a dry cycle on a scratch clone first (args.dry). Procedure: SOP-quarterly-refresh.md in the project repo.',
  phases: [
    { title: 'Start', detail: 'refresh-change.js start: clean tree, refresh due, page passes the facts register' },
    { title: 'Research', detail: 'one researcher per angle; every finding carries a fetched, verbatim quote' },
    { title: 'Triage', detail: 'deterministic: drop unquoted, frozen-section and unknown-section findings; dedupe' },
    { title: 'Write + verify', detail: 'one finding at a time: writer -> gate -> 3 refuters -> commit, or stash as REFUSED' },
    { title: 'Finish', detail: 'refresh-change.js finish: every commit traced to a finding, clean tree, live-page comparison' },
  ],
}

/*
 * WHY THIS SHAPE (decided by Raj, 2026-10-06 - do not re-litigate; spec in the project brain)
 *  1. An ATTENDED Workflow launched from the preflight brief - not a cron, not headless: a blocked
 *     source needs a human in a browser, and publishing is human-gated.
 *  2. A VERIFIER REFUSAL BLOCKS THAT CHANGE'S COMMIT and the rest of the refresh carries on. The
 *     changes are applied STRICTLY ONE AT A TIME because they share files (_meta.json, the changelog);
 *     a refused change is stashed before the next one is written, so no refusal is tangled with a
 *     later change. The deterministic half of the decision is made in scripts/refresh-change.js, which
 *     re-runs its gate inside `commit` - so no agent's report can get a change committed.
 *  3. The writer NEVER edits content/01b-executive-summary-tet.md (Tetun, frozen until a native
 *     speaker checks it). Findings for it are carried to the summary for Raj; the gate refuses it too.
 *  4. No DOI (conceptDoi stays null) - enforced by the gate's _meta.json rule.
 *  5. Researchers read only reader suggestions Raj has accepted into data/suggestions.json - never the
 *     form responses, and never the preflight brief (it lists untriaged submissions for HIS triage).
 * NOTHING HERE PUSHES OR PUBLISHES. Commits are local; publish.js stays the sole publisher.
 *
 * Launch (attended Claude Code session):
 *   Workflow({ scriptPath: 'C:/Users/natar/Agents/projects/tl-health-scan/workflows/quarterly-refresh.workflow.js',
 *              args: { cycle: 'today' } })                            real refresh on the project repo
 *   args: { cycle, root: '<scratch clone>', dry: true, force: true }    dry cycle: fixture findings, no research
 * Optional args: force (start although no refresh is due), angles: ['moh', ...] (subset),
 *   maxFindings (default 30), noLive (skip the live-page comparison).
 */

const DEFAULT_ROOT = 'C:/Users/natar/Agents/projects/tl-health-scan'
const STORE = 'C:/Users/natar/Agents/workspace/brain/01-active/tl-health-landscape-scan'

const A = args || {}
const ROOT = String(A.root || DEFAULT_ROOT).replace(/\\/g, '/').replace(/\/+$/, '')
// 'today' (the brief's launch line) is resolved to the SGT date by `start`, and every later step uses that date.
let CYCLE = A.cycle || 'today'
const DRY = A.dry === true
const MAX = Number.isInteger(A.maxFindings) && A.maxFindings > 0 ? A.maxFindings : 30

/* ------------------------------------------------------------- plumbing */

/*
 * EVERY COMMAND MUST MEAN THE SAME IN BASH AND IN WINDOWS POWERSHELL 5.1 - the runner agent may have
 * either tool (the scout worker has only PowerShell here). PS 5.1 does not escape a double quote
 * inside a native argument, so `--reason '... "SAMES" ...'` split into extra argv slots and the
 * revert died with "unknown argument" (dry cycle 2, 2026-10-10). And PS 5.1 DROPS an empty '' native
 * argument, shifting every flag after it. So: free text loses " ' ` $ \ entirely, URLs keep them
 * percent-encoded, an empty value becomes 'none', and only then is it single-quoted - with no quote
 * left inside, '...' is a literal in both shells.
 */
const safe = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/["'`$\\]/g, '').replace(/\s+/g, ' ').trim()
const safeUrl = (u) => String(u || '').replace(/'/g, '%27').replace(/"/g, '%22').replace(/`/g, '%60').replace(/\$/g, '%24').replace(/\\/g, '%5C').replace(/\s/g, '%20')
const q = (s) => "'" + (String(s) || 'none') + "'"
const qt = (s, max) => q(safe(s).slice(0, max || 300) || 'none')
const RC = (cmd, rest) => `node ${q(ROOT + '/scripts/refresh-change.js')} ${cmd} --root ${q(ROOT)} ${rest || ''} --json`

const SH_SCHEMA = {
  type: 'object',
  properties: { exitCode: { type: 'integer' }, stdout: { type: 'string' }, stderr: { type: 'string' } },
  required: ['exitCode', 'stdout'],
}

async function run(prompt, opts) {
  try { return await agent(prompt, opts) } catch (e) { log(`agent ${opts && opts.label} failed: ${e && e.message}`); return null }
}

/** Run ONE command through an agent and get its raw output back. The script parses it, not the agent. */
async function sh(cmd, label, phaseName) {
  const r = await run(
    'Run exactly this one command, unchanged, with your shell tool (Bash or PowerShell - it is written to work in ' +
    'both), and report what it printed:\n\n' + cmd + '\n\n' +
    'Return its exit code and its COMPLETE stdout and stderr, verbatim. Run nothing else. Do not retry, re-quote, fix, ' +
    'summarise or interpret anything - the caller parses the output itself.',
    // Not the read-only `scout`: these commands stage, commit and stash through refresh-change.js, which a
    // scout's role tells it to refuse. A plain runner on Sonnet at low effort - it judges nothing.
    { label, phase: phaseName, model: 'sonnet', effort: 'low', schema: SH_SCHEMA })
  return r || { exitCode: -1, stdout: '', stderr: 'the runner agent died' }
}

/** refresh-change.js --json prints one JSON line; take the last line that parses. */
function lastJson(stdout) {
  const lines = String(stdout || '').trim().split(/\r?\n/).reverse()
  for (const l of lines) {
    const t = l.trim()
    if (t[0] !== '{') continue
    try { return JSON.parse(t) } catch (e) { /* keep looking */ }
  }
  return null
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase()

/* ------------------------------------------------------------- research angles */

// How the page is written (Raj, 2026-12-31). Its readers are practitioners, not researchers.
const STYLE = `STYLE: readers are practitioners, not researchers. The text gives ONE plain figure or statement. A caveat, a second
version of a figure or a method point goes inside a collapsed ":::note Title" ... ":::" box, never in the running text. No warning
symbols. How services are organised, delivered and performing (sections 05, 05b) matters more than financing (07). Name official
documents by the names in data/documents.json; the build links them.
Never write the section sign (\u00a7), readers do not know it and the build refuses it: write "Section 5" for this page and "section 2.3" for another document.`

const ANGLES = [
  { key: 'moh', title: 'Ministry of Health and the Government gazette',
    brief: 'The Ministry of Health (ms.gov.tl, the apps.ms.gov.tl open document directory), Jornal da Republica, the State Budget documents, and the Tatoli state news agency: structures, agency names, appointments, plans, laws and decrees. The Ministry of Health FACEBOOK page cannot be read by automation - do not try; Raj reads it by hand. List it in blockedSources only if a finding depends on it.' },
  { key: 'who', title: 'WHO SEARO and the Global Health Observatory',
    brief: 'WHO country pages, WHO SEARO publications, the Country Cooperation Strategy 2026-2030, GHO indicator values and their per-indicator refresh dates (GHO freshness varies by ~18 months), disease-programme milestones.' },
  { key: 'data', title: 'World Bank, DHS and UN data',
    brief: 'Figures in the text that data/indicators.json (the World Bank pull, with drift already computed) or a newer DHS/MICS/UN IGME release now contradicts. Trap: the DHS API silently serves 2016 data - the 2025-26 TLDHS final report (FR405, December 2026) is the current survey. Report the source YEAR of every number.' },
  { key: 'partners', title: 'The partner map (sections 08 and 08b)',
    brief: 'Organisations in sections 08/08b and data/actors.json: still operating, renamed, merged, new programmes, dead or hijacked domains (fetch and read; a 200 can be a parked or casino page). d-portal.org for IATI activity. NEVER propose (re-)adding any organisation named in data/suppression.json.' },
  { key: 'suggestions', title: 'Reader suggestions Raj has accepted', needsSuggestions: true,
    brief: 'ONLY the accepted suggestions listed below (they are the entries Raj moved into data/suggestions.json). Verify each against a primary source; a suggestion is a lead, never a source.' },
  { key: 'library', title: "Lois's shared document library",
    brief: 'The "Health Timor-SG Resources" Google Drive folder (id 1CWgBpaObmQYRaHnDayizum_ugJdvb-Ft; read with gog as natarajan.rajaraman@gmail.com - READ-ONLY: list and read, never upload, move, rename, share or delete). Documents added or updated since the edition date that change what the page says - e.g. a newer national guideline or protocol. Filenames there mislead: open each document before relying on it.' },
  { key: 'news', title: 'News and announcements since the last edition',
    brief: 'Tatoli, Lusa, ABC, UN News, ReliefWeb, partner announcements, since the edition date: health-system events that make a sentence on the page out of date (new facilities, policy changes, outbreaks, funding shifts, leadership changes).' },
  { key: 'videos', max: 15, title: 'Recent videos (section 05c)',
    brief: 'Every video in section 05c must stay under six months old until the next review, so a replacement must be under 93 days old. Run "node scripts/videos.js" (ages), "node scripts/videos.js --verify" (still public?) and "node scripts/videos.js --find" (recent candidates) in the repo; all three only read. For each video marked expired or expiring, or no longer public, propose a replacement on the same theme where there is one: currentText is the whole old list line, proposedText the whole new line in exactly the format that scripts/videos.js documents. If there is no good replacement, return the old line with remove: true. Run "node scripts/videos.js --show <id>" for the exact date and description, and quote that output, with the watch page as the source url. Say only what the title, description or captions support. Prefer Timorese channels and Timorese people doing the work; no videos made by Maluk Timor, SABEH or Equitech (the maintainer has ties to them), no identifiable patients in distress, nothing partisan.' },
  { key: 'people', max: 15, title: 'People and organisations (section 14)',
    brief: 'Re-check EVERY row of section 14, and the office-holders in section 04: is the person still in the post? Look for a newer public page (Tatoli, the organisation itself) that names the holder, starting with the rows whose source is oldest. If the post has changed hands, propose the whole new table row with the new source and its date; if nobody can be confirmed, return the row as currentText with remove: true and say in the claim where you looked. Name, public position and link only: never a phone number, email, photo or anything personal. No names at organisations that support survivors of violence. Never (re-)add anyone or any organisation in data/suppression.json.' },
]

const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claim: { type: 'string', description: 'one sentence: what is now out of date or wrong, and what is true now' },
          sectionId: { type: 'string', description: 'the section id from the list, e.g. "04"' },
          currentText: { type: 'string', description: 'an EXACT, verbatim substring of that section file - the writer locates the edit by it' },
          proposedText: { type: 'string', description: 'the replacement text, in the same markdown and voice, following STYLE' },
          sources: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                fetchedAt: { type: 'string', description: 'ISO date-time you fetched it' },
                quote: { type: 'string', description: 'verbatim from the fetched page, supporting proposedText' },
                sourceYear: { type: 'string', description: 'the year the source states for the fact or number' },
              },
              required: ['url', 'fetchedAt', 'quote'],
            },
          },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          remove: { type: 'boolean', description: 'the whole line should come off and nothing replaces it (a video, a person or an office-holder). proposedText is then empty. A person decides.' },
          unverified: { type: 'boolean', description: 'true if any part rests on something you could not fetch and read' },
        },
        required: ['claim', 'sectionId', 'currentText', 'proposedText', 'sources', 'confidence', 'unverified'],
      },
    },
    blockedSources: {
      type: 'array',
      items: { type: 'object', properties: { url: { type: 'string' }, reason: { type: 'string' } }, required: ['url', 'reason'] },
      description: 'sources that refused an automated client (403/406/429, login wall, challenge page) or could not be reached',
    },
    omitted: { type: 'integer', description: 'how many further candidate findings you saw but did not return' },
  },
  required: ['findings', 'blockedSources', 'omitted'],
}

function researchPrompt(angle, start) {
  const sections = start.sections.filter((s) => !s.frozen && s.id !== '12')
    .map((s) => `  ${s.id}  ${s.file}  ${s.title}`).join('\n')
  const sugg = angle.needsSuggestions
    ? '\nACCEPTED SUGGESTIONS (the only reader input you may use):\n' + JSON.stringify(start.acceptedSuggestions, null, 2) + '\n'
    : ''
  return `You are one researcher in the quarterly refresh of "Start Here - Health in Timor-Leste", a public, sourced landscape scan.
Project repo (read-only for you): ${ROOT}
Edition ${start.edition}; the text was last updated ${start.lastUpdatedByAI} - you are looking for what has changed since then.

YOUR ANGLE: ${angle.title}
${angle.brief}
${sugg}
WHAT TO DO
1. Read the current text: ${ROOT}/content/<file> for the sections in your angle. Sections you may propose changes to:
${sections}
2. Background, already verified on 2026-08-24 (DO NOT re-run this research - refresh individual claims): the four
   research-*.md reports in ${STORE}/ and its README "Facts that would date the document" and "Traps" sections.
   Deterministic groundwork already done: ${ROOT}/state/link-check-latest.json (every citation fetched and classified)
   and ${ROOT}/data/indicators.json (World Bank figures with drift).
3. Find sentences on the page that are now OUT OF DATE or WRONG. Fetch the source and read it. For each finding give the
   exact verbatim currentText from the section file, the proposedText, and every source with the URL, when you fetched
   it, a VERBATIM quote that supports the proposed text, and the year the source states.

RULES
- No fetched quote, no finding. If a source refuses an automated client (HTTP 401/403/406/429, a login wall, a challenge
  page, a JS-only shell) or cannot be reached, put it in blockedSources with the reason. Never skip it silently and
  never assert from memory: Raj's rule is that a blocked source stops for a human check.
- ${STYLE}
- Factual currency only - no stylistic rewrites, no new sections, nothing for section 01b (Tetun, frozen) or 12 (the
  changelog, which the writer maintains).
- Never read the suggestions form or its responses, and never read state/refresh-brief-*.md: reader submissions reach
  you only after Raj has triaged them into data/suggestions.json.
- Do not edit, create or delete any file. Do not run git. Your output is the findings.
- Return the most consequential findings, at most ${angle.max || 8}; say in "omitted" how many more you saw.`
}

/* ------------------------------------------------------------- the dry-cycle fixture */

// Five findings that exercise every path of the commit rule on a scratch clone. The edits are applied in
// code by workflows/dry-apply.js (which refuses the project repo), and the refuter verdicts are stubbed
// (true = refuted), so the dry cycle tests the MACHINERY - gate, refuter rule, commit, stash, finish.
// The researchers and the writer run only in a real cycle.
const DRY_FINDINGS = [
  { id: 'D01', expect: 'committed', sectionId: '11', claim: 'DRY: a verifiable, harmless addition commits',
    edits: [{ file: 'content/11-limitations.md', append: 'Each refresh change is checked against a register of facts that would date this document before it is committed.' }],
    sources: [{ url: 'https://natarajanrajaraman.github.io/timor-health/', fetchedAt: 'fixture', quote: 'fixture' }],
    stubVerdicts: [false, false, false] },
  { id: 'D02', expect: 'blocked:gate', sectionId: '04', claim: 'DRY: INFPM silently renamed SAMES must be refused by the facts register',
    edits: [{ file: 'content/04-governance.md', find: 'INFPM', replace: 'SAMES', all: true }],
    sources: [{ url: 'https://natarajanrajaraman.github.io/timor-health/', fetchedAt: 'fixture', quote: 'fixture' }],
    stubVerdicts: [false, false, false] },
  { id: 'D03', expect: 'blocked:refuters', sectionId: '11', claim: 'DRY: a change that passes the gate but that 2 of 3 refuters refute must not commit',
    edits: [{ file: 'content/11-limitations.md', append: 'This sentence is a dry-cycle fixture that the refuters reject.' }],
    sources: [{ url: 'https://natarajanrajaraman.github.io/timor-health/', fetchedAt: 'fixture', quote: 'fixture' }],
    stubVerdicts: [true, true, false] },
  { id: 'D04', expect: 'blocked:gate', sectionId: '01', claim: 'DRY: a writer that strays into the frozen Tetun summary must be refused',
    edits: [{ file: 'content/01-executive-summary.md', append: 'Dry-cycle sentence.' },
      { file: 'content/01b-executive-summary-tet.md', append: 'Fraze dry-cycle.' }],
    sources: [{ url: 'https://natarajanrajaraman.github.io/timor-health/', fetchedAt: 'fixture', quote: 'fixture' }],
    stubVerdicts: [false, false, false] },
  { id: 'D05', expect: 'blocked:gate', sectionId: '11', claim: 'DRY: a writer that also edits a second section must be refused - one finding, one section',
    edits: [{ file: 'content/11-limitations.md', append: 'Dry-cycle sentence in the right section.' },
      { file: 'content/02-country-context.md', append: 'Dry-cycle sentence in the wrong section.' }],
    sources: [{ url: 'https://natarajanrajaraman.github.io/timor-health/', fetchedAt: 'fixture', quote: 'fixture' }],
    stubVerdicts: [false, false, false] },
]

/* ------------------------------------------------------------- the writer and the refuters */

const WRITER_SCHEMA = {
  type: 'object',
  properties: {
    applied: { type: 'boolean' },
    touched: { type: 'array', items: { type: 'string' } },
    changelogLine: { type: 'string' },
    whyNot: { type: 'string', description: 'when applied is false: why, and confirm you left every file untouched' },
  },
  required: ['applied', 'touched'],
}

function writerPrompt(f, start) {
  const sec = start.sections.find((s) => s.id === f.sectionId)
  const stampRule = `- In ${ROOT}/content/_meta.json set the top-level "lastUpdatedByAI" to "${CYCLE}" and the "lastUpdatedByAI" of EVERY
  section whose file you edited to "${CYCLE}". Change nothing else in that file - not the edition, not the reviewer,
  not lastReviewedByHuman, not conceptDoi, not any other section.
- In ${ROOT}/content/12-changelog.md, under "# This edition", use the heading "## Updated ${CYCLE}" (create it directly
  above any older "## Updated" heading if it does not exist yet) and add ONE bullet in the existing style:
  "- **Section <id without its leading zero> <section title>** — <what changed>, per <source> (<source year>)." Also stamp section 12 as above.`
  return `You are the WRITER in the quarterly refresh of "Start Here - Health in Timor-Leste". Apply ONE verified finding.
Repo: ${ROOT}   Cycle date: ${CYCLE}

FINDING ${f.id} (section ${f.sectionId}: ${sec ? sec.title : '?'}, file ${sec ? sec.file : '?'})
${JSON.stringify({ claim: f.claim, currentText: f.currentText, proposedText: f.proposedText, sources: f.sources }, null, 2)}

${STYLE}

DO
- In ${ROOT}/${sec ? sec.file : ''}, replace currentText with proposedText. Minimal edit: keep the surrounding
  markdown, voice and citations; if proposedText rests on a new source, cite it as a markdown link in the existing style.
${stampRule}

DO NOT
- If currentText is not in the file verbatim, or the edit would contradict other text in the section, do not improvise:
  edit NOTHING and return applied=false with whyNot.
- Never edit content/01b-executive-summary-tet.md (frozen until a native speaker checks it), anything in data/, scripts/
  or docs/, and never create, delete or rename a file.
- Never run git, build.js, publish.js or any other script. A deterministic gate verifies and commits after you; it
  refuses any change outside these rules, so a stray edit only costs this finding.

Return applied, the repo-relative paths you touched, and the changelog bullet you wrote.`
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    refuted: { type: 'boolean' },
    reason: { type: 'string' },
    checked: { type: 'array', items: { type: 'string' }, description: 'URLs you fetched yourself' },
  },
  required: ['refuted', 'reason'],
}

function refuterPrompt(f, lens) {
  return `Try to REFUTE one proposed change to "Start Here - Health in Timor-Leste" (repo ${ROOT}). Default to refuted=true if
you are unsure: a wrong change published to a health reference costs far more than a missed update.
Your lens: ${lens}

${JSON.stringify({ claim: f.claim, section: f.sectionId, currentText: f.currentText, proposedText: f.proposedText, sources: f.sources }, null, 2)}

The change is already applied in the working tree: run "git -C ${ROOT} diff -- content" to see exactly what the writer did.
Fetch each source yourself. Refute if: a quote is not on the page, or does not support the exact number, year, unit or
name in the proposed text; the source year is missing or older than what it replaces; a fresher authoritative source
contradicts it; or the writer's diff says more than the finding. For a YouTube link run "node ${ROOT}/scripts/videos.js --show <id>": the page itself answers 200 even for a deleted video. Read only - edit nothing, run no git command but diff.`
}

const LENSES = [
  'SOURCE FIDELITY - does each quote exist verbatim at its URL, and does it say exactly what proposedText says?',
  'CURRENCY - is this the newest authoritative figure or fact, and is the source year right? Look for a fresher source.',
  'THE DIFF - does the applied edit say exactly what the finding supports, no more, and leave the rest of the section true?',
]

/* ================================================================ the cycle */

const out = { cycle: CYCLE, root: ROOT, dry: DRY, committed: [], blocked: [], skipped: [], dropped: [], removals: [], overCap: [], tetunCarried: [], blockedSources: [], omittedByResearchers: 0, aborted: null }

if (!/^(?:\d{4}-\d{2}-\d{2}|today)$/.test(String(CYCLE))) {
  return Object.assign(out, { status: 'refused', reason: 'args.cycle must be YYYY-MM-DD or "today" - it is also the date the writer stamps' })
}
if (DRY && ROOT.toLowerCase() === DEFAULT_ROOT.toLowerCase()) {
  return Object.assign(out, { status: 'refused', reason: 'a dry cycle commits a test change and stashes refused ones - run it on a scratch clone (args.root), never on the project repo' })
}

phase('Start')
const s0 = await sh(RC('start', `--cycle ${q(CYCLE)}${A.force ? ' --force' : ''}`), 'start', 'Start')
const start = lastJson(s0.stdout)
if (!start || !start.ok) {
  return Object.assign(out, { status: 'refused', reason: start ? start.reasons : `start did not run: exit ${s0.exitCode} ${String(s0.stderr || s0.stdout).slice(0, 400)}` })
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(start.cycle))) {
  return Object.assign(out, { status: 'refused', reason: `start returned no usable cycle date (${start.cycle})` })
}
CYCLE = start.cycle
out.cycle = CYCLE
out.startHead = start.head
out.branch = start.branch
log(`cycle ${CYCLE} started at ${start.head.slice(0, 8)} on ${start.branch}${start.resumed ? ' (resumed)' : ''}; due ${start.due.dueOn}`)

/* ---------------- Research (or the fixture) */

let candidates = []
if (DRY) {
  log('DRY CYCLE: no research; 5 fixture findings exercise commit, the facts gate, refuter refusal, the frozen Tetun and the one-section rule')
  candidates = DRY_FINDINGS.map((f) => Object.assign({}, f, { angle: 'fixture', currentText: '(fixture)', proposedText: '(fixture)', confidence: 'high', unverified: false }))
} else {
  phase('Research')
  let angles = ANGLES.filter((a) => !A.angles || A.angles.includes(a.key))
  if (!start.acceptedSuggestions.length) {
    angles = angles.filter((a) => !a.needsSuggestions)
    log('no accepted reader suggestions in data/suggestions.json - the suggestions researcher is skipped')
  }
  const results = await parallel(angles.map((a) => () =>
    run(researchPrompt(a, start), { label: `research:${a.key}`, phase: 'Research', agentType: 'scout', schema: FINDINGS_SCHEMA })
      .then((r) => ({ angle: a.key, r }))))
  for (const x of results) {
    if (!x || !x.r) { out.blockedSources.push({ url: `(researcher ${x ? x.angle : '?'})`, reason: 'the researcher agent died - this angle was NOT covered' }); continue }
    out.omittedByResearchers += x.r.omitted || 0
    if (x.r.omitted > 0 && ['videos', 'people'].includes(x.angle)) out.overCap.push(`the ${x.angle} researcher saw ${x.r.omitted} more than it could return`)
    for (const b of x.r.blockedSources || []) out.blockedSources.push(Object.assign({ angle: x.angle }, b))
    for (const f of x.r.findings || []) candidates.push(Object.assign({ angle: x.angle }, f))
  }
  log(`research: ${candidates.length} candidate findings, ${out.blockedSources.length} blocked sources, ${out.omittedByResearchers} more seen but not returned`)
}

/* ---------------- Triage: deterministic, and every drop is reported */

phase('Triage')
const secById = {}
for (const s of start.sections) secById[s.id] = s
const kept = new Map()
const LISTS = ['05c', '14']
for (const f of candidates) {
  const drop = (why) => out.dropped.push({ angle: f.angle, sectionId: f.sectionId, claim: f.claim, why })
  const sec = secById[f.sectionId]
  if (!sec) { drop(`unknown section "${f.sectionId}"`); continue }
  if (sec.frozen) { out.tetunCarried.push({ claim: f.claim, sources: f.sources }); continue }
  if (f.sectionId === '12') { drop('the changelog is maintained by the writer, not proposed'); continue }
  // A removal has no new text and often no quote, so it cannot go through the writer and the refuters: a
  // person decides, and publishing waits for it. Dropping it would leave a wrong name up in silence.
  if (!DRY && f.remove === true) {
    out.removals.push({ sectionId: f.sectionId, line: f.currentText, why: f.claim })
    continue
  }
  if (!DRY) {
    // Case-sensitive: a case-only correction ("Sames" -> "SAMES") is a real change.
    const ws = (s) => String(s || '').replace(/\s+/g, ' ').trim()
    if (!f.currentText || !f.proposedText || ws(f.currentText) === ws(f.proposedText)) { drop('no actual text change'); continue }
    const good = (f.sources || []).filter((s) => /^https?:\/\//.test(s.url || '') && String(s.quote || '').trim().length >= 15 && s.fetchedAt)
    if (!good.length) { drop('no fetched, verbatim quote - no quote, no finding'); continue }
    if (f.unverified) { drop('marked unverified by its researcher'); continue }
  }
  const key = DRY ? f.id : `${f.sectionId}|${norm(f.currentText).slice(0, 200)}`
  const prev = kept.get(key)
  if (prev) {
    const loser = (prev.sources || []).length >= (f.sources || []).length ? f : prev
    if (loser === prev) kept.set(key, f)
    out.dropped.push({ angle: loser.angle, sectionId: loser.sectionId, claim: loser.claim, why: 'duplicate of another researcher\'s finding on the same text' })
    continue
  }
  kept.set(key, f)
}
// The cap drops the LEAST confident findings, not whichever sections sort last; writing order is by section.
const RANK = { high: 0, medium: 1, low: 2 }
let queue = [...kept.values()].sort((a, b) => (RANK[a.confidence] ?? 3) - (RANK[b.confidence] ?? 3) || String(a.sectionId).localeCompare(String(b.sectionId)))
if (queue.length > MAX) {
  for (const f of queue.slice(MAX)) if (LISTS.includes(f.sectionId)) out.overCap.push(`Section ${f.sectionId}: ${f.claim}`)
  for (const f of queue.slice(MAX)) out.dropped.push({ angle: f.angle, sectionId: f.sectionId, claim: f.claim, why: `over the ${MAX}-finding cap for one cycle (lowest confidence first) - carry to the next run` })
  log(`cap: ${queue.length - MAX} findings over the ${MAX}-finding cap are listed in dropped[], not silently lost`)
  queue = queue.slice(0, MAX)
}
queue.sort((a, b) => String(a.sectionId).localeCompare(String(b.sectionId)))
// Finding ids continue after any already used in this cycle (a same-day re-run), so records and
// Refresh-Finding trailers never collide.
const usedF = (start.findingsSoFar || []).map((x) => /^F(\d+)$/.exec(String(x))).filter(Boolean).map((m) => +m[1])
const base = usedF.length ? Math.max(...usedF) : 0
queue = queue.map((f, i) => Object.assign({ id: DRY ? f.id : `F${String(base + i + 1).padStart(2, '0')}`, section: (secById[f.sectionId] || {}).file }, f))
log(`triage: ${queue.length} to write, ${out.dropped.length} dropped, ${out.tetunCarried.length} for the frozen Tetun summary`)

/* ---------------- Write + verify: strictly one finding at a time */

phase('Write + verify')
for (const f of queue) {
  const P = 'Write + verify'
  const title = String(f.claim || '').slice(0, 110)
  // Stash the refused change. If the first attempt fails, retry ONCE with a minimal reason (the full
  // reason is in the cycle record anyway); if that fails too, stop the cycle - never write on top of it.
  const revert = async (reason) => {
    let last = null
    for (const [n, why] of [[1, reason], [2, 'refused - see the cycle record']]) {
      const r = await sh(RC('revert', `--cycle ${q(CYCLE)} --finding ${q(f.id)} --reason ${qt(why)}`), `revert:${f.id}${n > 1 ? '#retry' : ''}`, P)
      const j = lastJson(r.stdout)
      if (j && r.exitCode === 0 && j.clean === true) return true
      last = `exit ${r.exitCode}: ${safe(r.stderr || r.stdout).slice(0, 200)}`
      log(`revert of ${f.id} attempt ${n} failed (${last})`)
    }
    out.aborted = `revert of ${f.id} did not leave a clean tree (${last}) - stopping: the next change must not be written on top of it`
    return false
  }

  let w
  if (DRY) {
    // Fixtures are applied in CODE (workflows/dry-apply.js), never by the AI writer: a careful writer
    // declines the deliberately wrong ones, and a test must not depend on an agent agreeing to do harm.
    const ops = f.edits.map((e) => e.append !== undefined ? `--append ${q(e.file)} ${qt(e.append)}` : `--replace-all ${q(e.file)} ${qt(e.find)} ${qt(e.replace)}`).join(' ')
    const r = await sh(`node ${q(ROOT + '/workflows/dry-apply.js')} --root ${q(ROOT)} --cycle ${q(CYCLE)} --id ${q(f.id)} ${ops}`, `apply:${f.id}`, P)
    const j = lastJson(r.stdout)
    w = j && r.exitCode === 0 && j.applied === true ? { applied: true, touched: j.touched } : { applied: false, whyNot: `dry-apply failed (exit ${r.exitCode}): ${safe(r.stderr || r.stdout).slice(0, 200)}` }
  } else {
    w = await run(writerPrompt(f, start), { label: `write:${f.id}`, phase: P, agentType: 'builder', schema: WRITER_SCHEMA })
  }
  if (!w || !w.applied) {
    out.skipped.push({ id: f.id, sectionId: f.sectionId, claim: f.claim, why: w ? (w.whyNot || 'writer did not apply it') : 'the writer agent died' })
    if (!(await revert(`writer did not apply: ${w ? w.whyNot : 'agent died'}`))) break
    continue
  }

  const g = await sh(RC('gate', `--cycle ${q(CYCLE)} --finding ${q(f.id)} --section ${q(f.section)}`), `gate:${f.id}`, P)
  const gj = lastJson(g.stdout)
  const gatePass = g.exitCode === 0 && !!gj && gj.pass === true
  if (!gatePass) {
    const why = gj ? gj.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' | ') : `gate did not run (exit ${g.exitCode})`
    out.blocked.push({ id: f.id, sectionId: f.sectionId, claim: f.claim, stage: 'gate', reasons: why, expect: f.expect })
    log(`${f.id} REFUSED by the gate: ${why.slice(0, 200)}`)
    if (!(await revert(`gate: ${why}`))) break
    continue
  }

  let votes
  if (DRY) votes = f.stubVerdicts.map((refuted, i) => ({ refuted, reason: `dry-cycle stub verdict ${i + 1}` }))
  else {
    votes = await parallel(LENSES.map((lens, i) => () =>
      run(refuterPrompt(f, lens), { label: `refute:${f.id}#${i + 1}`, phase: P, agentType: 'reviewer', schema: VERDICT_SCHEMA })))
  }
  const standing = votes.filter((v) => v && v.refuted === false).length   // a dead refuter counts as a refutation
  const dead = votes.filter((v) => !v).length
  const verdicts = `${standing}/3 not refuted` + (dead ? `, ${dead} refuter(s) died` : '') +
    (votes.some((v) => v && v.refuted) ? `; refuted: ${votes.filter((v) => v && v.refuted).map((v) => v.reason).join(' / ').slice(0, 300)}` : '')
  if (standing < 2) {
    out.blocked.push({ id: f.id, sectionId: f.sectionId, claim: f.claim, stage: 'refuters', reasons: verdicts, expect: f.expect })
    log(`${f.id} REFUSED by the refuters (${verdicts.slice(0, 160)})`)
    if (!(await revert(`refuters: ${verdicts}`))) break
    continue
  }

  const urls = (f.sources || []).map((s) => s.url).filter((u) => /^https?:\/\//.test(u || '')).map(safeUrl).join(' ')
  const c = await sh(RC('commit', `--cycle ${q(CYCLE)} --finding ${q(f.id)} --section ${q(f.section)} --title ${qt(title, 110)} --sources ${q(urls || 'none')} --verdicts ${qt(verdicts, 400)}`), `commit:${f.id}`, P)
  const cj = lastJson(c.stdout)
  if (cj && cj.committed === true) {
    // committed:true is a commit that EXISTS, whatever the exit code; a non-zero exit then means it left
    // the tree dirty, which nothing may be written on top of.
    out.committed.push({ id: f.id, sectionId: f.sectionId, claim: f.claim, hash: cj.hash, verdicts, expect: f.expect })
    log(`${f.id} committed ${String(cj.hash).slice(0, 8)}`)
    if (c.exitCode !== 0) { out.aborted = `${f.id} committed but: ${safe(cj.error || 'non-zero exit')} - stopping`; break }
  } else {
    const why = cj && cj.gate ? cj.gate.checks.filter((x) => !x.ok).map((x) => `${x.name}: ${x.detail}`).join(' | ')
      : (cj && cj.reasons ? cj.reasons.join(' | ') : `commit did not run (exit ${c.exitCode})`)
    out.blocked.push({ id: f.id, sectionId: f.sectionId, claim: f.claim, stage: 'commit', reasons: why, expect: f.expect })
    log(`${f.id} REFUSED at commit (the code-level gate re-ran): ${why.slice(0, 200)}`)
    if (!(await revert(`commit refused: ${why}`))) break
  }
}

/* ---------------- Finish */

phase('Finish')
const fin = await sh(RC('finish', `--cycle ${q(CYCLE)}${A.noLive ? ' --no-live' : ''}`), 'finish', 'Finish')
out.finish = lastJson(fin.stdout) || { ok: false, error: `finish did not run (exit ${fin.exitCode})` }

out.attendedChecks = ['Read the Ministry of Health Facebook page by hand - no automation can (Raj, 2026-08-25)']
  .concat(out.blockedSources.map((b) => `Blocked source${b.angle ? ' (' + b.angle + ')' : ''}: ${b.url} - ${b.reason}`))
  .concat(out.removals.map((r) => `Take off the page, or keep? Section ${r.sectionId}: ${String(r.line).slice(0, 160)} - ${r.why}`))
  .concat(out.overCap.map((x) => `Not reached in this run (run again with angles videos and people, and force: true): ${x}`))
out.publishBlockers = []
if (out.aborted) out.publishBlockers.push(`ABORTED: ${out.aborted}`)
if (!out.finish.ok) out.publishBlockers.push('finish did not come back clean - read out.finish (untraced, cumulative, open, clean, facts, live)')
// The cycle's commits as git and refresh-change.js record them must be exactly the ones this run committed.
// A second run on the same day resumes the cycle, so the commits of the earlier run are expected and left out.
const earlier = new Set((start.findingsSoFar || []).map(String))
const finIds = (out.finish.committed || []).map((x) => x.finding).filter((id) => id && !earlier.has(String(id))).sort().join(',')
const runIds = out.committed.map((x) => x.id).sort().join(',')
if (finIds !== runIds) out.publishBlockers.push(`the cycle's commits (${finIds || 'none'}) are not the ones this run committed (${runIds || 'none'}) - inspect git log before publishing`)
if (out.blockedSources.length) out.publishBlockers.push(`${out.blockedSources.length} blocked source(s) need a human in a browser before publishing (Raj's rule: stop, never skip)`)
if (out.removals.length) out.publishBlockers.push(`${out.removals.length} line(s) may have to come off the page - a person decides each one`)
if (out.overCap.length) out.publishBlockers.push(`${out.overCap.length} change(s) to the videos or people lists did not fit in this run - run those two angles again, with force: true`)
out.publishReady = out.publishBlockers.length === 0
out.next = [
  `Review every committed change: git -C ${ROOT} log -p ${String(out.startHead).slice(0, 12)}..HEAD -- content`,
  `Refused changes are stashed, not lost: git -C ${ROOT} stash list  (subjects say REFUSED); records in ${ROOT}/state/refresh-${CYCLE}/`,
  'Do the attended checks above, then publish yourself: node scripts/build.js; node scripts/publish.js (dry run); node scripts/publish.js --apply; node scripts/archive.js',
]

if (DRY) {
  const outcome = (id) => out.committed.some((x) => x.id === id) ? 'committed'
    : (out.blocked.find((x) => x.id === id) ? 'blocked:' + out.blocked.find((x) => x.id === id).stage : 'missing')
  out.dryCheck = DRY_FINDINGS.map((f) => ({ id: f.id, expect: f.expect, got: outcome(f.id), ok: outcome(f.id) === f.expect }))
  const fj = out.finish
  out.dryPass = out.dryCheck.every((x) => x.ok) && !out.aborted && fj.clean === true && Array.isArray(fj.untraced) && fj.untraced.length === 0 &&
    Array.isArray(fj.committed) && fj.committed.length === 1 && Array.isArray(fj.refused) && fj.refused.length === DRY_FINDINGS.length - 1 &&
    fj.ok === true && out.publishBlockers.length === 0
  log(`DRY CYCLE ${out.dryPass ? 'PASSED' : 'FAILED'}: ${out.dryCheck.map((x) => `${x.id} ${x.got}${x.ok ? '' : ' (expected ' + x.expect + ')'}`).join(', ')}; clean ${fj.clean}`)
}

out.status = out.aborted ? 'aborted' : 'complete'
return out
