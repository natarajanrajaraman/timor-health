# Timor-Leste Health Landscape Scan

Source for a public, quarterly-refreshed orientation document on health and the health system of
Timor-Leste. Built to a single self-contained HTML page and served from GitHub Pages.

**Status: published as a machine-generated summary with NO human review (Raj, 2026-12-29; `reviewer.named` is false in `content/_meta.json`). Its last human review was 2026-08-25. Quarterly refresh trigger live since 2026-09-02; the judgement half
(an attended Workflow behind a deterministic commit gate) built 2026-10-10 - see `SOP-quarterly-refresh.md`.**

## Quick start

```bash
node scripts/build.js            # content/*.md -> docs/index.html
node scripts/build.js --check    # fail if docs/index.html is stale
node scripts/publish.js          # dry run: show what would be committed
node scripts/publish.js --apply  # commit and push (the ONLY publisher)
node scripts/pull-data.js        # re-pull TL indicators; reports drift, edits nothing
node scripts/check-links.js      # fetch + fingerprint every citation (never a status ping)
node scripts/videos.js           # ages of the recent videos (Section 5c); --verify, --find, --show <id>
node scripts/archive.js          # snapshot the published edition to the Wayback Machine
node scripts/check-facts.js      # the facts register against the BUILT page (8 facts, built-in mutant controls)
node scripts/refresh-change.js   # the refresh commit gate: start | gate | commit | revert | finish
```

Run all self-tests — each must print `0 failed`:

```bash
node scripts/lib/meta.js --self-test
node scripts/lib/md.js   --self-test
node scripts/build.js    --self-test
node scripts/publish.js  --self-test
node scripts/check-links.js       --self-test
node scripts/pull-data.js         --self-test
node scripts/archive.js           --self-test
node scripts/videos.js            --self-test
node scripts/refresh-preflight.js --self-test
node scripts/check-facts.js       --self-test
node scripts/refresh-change.js    --self-test   # uses a throwaway local clone, ~20 s
node workflows/dry-apply.js       --self-test
```

⚠️ **Assert the failure count, never the pass count.** Pass counts drift upward as checks are added,
and a stale expected number makes a healthy suite read as a regression.

## Layout

```
content/          the document. _meta.json holds the edition metadata and the two honesty dates
docs/             build output. GitHub Pages serves this directory
scripts/          build, publish, and the two libraries
scripts/lib/      meta.js (dates, disclosure, validation) and md.js (markdown subset renderer)
workflows/        quarterly-refresh.workflow.js - the attended refresh (researchers, writer, verifier);
                  dry-apply.js applies the dry-cycle fixtures to a scratch clone (refuses this repo)
state/            liveness stamp written by publish.js on success only; refresh-<cycle>/ and
                  refresh-brief-*.md are LOCAL (gitignored): publish.js stages state/ and pushes it
SOP-quarterly-refresh.md   how a refresh is run, end to end
```

## The two dates — the thing most likely to be broken by a well-meaning edit

Every edition carries **two** dates, and they are not interchangeable:

- **`lastReviewedByHuman`** — when the named editor last signed off.
- **`lastUpdatedByAI`** — when the text last changed, reviewed or not.

The named editor has explicitly allowed AI updates to land **after** a review, so **these diverging is
the normal state, not an error.** When they diverge, the page says so **in words, above the fold**.

⚠️ **That banner is generated from `_meta.json`, never written by hand.** A sentence a human has to
remember to update is a sentence that will eventually be false, and on this document a false
disclosure discredits everything else. Do not replace it with two dates in a footer for the reader to
subtract.

⚠️ **If `reviewer.named` is false, or no review has happened, the document stops calling itself a
"landscape scan"** and describes itself as a "machine-generated summary of published sources" (no named reviewer, **the state since
2026-12-29**) or an "automated compilation of cited sources" (a named reviewer who has not reviewed yet). That switch is
enforced in `meta.js`, not remembered. The paragraph has to be true.

## How the page is written (Raj, 2026-12-31)

