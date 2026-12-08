---
summary: What the design documents of modern and typed shells (Oils and YSH, Elvish, Murex, Nushell, PowerShell, fish, rc and es, xonsh) and the documented failures of POSIX shells say fabsh should take and refuse for completion, structured values, binding rules, error handling and learnability.
---

# Modern shell design and the flow language

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)): fabsh is a typed shell for
people and agents. Thirty years of shells, old and new, already tried the ideas it needs (typed pipes, structured data,
binding by name, error handling, completion). What did they learn, and what should fabsh copy or refuse? **Every
spelling below is a placeholder.** The shapes are the proposal.

**Method.** I read the docs below as raw page text (fetched with `curl`, tags stripped) and read the two papers as PDF
text. Pages I could only search, or that failed to load, are listed at the end. Read on 2026-12-08. The versions seen:
Oils 0.38.0 docs, fish 4.9.3 docs, PowerShell docs view 7.5, and the current Nushell book.

## Answer first

fabsh should copy five habits from modern shells and refuse six from old ones.

**Copy:**

1. Put the types in the published declaration, not in the line. A line then has no type words and stays short.
2. Reuse that one declaration for the check, for completion and for hints. Do not keep a second file for completion.
3. Read and check the whole line before any step starts. No `eval`, no program name computed at run time.
4. Answer every habit from another shell with an error that names the fabsh spelling (Nushell does this).
5. Show the hidden part on request: what a program declares, and how a route will bind its fields.

**Refuse:**

