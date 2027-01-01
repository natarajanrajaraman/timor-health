# SOP — quarterly refresh of "Start Here — Health in Timor-Leste"

**Trigger:** the email *"DECIDE: TL Health Scan refresh due …"* from `refresh-preflight.js` (daily task
"OpenClaw TL Scan Refresh Preflight", 14 days before the 90-day due date), or Raj asks to run the refresh.
**Plane:** an **attended** Claude Code session, cwd `C:\Users\natar\Agents\projects\tl-health-scan`, with Raj in
the loop. Never a cron, never headless: a blocked source needs a human in a browser, and publishing is his.
**Owner:** Raj. Project brain: `C:\Users\natar\Agents\workspace\brain\01-active\start-here-tl-health-scan.md`.

## ⛔ Guardrails (Raj, 2026-10-06 — each is also enforced in code; the code wins)

1. **A verifier refusal BLOCKS that change's commit**, and the rest of the refresh carries on. A refused change
   is stashed with a `REFUSED` subject, never committed and never lost. Enforced by
   `scripts/refresh-change.js commit`, which re-runs the whole gate itself.
2. **The Tetun summary `content/01b-executive-summary-tet.md` is frozen** until a native speaker checks it (Raj
   picks who). The one exception so far: Raj had its figures updated by hand on 2026-12-29. Findings for it are carried to the summary as `tetunCarried`; the gate refuses any change to it.
3. **No DOI this cycle** — `conceptDoi` stays null. The gate refuses any `_meta.json` change except the
   `lastUpdatedByAI` stamps.
4. **Researchers read only reader suggestions Raj has accepted** into `data/suggestions.json` — never the form
   responses and never the preflight brief, which lists untriaged submissions for his triage.
5. **The Workflow never publishes.** It commits verified changes locally. `scripts/publish.js` stays the sole
   publisher and Raj runs it (design rule 1 in the README).

## Steps

### 1. Read the brief

Open `state\refresh-brief-<date>.md` (or the email). Note the citations marked **blocked** / **suspect** /
**dead**, the indicator drift, and the **New reader submissions** section.
*Done when* you know which sources need a human in a browser this cycle — the Ministry of Health Facebook page
always does.

### 2. Triage the new reader submissions (Raj)

For each submission listed: **accept** — add it to `data/suggestions.json` `suggestions[]` with a `status`
(`new` / `verified`) and its `responseId`; or **decline** — add `{ "responseId": "...", "on": "YYYY-MM-DD" }` to
`declined[]`. Never copy a contact email into either list. Commit the file by path:
`git add data/suggestions.json && git commit -m "Triage reader submissions for the <date> refresh"`.
*Done when* `node scripts/refresh-preflight.js --submissions` prints `No new submissions` (it reads the form
live and changes nothing; "could NOT be read" is not a pass).

### 3. Optional: a dry cycle on a scratch clone

Proves the commit machinery on this machine before the real run: the gate, the refuter rule, commit, stash and
`finish`. Five fixture edits are applied **in code** by `workflows/dry-apply.js` (which refuses the project repo) and
the refuter verdicts are stubbed, so it costs ~17 small runner agents, does no research, and its only network call
is `finish`'s comparison with the live page. The researchers and the writer run only in a real cycle — a careful
writer declines the deliberately wrong fixtures, which is why they are not its job. In a shell:

```bash
S=/c/Users/natar/AppData/Local/Temp/tl-dry && rm -rf "$S" && git clone -q /c/Users/natar/Agents/projects/tl-health-scan "$S"
```

Then ask the session: *Run the Workflow at
`C:\Users\natar\Agents\projects\tl-health-scan\workflows\quarterly-refresh.workflow.js` with args
`{"cycle": "today", "root": "C:/Users/natar/AppData/Local/Temp/tl-dry", "dry": true, "force": true}`.*
*Done when* the result has `dryPass: true` (D01 committed; D02 refused by the facts register; D03 refused by the
refuters; D04 refused for touching §01b; D05 refused for straying into a second section),
`git -C "$S" status --short` prints nothing, and
`git -C /c/Users/natar/Agents/projects/tl-health-scan status --short` prints nothing. Delete the clone after.