**The readers are practitioners, not researchers.** The page opens on the executive summary, with one short line saying it is
machine-generated. The rest of that disclosure is in "About this page" (section 00), which is shown last.

- **Give one bottom-line figure in the text.** Caveats, rival figures and source lists go in a collapsed `:::note Title` … `:::` box, or a footnote (`[^id]`).
- **Services come before money.** How care is organised (05), how it performs and where the gaps are (05b) carry more weight than financing (07).
- **Every official document named is linked.** Add new ones to `data/documents.json`; the build links the first mention in each block.
- **Phones first** (Raj, 2026-12-31). Nothing may scroll sideways at 360 px, and buttons, menus, contents lists and folds are at least 44 px tall. `charts.js` draws every
  chart twice (720 and 340 units wide) and the stylesheet shows one. `md.js` marks tables of sentences so they stack on a phone. A photo wider
  than 800 px gets a `<name>-800.jpg` copy beside it in `docs/img/`, which phones load instead.
- **Design** (Raj, 2026-12-31): sea-green section bars, Atkinson Hyperlegible from `docs/fonts/` (open licence, never loaded from another site).
  Notes and cross-references stay quieter than the text: small, grey, no box; in the right margin from 64rem. Sections 10 and 12 start folded.
- **No section signs.** Write "Section 5"; the build links it and refuses `§`. Headings and menus show the plain number.
- **Photographs** are real, freely licensed, stored in `docs/img/` and described in `data/photos.json` with credit and licence.

## Design rules that are load-bearing

1. **The AI never publishes.** It proposes text; `publish.js` commits. That boundary is what makes
   the review model meaningful rather than decorative.
2. **No dependencies.** Not asceticism — this document should still build in 2031 on a machine nobody
   has configured. `md.js` is a ~200-line markdown subset; extend it rather than adding a package.
3. **Numbers are re-pulled from APIs, never recalled**, and from the source that owns them: health-expenditure
   figures come from WHO's GHO API, because the World Bank republishes them late. Two documented cases where a recalled or
   copied figure was wrong are in the document's own §10.
4. **Cited pages are fetched and fingerprinted, not pinged.** A former USAID project domain now serves
   a Bitcoin-casino affiliate site and still returns 200. Status codes are not evidence.
5. **Guards live where the harm occurs.** An unapproved third-party link is refused by the *renderer*,
   not by validation — so the document can still be built while waiting on someone's permission.
6. **Structural tests match code, not comments.** `publish.js` strips comments before searching its
   own source; without that, its assertions found themselves and passed for the wrong reason.
7. **No GitHub Actions cron.** GitHub disables a `schedule:` workflow after 60 days of repository
   inactivity, against a 90-day refresh cadence — it would switch itself off before its second run.

## Refresh pipeline

```
quarterly trigger (scheduled script, no AI)  -> brief: drift, citations, new reader submissions
  1. attended Workflow -> researchers -> ONE writer per finding -> gate + 3 refuters
                          -> local commit, or stash as REFUSED     (judgement, gated in code)
  2. node build.js     -> docs/index.html              (deterministic)
  3. node publish.js   -> git commit + push            (sole publisher - Raj runs it)
  4. node archive.js   -> web archive (Zenodo DOI deferred - Raj, 2026-10-06)
  5. liveness stamp    -> state/last-publish.json
```

A quarterly job is invisible for 89 days at a time, so `publish.js` writes a liveness stamp and the
page renders **its own staleness banner client-side** — it keeps telling the reader how old it is even
after every piece of automation has died.

## ⚠️ Escalation: bot blocks and login walls stop the run, they do not get skipped

Standing instruction (Raj, 2026-08-25): **if the periodic update hits an anti-bot block or a login
wall, email him and ask for an attended session** for that part of the refresh.

This applies first and foremost to the **Ministry of Health Facebook page**, which is the most current
health-policy source in Timor-Leste and is unreachable to an unattended agent: Facebook refuses plain
HTTP, requires a login in a browser, virtualises its feed so only a few posts exist in the DOM at
once, and interleaves decoy characters into post text specifically to defeat scraping.

