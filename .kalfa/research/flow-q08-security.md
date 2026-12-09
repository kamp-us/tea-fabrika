---
summary: "q08: a flow's rights are plain data checked by equality and minted once at start, and untrusted text can never become a route or a grant because routes fire only on closed declared answers; a person's vouch forces a look but does not stop an attack."
---

# q08: how a flow's rights are typed and limited, and why text never becomes a route or a grant

## Question

How are a flow's rights typed and limited when people and agents write lines, including untrusted text that must never
become a route or a grant?

## Answer

1. **Text cannot pick a route, by grammar, not by filter.** A route fires only when a step's output enters a closed,
   declared answer case. The line is fixed from the trusted writer, and the flow runner is a plain interpreter of it, as
   in CaMeL. No field may hold a line, a program name, a case name or a process. A template fills only paths, once, and
   its result is plain tainted text.
2. **Rights are plain data.** Each need is one permission word plus one object, compared by equality, never by pattern
   or prefix. The object comes from args or literals only, never from an answer. The checker infers a script's `needs`
   from its steps and shows them.
3. **The grant only narrows.** At start the runner mints the grant: each need, filled, met with what the caller holds.
   Each send must be in that grant and pass the host's check now. A caller may shrink the grant, never grow it. A
   widened `needs` breaks a pin.
4. **Taint, with one way to clear it.** Sink rule: tainted text never fills a field that carries meaning. Path rule:
   answers behind a tainted answer are tainted too. Only a person who holds the permission can clear taint. An agent
   reviewer cannot.
5. **A person's vouch forces a look. It does not stop an attack.** Measured studies show most people approve a planted
   bad action, and fewer still after many prompts. The real wall is the grant and the check at each send.
6. **The wall is at run time.** The checker is a seat belt. A non-Effect program gets a closed world from the host. That
   ran once on macOS and never on Linux.

**Certainty: moderate overall.** Parts 1 and 5 are high: two or more independent A to C sources agree, and I checked the
load-bearing claim at its source (CaMeL's abstract, the information-flow survey, FIDES; and four reader studies plus a
vendor test whose figures I rechecked). Parts 2 and 3 are moderate: A-grade specs (OAuth, UCAN, the component model) back
the data shape, but "only narrows, per send" as a whole system rests on D sources and one small script. Part 6 is low to
moderate: one macOS run, no Linux run. The path rule's noise price on our flows is unmeasured.

## Evidence

Stance: steal means build on it, avoid means do not repeat it, open means not known yet.

| Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- |
| A plan taken from the trusted query means untrusted data can never change program flow; 77% of AgentDojo tasks solved with provable security against 84% undefended | [Defeating Prompt Injections by Design (CaMeL)](https://arxiv.org/abs/2503.18813) | C | flow-security.md | steal |
| CaMeL's strict mode (our path rule) fires on 53.23% of benign runs against 33.87% in normal mode | CaMeL, appendix D | C | flow-redteam.md | open |
| Labels with integrity and a capacity order; a tainted bool or enum let through is in effect endorsed; completion falls 24.5% to 40% with policies on | [Securing AI Agents with Information-Flow Control (FIDES)](https://arxiv.org/abs/2505.23643) | C | flow-redteam.md | steal |
| Twelve defenses claiming near-zero attack success were bypassed above 90% by adaptive attackers | [The Attacker Moves Second](https://arxiv.org/abs/2510.09023) | C | flow-security.md | avoid |
| A tool filter fails when the tools a task needs are enough for the attack; detectors cut utility; score by end state | [AgentDojo](https://arxiv.org/abs/2406.13352) | C | flow-redteam.md | steal |
| A branch on a tainted value is an implicit flow; the program-counter label joins into everything the branch assigns | [Language-Based Information-Flow Security](https://www.cse.chalmers.se/~andrei/jsac.pdf) | A | flow-security.md | steal |
| A principal may weaken only policies it owns; integrity is the dual, and adding integrity is a statement by the principal | [Protecting Privacy Using the Decentralized Label Model](https://cs.brown.edu/courses/csci2390/2023/readings/jif.pdf) | A | flow-security.md | steal |
| Plan-then-execute still lets an injection change a text value; tired people approve unsafe actions | [Design Patterns for Securing LLM Agents](https://arxiv.org/abs/2506.08837) | E | flow-security.md | steal |
| Only a verifiable output (a class from a fixed set) crosses to the privileged side; at most two of: reads untrusted input, reaches private data, acts outside; a public issue leaked a private repo | [The Dual LLM pattern](https://simonwillison.net/2023/Apr/25/dual-llm-pattern/), [Agents Rule of Two](https://ai.meta.com/blog/practical-ai-agent-security/), [GitHub MCP Exploited](https://invariantlabs.ai/blog/mcp-github-vulnerability) | E | flow-security.md | steal |
| No ambient authority; delegation only narrows; a script runs only as its contract permits | [The Confused Deputy](http://cap-lore.com/CapTheory/ConfusedDeputy.html), [Robust Composition](http://www.erights.org/talks/thesis/markm-thesis.pdf), [Capsicum](https://www.usenix.org/legacy/event/sec10/tech/full_papers/Watson.pdf), [Shill](https://www.usenix.org/system/files/conference/osdi14/osdi14-paper-moore.pdf) | D | flow-security.md | steal |
| Script injection comes from splicing untrusted text into something a second parser reads; pass it as a value | [GitHub Actions script injections](https://docs.github.com/en/actions/concepts/security/script-injections), [Argo advisory GHSA-h563-xh25-x54q](https://github.com/argoproj/argo-workflows/security/advisories/GHSA-h563-xh25-x54q) | D | flow-templates.md | steal |
| A parameter reference is a separate tier from an expression; interpolated output is never interpolated again | [CWL v1.2 CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html#Parameter_references), [Mustache spec](https://github.com/mustache/spec/blob/master/specs/interpolation.yml) | A | flow-templates.md | steal |
| A static check proves a route exists from every use to a provider, and names the missing hop; it does not prove anyone holds the right | [Fuchsia capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities) | D | flow-caprouting.md | steal |
| A child's import is never met by the host implicitly; a missing one is a validation error | [Component Model Explainer](https://github.com/WebAssembly/component-model/blob/main/design/mvp/Explainer.md) | A | flow-caprouting.md | steal |
| A shorter command path proves longer ones, so a holder silently gains new subcommands; compare by equality | [UCAN spec](https://github.com/ucan-wg/spec) | A | flow-caprouting.md | avoid |
| Scopes are opaque case-sensitive strings; a refresh must not add scope not first granted; where is split from what; refuse unknown fields | [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707), [RFC 9396](https://www.rfc-editor.org/rfc/rfc9396) | A | flow-caprouting.md | steal |
| The person asked must not be the author; a delegate must hold the rights, checked at the reply | [WS-HumanTask 1.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html) | A | flow-hitl.md | steal |
| Who may grant a permission is set by whoever defines it; a requester cannot lower it | [Android permission element](https://developer.android.com/guide/topics/manifest/permission-element) | D | flow-caprouting.md | steal |
| A GitHub App token holds only repos and permissions for an hour, with no branch or single use, so only a host sending each request can bind each send | [GitHub REST API description](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json), [installation token docs](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) | B | flow-hostgrant.md | avoid |
| RAN on macOS: deny-default profile plus host-built env plus one socket pair closed env, keys, home, network, DNS and exec; the profile alone did not clear env; Linux not run | flow-closing.md run tables (our run) | B | flow-closing.md | steal |
| RAN as a small script: an object filled from an answer let an answer name a second repo the caller held; a grant minted at start fixed it | flow-caprouting.md trace rounds 0, 1, 5 (our run, script not saved) | B | flow-caprouting.md | steal |
| Tool annotations are untrusted unless the server is; a description changed after approval is a rug pull, fixed by a hash | [MCP specification, tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), [Tool poisoning attacks](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks) | D | flow-ecosystem.md | steal |
| 1,053 paid testers: human review caught 13.6% of planted dangerous commands; about 17% early, about 5% after 50 or more prompts | [Auto mode is now the default](https://claude.com/blog/auto-mode-default-in-claude-code) | C (vendor) | flow-gap-vouchreader.md | steal |
| A repeated dialog loses its readers (47% to 7% noticed); click-through is 7% to 23% for mostly true alarms and 33% to 70% for frequent false ones | [Harder to Ignore?](https://www.usenix.org/system/files/soups14-paper-bravo-lillo.pdf), [Alice in Warningland](https://www.usenix.org/system/files/conference/usenixsecurity13/sec13-paper_akhawe.pdf) | C | flow-gap-vouchreader.md | steal |
| 94% of developers missed hidden exfiltration; with a correct alert, 9 of 16 sessions still ended in sabotage | [Coding with the Enemy](https://arxiv.org/abs/2606.05647) | C | flow-gap-vouchreader.md | steal |

## What we verified

I picked the three claims the answer leans on most, plus one extra, and read each at its source on 2026-12-08.

1. **Held. A fixed plan means untrusted data never changes program flow.** CaMeL's abstract says it "explicitly
   extracts the control and data flows from the (trusted) query; therefore, the untrusted data retrieved by the LLM can
   never impact the program flow", and reports 77% with provable security against 84% undefended in AgentDojo. Source:
   [arXiv 2503.18813](https://arxiv.org/abs/2503.18813). Note: the promise covers control flow only. A tainted value
   can still change the body of a text field, which is why parts 1 and 4 add the sink rule.
2. **Held. Only the owner may weaken a policy, so only a person with the right can clear taint.** The paper says "a
   principal may choose to selectively declassify its own data, but does not have the ability to weaken the policies of
   other principals". Section 4 says integrity is the exact dual, and that adding an integrity policy "represents a
   statement of confidence" by that principal. Source: [Protecting Privacy Using the Decentralized Label
   Model](https://cs.brown.edu/courses/csci2390/2023/readings/jif.pdf), sections 1, 3.6 and 4. Note: "never an agent
   reviewer" is our reading, not the paper's. The paper says who owns the policy; we decide that an agent never owns it.
3. **Held. Rights compare as opaque strings and a later request may not widen the grant.** RFC 6749 section 3.3: scope
   is "a list of space-delimited, case-sensitive strings ... defined by the authorization server". Section 6: a refresh
   "MUST NOT include any scope not originally granted by the resource owner". Source: [RFC
   6749](https://www.rfc-editor.org/rfc/rfc6749).
4. **Held (extra). A person's click is a weak stop.** The vendor post says that in "a controlled experiment with 1,053
   paid professional testers, human review caught just 13.6% of dangerous commands", about 17% early in a session and
   about 5% after 50 or more prompts. Source: [Auto mode is now the default](https://claude.com/blog/auto-mode-default-in-claude-code).
   It is vendor-run and the vendor sells the alternative, so it counts as one source with a stake. The four academic
   studies in flow-gap-vouchreader.md point the same way.

No claim failed, so no research file was corrected.

## Conflicts

**Resolved here.**

- **Patterns in a need** (flow-security.md P1 and P2 against flow-caprouting.md P1 and P3 and flow-hostgrant.md P7).
  Resolved: no patterns, equality only. Why: UCAN shows a prefix grant silently gains future commands (A), OAuth scopes
  are opaque strings (A, checked), and GitHub's token cannot hold a branch pattern anyway (B). The cost is that "only fix
  branches" cannot be said in version 1.
- **Check at use** (flow-security.md P2 against flow-hostgrant.md P4). Resolved: check at use holds only where the host
  sends each request. A leased token lives up to an hour. So the docs must say "checked at each send" only for that tier.
- **The send law** (flow-security.md P2 law 1 against flow-caprouting.md P4 rule 3). Resolved: take the stricter one. A
  send must be in the minted grant and pass the host's check now. It is a refinement, not a clash.
- **"Stops" against "forces a look"** (flow-redteam.md P8 rule 1, index decision 12). Resolved for wording only: the
  vouch step forces a look. Five reader studies and the vendor test agree (flow-gap-vouchreader.md). The 3 of 6 bar in
  P8 is far above the 5% to 14% the evidence predicts, so the 5-person reading is not needed to settle the claim.

**Open, for the owner.**

- **Tiers.** flow-hostgrant.md ships three (`claim`, `lease`, `host-sends`); flow-closing.md ships two and reserves
  `lease`. It changes index decisions 69 and 70.
- **The path rule as a block or a warning** (flow-security.md P4 against flow-redteam.md P8 and P9). Its noise price is
  19 points in CaMeL's own setting and unmeasured on ours. Depends on the next item.
- **Where origin is marked.** By field kind, 100% of this repo's issues are tainted; by author role, about 8%
  (flow-redteam.md lesson 7). The reader studies say prompt rate is the main lever, so this choice decides whether the
  vouch page is read at all.
- **`denied` as a reserved answer** (flow-security.md P3) is missing from the index's reserved list (C10). The code
  prefix `flow/` against `fabsh/` (C44) is also open. Lean: add `denied`.
- **Templates and `printable`** (flow-templates.md P2 against flow-enduser.md P4, and the composition test's "no string
  templates"). "No expression in a route" is called settled in the files but is not in the settled notes (C75, decision
  82).
- **A live run's grant growing** after `needs-grew` or a `migrate` (flow-versioning.md lesson 12, flow-migratememory.md).
  No source read says who may widen it. The `regrant` gap was not read.
- **Who may send which input.** The settled notes list as open whether all inputs are equal, with Permissions keeping
  the runtime's own messages (down, timeout, a person's answer) out of reach. flow-security.md P3 rule 4 asserts a
  sender class, but the `senderauth` gap was not read.

## Rules for @kalfa/flow

Every spelling below is a placeholder.

1. **A route fires only on a declared answer case.** No field, arg or answer may name a line, program, case or process.
   The checker refuses one (`fabsh/meaning-in-text`). Certainty: high.
2. **A template is a list of parts with only paths in its holes, filled once, left to right.** Its result is tainted
   text and is never parsed again. Certainty: moderate (A specs, D advisories; the owner's call on templates is open).
3. **A need is `(permission, object)`, one of each, compared by equality.** No patterns, prefixes or wildcards in version
   1. Certainty: high on equality, moderate on the cost of losing patterns.
4. **A need's object comes from args or literals only, never from an answer.** Checker error `fabsh/object-from-answer`.
   Certainty: moderate (one small run, one A spec on splitting where from what).
5. **The checker infers a script's `needs` from its steps and shows them;** a caller may set a ceiling. A missing need
   names the step, the word and the missing hop. Certainty: moderate (D and A sources).
6. **The runner mints the grant once at start** as needs met with what the caller holds. A missing required need refuses
   the start and lists all of them (`fabsh/needs-not-held`). `--allow` may shrink the grant, never grow it. Certainty:
   moderate.
7. **Each send must be in the minted grant and pass the host's check now,** or it answers `denied`. Certainty: moderate.
8. **A pinned script whose `needs` grew is refused** (`fabsh/needs-grew`). A live run's grant never widens; a bigger need
   means a new run started by someone who holds it. Certainty: low (no source read on re-grant).
9. **Sink rule:** tainted text never fills a field that carries meaning. **Path rule:** every answer behind a tainted
   answer is tainted. Certainty: high on the base (A source, checked), low on the path rule's price for us.
10. **Only a person who holds the permission clears taint,** bound to one push, with no self-vouch by whoever started the
    run or wrote the push. An agent reviewer's answer never clears taint. Certainty: high on owner-only (A, checked),
    moderate on no-self-vouch (A spec, D docs).
11. **Error text and docs say the vouch "forces a look", never "makes it safe".** The page shows origin on the page,
    never behind a link, and a changed push looks different from the last one. Certainty: high on the wording, low on
    any page design.
12. **Declarations from other authors are claims until pinned by digest,** and the host enforces needs, not the
    declaration. Certainty: moderate (D sources).

**Settled rulings this touches, not overruled:**

- The settled notes say a program is declared as `Program.make(name, { args, inputs, outputs })` and that names come
  from Effect or our glossaries, never new ones. Rules 3 to 8 add a `needs` field and new words (`needs`, `denied`,
  taint, vouch). That adds to a settled shape, so it is listed for the owner, not decided here.
- Settled: args are spelled `--name value` only. `--allow` and `--confirm` follow that form, but add words to the sheet.
- Settled: the flow is routes on named answers with no `if`. Rule 1 fits it and needs nothing new.
- Open in the settled notes: whether Permissions keeps the runtime's own messages out of reach. Rule 7 does not decide it.

## Decisions only the owner can make

1. **Should a `needs` field join the settled `Program.make` declaration?** Recommend yes. Why: without it the checker
   cannot infer a script's rights, and every rule from 3 to 8 has nothing to read. Cost: one more field and a few new
   words for the 15-minute test. How sure: 75%.
2. **Should origin be marked by author role, not by field kind?** Recommend yes. Why: by field kind every issue is
   tainted, so the vouch page shows on every run, and the studies say a page seen that often is clicked through (about
   5% caught). By role, it shows about once or twice a week. Cost: a collaborator who pastes an outsider's text gets
   through untainted. How sure: 55%; the red-team trial would settle it.
3. **Should version 1 ship two tiers (`claim`, `host-sends`) with `lease` reserved?** Recommend yes. Why: a lease lives up
   to an hour and cannot bind each send, so it promises less than it seems. Cost: steps that need a raw token wait, and
   it changes decisions 69 and 70. How sure: 65%.

## What would change this answer

- The red-team trial in flow-redteam.md, run with its benign twins: the path rule's real noise rate on our flows. Above
  about 20 points, the path rule becomes a warning, not a block.
- A Linux run of the closing recipe. If it fails, the `host-sends` tier is macOS-only in version 1.
- The `senderauth` read: if a step can forge `denied`, `timeout` or a person's reply, rules 7 and 10 need a sender check.
- The `regrant` read: it may give rule 8 a source, or show a safe way to widen a live grant.
- A study of people vouching a diff or a sha in a tool like ours, with origin shown on the page.
- An adaptive attack that changes a closed answer through a text field, which would break rule 1's promise.

## Limits

- Nothing new ran for this file, and no model was called ($0.00). The runs cited are one macOS sandbox run and one
  throwaway script that was not saved.
- I read four sources at their primary text for this review. The rest of the table relies on the earlier files' reads.
- No study measured a person vouching a commit in a flow tool. The reader numbers come from browsers, a coding study,
  and a vendor test with a stake in the result.
- Text-to-text attacks (an injection that changes what a tainted message says) are out of reach of every rule here. The
  grant limits the damage. It does not stop it.
- Equality-only needs cannot say "only fix branches". If a real flow needs that, rule 3 grows.
- Two gaps on this question (`senderauth`, `regrant`) were not read. Hardware and PLC gates were left out by the brief.