### 4. Launch the refresh

The tree must be clean and the page must already pass the facts register — `start` refuses otherwise and says
why. Ask the session (this is the line in the brief):

> Run the Workflow at C:\Users\natar\Agents\projects\tl-health-scan\workflows\quarterly-refresh.workflow.js
> with args {"cycle": "today"} - follow C:\Users\natar\Agents\projects\tl-health-scan\SOP-quarterly-refresh.md.

Optional args: `force` (start although no refresh is due), `angles` (a subset of `moh`, `who`, `data`,
`partners`, `suggestions`, `library`, `news`, `videos`, `people`), `maxFindings` (default 30), `noLive`.
Cost: 9 researchers, then ~6 agents per finding (writer, gate, 3 refuters, commit or stash); watch with
`/workflows`. *Done when* the Workflow returns with `status: "complete"`. On `aborted`, stop and read
`out.aborted` — a refused change could not be stashed, so it may still be in the tree. Run `git status`, then stash or
discard it **before anything else**: `publish.js` stages `content/` and would otherwise push it.

### 5. Review what it did

**Recent videos (Section 5c) are renewed every time** (Raj, 2027-01-01): `node scripts/videos.js` must show only `ok`, and
`node scripts/videos.js --verify` must end with `0 problem(s)`. **People (Section 14) go stale fastest:** read each changed row against its source, and keep
it to name, public position and link. A person who asks to come off goes into `data/suppression.json`; the build then refuses that name anywhere, whatever the accents
and capitals. Add one entry per spelling if sources spell the name differently. **`removals`** in the returned object are lines no researcher could
confirm or replace: decide each one by hand. When many videos are due, run the seven other angles first, then the two lists on their own
(`angles: ["videos", "people"]`, `force: true`). Never the lists first: the first commit moves the edition date, and the other researchers look only for what changed after it.

**Check the style as well as the facts** (Raj, 2026-12-31; `README.md` § How the page is written): one plain figure in the text,
caveats in collapsed notes, official documents linked, services and performance ahead of financing.

From the returned object and the repo:

- **Committed:** `git log -p <startHead>..HEAD -- content` — one commit per finding, each with its sources and
  refuter verdicts in the message and a `Refresh-Finding:` trailer.
- **Refused:** `git stash list` (subjects say `REFUSED` and give the reason); the diff and the gate record are in
  `state\refresh-<cycle>\changes\<finding>.REFUSED.patch` and `<finding>.json`.
- **removals**, **overCap** (Sections 5c and 14; both block publishing until settled), **dropped** (no quote, unverified, duplicate, over the cap), **skipped** (the writer could not apply it),
  **tetunCarried**, **blockedSources**.
- **finish:** `clean`, `untraced` (must be empty), `factsOk`, and `live` — whether the live page is the edition
  the cycle started from.

*Done when* every committed change reads true to you, or you have reverted the ones that do not with
`git revert <hash>`.

### 6. The attended checks

Read the **Ministry of Health Facebook page** by hand, and each source in `attendedChecks`. A check that changes
the page: edit `content/*.md` by hand (bump the section's and the top-level `lastUpdatedByAI` in
`content/_meta.json`, add a changelog bullet), or re-run step 4 with `angles` narrowed and `force: true` — the
cycle's first commit moved `lastUpdatedByAI`, so `start` no longer sees a refresh as due. A re-run the same day
resumes the cycle and numbers its findings after the earlier ones.
*Done when* every item in `attendedChecks` is checked and `publishBlockers` holds nothing you have not resolved.

### 7. Publish (Raj)

```bash
cd /c/Users/natar/Agents/projects/tl-health-scan
node scripts/check-facts.js        # -> "..., 0 failed" (assert the failure count)
node scripts/build.js              # content -> docs/index.html
node scripts/publish.js            # dry run: what would be committed and pushed
node scripts/publish.js --apply    # the ONLY publisher: commits docs and pushes everything, the cycle's commits included
node scripts/archive.js            # Wayback snapshot of the edition just shipped, read back to verify
```

