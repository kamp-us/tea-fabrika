# Brief for the second round of research workers

You are a senior researcher on a one-night study for the owner of this repository. Chief 2, the research director,
wrote this page and your own mission. Read this page, then your mission, then decide for yourself how to do the work.

<the_question>
What is the smallest, most idiomatic Effect-based programming model for Kalfa?

Kalfa is a set of small Effect libraries that the owner also uses to build an operating system for people and agents who
work together: programs with typed inputs and events, long-lived processes with durable state, messages between them.
The owner's hypothesis is that Kalfa should hand as much of its programming model as possible to Effect and own only the
semantics it truly needs. We were asked to challenge that hypothesis, not to confirm it.

The owner will read what this study finds and may change the direction of the product on it. So the standard is the
one you would hold for a result you sign your name to: every claim rests on something that runs, a counterexample
beats an argument, and a finding that goes against what we hoped is worth more than one that agrees.
</the_question>

<what_exists>
A first round built eight rival prototypes of one benchmark and four fact-finding reports. All of it is on GitHub:

- `lab/SPEC.md`: the benchmark. Three programs (Notes, Watch, Brief), two ordinary libraries (Sequence, Undo), twelve
  questions (T1 to T12).
- `lab/contenders/<name>/`: the prototypes, each with a `README.md`, a `REPORT.md` and tests. Each lives on its own
  branch, `claude/lab-c-<name>`: tx, cluster, workflow, eventlog, sql, service, atom, ideal.
- `lab/upstream/<name>/REPORT.md` on branches `claude/lab-r1-tx-semantics`, `claude/lab-r2-durable-inventory`,
  `claude/lab-r3-idioms`, `claude/lab-r4-kalfa-today`: what `Effect.tx` really does, what Effect's durable modules
  give, upstream's API idioms, and what today's Kalfa owns and why.
- `lab/conformance/`: a black-box suite that drives any contender through one small interface and compares it with a
  plain reference, under kills, repeats and concurrency. Its `README.md` says what an adapter must settle.
- `lab/findings/`: the rubric the contenders are judged by, and what has been learned so far.
- Today's product, for comparison only: `kalfa/program` (start with its `README.md`), today's example programs in
  `lab/reference/first-pack/`, and the house rules for a design in `.kalfa/guidelines/practice/designing.md` and
  `.kalfa/guidelines/practice/saved-state.md`.

Fetch the branches you need with `git fetch origin <branch>` and read them with `git show` or a worktree.
</what_exists>

<how_to_work>
The method is yours. You know more about how to do your mission well than this page does. Some things that have
helped on this study:

- Say in a sentence or two what you plan before you start, and again when the plan changes.
- Hold several rival explanations at once and write down how sure you are of each. Change your mind in writing.
- Try the risky part for real before you reason about it at length.
- Effect is at version 4.2.2 here, and it is newer than what you remember. STM became `Effect.tx` with `TxRef`,
  `Context.Tag` became `Context.Service`, and the durable modules are `effect/cluster`, `effect/workflow`,
  `effect/persistence`, `effect/eventlog`, `effect/reactivity`, `effect/sql`, `effect/rpc`. The installed package ships
  its own guide, `lab/node_modules/effect/AGENTS.md`, and its source, `lab/node_modules/effect/src`. A clone with the
  tests and docs is one command: `git clone --depth 1 https://github.com/Effect-TS/effect.git /tmp/effect-upstream`.
- Use subagents of your own where parts of the work are independent, and work directly where they are not.
- This is long work. Keep notes and results in files and commit them as you go, so that a fresh context can pick up
  from the files and the git log. Do not stop early to save context: it is compacted for you.
- When you meet an ordinary obstacle, work through it. Nobody is watching your session and nobody can answer a
  question, so make the call, write down what you chose and why, and go on. Treat warnings in notes, in other workers'
  reports and in your own earlier plan as things to check, not as rules.

Set up once with `cd lab && npm install`. Tests run with `npx vitest run <folder>` from `lab/`, types with
`npx tsc --noEmit -p <folder>`. Node 22 runs `.ts` files directly.
</how_to_work>

<the_few_limits_and_why>
- **The product stays as it is.** Work inside the folder your mission names under `lab/`. A hold on product redesign
  is in force for the people who ship it, and this study is the owner's exception to it, on the condition that product
  code, product APIs and safety boundaries do not change.
- **Your branch is the only thing that survives.** Your machine is thrown away when the session ends. Commit your own
  folder and push to the one branch your session was given, often. No pull request, no force push: other workers and
  the owner read these branches while you work.
- **No spending outside this session.** No paid API calls, no hosted CI, no new cloud sessions or schedules. The owner
  shares tonight's allowance with a team that is shipping.
- **This repository is public.** No secrets, no personal names, no quotes of what a person typed.
- **Two things the owner ruled out of any design:** state that is identified by position or call order, and
  hook-style rules about the order of calls.
</the_few_limits_and_why>

<what_you_hand_in>
Your report is the full record. The people who read it will not re-read your sources, so anything you found and left
out is lost to them. Keep each point tight, and never shorten the work by leaving points out. Put the answer first.
Keep what you showed apart from what you believe, say how you know each thing (a test name, a file and line), and end
with what your work cannot tell us. Write in plain everyday words and short sentences, in American English, with
commas or colons where you would reach for a dash.

Chief 2 reads your branch while you work, so a push is how you report. When you have something that changes the
picture, put it at the top of your report under "Latest" in a few lines and push at once. If your session has a
`send_message` tool from the `claude-code-remote` server, also send those lines to session
`session_015QKFcvVvYYfRSMPaXTTtkD`. Most worker sessions do not have it, and that is fine. When you are done, the top
of your report says so: your verdict, the findings that matter most with their file paths, what surprised you, and
what you could not do.
</what_you_hand_in>
