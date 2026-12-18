# Discovery: scripts or models, and how cheap a model can be

Final, 2026-12-18. Study branches `feat/discovery-benchmark` and `feat/map-in-shards`. The method is `docs/discovery-study/prereg.md` (v5, reviewed five rounds before any held-out run), `codebook.md` (v3), `addendum-swarm.md` (round 6), `plan-cheap-map-swarm.md` (the cheap-map plan and its bar, §8) and the log of every change, `dev-changes.md`. All raw run files are in `docs/discovery-study/runs.tar.gz` (`runs/A` to `runs/D`) and `runs-e.tar.gz` (set E), packed from the scratch folder the drivers write to and read from; truth, listings and harness code are under `docs/discovery-study/` too. A short summary is in `docs/studies/`.

## Answer

| Axis     | Question                                    | Answer on A ∪ B ∪ C (33 held-out repos)                                                                                                                                | Confirmed on D (20 fresh repos)                                |
| -------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Passport | what the repo is, where it runs, what ships | Prereg: undetermined, no arm clears the bars (best prereg arm tier2, 0.877; best addendum arm tier2@medium, 0.893). Addendum fallback pick: tier1@low (0.866, $0.009)  | **Fails**: 0.741, 9 of 20 under 0.70; worse than tier2 (0.855) |
| UI       | screen or terminal, stack, styling, themes  | Prereg: undetermined (best tier1, 0.852). Addendum fallback pick: tier1@low (0.783, $0.006)                                                                            | **Fails**: 0.671, 7 of 14 under 0.70; worse than tier2 (0.786) |
| Arch     | the map: parts, entries, outside systems    | Prereg: tier3, the only arm to pass the gate ($2.40 a map; entry 0.85). Committed pick: tier1 (gate 0.76, $0.06), by a post hoc reading of the fallback (deviation 13) | **Fails**: gate 0.75, entry 0.70, outside 0.67                 |
| UX       | what a walk of the app needs                | Undetermined. Reading cannot answer it; moved to walking (§11)                                                                                                         | not run                                                        |

| Axis | Question                     | Answer on E (20 fresh repos, bar written before the draw, §8)                                                                                                                                        |
| ---- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arch | can cheap runs make the map? | **Yes, passes**: Haiku shards plus a Sonnet top run and script checks: gate 1.00 (tier3 0.65), entry 0.848 (0.739), outside 0.910 (0.907), judge prefers tier3 on 5 of 20, $1.08 a map (tier3 $2.25) |

**On maps, checked cheap runs beat one Opus run.** The method this study ends with (§8) splits a repo into shards of 40 to 80 files, gives each to a Haiku run, checks every answer with a script, and lets one Sonnet run name the parts. On a fresh draw it passed every count of a bar written before the draw, at about half tier3's price. It is now a choice in the product's Write the map (§14). To our knowledge no published method for recovering a repo's architecture reports this coverage guarantee or its cost per repo (§9).

**D refutes the claims pick.** On 20 fresh repos the cheap claims pick (tier1@low) fails the bars on Passport and UI. It is worse than tier2 on Passport (paired 95% interval −0.20 to −0.03) and fails non-inferiority on UI without being shown worse. The tier1 map fails the gate (§7). Three findings, with what D does to each:

1. **Models beat Delamain's scripts on Passport and UI**, on every stratum where the scripts ran (no script arm ran on D). On B, the only clean stratum, Passport goes from 0.51 (scripts) to 0.85 to 0.88 (any tier), UI from 0.61 to 0.65 to 0.83. Arch has no script arm; on UX, B's tier3 ties the scripts at 0.
2. **On claims, tier3 does not buy accuracy over tier2.** On A ∪ B ∪ C tier3 (Opus) is no better than tier2 on Passport (0.875 against 0.877) and worse than tier1 on UI (0.798 against 0.852), at 4 to 30 times the cost; it does lead on A's Passport (0.950). tier2 over tier1 does pay on Passport: +0.034 on B and +0.074 on D. Maps are the exception: tier3 is the only arm that passes the gate on every map. B, C and D truth was written by Sonnet, the tier2 model, which could favour tier2 (§10).
3. **Cheap runs looked close on A ∪ B ∪ C; D does not bear that out** (exploratory, §5). One Haiku run at low effort costs under a cent a repo and landed within 0.02 of tier2 on Passport and above it on UI, but that lead came from hand-picked A: on B alone it was already 0.025 under tier2 on Passport. Three such runs combined by vote reach 0.880 on Passport, beside tier2's 0.877, at a third of its price, but §14 does not adopt swarms. On D single tier1@low runs fell 0.114 under tier2 on both axes (§7). No arm reaches 0.90 anywhere: the best are 0.89 (Passport) and 0.85 (UI) on A ∪ B ∪ C, and 0.86 and 0.79 on D. Of B's 30 top misses, the author classed 15 as codebook gaps, 12 as arm errors and 3 as truth errors (§6.3), so a better codebook looks like a larger gain than a larger model.

## 1. Question

For each discovery view Delamain shows of a repo (Passport, UI, UX, Arch), should production use the scripts it ships, or a model, and which model at what effort? Judged by accuracy against truth written with the codebook (A by the author, B, C and D by Sonnet agents), cost, time and stability. The owner's success bar, set during the study: a proper view for up to $15 per view per repo.

## 2. Method in brief