The page is published as a machine-generated summary with no human review (`reviewer.named` is false, Raj 2026-12-29),
so no review step is needed before publishing. To go back to a reviewed edition, set `reviewer.named` to true and `lastReviewedByHuman` (top level and per section) yourself before
`build.js` — the writer may never touch either.
Renaming the edition (e.g. `2026-Q4`) and its changelog heading is also yours.
*Done when* `curl -sL https://natarajanrajaraman.github.io/timor-health/ | grep -c "No human has reviewed it"` prints a number above 0
and `node scripts/refresh-preflight.js --status` shows the next due date 90 days out.

### 8. Close the loop

Record the cycle in the project brain's Log (date, committed / refused / dropped counts, what the attended checks
found), tick the refresh line on the P3 task `Start Here - TL Health Scan`, and delete the refused stashes you no
longer need (`git stash drop stash@{n}`).

## Reference

### What the gate checks (`node scripts/refresh-change.js gate`)

| Check | Refuses |
|---|---|
| scope | any change outside the finding's own section file, the changelog, `content/_meta.json` and the files `build.js` writes under `docs/`; §01b; `data/`; `scripts/`; any other `docs/` file (the map PNG); new, deleted or renamed files; any git index flag (skip-worktree / assume-unchanged hide edits from `git status`). Once scope fails, no working-tree script runs |
| meta | any `_meta.json` change but `lastUpdatedByAI` and the stamps of edited sections; a stamp that goes backwards, into the future, or below the cycle date; an edited section left unstamped |
| edit | no change but the changelog (a correction that never happened); a change the changelog does not record; any line deleted from the changelog (append-only) |
| build | `build.js` failing (meta validation, the suppression guard) or `build.js --check` |
| facts | `check-facts.js` — the 8-fact register, including its built-in mutant controls |
| citations | a URL the change adds that is dead, suspect, **blocked** or unreachable |

`commit` also refuses while an earlier finding is still open (gated, never committed or stashed) and while HEAD is
not the last commit it recorded. Git hooks never run. `finish` counts a commit as traced only if `commit` recorded
its hash (a `Refresh-Finding:` trailer alone proves nothing), and re-checks the cycle's whole diff against the
scope and `_meta.json` rules.

The adversarial half: 3 refuters per change (source fidelity, currency, the diff), defaulting to *refuted* when
unsure. A change commits only with **2 of 3 not refuting** — a refuter that dies counts as a refutation.

Instruction-only, not enforced in code: researchers are told not to read the preflight brief or the form.

### Recovering from the unusual

- **Resume after a crash:** `Workflow({scriptPath, resumeFromRunId})`. Finished agents replay from cache; `start`
  keeps the cycle's original start head, so `finish` still sees every commit.
- **Overrule a refusal:** `git stash apply stash@{n}`, fix it, then
  `node scripts/refresh-change.js commit --cycle <cycle> --finding <id> --title "..."` — the gate still has to
  pass. There is no bypass flag, by design.
- **The page already fails the facts register** (`start` refuses): fix the content, or — if the world changed —
  update the fact in `data/facts-register.json` with its evidence and `verifiedOn`, in its own commit.
- **A fact's mutant can no longer be applied** (`CONTROL: ... cannot run`): the page was reworded under the guard;
  update that fact's `mutant.find` to text that is on the page.
- **A good change was refused because its new source blocks bots** (ReliefWeb, UNICEF, Facebook...): check the
  source in a browser yourself, then — after `finish` — apply and commit that change by hand, outside the cycle. It
  is then your edit, not the refresh's, which is the point of Raj's 2026-08-25 rule.

### Verify the machinery (offline, seconds — assert the FAILURE count, never the pass count)

```bash
node scripts/check-facts.js --self-test        # -> "0 failed"
node scripts/refresh-change.js --self-test     # -> "0 failed"  (uses a throwaway local clone)
node scripts/refresh-preflight.js --self-test  # -> "0 failed"
node scripts/build.js --self-test              # -> "0 failed"
```