1. An exit code as the only answer, and any `set -e` style switch that changes how errors work.
2. Splitting a value into pieces after the fact (word splitting), and reading an argument's type from its spelling.
3. Binding by guessing (PowerShell's property name match with no meaning check).
4. A line that means different things depending on what exists in the session (xonsh).
5. Live objects between programs (an "interior" waist). The published JSON stays the waist.
6. A language with several sub-languages. YSH's tour is about 5,800 words; the compose rule sheet is 29 lines.

**Cost.** About 10 files and 1,100 lines with tests, about 25 agent hours. The big item is completion (about 9 hours),
since the parser must report what it expected at the cursor. **How sure:** about 75% on the whole set. 85% on lessons 1
to 4 (several shells agree and the compose test already supports them). Under 50% on lesson 12 (open) and on the
completion cost.

## Lessons, ranked

Ranked by how many shells reach the same point on their own, then by how much it changes the design.

### 1. Steal: the waist between programs is the published JSON, outside any process

- **Source:** [Narrow Waists Can Be Interior or Exterior](https://oilshell.org/blog/2023/06/narrow-waist.html) and
  [Oils Is Exterior-First](https://www.oilshell.org/blog/2023/06/ysh-design.html).
- A "narrow waist" is one small shared interface that many parts plug into (Unix files, Python's `PyObject*`). Oils
  splits them in two. **Interior** means inside one process. **Exterior** means between processes, where "the data that
  travels over the wire must be stable" because the two sides are deployed apart.
- Oils says OSH and YSH are exterior-first, and that PowerShell, Elvish and Nushell are interior-first (PowerShell's
  waist is .NET objects, Nushell's is Rust values). Interior-first is easier to use and cannot reach a Python process.
- fabsh's programs are written by independent authors, maybe in other languages. So the waist must be exterior: each
  program's JSON declaration. That is what the compose test measured (a Python friend checked the same way).
- **Use:** never let a route depend on a value that exists only inside one host runtime (a class, a brand, a closure).
  Agrees with `flow-types.md` and the compose README (finding 9: Effect brands do not survive JSON Schema).

### 2. Steal: one signature drives the check, the highlighting and the completion

- **Source:** [Nushell externs](https://www.nushell.sh/book/externs.html), [Nushell custom commands](https://www.nushell.sh/book/custom_commands.html),
  [PowerShell advanced parameters](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_functions_advanced_parameters?view=powershell-7.5).
- Nushell: one `extern` signature gives "Parse-time type checking", "Completions" and "Syntax highlighting". Its
  `generate completions` builds a signature from `--help` or a man page, so most signatures need no hand work.
- PowerShell: `ValidateSet` is both the check and the tab list. `ArgumentCompletions` is the list without the check,
  and the docs say so. One closed set, two jobs.
- fish does the opposite: completions are separate `complete -c myprog ...` declarations
  ([completions](https://fishshell.com/docs/current/completions.html)). Two places to keep in step.
- The HotOS paper on the shell's next 50 years says PaSh and POSH annotations are written once per command and are
  "not unlike completion libraries" ([paper](https://mgree.github.io/papers/hotos2021_shell.pdf), section 3.1).
- **Use:** our answer cases are already a closed set. The declaration's case names, arg names, input names and `format`
  words are the completion data. Add a one-line description field per case and arg (fish: every completion has a
  description). No separate completion file, ever.

### 3. Avoid: an exit code as the only answer, and strictness as a switch

- **Source:** [YSH Fixes Shell's Error Handling](https://oils.pub/release/latest/doc/error-handling.html),
  [BashFAQ 105](https://mywiki.wooledge.org/BashFAQ/105), [Bash `set`](https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html),
  [Elvish unique semantics](https://elv.sh/learn/unique-semantics.html), [es paper](https://wryun.github.io/es-shell/paper.html).
- The documented failures: `$?` is one number for a whole pipeline, and each program picks its own meaning. Oils names
  two: the "failure paradigm" (0 is fine, else error) and the "boolean paradigm" (0 true, 1 false, 2 error). `if grep`
  then prints "not found" when grep crashed with status 2. That is the "Error or False Pitfall".
- `set -e` is ignored in `if` tests, in `&&` and `||` lists, after `!`, and inside any function called from those
  places. BashFAQ 105 says the rules "change from one Bash version to another" and calls the popular "strict mode"
  (`set -euo pipefail`) "dubious at best". `pipefail` is off by default in Bash.
- What newer shells did. YSH: "It never silently ignores an error, and it never loses an exit code", and no reason to
  run without it. Elvish: non-zero exit becomes an exception that stops the script. Nushell: any failing stage fails the
  pipeline. es: "rich" return values, any object, instead of a number. PowerShell is the outlier: its default is
  `Continue` ([preference variables](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_preference_variables?view=powershell-7.5)),
  with three kinds of error that act differently
  ([exceptions deep dive](https://learn.microsoft.com/en-us/powershell/scripting/learn/deep-dives/everything-about-exceptions?view=powershell-7.5)).
- Murex splits the rule in two commands: `try` checks only the last stage, `trypipe` checks every stage
  ([try](https://murex.rocks/commands/try.html), [trypipe](https://murex.rocks/commands/trypipe.html)). Two switches
  means a reader must know which one is on.
- Oils' rule for changes: "when there's a semantics change, there must be a syntax change." A reader must understand a
  line on its own.
- **Use:** a step's answer is a tagged case, never a number. A crash, a timeout and "not found" are reserved answers
  (`error`, `timeout`, `down`, see `flow-delivery.md`), kept apart from domain answers like `red`, so the `if grep`
  mix-up cannot happen. One error rule, no mode switch. State two invariants as checks, using Oils' two promises:
  no answer without a route (checked before start) and no failure lost (property test on the runner).

### 4. Steal: parse and check the whole program before running any of it

- **Source:** [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), [Elvish home](https://elv.sh/) ("Catch
  errors before code executes"), HotOS paper sections 2.2 and 3.1.
- Nushell has exactly two stages, parse everything and then evaluate, and it says plainly there is no `eval`. It lists
  what static parsing buys: "Accurate and expressive error messages", "Semantic analysis for earlier and robust
  detection of error conditions", "Completions", "Syntax highlighting". Elvish reports an unknown variable
  (`$projetc`) as a compile error before anything runs.
- The HotOS paper's B1 and B2 ("too arbitrary", "too dynamic") are why a static analysis of a POSIX shell script is either
  unsound or ineffective. Its answer for a dynamic shell is to compile each line "as late as possible", line by line.
- **Use:** a fabsh line compiles when typed, against the declarations present at that moment (the HotOS idea, and the
  settled "fabsh compiles a line to flow data"). The program name in a step is always a literal. `$ticket` is data
  (an arg), never a program, route target or case name. This is also what makes the tier 2 search in
  `flow-patterns.md` sound: the flow data cannot change while it runs.

### 5. Steal: an error that names the habit and the replacement

- **Source:** [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), [fish design](https://fishshell.com/docs/current/design.html).
- Nushell's parser catches Bash operators with a coded error that names the replacement: `cmd1 && cmd2` gives
  `nu::parser::shell_andand`, "cmd1; cmd2, since a failing command stops the rest"; `||` gives `shell_oror` and points
  to `try`; `2>` and `2>&1` have their own codes. Without these, `echo "hello" > output.txt` runs and writes no file,
  because `>` is just a word in that position.
- fish's law of discoverability: "Every syntax error and error in a built-in command should contain an error message
  describing what went wrong and a relevant help page."
- Agents carry bash habits harder than people do. A habit table is the cheapest learnability tool we can buy.
- **Use:** a table of habit triggers (`&&`, `||`, `$?`, `if`, `for`, `>`, backticks, `$(...)`, `export`), each with a
  `@kalfa/diagnostics` code, a one-line meaning and a hint that says how safe it is (flow-usability's rule).

### 6. Steal: a value is one value, and the declared type reads the spelling

- **Source:** [fish for bash users](https://fishshell.com/docs/current/fish_for_bash_users.html),
  [Elvish home](https://elv.sh/), [Murex tour](https://murex.rocks/tour.html),
  [Oils idioms](https://oils.pub/release/latest/doc/idioms.html), [rc](http://doc.cat-v.org/plan_9/4th_edition/papers/rc),
  [Bash word splitting](https://www.gnu.org/software/bash/manual/html_node/Word-Splitting.html),
  [Nushell custom commands](https://www.nushell.sh/book/custom_commands.html).
- Bash scans the result of an expansion and splits it at every `$IFS` character unless quoted. Every newer shell
  removed that: rc made a variable a list of strings ("the principal difference between rc and traditional UNIX
  command interpreters"), and fish, Elvish ("no double-quoting every variable"), Murex and YSH followed.
- Nushell adds the second half: a bare word in an untyped slot "is kept exactly as typed, so 0001 or true is not turned
  into an int or bool" (`external_arg`), and a typed slot checks at parse time.
- **Use:** `--ticket 7` is read by the arg's declared type. For a string arg `0007` stays `"0007"`. For an int arg the
  only accepted spelling is a plain JSON number, and `0007` is an error with a hint. Never guess a type from a spelling.
  `$ticket` never splits, and there is no quoting rule to learn beyond one string form (YSH needs three, see
  [YSH tour](https://oils.pub/release/latest/doc/ysh-tour.html)).

### 7. Avoid: binding by name with no meaning, and no way to see the binding

- **Source:** [about_pipelines](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipelines?view=powershell-7.5),
  [advanced parameters](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_functions_advanced_parameters?view=powershell-7.5).
- `ValueFromPipelineByPropertyName`: "the object property must have the same name or alias as the parameter." The page
  says "You can't suggest or force the PowerShell to bind to a specific parameter." When binding fails, the error says
  only that the object "can't be bound to any parameters", and the docs send you to `Trace-Command -Name
  ParameterBinding` to learn why.
- My inference, not a doc claim: a parameter that takes input by property name binds any object that happens to have
  that name, whatever the name means. That is the compose test's `head` case (a commit and a branch share a name).
- PowerShell lets the receiver add aliases (`[Alias("CN","MachineName")]`) so more names match. That makes a bind
  succeed in more places, and silence is the risk.
- **Use:** the compose test's S5 already refuses this (a map on the route, plus a `format` meaning). Add what PowerShell
  lacks: the way to see the binding with no second tool. See proposal P3 (`explain`). Keep the map on the route, since
  only the line's author sees both ends. Receiver aliases stay out for now (open question Q2).

### 8. Avoid: a line whose meaning depends on what exists in the session

- **Source:** [xonsh tutorial, Python-mode vs Subprocess-mode](https://xon.sh/tutorial.html).
- xonsh must decide whether `ls -l` is Python or a command. Its rule: if every name in the line is missing from the
  current variables, try a command. So `ls -l` runs a command until you set `ls = 44`, and then it subtracts. The docs
  admit "it is not always clear from the syntax alone what mode is desired."
- Murex shows the safer version: `|` and `->` mean the same in scripts, and `->` only changes what the interactive
  completion offers. A hint to the editor, never a change of meaning
  ([tour](https://murex.rocks/tour.html)).
- **Use:** a word in program position is looked up in the program registry and nowhere else. It never falls back to
  text, args or step names. A program that cannot be found is an error naming the nearest names. Reserve the language's
  own words (`as`, `max`, `done`, `stopped`, and the case and gate words) so no program can be registered under them.

### 9. Steal: make the hidden part visible without a second tool

- **Source:** [YSH tour](https://oils.pub/release/latest/doc/ysh-tour.html) (the `=` operator prints a typed value),
  [fish design](https://fishshell.com/docs/current/design.html) ("easy to discover"), PowerShell
  [`Get-Member` and `Trace-Command`](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipelines?view=powershell-7.5),
  [Nushell `describe`](https://www.nushell.sh/book/pipelines.html).
- Every typed shell has a "what is this value" command, because types are invisible by design. PowerShell makes it two
  commands, and the second (`Trace-Command`) is what the docs lean on for binding errors.
- **Use:** two read-only commands (placeholders): `describe <program>` prints the declaration (args, inputs, answer
  cases, formats, descriptions); `explain <line>` prints the flow data, and for each route which field binds to which,
  with the format words that agreed. They share one printer with the error messages.

### 10. Avoid: more than one kind of thing, for each thing

- **Source:** [fish design](https://fishshell.com/docs/current/design.html) (law of orthogonality),
  [YSH proc and func](https://oils.pub/release/latest/doc/proc-func.html), [YSH tour](https://oils.pub/release/latest/doc/ysh-tour.html).
- fish removed here-documents, process substitution and the alias/function split, because "related features make the
  language larger, which makes it harder to learn." YSH keeps three interleaved languages (words, commands,
  expressions), procs with four kinds of argument, and funcs. Its own tour says to read it "in multiple sittings".
- **Use:** the settled design is already on fish's side: no `if`, `while`, `for`; a script is a flow with a name, so
  there is no alias, function and script trio. Keep it that way. A new construct needs a task that cannot be written
  without it, found by the trial in `flow-usability.md`.

### 11. Steal: completion is a pure function of the declarations and the text

- **Source:** [Elvish edit reference](https://elv.sh/ref/edit.html) (`arg-completer` gets all existing arguments),
  [fish completions](https://fishshell.com/docs/current/completions.html) (a condition per completion),
  [Murex tour](https://murex.rocks/tour.html) (`->` offers the methods for the previous output's type),
  [Nushell externs](https://www.nushell.sh/book/externs.html) (a completer per argument).
- Every shell computes completions from what is already on the line plus some declared data. Murex's is the closest
  to ours: the type of what came before decides what is offered next.
- **Use:** `complete(declarations, text, cursor)` returns candidates. It is a function, so it is tested with a table of
  cases, with no terminal. It needs one thing from the parser: after a syntax error, the set of tokens it expected at
  that point. The same set builds the "expected X, found Y" message, so errors and completion cannot disagree.

### 12. Open: do names live across lines?

- **Source:** [YSH tour](https://oils.pub/release/latest/doc/ysh-tour.html) (environment and variables persist in a
  session), HotOS paper section 2.2 (B2, the shell depends on state outside the program).
- A shell is a session: `x=1` on one line is visible on the next. fabsh has `as b`, a name for one process in one run.
  If `b` stays visible on the next line, then the line `ci.check as c { red -> b.fix }` means different things
  depending on history. That is the xonsh problem again.
- **Use (leaning, 55%):** a line is one run, and names live in that run. Reach an earlier run by an explicit run id.
  This is a design call for the owner, since a session's feel is at stake. Not settled by any shell, since each one
  keeps state.

## A source area at a time

What each area gave beyond the lessons. The surface syntax of these shells is already in `flow-line-prior-art.md`
section 1; this file adds the design reasons.

- **Oils and YSH** ([error handling](https://oils.pub/release/latest/doc/error-handling.html),
  [tour](https://oils.pub/release/latest/doc/ysh-tour.html), [idioms](https://oils.pub/release/latest/doc/idioms.html),
  [why a new shell](https://www.oilshell.org/blog/2021/01/why-a-new-shell.html)). The error doc is the cleanest list of
  what is wrong: four fundamental problems (when `$?` is set, what it means, what `if` means, the quirk that disables
  errexit inside `if myfunc`) and nine pitfalls. YSH's fixes: `try` takes a block and sets `_error`; `boolstatus` aborts
  unless the status is 0 or 1; every pipeline stage and process substitution keeps its status. The cost is machinery: a
  builtin, special variables and several option groups. That is the price of three outcomes on one integer. Typed values
  stay inside YSH, and on the wire it uses JSON-style text. Oils calls fish "a good interactive shell, but a poor
  language for automation". fabsh needs both in one grammar (settled), so interactive features may only add help.
- **Elvish** ([language](https://elv.sh/ref/language.html), [unique semantics](https://elv.sh/learn/unique-semantics.html),
  [Effective Elvish](https://elv.sh/learn/effective-elvish.html)). Two channels, bytes and values; return values are
  "just outputs". A pipeline runs every stage, then raises one exception or a composite holding all of them. The docs
  warn that `?()` "will prevent any kind of exceptions from throwing" and that swallowing exit code 2 "defeats Elvish's
  philosophy of erring on the side of caution". A route `{ error -> X }` must catch only that case.
- **Murex** ([tour](https://murex.rocks/tour.html), [try](https://murex.rocks/commands/try.html)). "Unlike other typed
  shells, Murex can still work natively with existing CLI tools." Types are inferred (content type, file extension, how
  the data was built) and overridden with `cast` or `:json:`. Inference is a guess, which is why it has an override;
  fabsh needs no guess, since programs publish. Murex has a "Rosetta Stone" page against Bash, Nushell has "Coming
  from Bash", fish has "for Bash users", YSH has idioms. Every modern shell ships a from-bash page (P7).
- **Nushell** ([pipelines](https://www.nushell.sh/book/pipelines.html), [custom commands](https://www.nushell.sh/book/custom_commands.html)).
  Input and output types are optional and default to `any`; where present they catch two more kinds of error at parse
  time. Types are rarely written in a line; they sit in signatures. Externals arrive as bytes, and the book's advice is
  to convert by hand (`into string`): the interior-first cost from lesson 1. A failing stage fails the pipeline, and the
  book ties that to an experimental `pipefail` option that can be turned off.
- **PowerShell** ([approved verbs](https://learn.microsoft.com/en-us/powershell/scripting/developer/cmdlet/approved-verbs-for-windows-powershell-commands?view=powershell-7.5)).
  The learnability trick is a closed verb list (`Get`, `Set`, `New`) with an alias prefix for each, so users can guess
  names. fabsh's version is the small closed set of reserved answers and gate words. Its error handling is the weakest
  fit for us (lesson 3).
- **fish** ([design](https://fishshell.com/docs/current/design.html), [for bash users](https://fishshell.com/docs/current/fish_for_bash_users.html)).
  Five laws: orthogonality, responsiveness, no configuration ("configurability is the root of all evil"), user focus,
  discoverability. "fish does not perform word splitting." Variables are lists; a list expands to one argument per
  element.
- **rc and es** ([rc](http://doc.cat-v.org/plan_9/4th_edition/papers/rc), [es](https://wryun.github.io/es-shell/paper.html)).
  rc: variables are lists, and a pipeline's `$status` keeps every stage joined with `|`. es: "rich" return values
  replace the exit number, and exceptions are catchable values. es is the cheapest path from an integer to a tagged
  answer: let a command return any value. That is our answer case.
- **xonsh** ([tutorial](https://xon.sh/tutorial.html)). A shell that is also Python. Costs: the mode guess (lesson 8)
  and separate capture operators (`$()`, `!()`, `$[]`, `![]`). A warning about two languages in one line.
- **How POSIX shells fail** ([BashFAQ 105](https://mywiki.wooledge.org/BashFAQ/105), [Bash `set`](https://www.gnu.org/software/bash/manual/html_node/The-Set-Builtin.html),
  [POSIX](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html), [HotOS paper](https://mgree.github.io/papers/hotos2021_shell.pdf)).
  Exit codes: 127 not found, 126 not executable, the rest left to each program, so the shell cannot tell an error from
  "the answer was no". `set -e` depends on where a command sits. An unset variable is the empty string unless `set -u`.
  The HotOS paper separates the shell's essential faults (too arbitrary, too dynamic, too obscure) from the rest.
  fabsh removes "too arbitrary" by requiring a declaration per program, and "too dynamic" by lesson 4.

## Proposals for our language

Every spelling is a placeholder. Estimates are lines of code and tests, and agent hours (one agent, one sitting).

### P1. A table of habit errors (lesson 5)

About 1 file, 120 lines plus 100 lines of tests, 3 agent hours.

```
fabsh/habit-and-and   error   line 1, column 18
  `&&` is a shell word. A fabsh step does not pass or fail. It answers with a case, and a route follows the case.
  hint (shape only, not applied):  build --ticket 7 as b { pushed -> ci.check }
```

- Triggers to start with: `&&`, `||`, `$?`, `if`, `for`, `while`, `>`, `2>&1`, backticks, `$(...)`, `export`.
- Each carries the hint-safety words from `flow-usability.md` (P5 there). The text uses only sheet words.
- Check the table with the agent matrix in `flow-usability.md` (decision 7 in `flow-language-index.md`): count how often
  a fresh agent writes a habit token from one prompt. If it is near zero, the table is cheap insurance. If not, the
  prompt needs a from-bash page (P7).
- Does not freeze any spelling. If the separator becomes `;` (C3 in `flow-language-index.md`), only the table changes.

### P2. Completion as a function (lessons 2 and 11)

About 2 files, 350 lines plus 200 lines of tests, 9 agent hours. The risk is the parser's recovery, not the table.

`complete(declarations, text, cursor)` returns `{ from, to, items: [{ text, kind, detail }] }`, with `detail` the one-line
description from the declaration. What a cursor offers, on the settled example line:

| Cursor after | Offers | From |
| --- | --- | --- |
| start of a step | program names, closest first | registry |
| `build --` | the arg names of `build` | `build`'s `args` |
| `build --ticket ` | nothing free; a hint of the type and `format` | declared arg type |
| `... as b {` | the answer cases of the step to the left | its declared answer cases |
| `changes ` | `->`, `max` | grammar |
| `-> ` | `name.input` for every step in this line | inputs of those programs |
| `-> b.fix {` | the fields of the answer on the left and of the input on the right, with a `format` match first | both declarations |

Awkward cases to test: a program installed in the middle of a session (the table changes with no restart; a saved line
is re-checked, see compose finding 7); two programs with the same case name (`ci` and `review` both have `changes`; the
offered case must name its step); a half-typed line with two syntax errors (offer from the first); a program called `max`
(refused at registration, lesson 8); a line that is already valid (offer the next legal token, not nothing).

### P3. `describe` and `explain` (lesson 9)

About 2 files, 150 lines plus 80 lines of tests, 4 agent hours.

- `describe build` prints args, inputs, answer cases, formats and descriptions from the declaration.
- `explain <line>` prints the flow data, and for each route one row: `changes (review.check) -> fix (build)`, then each
  field as `commit -> head   format git.commit = git.commit: agreed`.
- Output shares code with `@kalfa/diagnostics` hints, so an error and `explain` never disagree.

### P4. Static program names and reserved words (lessons 4 and 8)

About 40 lines in the checker plus 40 of tests, 1 agent hour.

- A step's program, a route's target and a case name are literals, never `$arg`. Checked in tier 1
  (`flow-patterns.md`), with a code (placeholder `fabsh/dynamic-name`).
- A reserved list of language words. Registering a program under a reserved word is refused.

### P5. Args read by declared type (lesson 6)

About 60 lines plus 60 of tests, 2 agent hours. Rule: the spelling after `--name` is read by the arg's declared JSON type.
`7` for an int. `0007` for a string stays `"0007"`; for an int it is refused with a hint. `true` for a string stays a
string. A list or a record is written in the one data form the sheet already has, never by splitting a string.

### P6. Two failure invariants as checks (lesson 3)

About 80 lines of tests plus the checker rule that already exists, 2 agent hours.

- **No answer without a route**, checked before start: every declared answer case of every step is routed, or the flow
  says `done`, or the line marks it taken (`flow-gates.md`).
- **No failure lost**, a property test on the runner: for any run where a step goes `down`, `timeout` or `error`, that
  fact reaches a route or the flow's own parent. Two failing branches under `&` must both be reported (Elvish's
  composite exception).
- No `set -e` style mode, no strict flag.

### P7. A from-bash page (lesson 5, shell areas)

About 1 file, 60 lines, 4 agent hours with a trial. A second page, kept apart from the 29-line sheet so the sheet's
result is not disturbed. Eight rows: `&&`, `||`, `;`, `$?`, `if`, `for`, `>`, `$(...)`, each with the fabsh way. Test
it as a placebo comparison in the first-contact trial (`flow-usability.md`, P1): same tasks, with and without the page.
Every shell above ships one, so it is expected to help bash people. We do not know if it helps agents.

### P8. A mode-free grammar test (lesson 8)

About 50 lines of tests, 1 agent hour. The same line, with the same declarations, must compile to the same flow data
whatever args, names and files exist in the session. A property test over generated sessions.

## Where this agrees and conflicts with earlier files

- **Agrees with `flow-types.md` and the compose test:** published JSON is the contract (lesson 1), the field map sits on
  the route and meaning comes from `format` (lesson 7).
- **Agrees with `flow-line-prior-art.md`:** answers are named cases, not numbers; `?()` style swallowing is refused;
  report every failing branch. It leaves open the question there about ByPropertyName for args; this file says no by
  default, and shows it if allowed.
- **Agrees with `flow-usability.md`:** errors stand alone and carry hint safety (P1, P3); words over symbols.
  **Extends** it: the habit table and the from-bash page are new tools for the same trial, not new spellings.
- **Agrees with `flow-patterns.md`:** check before start. Lesson 4 gives tier 2 its soundness (the flow data is static
  while it runs). It does not touch the budget numbers.
- **Agrees with `flow-delivery.md`:** reserved answers `down`, `timeout`, `error`, `gap` keep failures out of domain
  cases (lesson 3).
- **Agrees with the index's leaning on C1:** the declaration lists its answers, no default (lessons 2 and 3).
- **Conflicts, mildly, with `flow-language-index.md` decision 7** (freeze nothing before the trial): the habit table and
  the completion table name spellings. They only read the grammar once it exists, and a spelling change edits one table.
  I do not think this blocks decision 7.
- **Conflicts with the short compose sheet's size goal if P7 is folded into it.** Keep P7 a second page.

## Open questions

- **Q1 (lesson 12).** Do step names live across lines in the shell? Lean no, 55%. Needs the owner.
- **Q2 (lesson 7).** Should a program declare aliases for its own fields so more routes match with no map? Lean no, 70%:
  it brings the guessing back. A map on the route stays the only way.
- **Q3.** Does `describe` print the declaration of a script (a program made from a flow)? Probably yes; untested.
- **Q4.** Does the habit table help agents or only people? The trial decides.

## What this cannot tell us

- None of these shells has our shape: long-lived steps, answers as cases, routes between them. Their lessons are about
  the language around that, not the core.
- No study I read measures learnability of a shell with a timer. The usability evidence is in `flow-usability.md`. The
  cost numbers above are my estimates, not measurements, and completion has the widest range (6 to 16 hours).
- Nothing here shows that a habit table cuts bash habits in agents. P1 and P7 are bets with a test attached.
- I did not run any of these shells. Every claim about behavior is from their documentation, not from my use.

## Sources I could not read, or read only partly

- **Read only through search results:** the Oils wiki page "Structured Data Over Pipes". I used a search summary only to
  find the exterior-first post, then fetched and read that post itself.
- **Failed to load (404):** the Oils quick guide to error handling and the Oils strictness doc, Murex `user-guide/types`
  and `user-guide/scripts`, Elvish `learn/unix-userland`, Nushell `working_with_errors` and `type_system`. So Nushell
  `try`/`catch` and Murex type annotations are known only from other pages (the pipelines page and the tour).
- **Fetched but only scanned for keywords, not read whole:** the POSIX shell command language chapter (exit status and
  pipeline lines), BashPitfalls (list only), the YSH tour (headings, proc, JSON, interleaved languages), the Murex tour,
  the fish language page, the xonsh tutorial (mode section and capture operators), the Nushell pages on custom
  completions and how code gets run (the parse-then-run claim comes from Thinking in Nu), the PowerShell preference
  variables page (error action part), the es and rc papers (return values, exceptions, lists, status), the Oils
  "why a new shell" post, and the HotOS paper (read sections 1 to 3.1 only). The ShellCheck wiki page SC2086 was
  fetched and not read; I cite nothing from it.
- **Not read:** the shell panel report that followed the HotOS talk (downloaded only), the Smoosh paper (found by search
  only), the PaSh and POSH papers (known only through the HotOS paper), and the Murex "Rosetta Stone" page (known only
  from the home page's description of it).
- **Raw text, not a summary:** every page above came through `curl` and tag stripping, so no summarizing fetch tool stood
  between me and the text. The two web searches returned summaries; I used them only to find URLs.