- **Arms**: S (the scripts, pinned at commit `8d5c0d30`) and Delamain's own provider path `cheapRun` at tier1 (Haiku), tier2 (Sonnet) and tier3 (Opus), read-only (Read, Grep, Glob), each on a fresh copy of the clone. Arch runs production `mapRun` with only the model changed. The addendum adds effort levels and swarms of cheap runs (§5).
- **Codebook**: every field has a value list and rules (`codebook.md`); the prompt pastes the rules verbatim. Field scores are exact match or Jaccard; a repo's score is the mean of its fields.
- **Strata**: dev (20, tuned on, never decides), A (11, hand-picked, one per kind), B (20, drawn by seeded procedure after the freeze, 5 of them post-cutoff), C (2: a firmware and a kernel), and D (20, drawn the same way with a new seed after the addendum's rule was set; its truth was committed 14 minutes before the pick, deviation 12).
- **Truth**: written with the codebook before any arm ran on that stratum, each claim citing a file. A by the author, B and C by six Sonnet sessions, D by Sonnet agents; every file passed a checker.
- **Bars** (prereg §6, signed by the owner, unchanged): mean ≥ 0.90 on B alone and on A ∪ B ∪ C; at most 10% of repos under 0.70 (read as counts: 2 of 20, 3 of 33); key field ≥ 0.90 (kind, stack). Arch: the gate (the map covers ≥ 95% of source files and names no path that is missing from the repo) on ≥ 90% of repos, then entry ≥ 0.90, outside ≥ 0.80 and a judged preference against tier3.
- **Pick rule** (prereg §6): the cheapest arm that passes; if none passes, the axis is undetermined and nothing is picked; for Arch, if no tier qualifies, tier3 if it passes the gate.
- **Fallback pick** (addendum §4, set after B's scores): if no arm passes, the cheapest arm within 0.02 of tier2's mean. Only swarms of 3 or 5 are pickable. It gives D one named arm per claims axis to confirm.

## 3. Deviations from the preregistration

Each is logged with its date in `dev-changes.md`.

1. **Judge family.** Gemini's quota ran out; the owner made the judge Claude Opus in a fresh session per call. Same-family risk stays open (§10).
2. **Judge calibration failed**: on 12 real rehearsal disputes, ruled by the peer reviewer in place of the owner, the judge matched 9 (bar 10). Two of the 12 (items 6 and 9) were not blind, since the reviewer had seen them in an earlier round; on the 10 blind items the judge matched 8. Adjudication is therefore report-only. **Every number in this paper is raw**, scored against truth as written.
3. **Bars signed after the rehearsal**, not before; they were signed unchanged (sha256 of v5 recorded before any rehearsal arm ran).
4. **Arch gate reads the map's parts only**, not its Outside section, at zero tolerance (dev-changes row 7).
5. **Readings per kind**: a repo of two kinds holds one devices/os/ships reading per kind; an arm is scored against the reading of the kind it chose (owner).
6. **Arch tier3 budget cut**: tier3 ran on 15 of 22 B and C repos in sha order; arch spent $71.77 of $70.
7. **UX web set not truth-run.** The 32 screened candidates gave 9 web apps, but UX by reading scored 0 to 0.25 for every arm on B's web apps, so UX moved to a walking phase (addendum §2) and the web set's truth runs were not done. UX is scored on the 7 held-out web apps only.
8. **Budget per view per repo.** The owner replaced the night's job caps with $15 per view per repo; job caps became guards. Made after partial claims results on 12 of 33 repos; it changed no bar and no pick rule.
9. **D UX skip set** widened to every screened UX candidate (removes more repos from D's listings, never fewer). D has UX truth but no UX arm runs on it.
10. **D kind repeat**: Codebase came up 6 times in D; the last in sha order (middleware-component-lab) was replaced by the next admissible post-cutoff repo (rokbenko/roboglot), with truth before any arm.
11. **Owner spot check, ruled after the runs**: of the five calibration items in dev-changes, 11 went the reviewer's way earlier, and on 2026-12-18 the owner ruled 7 (flameshot's settings file is a token file) and 9 (fastapi-template is web-needs-other) the reviewer's way too, so the judge would have matched 9 of 12 with the owner as well; 6 and 8 are not ruled. The rulings went into codebook v4 (§14), not into any score: every number here is scored with v3.
12. **D truth committed before the pick**, against addendum line 52: ec3f2582, then the pick in 0b825a36, 14 minutes apart. The pick is mechanical output from A, B and C runs only. No arm had run on D; the first D run file is 22 seconds after the pick commit.
13. **Arch pick.** The prereg names tier3 when no tier qualifies and tier3 passes the gate (26 of 26). The addendum's fallback speaks of a "mean", which maps do not have; the committed pick read it as gate rate, after the arch results were seen, and chose tier1 (0.76 against tier2's 0.73; on entry tier1 trails tier2 by 0.03). The prereg answer for Arch is tier3. tier3 does not run on D, so D tests the committed pick only.
14. **Truth by Sonnet**, not "by hand" (prereg §4): B, C and D truth was written by Sonnet sessions with the codebook and checked by a script; A by the author.
15. **B redrawn once**: the first B draw named the C++ and C# listings by one file, so C# came from the C++ listing. Both were refetched and B redrawn; two picks changed (Nidium, XiHan.BasicApp).
16. **C picked by reading build files, not by building**: the host has no cross toolchain or QEMU (prereg: "first that builds").
17. **Bars the raw scores cannot reach.** Raw scoring never matches an `Other:` answer, and three A ∪ B ∪ C truths list Other as a stack, so the UI stack field tops out at 25 of 28 (0.893): the UI key bar of 0.90 was unreachable without the judge. The Arch preference bar needs the judge or the owner's map pairs; neither decides, so preference is not scored.
18. **Report rows.** Done here: Passport with and without languages (§4.1; the two agree, no arm passes either way) and 90% intervals with the pilot label (§4.1). Not done: UI split by truth ui, Passport without `about`, the languages 3–8% sensitivity row and the judge's side-with-model rate.
19. **UX web set truth runs dropped** (deviation 7), logged in `dev-changes.md` with this paper.
20. **The cheap-map plan came after the arch results.** `plan-cheap-map-swarm.md` was written after every A ∪ B ∪ C and D map score was seen, and its arms were tuned on 26 dev repos that are A ∪ B ∪ C repos. Only set E decides (§8).
21. **E truth by Opus**, the tier3 model, not Sonnet: written by Opus agents and committed (a294deef) before any arm ran on E.
22. **E re-runs**: 7 arm S runs had every Haiku call refused by the session's usage limit ($0, 3 to 5 s a call). They were re-run from scratch once the limit lifted, with no change to code or prompts; the refused runs are kept in `runs-e.tar.gz` (`runs/stale-e/`).
23. **E clone short of 72 files**: lodestar's clone has 3,237 of 3,309 files, because Windows cannot write fuzz-corpus names that hold a colon. Both arms read the same clone.
24. **Judge order failures**: the judge reads each pair in both orders, and an order that failed (a usage limit, no answer) could leave a pair scored as a tie. After E's judge had run, such a pair was made a failed verdict that the tally skips (`harness/judge.mjs`, `tally.mjs`). No E judge call failed, so no E number changes.

## 4. Held-out results, prereg arms (raw)

Mean cost and time per repo. "Under 0.70" is a count of repos.

### Passport

| Set       | Arm    | n   | Mean  | Under 0.70 | Kind | $/repo | s/repo |
| --------- | ------ | --- | ----- | ---------- | ---- | ------ | ------ |
| B         | script | 20  | 0.510 | 16         | 0.50 | 0      | 7      |
| B         | tier1  | 20  | 0.851 | 3          | 0.95 | 0.016  | 60     |
| B         | tier2  | 20  | 0.884 | 1          | 0.95 | 0.091  | 19     |
| B         | tier3  | 20  | 0.848 | 2          | 0.95 | 0.359  | 27     |
| A ∪ B ∪ C | script | 33  | 0.568 | 23         | 0.61 | 0      | 7      |
| A ∪ B ∪ C | tier1  | 33  | 0.851 | 4          | 0.97 | 0.013  | 50     |
| A ∪ B ∪ C | tier2  | 33  | 0.877 | 2          | 0.97 | 0.086  | 17     |
| A ∪ B ∪ C | tier3  | 33  | 0.875 | 3          | 0.97 | 0.316  | 24     |

A alone: tier3 0.950, tier2 0.909, tier1 0.891. C alone (n 2): 0.63 to 0.73 for the models, 0.20 for the scripts.

### UI (repos with a UI)

| Set       | Arm    | n   | Mean  | Under 0.70 | Stack | $/repo | s/repo |
| --------- | ------ | --- | ----- | ---------- | ----- | ------ | ------ |
| B         | script | 17  | 0.612 | 8          | 0.53  | 0      | 23     |
| B         | tier1  | 17  | 0.827 | 4          | 0.65  | 0.010  | 31     |
| B         | tier2  | 17  | 0.651 | 6          | 0.53  | 0.074  | 20     |
| B         | tier3  | 17  | 0.737 | 5          | 0.65  | 0.321  | 23     |
| A ∪ B ∪ C | script | 28  | 0.664 | 11         | 0.57  | 0      | 18     |
| A ∪ B ∪ C | tier1  | 28  | 0.852 | 6          | 0.71  | 0.009  | 30     |
| A ∪ B ∪ C | tier2  | 28  | 0.731 | 8          | 0.64  | 0.063  | 17     |
| A ∪ B ∪ C | tier3  | 28  | 0.798 | 7          | 0.71  | 0.276  | 21     |

Stack is the weak field for every arm: Other-text stacks (Jakarta Faces, AppKit, Docusaurus, Hugo) and the docs-site-versus-product confusion (§6.3).

### UX (held-out web apps)

| Set | Arm    | n   | Mean  |
| --- | ------ | --- | ----- |
| A   | models | 3   | 1.000 |
| A   | script | 3   | 0.333 |
| B   | tier1  | 4   | 0.250 |
| B   | tier2  | 4   | 0.250 |
| B   | tier3  | 4   | 0.000 |
| B   | script | 4   | 0.000 |

Reading a repo does not tell whether it needs a database, an `.env` or a login before its first screen; running it does. UX is undetermined.

### Arch maps

| Set       | Arm   | Maps | Gate | Gate 2% | Entry | Outside | $/map | s/map |
| --------- | ----- | ---- | ---- | ------- | ----- | ------- | ----- | ----- |
| B         | tier1 | 20   | 0.65 | 0.65    | 0.74  | 0.81    | 0.078 | 196   |
| B         | tier2 | 20   | 0.65 | 0.90    | 0.78  | 0.77    | 0.259 | 54    |
| B         | tier3 | 14   | 1.00 | 1.00    | 0.79  | 0.91    | 2.748 | 298   |
| A ∪ B ∪ C | tier1 | 33   | 0.76 | 0.76    | 0.79  | 0.78    | 0.064 | 195   |
| A ∪ B ∪ C | tier2 | 33   | 0.73 | 0.88    | 0.82  | 0.73    | 0.218 | 48    |
| A ∪ B ∪ C | tier3 | 26   | 1.00 | 1.00    | 0.85  | 0.94    | 2.401 | 279   |

tier3 passes the gate on all 26 of its maps, but its entry score (0.85) is under the 0.90 bar, so by the prereg's last line tier3 is the answer only because it passes the gate. At $2.40 a map it is inside the $15 bar. tier1 and tier2 have mean coverage 0.94 and 0.97 against the gate's 0.95 per map.

### 4.1 Intervals and the languages check

Two-sided 90% t intervals on the repo means, A ∪ B ∪ C, raw (`prereg-rows.md`). An arm is labelled pilot where its interval crosses 0.90.

| Axis                        | Arm          | Mean  | 90% interval   | Pilot | Under 0.70 |
| --------------------------- | ------------ | ----- | -------------- | ----- | ---------- |
| Passport                    | tier1        | 0.851 | 0.810 to 0.892 | no    | 4          |
| Passport                    | tier2        | 0.877 | 0.841 to 0.914 | yes   | 2          |
| Passport                    | tier3        | 0.875 | 0.833 to 0.917 | yes   | 3          |
| Passport                    | tier1@low    | 0.866 | 0.826 to 0.906 | yes   | 3          |
| Passport                    | tier2@medium | 0.893 | 0.856 to 0.930 | yes   | 3          |
| Passport, without languages | tier1        | 0.845 | 0.797 to 0.894 | no    | 6          |
| Passport, without languages | tier2        | 0.880 | 0.837 to 0.923 | yes   | 4          |
| Passport, without languages | tier1@low    | 0.867 | 0.820 to 0.914 | yes   | 4          |
| Passport, without languages | tier2@medium | 0.892 | 0.846 to 0.938 | yes   | 4          |
| UI                          | tier1        | 0.852 | 0.766 to 0.939 | yes   | 6          |
| UI                          | tier2        | 0.731 | 0.611 to 0.851 | no    | 8          |
| UI                          | tier1@low    | 0.783 | 0.691 to 0.876 | no    | 8          |

Without languages no arm passes either, and more repos fall under 0.70, so the languages field does not change the Passport answer. Several Passport arms and UI tier1 are pilots: their means are under 0.90, but n 33 cannot rule 0.90 out.

## 5. Addendum: effort and cheap swarms (exploratory on A ∪ B ∪ C)

Designed after B's raw scores were seen, so nothing here is a claim until D. Arms: `tier1@low` ×10 per repo, combined by kind-first vote over the first k runs (k 3, 5, 10), `tier2@low`, `tier2@medium`; maps `tier1@high` ×2 and `tier1@high+compact` ×2. The tables are on the repos every pickable arm answered.

Full tables, the instrument hashes and the drivers are in `addendum-pick.md` and `addendum-scripts/`.

**Passport** (33 repos; the bar needs 0.90, at most 3 under 0.70, kind ≥ 0.90):

| Arm               | Mean  | Under 0.70 | Kind | $/repo | s/repo |
| ----------------- | ----- | ---------- | ---- | ------ | ------ |
| script            | 0.568 | 23         | 0.61 | 0      | 7      |
| **tier1@low**     | 0.866 | 3          | 0.97 | 0.009  | 25     |
| tier1             | 0.851 | 4          | 0.97 | 0.013  | 50     |
| tier1@low ×3 vote | 0.880 | 2          | 0.97 | 0.027  | 28     |
| tier1@low ×5 vote | 0.882 | 2          | 0.97 | 0.046  | 30     |
| tier2@low         | 0.867 | 1          | 0.97 | 0.066  | 12     |
| tier2@medium      | 0.893 | 3          | 0.97 | 0.084  | 13     |
| tier2             | 0.877 | 2          | 0.97 | 0.086  | 17     |
| tier1@low ×10     | 0.882 | 2          | 0.97 | 0.093  | 34     |
| tier3             | 0.875 | 3          | 0.97 | 0.316  | 24     |

**UI** (28 repos with a UI; stack is the key field; $/repo here averages all 33 repos run, so tier3 shows $0.267 against $0.276 in §4):

| Arm               | Mean  | Under 0.70 | Stack | $/repo | s/repo |
| ----------------- | ----- | ---------- | ----- | ------ | ------ |
| script            | 0.664 | 11         | 0.57  | 0      | 18     |
| **tier1@low**     | 0.783 | 8          | 0.61  | 0.006  | 16     |
| tier1             | 0.852 | 6          | 0.71  | 0.009  | 29     |
| tier1@low ×3 vote | 0.805 | 8          | 0.61  | 0.017  | 18     |
| tier1@low ×5 vote | 0.829 | 8          | 0.68  | 0.029  | 19     |
| tier2@low         | 0.776 | 8          | 0.68  | 0.045  | 12     |
| tier2@medium      | 0.745 | 8          | 0.57  | 0.052  | 13     |
| tier1@low ×10     | 0.798 | 8          | 0.64  | 0.059  | 21     |
| tier2             | 0.731 | 8          | 0.64  | 0.063  | 16     |
| tier3             | 0.798 | 7          | 0.71  | 0.267  | 20     |

**Arch** (maps on 33 repos; two maps per repo for the new arms):

| Arm                | Maps | Gate | Gate 2% | Coverage | Entry | Outside | $/map | s/map | Compacted |
| ------------------ | ---- | ---- | ------- | -------- | ----- | ------- | ----- | ----- | --------- |
| **tier1**          | 33   | 0.76 | 0.76    | 0.94     | 0.79  | 0.78    | 0.064 | 195   | 0         |
| tier2              | 33   | 0.73 | 0.88    | 0.97     | 0.82  | 0.73    | 0.218 | 48    | 0         |
| tier3              | 26   | 1.00 | 1.00    | 1.00     | 0.85  | 0.94    | 2.401 | 279   | 0         |
| tier1@high         | 66   | 0.62 | 0.76    | 0.88     | 0.75  | 0.86    | 0.221 | 370   | 19        |
| tier1@high+compact | 66   | 0.14 | 0.21    | 0.51     | 0.47  | 0.69    | 0.048 | 161   | 65        |

No arm passes any axis. Medoids score the same as the vote to within 0.01 and are never picked. The pick, by the fallback rule, is the cheapest arm within 0.02 of tier2:

- Passport: `tier1@low`, 0.011 below tier2.
- UI: `tier1@low`, 0.052 above tier2.
- Arch: `tier1`, whose gate rate 0.76 is above tier2's 0.73. This reading of the fallback was made after the arch results; the prereg's answer is tier3 (deviation 13).

Two findings stand out.

- **Effort cuts the wrong way on maps.** High effort makes Haiku read longer and compact more often (19 of 66 maps), and the gate falls from 0.76 to 0.62. Forced compaction (65 of 66 maps) wrecks the map: gate 0.14, and the maps cover half the source files (coverage 0.51).
- **Low effort is mixed on claims.** On Passport, `tier1@low` beats default `tier1` (0.866 against 0.851) at 70% of the price. On UI it loses 0.07 (0.783 against 0.852). The rule picks it anyway, because it is the cheapest arm near tier2, and tier2 is itself weak on UI. Default `tier1` would have been the better UI arm, for $0.003 more a repo.

The exploratory cascade sends a repo to tier2 when fewer than 4 of its 5 runs agree on the first field or the key field. It sent no Passport repo and 7 UI repos, and it did no better than the plain vote.

### 5.1 Diagnostics

Ten Haiku runs per repo; agreement is the mean share of runs that give the modal answer; a systematic error is a repo where agreement is at least 0.8 and the modal answer scores 0.

| Axis     | Field     | Agreement | Oracle (any run right) | Modal right | Systematic |
| -------- | --------- | --------- | ---------------------- | ----------- | ---------- |
| Passport | kind      | 0.98      | 0.97                   | 0.97        | 1          |
| Passport | devices   | 0.92      | 0.95                   | 0.85        | 0          |
| Passport | os        | 0.85      | 0.93                   | 0.80        | 0          |
| Passport | ships     | 0.91      | 0.96                   | 0.89        | 0          |
| Passport | languages | 0.92      | 0.92                   | 0.87        | 0          |
| UI       | stack     | 0.90      | 0.86                   | 0.68        | 7          |
| UI       | styling   | 0.92      | 0.96                   | 0.79        | 4          |

On Passport the runs are not wrong together: some run is right 0.05 to 0.13 more often than the modal answer on devices, os, ships and languages. The vote does not find that run, so a better combiner, not more runs, is where a Passport swarm could gain. On UI stack the runs are wrong together: on 7 repos at least 8 of 10 runs give the same stack, and it scores 0. Voting cannot fix those, which is part of why swarms gain only 0.01 to 0.05.

### 5.2 The story variant (exploratory, not pickable)

The owner asked whether the views could build on each other. The Haiku map (tier1@high+compact) is given to the Passport run, and map plus passport to the UI and UX runs, each at low effort, three times per repo; compared with independent tier1@low runs of the same run number.

| Axis     | Runs | Repos | Story | Solo  | Story − solo | Better / worse / same | Story $/run | Solo $/run |
| -------- | ---- | ----- | ----- | ----- | ------------ | --------------------- | ----------- | ---------- |
| Passport | 99   | 33    | 0.874 | 0.865 | +0.009       | 25 / 17 / 57          | 0.012       | 0.009      |
| UI       | 84   | 28    | 0.819 | 0.798 | +0.021       | 14 / 10 / 60          | 0.007       | 0.006      |
| UX       | 21   | 7     | 0.619 | 0.619 | 0.000        | 1 / 1 / 19            | 0.008       | 0.008      |

The shared map costs $0.048 a repo, paid once for all three views.

The story helps UI a little (+0.02) and Passport less (+0.01). Most runs score the same either way. The map the story reads is the compacted Haiku map, the weakest map in the study (gate 0.14). A better map, such as tier3's, could help more, and that is untested.

The story cost $3.03 in all. It was designed after partial results, so it stays exploratory.

## 6. Why no claims arm clears 0.90

### 6.1 The ceiling

Per repo, some arm reaches 0.90 on 28 of 33 Passport repos and 22 of 28 UI repos (an oracle, not a deployable arm); the pick reaches it on 20 and 13. The gap between the two is what a better arm could win. The rest is not winnable by any arm against this truth.

### 6.2 Cost of a view

Claims arms cost under $0.10 a repo, except tier3 ($0.32 Passport, $0.27 UI). Maps cost $0.06 (tier1) to $2.40 (tier3) on average, and $6.77 at most. Every arm meets the owner's $15 per view per repo, tier3's maps with about 6 times room on average and 2 times at the worst repo. Accuracy, not cost, is the constraint.

### 6.3 Triage of B's 30 top misses

Read against the clones (scratch `b-triage.md`): 12 arm errors, 3 truth errors, 15 codebook gaps. At least 7 are made by all three tiers. Examples:

- **Codebook gaps**: tvOS has no value (tvbox-silicon), a browser extension has no kind (MinerBlock), a Laravel app whose screens live in a vendor package (MixpostApp), "Designed for iPad" Mac installs (herdrup), helper CLIs of desktop apps (rufin).
- **Truth errors**: a CLI with a 1,400-line web studio (poe2brain) was written as terminal-only; deployment docs naming Linux and Windows were missed (XiHan.BasicApp).
- **Arm errors**: the docs site read as the product (gograph, configarr, lusor), Android named for a web app against the rule (orderrestro), languages just over 5% left out (native).

A codebook v4 from this triage is the cheapest next gain, and is out of scope here: changing it now would be fitting the instrument to B.

## 7. Confirmation on D

D is 20 repos drawn by the prereg §3 procedure with seed `delamain-2026-12-18-D`, with Sonnet-written truth committed before any arm ran (ec3f2582). The pick, tier1 and tier2 ran once each at default effort (the pick at low), $10.47 in all, with no failed run. D is single use: no other arm was tried after the pick failed. Scores are raw (`d-score.md`, driver `addendum-scripts/d-score.mjs`; the driver printed an empty tier3 row, marked "not run" by hand).

**Passport** (20 repos):

| Arm                | Mean  | Under 0.70 | Kind | $/repo |
| ------------------ | ----- | ---------- | ---- | ------ |
| **tier1@low** pick | 0.741 | 9          | 0.75 | 0.009  |
| tier1              | 0.781 | 6          | 0.85 | 0.014  |
| tier2              | 0.855 | 4          | 0.90 | 0.101  |

**UI** (14 repos with a UI):

| Arm                | Mean  | Under 0.70 | Stack | $/repo |
| ------------------ | ----- | ---------- | ----- | ------ |
| **tier1@low** pick | 0.671 | 7          | 0.64  | 0.007  |
| tier1              | 0.700 | 6          | 0.57  | 0.009  |
| tier2              | 0.786 | 4          | 0.64  | 0.055  |

**Arch** (20 maps per arm):

| Arm            | Gate | Gate 2% | Entry | Outside | Missing paths | $/map |
| -------------- | ---- | ------- | ----- | ------- | ------------- | ----- |
| **tier1** pick | 0.75 | 0.80    | 0.70  | 0.67    | 16            | 0.092 |
| tier2          | 0.80 | 0.85    | 0.76  | 0.64    | 2             | 0.237 |

- **Primary fails on every axis.** The pick passes no bar on D.
- **Secondary fails on both claims axes.** Against tier2, the pick's paired mean difference is −0.114 on Passport (one-sided 90% lower bound −0.169) and −0.114 on UI (−0.193), past the −0.05 margin; it has 9 and 7 repos under 0.70 against tier2's 4 and 4 (allowed 5). Failing non-inferiority is not the same as being worse: on Passport the pick is worse (paired 95% interval −0.20 to −0.03; 4 wins, 12 losses), on UI at n 14 the interval is −0.24 to +0.01 (1 win, 7 losses, 6 ties).
- **Like for like, the pick was never level with tier2 off A.** Its A ∪ B ∪ C figures (0.011 under tier2 on Passport, 0.052 over on UI) are lifted by hand-picked A, where it scored 0.936 and 0.956. On B, the other drawn set, it was already 0.025 under tier2 on Passport (0.859 against 0.884). On B's UI it scored 0.690 with 8 of 17 under 0.70, about what it scores on D (0.671, 7 of 14); what moved on UI is tier2, from 0.651 on B to 0.786 on D.
- **No measurable effect of low effort.** Against default tier1 on D the pick differs by −0.040 on Passport (5 wins, 5 losses, 10 ties) and −0.029 on UI (1 win, 3 losses, 10 ties); both 95% intervals include 0.
- **Single runs swing widely.** On claude-plugins the pick scored 0.30 where default tier1 scored 0.90; the lowest D repos for tier1, tier2 and the pick were ouuan (0.40, 0.60, 0.40), mondo (0.40, 0.67, 0.47) and VISE (0.50, 0.50, 0.60).
- **tier2 leads on Passport on both drawn sets; UI has no stable winner.** Pooled over B ∪ D, the two drawn sets: Passport tier1 0.816, tier2 0.870 (n 40); UI tier1 0.770, tier2 0.712 (n 31). On UI tier1 led tier2 by 0.176 on B and trails it by 0.086 on D. D truth is Sonnet's, the tier2 model (§10, threat 2), so part of tier2's D lead may be the truth writer's reading.
- **One shared miss**: on mirroir-mcp UI every arm answered screen (its Astro website) and scored 0; the truth says terminal. The truth stays frozen; it is an owner spot-check item.
- **Answer**: the cheap claims pick is rejected. For Passport and UI the study ends undetermined. tier2 is the better Passport arm on both drawn sets; on UI neither tier1 nor tier2 leads on both, and no arm reached the bars anywhere.
- **Disclosures.** `d-score.mjs` was written 23 seconds after the first D run file and is not in the frozen hash list; it calls the frozen scorer and adds only the D tables and the paired tests. Arch has no secondary test; tier1 passed the gate on one map fewer than tier2 (15 against 16). The UI cost per repo averages all 20 repos, while n is the 14 with a UI. The 16 missing paths come from 4 maps, 7 of them in mirroir-mcp.

## 8. Cheap maps: shards on a fresh draw (E)

tier3 was the only arm to pass the Arch gate on every map, at $2.40 a map. The cheap maps failed it on two things a script can check: files left off the map (coverage under 95%) and paths the map names that the repo does not track. Making one Haiku run read more made it worse (§5). So `plan-cheap-map-swarm.md`, written before the draw, gives each run less to read and checks every answer with a script.

### 8.1 Arms

- **R, repair**: one tier1 first map, then up to two tier1 Update runs, the product's own Update mode, given only the unmapped and missing paths.
- **S, shards plus repair**: a script cuts the tracked source files into shards of 40 to 80 files by folder; one tier1 run per shard names its files' areas, entries and outside calls. A script merges the answers, drops any path not in `git ls-files`, and sends files no shard placed to one retry shard. One tier2 top run reads the merged areas (not the code), names the parts and orders the map. Then R's repair loop runs on what is left, at most twice.
- **Control**: tier3, as frozen.

No voting: the claims addendum found none worth its cost (§5).

### 8.2 The bar, written before the draw

An arm passes when its gate rate is at least 0.95, its entry and outside are not worse than tier3's by more than 0.05, and the blind judge does not prefer tier3 on more than 60% of pairs. The cheapest arm that passes is picked; if none passes, the product stays on tier3. A picked arm goes into Write the map as a choice, and tier3 stays the other choice until a second fresh draw agrees.

### 8.3 Dev (tuned on, decides nothing)

The 26 A ∪ B ∪ C repos that have a tier3 map; shard size and cut were tuned on them.

| Arm   | Gate | Entry | Outside | Judge prefers tier3 | $/map |
| ----- | ---: | ----: | ------: | ------------------: | ----: |
| tier3 | 1.00 | 0.847 |   0.943 |                   – |  2.40 |
| R     | 1.00 | 0.819 |   0.804 |                   – |  0.06 |
| S     | 1.00 | 0.976 |   0.976 |            12 of 26 |  0.63 |

R passes the gate, so repair alone fixes coverage and missing paths, but its outside systems fall 0.14 under tier3: one Haiku run does not read enough of the code to find them. Only S went on to E.

### 8.4 E (20 fresh repos)

E was drawn by `harness/draw.mjs` with a new seed after the plan was written. Its truth was written by Opus agents and committed (a294deef) before any arm ran. Scores are raw (`e-score.md`, per repo in `e-final.json`).

| Arm             | Gate | Coverage | Entry | Outside | Judge prefers tier3 | $/map | s/map |
| --------------- | ---: | -------: | ----: | ------: | ------------------: | ----: | ----: |
| tier3 (control) | 0.65 |    0.961 | 0.739 |   0.907 |                   – | 2.245 |   378 |
| **S**           | 1.00 |    1.000 | 0.848 |   0.910 |       5 of 20 (25%) | 1.084 |   467 |

Outside is the mean over 19 repos (pandapipes' truth names no outside system).

- **S passes every count of the bar**: gate 1.00 (bar 0.95), entry +0.109 and outside +0.003 against tier3 (bar −0.05), judge 25% (bar 60%). The judge preferred S on 11 pairs, tier3 on 5, and called 4 ties.
- **tier3 failed the gate on 7 of 20**, on things a script catches: brace patterns such as `test/app/{a,b}_test.dart`, wildcards, paths the repo does not track (logs, a build zip, a snapshot folder, a package name), and coverage under 95% (0.71, 0.64 and 0.91 on three repos). On A ∪ B ∪ C it had passed 26 of 26, so its gate rate does not carry from one draw to the next. S runs the same check inside its loop.
- **Where S lost.** On terraform-hcloud-kubernetes it named no entry (0) and outside 0.44: the entry is the root `.tf` files, and a folder cut leaves them as plain files. On s23-ultra-tweaks entry was 0.36. The judge preferred tier3 on terraform-hcloud-kubernetes, hermit, lodestar, nekodrop and dsh-plugin-index.
- **No catch-all, but many areas.** The largest area holds 16% of a repo's files on average (tier3 17%), but S cuts about 387 areas a map against tier3's 66.
- **Cost.** S is about half tier3's price on average, but past about 4,000 source files it can cost more (yak-ops, 4,310 files: $3.65 against $3.22), because shard prompts over 100k tokens pay Haiku's higher rate. It is also slower: 467 s a map against 378.
- **The gain is the checking.** No single run in S is stronger than tier3's one Opus run. What S adds is a script that compares every answer with `git ls-files` and sends back what is missing or wrong.

E cost $113.99 in all, about $5.70 a repo (§13).

## 9. Related work

We searched for published methods that recover a repository's architecture or module map, or write its documentation, with or without a language model. We read the abstracts, not the full papers.

- **LLM architecture recovery.** ArchAgent (Pan et al., 2026, ICASSP 2026) combines static analysis, adaptive code segmentation and LLM synthesis into multiview architectures; its abstract reports improvements on large GitHub projects, without a metric in the abstract. Sathvika et al. (2026) study LLMs and agents writing architecture views from code on 340 repositories (4,137 views) against ground truth and human review, and find granularity mismatches; their best agent's level of detail succeeds 50% of the time. Liljas et al. (ESEM 2026) have one agent explore 17 Java microservice systems and name their services, connections and endpoints; GPT-4o reaches a mean F1 of 0.604.
- **Repository documentation.** CodeWiki (Hoang et al., ACL 2026) decomposes a repository hierarchically and writes its documentation with recursive agents; on its rubric benchmark, scored by an LLM judge, it reports 68.79% against DeepWiki's 64.06%. SWD-Bench (Wang et al., 2026) scores repository documentation by question answering, including finding the files behind a feature.
- **Module recovery and decomposition.** Classic clustering is scored by MoJoFM against an expert decomposition. Recent work uses learned embeddings: ClassLAR (He et al., 2025) recovers Java modules from class names on 20 projects, and MonoEmbed (Sellami and Saied, 2025) clusters a monolith into microservices.
- **Architectural knowledge.** SAKE (Santilli et al., 2026) tests models on 2,154 multiple-choice architecture questions; it does not read repositories.

**How this study differs.** None of these abstracts checks that the map covers every source file or that every path it names exists, and none reports cost per repository. Their scores (F1 on components, rubric scores, MoJoFM) are not ours (gate, entry, outside, a blind pairwise judge). We ran none of them on our draws, and none of them ran on our truth, so there is no head-to-head result.

**Our claim, stated to fit that.** On a draw made after the bar was written, checked cheap runs made maps that passed a file-level coverage and existence gate on 20 of 20 repos, beat one frontier-model run on entries, matched it on outside systems and were preferred by a blind judge, at half its cost. To our knowledge no published architecture-recovery or documentation method reports a coverage-and-existence guarantee or a cost per repository, so on those terms this is, to our knowledge, the state of the art. A head-to-head against ArchAgent or CodeWiki on our truth would test the claim directly; it is future work.

Sources:

- ArchAgent: <https://arxiv.org/abs/2601.13007>
- LLM-based Automated Architecture View Generation: Where Are We Now?: <https://arxiv.org/abs/2603.21178>
- Can Agents Reconstruct Microservice Architecture? (ESEM 2026): <https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.ESEM.2026.62>
- CodeWiki: <https://arxiv.org/abs/2510.24428>
- SWD-Bench: <https://arxiv.org/abs/2604.06793>
- ClassLAR: <https://arxiv.org/abs/2512.15980>
- MonoEmbed: <https://arxiv.org/abs/2502.04604>
- SAKE: <https://arxiv.org/abs/2606.29520>

## 10. Threats

1. **One model family**: the arms, the truth writers (Sonnet for B, C and D), the judge and the peer reviewer are all Claude. A blind spot they share is invisible to this study.
2. **Truth by the family under test**, with the judge report-only; raw scores reward an arm that reads the repo the way the truth writer did. B, C and D truth is by Sonnet, the tier2 model, so this could favour tier2. tier2 did not lead on UI on A ∪ B ∪ C but does on D, so on D's UI the bias cannot be ruled out.
3. **Overfit**: the addendum arms, the per-view budget and the story variant were all designed after B's results were seen (§12). D is the only test of the pick. The cheap-map plan was written after every map score on A to D, and S was tuned on A ∪ B ∪ C repos; E is its only test.
4. **Small n**: 33 held-out repos, 20 on D. At n 20 a repo-level accuracy of 0.80 still passes an 18-of-20 bar about 21% of the time.
5. **Scope**: public GitHub repos, 100 to 2000 stars, under 5000 files, mostly English, kind-balanced.
6. **UX truth by reading** is not truth for a walk; UX is reported, never decided.
7. **Aliases move**: every run logs its resolved model id (Haiku 5.5, Sonnet 5.5, Opus 5.5 throughout).
8. **Production gap**: `cheapRun` has no effort setting and runs one call; a pick with `@low` or ×k needs a product change before production can use it.
9. **One fresh draw for the map.** S passed on E alone (n 20). tier3 passed the gate on 26 of 26 on A ∪ B ∪ C and 13 of 20 on E, so gate rates move between draws; a second draw may move S's too. The product keeps tier3 as the default until a second draw agrees.
10. **E truth by Opus**, the tier3 model, could favour tier3 as Sonnet truth could favour tier2 (threat 2). S won anyway, so this bias, if any, works against the result.
11. **The judge prefers, it does not score.** One Opus judge per pair, Claude like both arms. Its 11 to 5 for S is a preference, not accuracy, and it costs $2.19 a pair.
12. **No outside method was run** (§9). The comparison is between our own arms.

## 11. UX: from reading to walking

UX truth is "what does a walk of this app need", and reading cannot answer it. Phase 2 builds the app from source in a container and walks it. The first proof, on MixpostApp (Laravel, MySQL, Redis, one of B's misses), is on branch `feat/container-walk` (`docs/container-walk/README.md`):

- Built from a fresh clone in WSL Docker: no host mount, no Docker socket, egress cut after the build (DNS and HTTP both fail from inside).
- Seeded, started, and walked by a Playwright crawler in a separate container: 2 of 98 routes reachable without a login, 61 requests, 0 failed, LCP 108 to 200 ms, four views (desktop and phone, light and dark), screenshots and a video.
- Coverage from outside: JS 76%, CSS 43% of bytes, 14 app PHP files.
- A rerun with the images cached gave identical results in 43 seconds. The first, cold builds took about 207 s (app) and 573 s (walker).
- The login wall is the owner's decision (issue #441); the plan is parent issue #434 on board 5.

## 12. Overfit ledger

Every rule set after some results were seen, and the arm it could favour.

| When                        | Rule                                                                               | Seen before it            | Could favour                                       |
| --------------------------- | ---------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------- |
| Rehearsal (dev)             | dev-changes rows 1 to 7 (configs, any-of entries, install, adapter, gate on parts) | dev results               | row 5 the script arm; row 7 every map arm          |
| After rehearsal             | Codebook v3 (os, ships, languages, UX lines)                                       | every rehearsal result    | arms that read README targets                      |
| After rehearsal             | Bars read as counts                                                                | rehearsal                 | none (stricter at n 20)                            |
| After rehearsal             | Readings per kind                                                                  | rehearsal (excalidraw)    | arms answering the second kind                     |
| After Gemini's quota        | Claude judge                                                                       | Gemini controls           | Claude arms, if adjudication counted (it does not) |
| After B truth, before arms  | Four B truth edits (rufin, MinerBlock, ComposeTodo, orderrestro)                   | no arm output             | none known                                         |
| After B raw scores          | The whole addendum: effort, swarms, kind-first vote, compact maps                  | B scores and triage       | cheap swarms; tested on D                          |
| After 12 of 33 claims repos | $15 per view per repo                                                              | partial addendum claims   | none (no bar or pick moved)                        |
| During the addendum         | Story variant                                                                      | partial addendum results  | reported apart, not pickable                       |
| After the B triage          | No codebook v4 (kept frozen)                                                       | B triage                  | none                                               |
| During scoring              | The cascade (escalate to tier2 when under 4 of 5 runs agree)                       | partial addendum results  | reported only, never pickable                      |
| After the arch addendum     | Arch fallback read as gate rate (deviation 13)                                     | every A ∪ B ∪ C map score | tier1 over tier3                                   |
| After A ∪ B ∪ C scores      | Intervals and the languages row computed for the paper                             | every A ∪ B ∪ C score     | none (they change no pick)                         |
| After D                     | Cheap-map plan: arms R and S and their bar                                         | every map score, A to D   | S; tested on E                                     |
| Dev, before E               | Shard size and cut tuned on 26 A ∪ B ∪ C repos                                     | dev map scores            | S; tested on E                                     |
| After B and D               | Codebook v4 from the B triage and the owner's rulings                              | B and D scores, triage    | none yet (not run; needs a fresh draw)             |
| After E's judge             | A failed judge order is a failed verdict, not a tie                                | every E verdict           | none (no E call failed)                            |

## 13. Cost

Summed from the `costUsd` of every held-out run file. The judge calibration and the dev rehearsal are not included.

| Work                                       | A     | B     | C    | Total |
| ------------------------------------------ | ----- | ----- | ---- | ----- |
| Prereg claims (passport, UI, UX)           | 7.76  | 23.33 | 2.72 | 33.81 |
| Prereg maps (tier1 to tier3)               | 19.11 | 45.21 | 7.45 | 71.77 |
| Addendum claims and story                  | 4.29  | 10.53 | 1.38 | 16.20 |
| Addendum maps (high, high+compact)         | 3.77  | 12.73 | 1.23 | 17.73 |
| Judge controls (Gemini, then Claude)       | 5.68  |       |      | 5.68  |
| D (pick, tier1, tier2; passport, UI, arch) |       |       |      | 10.47 |
| E maps: tier3 control and S, 20 each       |       |       |      | 66.58 |
| E maps: S re-runs after the usage limit    |       |       |      | 3.62  |
| E blind judge, 20 pairs                    |       |       |      | 43.79 |

Per view and repo, the most any arm spent was tier3's map, at $2.40 on average and $6.77 at most (RadioFoundry). That is far under the owner's $15 bar. E cost $113.99, about $5.70 a repo; the judge, at $2.19 a pair, cost more than the S maps it judged. E's truth agents ran in the session and are not metered apart.

## 14. Production changes

The study ran with `skills/` and `bin/` frozen at 8d5c0d30. The product already writes the map on tier3 (5dc8617f), and branch `feat/map-in-shards` adds the shard way (item 3). The rest are left to the owner as tickets.

1. **Effort on the cheap path.** `cheapRun` (`skills/ticket-swarm/health/context/probe.mjs`) runs one call at the cheapest model and records `effort: null`. The claims pick, tier1@low, needs an effort setting passed through the provider adapter. The gain over default tier1 was small and mixed on A ∪ B ∪ C (Passport +0.015, UI −0.069), and on D there was no measurable difference (−0.040 and −0.029, both intervals include 0). So no effort change: keep default effort. For Passport, tier2 is the better arm on both drawn sets (pooled B ∪ D 0.870 against tier1's 0.816) at about $0.10 a repo; for UI neither tier1 nor tier2 leads on both, so tier1 stays the cheap default.
2. **No swarm in production yet.** Over single tier1@low runs, ×3 and ×5 lifted Passport by 0.014 to 0.016 and UI by 0.022 to 0.046, at 3 to 5 times the cost. Both stay under the bars, and on UI under one default tier1 run (0.852). Not worth the kind-first combiner in product code on this evidence.
3. **Map: default effort, no compaction, and an owner choice of tier.** High effort lowered the gate (0.62), and compaction broke it (0.14). On D tier1 passed the gate on 15 of 20 maps and named 16 missing paths; tier2 passed on 16 and named 2. Only tier3 cleared the gate on A ∪ B ∪ C, at about 40 times tier1's cost and still under $7 a map. **Done**: with no map, the Codebase view now offers **Write the map** (one tier3 run, the default) and **Write the map in shards** (arm S, `POST /codebase/map` with `way: 'shards'`; `webui-codebase-shards.mjs` and `webui-codebase-map.mjs`). By the plan's rule tier3 stays the default until a second fresh draw agrees with E. Update the map stays one tier3 run.
4. **Codebook v4** from the B triage (§6.3) and the owner's rulings: tvOS, browser extensions, vendor-package screens, helper CLIs, docs sites, settings files as tokens, and `Other:` answers sent to the blind judge instead of scored 0. **Written** (`codebook-v4.md`), **not run**: it is the cheapest accuracy gain on claims and needs a fresh held-out draw to test, since B and D shaped it.
5. **A second draw for the map.** Run S and tier3 on a new held-out draw, with the same bar. If S passes again, make shards the default; also cut root config files into the entry surface (terraform-hcloud-kubernetes) and cap shard prompts under Haiku's long-context price (yak-ops).
6. **A head-to-head with published methods** (§9): ArchAgent or CodeWiki on our E truth, scored with our gate, entry, outside and judge.
7. **UX by walking**, not by reading: parent #434 on board 5.
