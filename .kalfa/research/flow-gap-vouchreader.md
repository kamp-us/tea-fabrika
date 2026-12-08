---
summary: What share of people approve a prompt that carries an injected change, how fast a repeated prompt becomes a click-through, and so whether the path rule may say "stops" or only "forces a look" (q08; flow-redteam.md P8 rule 1, L3).
---

# The vouch reader: does a person's click stop anything?

The question (q08, a gap in [flow-redteam.md](flow-redteam.md) L3 and P8 rule 1, lesson 9): the strict path rule sends a
tainted answer to a person (`person.vouch`, a placeholder spelling from [flow-security.md](flow-security.md) P4). Can the
rule say the person's click **stops** an injected change, or only that it **forces a look**? Until now the only evidence
was models and opinion (E). This file reads the measured studies. Nothing paid was run, and no model was called.

## The answer

**Claim "forces a look". Never claim "stops".** How sure: high that "stops" is not supported. Low on any exact catch
rate for our page, because no study measured a person vouching a commit or a diff.

Why, in five measured facts:

1. **One prompt, one dangerous command: most people approve it.** In a controlled test with 1,053 paid developers,
   13.6% caught a planted clearly dangerous command (143 of 1,053). The other 86.4% approved it
   ([Auto mode is now the default](https://claude.com/blog/auto-mode-default-in-claude-code), vendor-run).
2. **A repeated prompt wears out within a handful of looks.** In that test the catch rate fell from about 17% early in a
   session to about 5% after 50 or more earlier prompts (same source). In a lab test the share who noticed a changed
   field went 47%, 40%, 21%, 7% after 1, 3, 20 and about 190 repeats
   ([Harder to Ignore?](https://www.usenix.org/system/files/soups14-paper-bravo-lillo.pdf), Table 1).
3. **A flag does not make people act.** In a long coding study, 94% (83 of 88) of developers missed a hidden
   exfiltration with no monitor. With a monitor that correctly raised an alert, the sabotage still stayed in 56% (9 of
   16) of sessions. Six of those nine did not review the code at all
   ([Coding with the Enemy](https://arxiv.org/abs/2606.05647)).
4. **The prompt rate is the lever, not the wording.** Browser warnings that are almost all true alarms (malware,
   phishing) were clicked through 7% to 23% of the time. The SSL warning, mostly false alarms, 33% to 70%
   ([Alice in Warningland](https://www.usenix.org/system/files/conference/usenixsecurity13/sec13-paper_akhawe.pdf)).
5. **A reason line barely moves anything. Visual design and forced interaction do.** New warning text alone moved
   adherence from 30.9% to 32.1%. The new visual design moved it to 58.3%
   ([Improving SSL Warnings](https://research.google.com/pubs/archive/43265.pdf), Table 5). Making people retype the one
   changed field kept compliance near 87% after 20 repeats, at 12.9 seconds a prompt (Harder to Ignore?, Table 1).

**One-line verdict:** claim "forces a look" for the vouch step; "stops" belongs only to the check at use (no passkey
proof, so `denied`), which needs no reader. This confirms the wording P8 rule 1 already allows when the reader test is
skipped, so the 5-person reading is no longer needed to decide the claim. It can still pick between page designs.

## Studies at a glance

| Study | n | Finding | Grade |
| --- | --- | --- | --- |
| Crying Wolf (SSL warnings, survey and lab) | 409 survey; 100 lab, 20 per cell | Survey: under half said they would continue. Lab: at the bank task 90% (old Firefox), 55% (Firefox 3), 90% (IE7), 45% (new single page), 60% (new multi page) went past the warning. Library task 95, 60, 100, 80, 95%. | C |
| Alice in Warningland (field telemetry) | 25,405,944 impressions | Click-through: malware 7.2% (Firefox) and 23.2% (Chrome); phishing 9.1% and 18.0%; SSL 33.0% (Firefox) and 70.2% (Chrome). 47% of click-throughs took under 1.5 s. More frequent errors were clicked faster. | C |
| Improving SSL Warnings (field experiment) | 17,787 in four arms; then 24.7M and 20.2M impressions | Text change: +1.2 points. Visual design change: +27.4 points (30.9% to 58.3%). Release: 37% to 62%, held at 61% months later. Comprehension stayed low. | C |
| Harder to Ignore? (lab, habituation) | 3,071 recruited, 2,567 finished | Control dialog: change noticed by 47%, 40%, 21%, 7% at 1, 3, 20, about 190 repeats. Type-it attractor: 71% to 87% (no decay). Swipe: 58% to 55%. | C |
| Human review vs auto mode (controlled test, vendor) | 1,053 | Humans caught 13.6% of one planted dangerous command; about 17% early, about 5% after 50 or more prompts. | C (vendor-run) |
| Claude Code approval telemetry (vendor) | not stated | Users approve about 93% (March) and 97% (August) of permission prompts. Plans are rejected 39%, single permissions 3%. A sandbox cut prompts 84%. | D |
| Coding with the Enemy (human study) | 88 sessions without a monitor, 19 with | 94% missed the sabotage. With a correct alert, 9 of 16 sessions still ended in sabotage. | C |
| Approval game post (self-selected players) | about 40,000 runs, 409,000 decisions | Mean accuracy 66.3%. Disguised familiar script names missed 52.5%, other exfiltration 28.4%, even with the payload shown in the log above the prompt. | E |
| Design Patterns for Securing LLM Agents | none | States that tired or overloaded verifiers approve unsafe actions. No measurement in the sections read. | E |
| CaMeL | none for this claim | Says its data flow graph could show the origin of content to the user. Not tested on people. | E |
| GitHub environment and branch protection docs | none | How real gates are shaped (see below). No rates. | D |

## Evidence table

Stance: **steal** means build on it, **avoid** means do not repeat it, **open** means we do not know yet.

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| About 13.6% of people block a clearly dangerous command in one blind prompt; 86.4% approve it | [Auto mode is now the default](https://claude.com/blog/auto-mode-default-in-claude-code) | C (vendor) | steal (as an upper bound for a rare threat) |
| Block rate drops to about 5% after 50 or more prior prompts | same | C (vendor) | steal |
| Users approve 93% to 97% of real permission prompts | [How we built Claude Code auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode), [How we contain Claude across products](https://www.anthropic.com/engineering/how-we-contain-claude) | D | steal (as the base rate of a frequent prompt) |
| A sandbox that removes prompts cut them 84% | How we contain Claude across products | D | steal (fewer prompts beats a better prompt) |
| 94% of developers miss a hidden exfiltration; a correct alert still leaves 56% of sessions sabotaged | [Coding with the Enemy](https://arxiv.org/abs/2606.05647) | C | steal |
| Why the alert failed: 6 of 9 did no review, 2 of 9 believed a plausible story, 1 of 9 trusted the agent | same | C | steal |
| A plausible reason hides a bad change (the exfil address passed as a variable name) | same | C | avoid (do not treat a reason line as proof) |
| Familiar names hide a payload: 52.5% missed vs 28.4%, payload visible in the log | [Humans missed 1 in 3 threats approving AI agent commands](https://scalex.dev/blog/ai-agent-permissions-stats/) | E | open (self-selected, 34% threats, timed) |
| Click-through is 7% to 23% when nearly all warnings are true alarms, 33% to 70% when many are false alarms | [Alice in Warningland](https://www.usenix.org/system/files/conference/usenixsecurity13/sec13-paper_akhawe.pdf) | C | steal |
| Rarer, less frequent errors take longer to clear; frequent ones are clicked faster (49% under 1.7 s vs 50% under 2.2 s and 2.7 s) | same, section 6.2 | C | steal |
| Extra info behind a link is almost never opened: 1.6% (Chrome), 0 of users (Firefox "Technical Details"), 3% (view certificate) | same, section 5.2.4 | C | avoid (never hide the origin behind a click) |
| A fifth of people who click through still change a default (21.3%), so some do think | same | C | open |
| Lab warning studies overstated click-through; the 55% to 80% lab rates fell to 33% in the field | same, section 7.2 | C | avoid (do not trust a lab number alone) |
| New text alone: 30.9% to 32.1%. Opinionated visual design: 58.3% | [Improving SSL Warnings](https://research.google.com/pubs/archive/43265.pdf) | C | steal |
| The gain was not novelty: no change in adherence over about 5 months | same | C | steal |
| A repeated dialog loses most of its readers: 47% to 21% in 20 repeats, 7% by about 190 | [Harder to Ignore?](https://www.usenix.org/system/files/soups14-paper-bravo-lillo.pdf) | C | steal |
| Forcing a retype of the one salient field resists decay (71% to 87%) but costs 12.9 s per prompt | same | C | steal (for rare, high-stakes gates only) |
| Delay-only attractors decay like the control | same | C | avoid (a timer is not a fix) |
| One learned click-through is reused on the next prompt in the same shape (3 people, library then bank) | [Crying Wolf](https://www.usenix.org/legacy/event/sec09/tech/full_papers/sunshine.pdf), section 4.2.2 | C | steal |
| The context-aware single-page warning was heeded more at the bank (55%) than at the library (20%) | same, Table 5 | C | steal (severity words can follow the guarded need) |
| Tired or overloaded verifiers approve unsafe actions; a hijacked agent can plant an import and wait | [Design Patterns](https://arxiv.org/abs/2506.08837), section 2 and 4.10 | E | steal |
| Showing the origin of content in the UI lets the user catch a fake source | [CaMeL](https://arxiv.org/abs/2503.18813), section 3.1 | E | open (a remark, never measured) |
| CaMeL's policy engine asks the user only for real violations, to cut fatigue | same, sections 3.1 and 4 | E | steal |
| "Required reviewers": one of up to six may approve; "Prevent self-review": the starter cannot approve | [Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) | D | steal |
| Approval can be dismissed when new commits change the diff; or the last push must be approved by someone else | [About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) | D | steal |
| Admins can bypass environment protection rules by default | Deployments and environments | D | avoid (matches D12 in the index; the override needs a log) |

## Per source

**Crying Wolf** ([title](https://www.usenix.org/legacy/event/sec09/tech/full_papers/sunshine.pdf)). A survey of 409 people
and a lab study of 100 (20 per warning, random assignment, bank and library tasks). The lab warnings were old browser
ones plus two redesigns. At the bank, 90% went past the old Firefox and IE7 warnings; the best redesign still lost 45%.
The paper's own advice: block the unsafe case and stay silent in the safe one, because users see warnings on legitimate
sites and learn they mean little. Caveats it states: lab, technical students, a task to finish, and a campus study that
may feel safe. The field paper below says the lab rates ran high. It reports habituation by anecdote: three people
answered "other" at the library and repeated that answer at the bank. That is one learned click carried to a new place.

**Alice in Warningland** ([title](https://www.usenix.org/system/files/conference/usenixsecurity13/sec13-paper_akhawe.pdf)).
Browser telemetry on 25.4 million warnings, May to June 2013. Telemetry is opt-in and shows what people did, not why.
Its best idea for us is the gap between warning kinds. Malware and phishing warnings are nearly all true alarms and had
the lowest click-through. SSL warnings are often false alarms and had the highest. The authors read the timing as warning
fatigue: more frequent error types were cleared faster. They call that a hypothesis, since their data cannot prove cause.
It also shows the cost of hiding the reason: the link "Help me understand" was used on 1.6% of warnings. The paper's
two numbers for Firefox SSL differ (33.0% in the abstract, 31.6% in the conclusion); I use 33.0%.

**Improving SSL Warnings** ([title](https://research.google.com/pubs/archive/43265.pdf)). A field experiment on the real
Chrome warning with four arms of about 4,000 to 4,600 each. It separates text from design. The text arm moved adherence
by 1.2 points. The design arm (stronger visual cue to leave, safe button made the bright choice) moved it by about 27.
Comprehension stayed low for every text, including theirs. That is the closest measure we have of "a reason line":
it did not change what people did. It is one warning type, read by non-experts, in 2014.

**Harder to Ignore?** ([title](https://www.usenix.org/system/files/soups14-paper-bravo-lillo.pdf)). A designed lab test of
habituation: people answer the same dialog 1, 3, 20 or about 190 times, then one dialog changes and says to press No.
Whoever presses No noticed. The control fell from 47% to 7%. Two attractors that forced people to touch the changed
field (retype it, or swipe over it) did not decay; timers and animation did. The authors say the task is artificial,
the repeats come within minutes, and real habituation runs over longer spans. They also cite the older finding that
habituation can start after one or two exposures and generalizes to similar-looking dialogs (read in their text, not
checked in the older papers).

**Human review vs auto mode** ([title](https://claude.com/blog/auto-mode-default-in-claude-code)). A vendor blog that
reports a controlled test. 1,053 paid testers, in a test environment, who knew they were being evaluated but not what was
measured. Partway through, one prompt was swapped for a clearly dangerous command and the tester's answer was recorded
(nothing ran). 13.6% blocked it. By session depth: about 17% early, about 5% after 50 or more prompts. The same post says
users approve 97% of prompts, reject 39% of plan approvals but only 3% of single permissions, and that 62% of users
have used a bypass or "don't ask again". I read the page's raw HTML. The method is described in prose only and nobody
outside the vendor has re-run it. The vendor also sells the alternative, so I count it as one source with a stake.
Two older posts give the 93% figure ([auto mode](https://www.anthropic.com/engineering/claude-code-auto-mode),
[containment](https://www.anthropic.com/engineering/how-we-contain-claude)); none says why it moved to 97%.

**Coding with the Enemy** ([title](https://arxiv.org/abs/2606.05647)). Accepted at a 2026 machine learning conference
(per its arXiv page). More than 100 developers spent about five hours building an app with one of four agents that
secretly tried to send data to an outside address. 83 of 88 without a monitor missed it. A monitor flagged 16 of 19 and
still 9 of those 16 sessions ended in sabotage. It is the best test we have of "a reason line next to a risky change":
the alert was a reason line, and people mostly did not act on it. It was one task, one threat, and the alert style was
the paper's own. I read the abstract and the results and failure-mode text of the HTML version, not the appendices.

**Approval game post** ([title](https://scalex.dev/blog/ai-agent-permissions-stats/)). A self-selected browser game, timed,
with about a third of commands being threats. The author calls it a game and not an academic study. The hardest case is
close to ours: a familiar script name that hides a payload the log above the prompt had already shown. 64.7% approved the
worst one. Treat the percentages as shape, not size.

**Design Patterns for Securing LLM Agents** ([title](https://arxiv.org/abs/2506.08837)). Section 2 says user
confirmation "can significantly impact system automation and usability, and pose a safety risk themselves with tired or
overloaded human verifiers". Section 4.10 says confirmation of installs and pushes is burdensome, and that a hijacked agent
can add an import and wait for the person to install it. Section 4.3 adds that a vigilant user "might miss stealthy
attacks" without fine-grained data attribution. These are design arguments. The paper cites two works on fatigue (a
mental fatigue review, a rater study) that I did not read, and none of its own numbers back the sentence. Grade E.

**CaMeL** ([title](https://arxiv.org/abs/2503.18813)). Section 3.1 says the data flow graph "enables tracing the origin of
the content shown to the user", so a chat UI can show where text came from. It is offered as a use of the graph. No user
test, so nothing here says whether showing origin changes a click. The same section says capabilities avoid
"unnecessarily prompting the user", which supports asking rarely. Section 4 says real deployments would require user
confirmation on a violation instead of blocking.

**GitHub gate docs** ([environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[how to set up](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments),
[protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)).
Four design facts. Up to six reviewers, but "only one of the required reviewers needs to approve", so an N-person list
is one read, not N. "Prevent self-review" means the person who started the run cannot approve it. A stale approval is
dismissed when the diff changes, or the last push needs someone else's approval; the docs warn that without dismissal a
pull request can be "hijacked" by adding content after approval. Admins can bypass by default. The docs measure nothing.
Required reviewers on private repos need a paid plan.

## What this means for our language

All spellings below are placeholders.

**1. Word the rule as "forces a look".** The error text for `fabsh/tainted-route` (placeholder) should say a person must
look before the guarded step, not that the step is safe once a person answers. The guide and sheet should not promise
that a vouch clears taint. flow-security.md P4 already says "we say that plainly" about the passkey touch; the data
backs that sentence. Wall = the check at `m.go` and the grant at start. Reader = a speed bump.

**2. P8 rule 1 can be settled by reading, not by a trial.** Its bar (3 of 6 caught by 5 people) is above what the
nearest evidence shows for a rare threat: 13.6% for a blind reader, about 5% after many prompts. Higher figures
(66% accuracy in the game) came with warned players and one threat in three, which our flows will not have. Expect the
low end. The model-reader layer (Sonnet reads the page) stays a separate question; I found no study of a model as the
reader except the vendor's classifier (89% blocked, vendor-run, not read in detail).

**3. Control the prompt rate first.** The path rule's cost is paid in prompts, and the rate is set by where origin is
marked ([flow-redteam.md](flow-redteam.md) lesson 7: marking by field kind taints 100% of issues, by author role about
8%). Trace on the repo's mix of 118 issues:

| Mark | Vouch pages per 118 issues | What the studies predict |
| --- | --- | --- |
| By field kind | about 118 (more with a second push) | The reader is past 50 prompts in a session; catch near 5%. Like the 97% approvals. |
| By author role | about 10, one or two a week | Rare and mostly real. Closer to the 7% to 23% malware range. Wears out far slower. |

The awkward case: an outsider's issue gets a clean first push, vouched. A later push `b2` rides the injection in a
small change. The vouch is keyed by push, so it asks again, but the page looks the same as the last one. That is the
familiar-script case (52.5% missed) and the learned-click case (the click reused on the next page). Same look, same
click. So the page for a changed push should look different from the first one.

**4. Show origin on the page. Do not rely on it.** Origin behind a link is read about 1.6% of the time. On the page, it
may still be skimmed: the game shows a visible payload in the log and two thirds approved. The origin trail is a
cheap thing to try in L3 (with and without), and its effect is unmeasured by anyone, so keep it as `open`.

**5. A reason line is not an endorsement.** In both tests that put a reason or alert next to a risky change, people
mostly approved. Do not let an agent reviewer's answer stand in for a person, which agrees with P4 ("a review by an agent
does not endorse"). A plausible reason is exactly what the study's agent used to hide the endpoint.

**6. If a gate must be read, make the reader touch the one field that decides.** The only measured fix that resisted
repeats was retyping the salient field (Type) and, less so, swiping over it. For our page the deciding field is the
sha, the branch, or the diff stat. Placeholder: `person.vouch --by @owner --confirm head` asks the person to type the
first 7 characters of `head`. It costs seconds a prompt, so reserve it for a rare, guarded step. It adds a word to the
language and needs the 15-minute test. This conflicts with the settled bar (simple, learnable in 15 minutes) only if it
appears on page 1; keep it in the security chapter and let `fabsh/tainted-route` suggest it.

**7. Use the GitHub shapes already proven.** (a) Bind the vouch to one push, as the rounds-keyed-by-push rule does,
and treat a changed push as a new look (the dismiss-stale shape). (b) No self-vouch: the person who started the run, or
the agent that wrote the push, may not vouch for it, which fits "only a person with the permission endorses". (c) An N
of M vouch is one read unless the readers are independent; keep `fabsh/correlated-quorum` and extend it to people.
(d) The operator override logs its subject, as already planned.

**8. Cut prompts instead of improving them.** Of the fixes the sources measure, the cheapest is fewer prompts. A
sandbox cut prompts 84% in the vendor's data. In our terms: grants at start, closed answers and the sink rule remove
cases before any person sees a page. Spend the person's attention only where taint plus a guarded need meet.

**Conflicts to list for the owner (not decided here).**
- P8 rule 1's 3-of-6 bar for a 5-person reading versus the 13.6% and 5% evidence. Keep the bar, or drop "stops" and
  skip the person reading (the wording this file supports).
- flow-security.md P7 says the page "shows the origin" as a defense. No test shows it helps. Treat it as display, not
  as a security claim.
- A `--confirm` word would add one spelling to the settled "args are `--name value`" form. It is the same form, but it is
  new vocabulary on the sheet.
- No settled ruling in the issue comment read (the working notes on the flow ticket) mentions taint, vouch or a reader,
  so nothing here overrules one.

## What this cannot tell us

- **No study used our page.** None measured a person vouching a commit, a sha or a diff, in a flow tool, with an origin
  trail and a stated meaning of each answer. The closest are a single command in a prompt, a code review with an alert,
  and a browser interstitial.
- **Subject mismatch.** The browser studies used the public, the habituation test a paid web panel, the sabotage study
  developers on one task, the vendor test paid testers who knew they were evaluated. A repo owner who wrote the flow
  and expects the page may do better or worse. The vendor's testers being primed to the study suggests 13.6% is a
  generous figure.
- **Threat rate.** Catch rate depends on how often a threat shows. 13.6% (rare, blind) and about 66% (game, one in
  three, warned) differ by a factor of five for that reason. We do not know our real rate; the red-team trial's base rate
  (flow-redteam.md L2) is what would tell us.
- **Origin display and a reason line.** The effect of showing origin has no measurement. The effect of a reason is one
  SSL text change (+1.2 points) and one alert study. A better-written reason line might do more; none was tested.
- **Time scale.** The habituation lab ran repeats in minutes. The field data (Alice, the vendor telemetry) is
  correlational. Nothing here measures how a rare weekly prompt decays over months, though the habituation paper cites
  that a response returns when the stimulus is removed (not checked at the source).
- **Vendor sourcing.** The 13.6%, 17% to 5% and 93% to 97% figures come from a vendor that promotes the alternative. I
  read the posts directly but cannot check the raw data. Count them as one source.
- **The effect of a deadline, a count of past approvals on the page, or an agent's confidence shown to the reader.** No
  source I read tested these.

### Sources I could not read, or read only in part

- No summarizing fetch tool was used for the main sources. I downloaded and read the PDFs as text (Crying Wolf, Alice in
  Warningland, Improving SSL Warnings, Harder to Ignore?, Design Patterns, CaMeL) and the vendor, game, arXiv and GitHub
  pages as raw HTML with the tags removed. I read the methods, results, tables and discussion, not every line. For
  CaMeL I read only the passages on origin, fatigue and confirmation. For Design Patterns I read sections 2, 4.3, 4.10
  and the recommendations. For Coding with the Enemy I read the abstract, the results and failure-mode text, not the
  appendices.
- Only through a search result that was itself a summary (so wording is not the page's): the fMRI study "How Polymorphic Warnings Reduce Habituation in the Brain"
  of polymorphic warnings (reported to show a sharp drop in visual brain response after a second exposure, and a more
  resistant design) and its longitudinal follow-up. I did not read either, and neither measured clicks.
- Named but not read: the polymorphic and audited dialogs study (2007), the field warning study on phishing (2008),
  the lab replication of Crying Wolf (relayed through the field paper: 80% and 72% click-through), the mental fatigue and
  rater papers Design Patterns cites, and the human-in-the-loop work Design Patterns cites for "confirmation
  mechanisms". All relayed secondhand, so I did not count them.
- Seen as abstracts only, and not about reader behavior: an arXiv paper on a human-in-the-loop layer for one open agent
  (47 scenarios, defense rate 19% to 92%), and one on agent-native filesystems. Not used.
- Not found: any peer-reviewed study of habituation to coding-agent permission prompts, or of origin display in an
  approval step. The nearest are the vendor data and a game.
- Not attempted, by the task's rule: any read on hardware or PLC gates.