**The failure mode being designed against:** a refresh that quietly skips the freshest source while
succeeding everywhere else publishes a page that looks complete and is out of date. So the rule is
**stop and escalate, never skip and continue** — the same principle as the rest of this repo, where a
guard sits at the point the harm would occur and fails closed.

Escalate by **email to the editor**, not by filing into a task queue: `NAs (Attended CC)` is Raj's own
capture list and agents may not create items there.

## The quarterly trigger (built 2026-09-02)

`refresh-preflight.js` runs **daily** as the Windows task *"OpenClaw TL Scan Refresh Preflight"*
(10:12 SGT, via `scripts/oc-script-crons/run-script-cron.ps1 -Job tl-scan-refresh`). On a day with
nothing due it reads one JSON file and exits - no network, no model, no mail.

**The 90-day cadence lives in `content/_meta.json`, not in the scheduler**, and that is deliberate:
a launcher-side freshness guard keys off a stamp file's mtime, which knows nothing about whether the
*document* was refreshed, so a hand-published edition would not re-arm it. The script computes
`lastUpdatedByAI + refresh.cadenceDays`, raises the brief **14 days early** (an attended session
needs notice), and emails **once per cycle** - stamped on the success path only, so a failed send
retries tomorrow rather than consuming the cycle. A new edition re-arms it automatically.

**It does the deterministic half and stops.** `pull-data`, `pull-comparators`, `check-links` and
`archive --check` all run unattended; the brief then hands Raj the drift, the citation problems and
the list of sources an automated client cannot reach. It never edits `content/` and never publishes -
design rule 1, and Raj's 2026-08-25 escalation rule, both enforced structurally rather than remembered.

```bash
node scripts/refresh-preflight.js --status             # the cadence maths
node scripts/refresh-preflight.js --force --dry-run    # full rehearsal, sends nothing
```

## The judgement half (built 2026-10-10)

`workflows/quarterly-refresh.workflow.js` is an attended Workflow Raj launches from the brief. Researchers fan
out by angle and return findings that each carry a fetched, verbatim quote; one writer applies them strictly one at
a time; each change must pass `scripts/refresh-change.js gate` and 2 of 3 adversarial refuters, or it is stashed
with a `REFUSED` subject. **The commit decision is made in code**: `refresh-change.js commit` re-runs the gate
itself, so no agent's report can get a change committed. The gate enforces Raj's 2026-10-06 rules: the Tetun
summary (§01b) is never edited by a refresh (Raj had its figures updated by hand on 2026-12-29), `_meta.json` may change only its date stamps (so no DOI), the changelog records
every change, the page still passes the facts register, and every new citation is fetched and classified.

`data/facts-register.json` + `scripts/check-facts.js` assert the facts that would date the page (INFPM not SAMES,
14 municipality-level units, SEARO not WPRO...) against the BUILT page. Each fact carries a mutant that every run
applies to the live page and requires to go red, so a reworded page cannot leave a guard silently blind.

Nothing in the refresh pushes or publishes. Procedure, guardrails and recovery: `SOP-quarterly-refresh.md`.

## Not yet done

- The Zenodo **concept DOI** - deferred by Raj (2026-10-06) to the edition after the first refresh.
  `archive.js --zenodo` refuses without `ZENODO_TOKEN` rather than reporting a clean archive, and minting
  the *first* DOI is deliberately attended: it is permanent and it fixes the author list and licence
  for every later version. The refresh gate refuses any change to `conceptDoi`. Web-archive snapshots work now
  (first verified capture: 2026-09-02, 264,927 bytes).
- A Tetun speaker's check of the machine-translated summary

**Known state of the citations, 2026-09-02** (first ever run of `check-links.js`): 46 ok, 0 dead,
**13 blocked**, 2 unreachable. The 13 are the five Timorese Facebook pages (including the Ministry
of Health page), the Drive library, `mof.gov.tl`, `saudebaemahotu.org`, one ministry PDF, and
ReliefWeb x2 / UNICEF / Academia.edu, which refuse non-browser clients. **None of these is a dead
link** and none should be removed from the document on the strength of an automated report.
