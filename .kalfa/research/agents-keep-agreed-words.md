---
summary: What keeps an agent on an agreed word, within one session and across sessions. Outside, DDD on keeping a shared language alive, prose linters with word lists (Vale, alex, textlint), research on term use in machine translation and language-model output, and what Claude Code, Codex, AGENTS.md and Cursor say about where standing rules are read. Inside, this repo's word rules that became lint rules and what happened to them. Ends with the cheapest strong levers; every claim cited
---

# What keeps an agent on an agreed word?

Question ([issue 3161](https://github.com/kamp-us/tea-fabrika/issues/3161), on the map
[issue 3159](https://github.com/kamp-us/tea-fabrika/issues/3159)): agents drift from agreed words, even inside one
conversation. In this repo, word rules turned into lint rules that proved too strict. What keeps a word in use, with
as little strict lint as we can get away with?

Read on 2026-12-01. Outside: primary sources only (books and papers by their authors, each tool's own docs). Inside:
this repo's git history, issues, pull requests and decisions. A line marked "my reading" is mine, not a source's
claim. "Not confirmed" says what I tried and could not check.

## The short answer

1. **A word list in front of the model helps a lot, but it is not reliable alone.** In translation research, a
   glossary in the prompt moves term use from roughly 70 to 90% up to roughly 92 to 97%
   ([Moslem et al. 2023](https://arxiv.org/abs/2301.13294); [Dinu et al. 2019](https://aclanthology.org/P19-1294/)).
   The misses that remain are fixed best by a check after the fact that finds the missed term and repairs only that
   ([WMT 2023 terminology task](https://aclanthology.org/2023.wmt-1.54)).
2. **Agent tools treat standing rules as context, not enforcement.** Claude Code says so outright, and says shorter,
   more specific files are followed better ([memory docs](https://code.claude.com/docs/en/memory)). Rules that load
   only when a folder is touched come back only when it is touched again after the context is compacted
   ([context window docs](https://code.claude.com/docs/en/context-window)).
3. **DDD says the language lives in code and talk, and a glossary alone goes stale.** A change of word is a change
   of model, so the code is renamed with it ([Evans, DDD Reference](https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf));
   the model in code is the only form that stays current
   ([Vernon 2012](https://www.informit.com/articles/article.aspx?p=1944876&seqNum=3)).
4. **Prose linters keep false alarms down by scope, level and narrow lists.** Vale skips code spans by default, its
   rules default to `warning`, and only `error` fails a run ([Vale styles](https://docs.vale.sh/topics/styles),
   [scopes](https://docs.vale.sh/topics/scopes)). A team guide adds new rules at warning first and promotes them later
   ([GitLab's Vale guide](https://docs.gitlab.com/development/documentation/testing/vale)).
5. **Inside this repo, three word rules became lint rules, and all three were deleted** in
   [PR 2639](https://github.com/kamp-us/tea-fabrika/pull/2639): `stage` to `instance`, the five question words, and
   `room` and `floor` to `module` and `layer`. The room ban clashed with a real conversation room, an override once
   dropped 17 banned words without anyone noticing, and the question-word rule met 451 findings on its first day. One
   text rule (no em dash) was loosened twice and lives on as a gitleaks rule. Two days after the deletion, the old
   words have not come back in `next/`, but two days proves little.

**My reading:** the cheapest strong mix is (a) the word in the code's own names, renamed in one sweep when the word is
decided, (b) a short word list where the agent is when it writes, and (c) a soft check after writing that reads the
glossaries' `_Avoid_:` lines on changed lines only and feeds the review, never a red build. Section 4 has each lever
with cost and confidence.

## 1. Outside: keeping a shared language alive (DDD)

- **Evans, _Domain-Driven Design Reference_ (2015)**
  ([PDF](https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf)), "Ubiquitous Language":
  the words people use day to day drift from the words in the code. The fix is to use the model as the backbone of
  the language everywhere: in diagrams, writing, speech and code. "Recognize that a change in the language is a
  change to the model." When a term changes, rename the classes, methods and modules to match.
- Same source, "Continuous Integration": merge often, with automated tests that flag a split in the model fast, and
  keep exercising the shared language. Evans pairs talk with automated checks, but the checks he names are tests of
  the model, not word bans.
- Same source, "Bounded Context": a model's terms have meaning only inside their context. Keep them strictly
  consistent inside it, and do not expect it outside.
- **Fowler, "BoundedContext"** ([bliki](https://martinfowler.com/bliki/BoundedContext.html)): one word can mean
  different things in different contexts. A change in vocabulary often marks a border.
- **Fowler, "UbiquitousLanguage"** ([bliki](https://martinfowler.com/bliki/UbiquitousLanguage.html)): the language
  must be rigorous because software does not cope with ambiguity, and it changes as understanding grows.
- **Vernon, "Getting Started with Domain-Driven Design" (2012)**
  ([InformIT](https://www.informit.com/articles/article.aspx?p=1944876&seqNum=3)): glossaries and drawings are a
  start, but they go stale, and keeping all documents in step with the system is impractical. The model in code is
  the one form guaranteed current. Be ready to drop the glossary.

**What this means here (my reading):** a word that lives only in a glossary will drift. A word that is a type, a
folder or a function name is read every time the code is read, by agents too. The "one word, one meaning" rule holds
per context, so a word ban across many contexts will hit legitimate uses (section 3 shows this happened).

## 2. Outside: prose linters with word lists

**Vale** is the closest standard tool to "a glossary that checks itself".

- **Vocabularies** ([docs](https://docs.vale.sh/keys/vocabularies)): `accept.txt` and `reject.txt`, one regular
  expression per line. Accepted entries become exceptions for every style and are checked for exact spelling and
  case by `Vale.Terms`. Rejected entries are flagged by `Vale.Avoid` as errors.
- **Substitution rule** ([docs](https://docs.vale.sh/checks/substitution)): pairs of observed and expected words,
  so the message names the word to use. Keys `ignorecase` and `exceptions` cut false alarms.
- **Levels** ([styles](https://docs.vale.sh/topics/styles), [MinAlertLevel](https://docs.vale.sh/keys/minalertlevel)):
  a rule is a suggestion, a warning or an error, and defaults to warning. Only an error gives a failing exit code.
  `limit` caps how often a rule fires in one file.
- **Scopes** ([docs](https://docs.vale.sh/topics/scopes)): code spans, `kbd` and `tt` are skipped by default. A rule
  can name `comment.line` or `comment.block` to read source comments. Not confirmed: whether fenced code blocks are
  skipped by default; the page I read does not say.
- **GitLab's practice** ([guide](https://docs.gitlab.com/development/documentation/testing/vale)): add a noisy rule
  at warning, clear the backlog, then promote it to error. Suggestions never show in CI. Turn off one rule on one
  passage with a comment, not the whole file. This is a team's guide, not Vale's own; I found no Vale-written
  "start at warning" advice.

**alex** ([README](https://github.com/get-alex/alex)): `allow` and `deny` lists of rule ids, a `profanitySureness`
setting (0 to 2), ignore comments, and `--diff` to report only changed lines. Its README admits it sometimes makes
mistakes.

**textlint**: [`textlint-rule-prh`](https://github.com/textlint-rule/textlint-rule-prh) maps each expected term to the
patterns it replaces, with built-in `specs` (from and to pairs) that must pass before the rule file loads, and
`--fix`. [`textlint-rule-terminology`](https://github.com/sapegin/textlint-rule-terminology) has an `exclude` list
for single entries and is case-exact for plain strings.

**What carries over (my reading):** every tool keeps its list narrow, scoped to prose, and soft by default. The
harsh setting (error everywhere, code included) is opt-in. Self-tests on the word list itself (prh's `specs`) catch
a bad entry before it fires on real text.

## 3. Outside: terms in machine translation and language-model output

Machine translation has measured "use this agreed term" for years. It is the nearest research to our question.

| Source                                                                          | Method                                                 | Term use                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------ |
| [Dinu et al. 2019](https://aclanthology.org/P19-1294/), Wiktionary set          | none / forced at decoding / trained to use given terms | 76.9% / 99.5% / 93.4%    |
| Same, IATE set                                                                  | none / forced / trained                                | 76.3% / 82.0% / 94.5%    |
| [Moslem et al. 2023](https://arxiv.org/abs/2301.13294), GPT-3, EN-AR            | prompt without / with up to 5 glossary terms           | 0.67 / 0.94              |
| Same, EN-ES                                                                     | without / with                                         | 0.87 / 0.96              |
| Same, EN-FR                                                                     | without / with                                         | 0.89 / 0.97              |
| [Ghazvininejad et al. 2023](https://arxiv.org/abs/2302.07856), Dutch to English | prompt without / with dictionary hints                 | 54.3 / 80.7              |
| [WMT 2023 terminology task](https://aclanthology.org/2023.wmt-1.54)             | most of 21 systems                                     | 60 to 70% of terms right |

What the papers add beyond the numbers:

- **Forcing is brittle.** Constrained decoding nears 100% on one set but is about three times slower and sometimes
  hurts the output (Dinu et al.). [Hokamp and Liu 2017](https://aclanthology.org/P17-1141/) and
  [Post and Vilar 2018](https://aclanthology.org/N18-1119/) are the forcing methods.
- **Narrow, unambiguous lists work better.** The WMT 2021 task found a narrow terminology with one translation per
  term beat a broad one with options, and term use and general quality can pull against each other
  ([Alam et al. 2021](https://aclanthology.org/2021.wmt-1.69)). Contradictory terms hurt, and going from 5 to 10 terms
  in the prompt changed little (Moslem et al. 2023).
- **Check and repair the misses.** Several WMT 2023 systems translated, found the missing or wrong terms, and
  repaired only those, by re-decoding or by asking a language model to insert them
  ([WMT 2023](https://aclanthology.org/2023.wmt-1.54); [Moslem et al., WMT23](https://arxiv.org/abs/2310.14451), term
  use from 36.67% to 72.88% on the blind set; [Bogoychev and Chen 2023](https://arxiv.org/abs/2310.05824)). A
  preprint reports about 15% better constraint accuracy from re-prompting about the unmet terms
  ([Huang et al. 2024](https://arxiv.org/abs/2407.13164)); it notes models can be overconfident and override terms.
- **More rules, less follow-through.** On a keyword-inclusion task, the best of 20 models reached only 68% at 500
  instructions, and models favor earlier ones ([IFScale, Jaroslawicz et al. 2025](https://arxiv.org/abs/2507.11538)).
  Key facts in the middle of a long context are used worse than at the start or end
  ([Liu et al. 2023](https://arxiv.org/abs/2307.03172)).
- **Doubt about the cause.** In WMT 2023, random words leaked from the reference helped about as much as the term
  dictionary, so part of the gain may come from any hint, not the terms.

## 4. Outside: where agent tools read standing rules, and how well they hold

- **Claude Code memory** ([docs](https://code.claude.com/docs/en/memory)): `CLAUDE.md` is context, not enforced
  configuration; to block an action, use a `PreToolUse` hook. The more specific and concise the instructions, the
  more consistently they are followed. Aim for under 200 lines per file; longer files reduce adherence. Two
  contradicting instructions may be resolved arbitrarily. Files in parent folders load at start; files in
  subfolders load when Claude touches a file there; path-scoped `.claude/rules/` load only for matching files.
- **Compaction** ([context window docs](https://code.claude.com/docs/en/context-window)): after the context is
  compacted, the root `CLAUDE.md`, unscoped rules and auto memory come back. Path-scoped rules and nested files come
  back only when a matching file is touched again. Instructions given only in chat can be lost. Not confirmed: any
  measurement of how much is lost; the docs say only what reloads.
- **Skills** ([docs](https://code.claude.com/docs/en/skills)): only a skill's description is always in context; its
  body loads when used. After compaction, a used skill is re-attached up to a token budget, oldest dropped first.
- **Hooks** ([guide](https://code.claude.com/docs/en/hooks-guide), [reference](https://code.claude.com/docs/en/hooks)):
  deterministic. `UserPromptSubmit` and `SessionStart` (which can match `compact`) add context. `PostToolUse` cannot
  block but can feed a reason back to the model after a write. `PreToolUse` can deny or rewrite. The reference still
  recommends `CLAUDE.md` over hook-added context for static instructions.
- **AGENTS.md** ([agents.md](https://agents.md/)): plain Markdown, the closest file wins, and the user's prompt wins
  over all files. **Codex** ([docs](https://learn.chatgpt.com/docs/agent-configuration/agents-md)) joins one file per
  folder from the repo root down, later ones override earlier ones, and stops at 32 KiB by default.
- **Cursor-style rules**: the old Cursor page now redirects to a page using its conventions
  ([rules](https://docs.grok.com/build/agents-window/rules)): rules that always apply, apply by description, apply to
  matching files, or apply on mention; keep rules under 500 lines. Not confirmed: a current Cursor-branded page.

**What carries over (my reading):** a word list in a nested `AGENTS.md` or a glossary beside the code reaches the
agent when it works in that folder, which is when it names things. It can fall out of context after compaction until
the agent touches the folder again. A hook is the only tool-side layer that always runs, but hooks are per tool, and
this repo runs more than one agent tool (Codex and Claude both ran steps in
[PR 899](https://github.com/kamp-us/tea-fabrika/pull/899)).

## 5. Inside: this repo's word rules that became checks

All links are to this repo. "Today" means main at `ce25dc5b1`.

| Word rule                                                                                  | Became                                                                                                                               | What happened                                                                                                                                                                                                                                                                                     | Links                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In `next/`, a running copy of fabrika is an `instance`, never a `stage`                    | Custom rule `fabrika/no-stage-word`, reading names, strings, comments and paths in `next/`                                           | Had to leave Alchemy's own `stage` keys alone. Deleted with all custom rules.                                                                                                                                                                                                                     | [PR 899](https://github.com/kamp-us/tea-fabrika/pull/899), [PR 2639](https://github.com/kamp-us/tea-fabrika/pull/2639)                                                                                                                                                              |
| A question word (`where`, `why`, `what`, `who`, `how`) is never a name (old decision 1885) | oxlint's `eslint/id-denylist` plus custom `no-question-word-key` for quoted keys, with a ledger of old findings that may only shrink | 451 findings on its first day, so a ledger file and a CI step were added to carry them. Deleted.                                                                                                                                                                                                  | [PR 910](https://github.com/kamp-us/tea-fabrika/pull/910), [PR 900](https://github.com/kamp-us/tea-fabrika/pull/900), [PR 2639](https://github.com/kamp-us/tea-fabrika/pull/2639)                                                                                                   |
| A folder of libfabrika is a `module` and its rank a `layer`, never a `room` or `floor`     | `eslint/id-denylist` with 17 spellings (`room`, `Rooms`, `floorRank` ...)                                                            | The block's own comment says a real conversation room needs a disable line on each use. Its glob covered `kalfa/**` though its comment says `next/` alone. A later override for one folder silently dropped all 17 words; the bug was found, then closed as not planned once the rules were gone. | [PR 905](https://github.com/kamp-us/tea-fabrika/pull/905), [issue 2382](https://github.com/kamp-us/tea-fabrika/issues/2382), [PR 2639](https://github.com/kamp-us/tea-fabrika/pull/2639)                                                                                            |
| No em dash in what goes public (a character, not a word)                                   | First the leak check's word list, then an oxlint rule, now a gitleaks rule                                                           | Loosened twice: it refused upstream text a patch must quote byte for byte. Today it holds, with path allowlists in `.gitleaks.toml`.                                                                                                                                                              | [PR 1216](https://github.com/kamp-us/tea-fabrika/pull/1216), [PR 1510](https://github.com/kamp-us/tea-fabrika/pull/1510), [decision 2486](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/2486-the-leak-check-gives-way-to-secret-scanning-and-two-lint-rules.md) |
| A private word list for the leak check                                                     | A list on one laptop, read by a pre-push hook                                                                                        | Dropped.                                                                                                                                                                                                                                                                                          | [decision 2486](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/2486-the-leak-check-gives-way-to-secret-scanning-and-two-lint-rules.md), [PR 2486](https://github.com/kamp-us/tea-fabrika/pull/2486)                                                              |

Why they went. The inventory of custom tooling proposed deleting "the word and style rules (no-em-dash,
no-stage-word ...)" with the rest of the custom lint
([custom-tooling-inventory.md](./custom-tooling-inventory.md)). The owner's answer on
[issue 2610](https://github.com/kamp-us/tea-fabrika/issues/2610#issuecomment-7263789126) cut lint to oxlint's
recommended rules, and a custom rule comes back only after it catches a real bug, as part of a kalfa package if it is
ours. [Issue 2619](https://github.com/kamp-us/tea-fabrika/issues/2619) built it in
[PR 2639](https://github.com/kamp-us/tea-fabrika/pull/2639), about 62,500 lines removed, 648 dead disable comments
among them. [Decision 2602](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/2602-skills-say-what-good-looks-like.md)
gives the wider reason: rules written one per bad night kept firing where they did not fit.

None of the three word rules was itself argued as "too strict" in a ticket I found; they went in one sweep. The
signs of strain are in their own text: the room ban's disable lines for a real room, the stage rule's Alchemy
exception, the 451-finding ledger, and the 17 words lost to an override. Searches for "too strict", "word rule",
"banned word" and "false positive" in issues and pull requests found no other case.

What exists today, softer than lint:

- **The review skill checks names.** Each new name must match its context's `GLOSSARY.md`, and each new domain word
  needs a glossary entry with an `_Avoid_:` line
  ([review skill](https://github.com/kamp-us/tea-fabrika/blob/main/.agents/skills/review/SKILL.md)). The plan skill
  lists new domain words with their `_Avoid_` words.
- **The glossaries already hold a reject list.** 24 `GLOSSARY.md` files hold 526 `_Avoid_:` lines (counted with `rg`
  today). That is the same data as Vale's `reject.txt`, kept per context.
  2026-12-04: main now has 25 `GLOSSARY.md` files and 578 `_Avoid_:` lines.
- **`next/AGENTS.md` "Words"** says a word means one thing and to `rg` a word under `next/` before using it
  ([next/AGENTS.md](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/AGENTS.md)).
- **No hooks.** `.claude/settings.json` sets permissions only.

Did the words hold after the rules went? In `next/` TypeScript today, `why:` as a key appears 0 times. `stage`
appears only as Alchemy's `stage:` key, in "staged", in a test value and in an old experiment's file name. The rules
were deleted on 2026-11-29, so this is two days of evidence.

## 6. The levers, cheapest and strongest first

Each says what it costs and how sure I am that it works. Costs are in files, lines and agent hours.

1. **Put the word in the code's names, in one rename sweep when the word is decided.** DDD's strongest point; the
   compiler and every later reader then carry the word. This repo did it three times
   ([899](https://github.com/kamp-us/tea-fabrika/pull/899), [905](https://github.com/kamp-us/tea-fabrika/pull/905),
   [910](https://github.com/kamp-us/tea-fabrika/pull/910)), at about 8 to 12 dollars of agent time each by their own
   tables. Cost: one rename pull request per decided word. Confidence: high, about 85%, that a word in type and folder
   names drifts least; the sources agree and the old words have not come back.
2. **Keep each context's standing word list short, and put it where the agent writes.** A nested `AGENTS.md` or a
   glossary beside the code loads when the agent works in that folder (Claude Code, Codex). Keep the always-loaded
   list to the few words agents actually trip on, since longer files and more rules are followed worse (Claude Code
   docs, IFScale, Moslem et al.). Cost: a few lines per context. Confidence: medium, about 70%; the tools say it
   helps, but nobody measured it for naming in code.
3. **A soft check after writing, on changed lines only, scoped per context.** Read the `_Avoid_:` lines of the
   glossary that owns a path, report hits on the diff's added lines, and hand them to the review step, not to a
   failing build. This is the check-and-repair loop from translation research and Vale or alex at warning with
   `--diff`. It stays per context, which avoids the room clash. Cost: likely a small part of an existing kalfa
   package, since the repo's rule ([2602](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/2602-skills-say-what-good-looks-like.md),
   [AGENTS.md](https://github.com/kamp-us/tea-fabrika/blob/main/AGENTS.md)) allows custom tooling only there; I guess
   a few hundred lines and an agent day. Vale with a generated `reject.txt` per folder is the standard-tool option.
   Note `pnpm lint` runs oxlint with `--deny-warnings`, so "warning" there still fails; the soft path must be the
   review. Confidence: medium, about 65%; the outside evidence is strong for translation, untested for code names.
4. **A hard lint rule only for a word whose wrong use breaks something,** such as a saved name or a wire field, and
   only after it catches a real bug, per the owner's answer on
   [issue 2610](https://github.com/kamp-us/tea-fabrika/issues/2610#issuecomment-7263789126). Scope it to the one
   context's paths, and give it self-tests on the word list, the way prh's `specs` do. Cost: a rule and its tests per
   word. Confidence: high, about 80%, that a narrow rule like this avoids the three failures in section 5.
5. **A hook that re-adds the word list after compaction or after a write.** Deterministic, but Claude Code only, and
   the docs prefer `CLAUDE.md` for static text. Cost: small per tool, repeated for each agent tool. Confidence: low,
   about 40%, that it beats levers 1 to 3 enough to be worth a second setup per tool.

## What this research cannot tell us

- **No source measures agents keeping a glossary word in code names.** The numbers are from translation, where the
  term and the place it goes are given. Naming a new type is a harder task, and the gain may differ.
- **Two days of evidence** that the words held after the lint rules went. A month from now is the real test.
- **How often drift happened in this repo** before or after: I found no count of wrong-word findings per week, only
  the day-one totals.
- **Whether the review skill's name check catches drift today.** I did not read review comments for name findings.
- **How much compaction loses.** The Claude Code docs say what reloads, not how often a lost rule causes a mistake.
- **Whether random hints, not the glossary, did the work** in some translation results (WMT 2023 raises this doubt).
- **Fenced code in Vale** and a current Cursor rules page were not confirmed.

## Sources

Outside, all read 2026-12-01:

- Evans, _Domain-Driven Design Reference_ (2015): https://domainlanguage.com/wp-content/uploads/2016/05/DDD_Reference_2015-03.pdf
- Fowler, "UbiquitousLanguage": https://martinfowler.com/bliki/UbiquitousLanguage.html
- Fowler, "BoundedContext": https://martinfowler.com/bliki/BoundedContext.html
- Vernon, "Getting Started with Domain-Driven Design" (2012): https://www.informit.com/articles/article.aspx?p=1944876&seqNum=3
- Vale: https://docs.vale.sh/keys/vocabularies, https://docs.vale.sh/checks/substitution,
  https://docs.vale.sh/checks/existence, https://docs.vale.sh/topics/styles, https://docs.vale.sh/keys/minalertlevel,
  https://docs.vale.sh/topics/scopes
- GitLab's Vale guide: https://docs.gitlab.com/development/documentation/testing/vale
- alex: https://github.com/get-alex/alex
- textlint-rule-prh: https://github.com/textlint-rule/textlint-rule-prh
- textlint-rule-terminology: https://github.com/sapegin/textlint-rule-terminology
- Hokamp and Liu 2017: https://aclanthology.org/P17-1141/
- Post and Vilar 2018: https://aclanthology.org/N18-1119/
- Dinu et al. 2019: https://aclanthology.org/P19-1294/
- Alam et al. 2021, WMT terminology task: https://aclanthology.org/2021.wmt-1.69
- Semenov et al. 2023, WMT terminology task: https://aclanthology.org/2023.wmt-1.54
- Moslem et al. 2023, adaptive MT with LLMs: https://arxiv.org/abs/2301.13294
- Moslem et al. 2023, WMT23 terminology: https://arxiv.org/abs/2310.14451
- Bogoychev and Chen 2023: https://arxiv.org/abs/2310.05824
- Ghazvininejad et al. 2023, DiPMT: https://arxiv.org/abs/2302.07856
- Huang et al. 2024, translate and revise (preprint): https://arxiv.org/abs/2407.13164
- Jaroslawicz et al. 2025, IFScale: https://arxiv.org/abs/2507.11538
- Liu et al. 2023, Lost in the Middle: https://arxiv.org/abs/2307.03172
- Claude Code: https://code.claude.com/docs/en/memory, https://code.claude.com/docs/en/context-window,
  https://code.claude.com/docs/en/skills, https://code.claude.com/docs/en/hooks-guide,
  https://code.claude.com/docs/en/hooks
- AGENTS.md: https://agents.md/
- Codex AGENTS.md: https://learn.chatgpt.com/docs/agent-configuration/agents-md
- Rules page in Cursor's conventions: https://docs.grok.com/build/agents-window/rules

Inside, at `ce25dc5b1`:

- Pull requests [899](https://github.com/kamp-us/tea-fabrika/pull/899), [900](https://github.com/kamp-us/tea-fabrika/pull/900),
  [905](https://github.com/kamp-us/tea-fabrika/pull/905), [910](https://github.com/kamp-us/tea-fabrika/pull/910),
  [1216](https://github.com/kamp-us/tea-fabrika/pull/1216), [1510](https://github.com/kamp-us/tea-fabrika/pull/1510),
  [2486](https://github.com/kamp-us/tea-fabrika/pull/2486), [2639](https://github.com/kamp-us/tea-fabrika/pull/2639)
- Issues [2382](https://github.com/kamp-us/tea-fabrika/issues/2382), [2610](https://github.com/kamp-us/tea-fabrika/issues/2610),
  [2619](https://github.com/kamp-us/tea-fabrika/issues/2619)
- The old `.oxlintrc.json` before PR 2639: `git show 20d91b98a^:.oxlintrc.json`, the `eslint/id-denylist` block for
  `next/**/*` and `kalfa/**/*`
- The deleted rules: `git show 20d91b98a^:oxlint-plugins/no-stage-word.ts` and `no-question-word-key.ts`
- [Decision 2486](../decisions/2486-the-leak-check-gives-way-to-secret-scanning-and-two-lint-rules.md),
  [decision 2602](../decisions/2602-skills-say-what-good-looks-like.md), `.gitleaks.toml`, `.oxlintrc.json`,
  `next/AGENTS.md`, `.agents/skills/review/SKILL.md`, `.kalfa/glossary/GLOSSARY-MAP.md`
