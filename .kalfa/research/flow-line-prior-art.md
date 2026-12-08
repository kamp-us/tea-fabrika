---
summary: What shells, regex, sed, awk, jq, goal-directed languages, process calculi, state machines as data, typed composition and node editors teach fabsh's one-line flow syntax, with primary sources.
---

# Prior art for fabsh's flow line

Question: fabsh is a shell where people and agents work together. It needs a way to write a **flow** on one line. What
does prior art teach, at depth, from primary sources?

**The answer in short.** Nobody we found routes on named results from a typed line the way the sketch does, so the line
itself is new ground. But almost every part of it has been tried somewhere, and the same few mistakes show up again and
again: an answer with no route, a name that is really a number, a loop with no bound people can read, a value read twice
that fires twice, and a child whose life nobody owns. The ranked lessons are at the end
([Top 7 lessons](#top-7-lessons-ranked-by-how-much-they-would-change-the-design)).

## What we are checking against

The design is in progress, not settled. Decided so far: an agent hands fabrika a flow as data
([0029](../decisions/0029-agents-hand-over-flows.md)); one flow process joins its steps, starts them as children, hears
their outputs and sends values on, and loops live only in a flow's states
([0121](../decisions/0121-flow-replaces-the-runtime-pipe.md)); a program has typed **args**, fixed for a process's life,
and typed **inputs**, messages that come later ([Program glossary](../../kalfa/program/GLOSSARY.md)).

The sketch under test (the person's handle is written `@owner` here, since this repo is public):

```
build --ticket 7 | review.check --by @scout { changes -> build.fix } | ci.check { red -> build.fix } | @owner.ask? | land.merge
```

It compiles to flow data, roughly:

```js
{ start: "build", limit: { moves: 20 },
  states: { build:  { run: "build", args: { ticket: 7 }, on: { pushed: "review.check" } },
            review: { ..., on: { approved: "ci.check", changes: "build.fix" } }, ... } }
```

A live view draws it as a node graph with a token moving along the wires.

**Method.** Five helper agents each read one slice from primary sources (specs, man pages, papers, makers' docs, source
code) and ran examples where they could: BWK awk 20200816, GNU sed, BSD sed and jq 1.6 on a Mac. Each claim below
carries its source. Where a source could not be fetched, the item says so and names what the claim rests on; the full
list is in [What this survey cannot tell us](#what-this-survey-cannot-tell-us). Tags: **steal** (take it), **avoid**
(a known trap), **open question** (we must decide).

---

## 1. Shells

### 1.1 POSIX `&&`, `||` and exit status

A command answers with one integer, and every list operator reads it as two values: zero or not. 127 means not found,
126 not executable, and over 128 killed by a signal
([POSIX 2.8.2](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html#tag_19_08_02)). A pipeline's
status is its last command's, unless `pipefail` is set, now in POSIX 2024 (2.9.2). An AND-OR list's status is "the exit
status of the last pipeline in the AND-OR list that is executed" (2.9.3.2). `set -e` is ignored after `while`, `until`,
`if`, `elif`, after `!`, and in any AND-OR member but the last (same page, the `set` builtin).

```sh
make && ./test || echo failed     # echo runs if make fails OR if test fails
```

- **avoid: two answers.** `a && b || c` is not if-then-else: `c` also runs when `b` fails. Any program with three
  outcomes ends in a `case` on an integer. Named answers fix this. Never map answers to numbers.
- **avoid: rules that depend on where you are.** `set -e` acts in some places and not others. fabsh needs one rule for
  an answer with no route, the same everywhere.
- **avoid: the whole thing's answer is the last stage's.** That is the bug `pipefail` patches. A flow is a program too,
  and its parent hears its output (0121), so the flow's own answer when it stops must be defined: the answer that
  reached an end, or "limit hit".
- **open question: what `|` means.** In POSIX, `a | b` runs both at once over a byte stream. In the sketch, `|` means
  "on the default answer, go to the next state", which is closer to `&&`. Shell users will read it as concurrent.
  GStreamer uses `!` and FFmpeg uses `,` (section 10).

### 1.2 Bash's non-linear graphs: coproc, named pipes, tee, process substitution

`coproc NAME cmd` runs a command in the background with its output on `NAME[0]` and its input on `NAME[1]`
([bash manual](https://www.gnu.org/software/bash/manual/html_node/Coprocesses.html)). `<(list)` and `>(list)` name a
process's output or input as a file
([process substitution](https://www.gnu.org/software/bash/manual/html_node/Process-Substitution.html)). `tee` copies
input to files and stdout ([tee(1)](https://man7.org/linux/man-pages/man1/tee.1.html)), and `PIPESTATUS` keeps every
stage's status ([bash(1)](https://man7.org/linux/man-pages/man1/bash.1.html)).

```sh
diff <(sort a) <(sort b)                    # two producers into one consumer
mkfifo back; review < back | build > back   # a cycle, wired by hand through a named pipe
```

- **avoid:** these graphs exist only as file descriptors and file names. No tool can draw them and nothing checks them
  before they run. "Flow is data" is the right answer to this.

### 1.3 rc and es

rc, the Plan 9 shell, lets a pipe carry any descriptor: `cmd1 |[5=19] cmd2` joins cmd1's fd 5 to cmd2's fd 19, and
`cmp <{old} <{new}` passes pipes as file names. `$status` is a string; for a pipeline it is every stage's status joined
with `|`, and it is true only if it holds nothing but 0s and `|`s ([Duff, "Rc"](https://9p.io/sys/doc/rc.html)).

es replaces exit status with "rich" return values: a function can return any object, read with `<={cmd}`. It has
exceptions (`throw`, `catch`), including `retry`, which a handler throws to rerun the body. Pipes and redirections are
rewritten into calls of hook functions such as `%pipe`, which a user may redefine
([Haahr and Rakitzis, USENIX 1993](https://wryun.github.io/es-shell/paper.html)).

```es
fn hello-world { return 'hello, world' }
echo <={hello-world}
catch @ e msg { if {~ $e error} { echo $msg } { throw $e $msg } } { cd $dir; $cmd }
```

- **steal (rc):** `|[5=19]` is the numeric ancestor of `answer -> node.input`: both ends of the edge are named on the
  edge. Names instead of numbers is the improvement.
- **steal (rc):** status is a list of every stage, not just the last. Keep each step's last answer in the flow's value;
  the live graph needs it anyway.
- **steal (es):** the surface syntax compiles to calls of one replaceable function (`%pipe`). That is "one generic flow
  program runs the data". Keep the line a thin layer over flow data.
- **open question (es):** es writes the fix round as a handler that reruns the body (`retry`), bounded inside one
  construct. fabsh writes it as a route that makes a cycle. The route is better for the graph, since the back edge is
  visible, but fabsh bounds it only through the global `moves`. See section 2.3 for a per-route bound.

### 1.4 fish, nushell, Elvish, PowerShell, Oils/YSH

**fish.** `$status` and `$pipestatus`; `and`/`&&` and `or`/`||` are lazy. Its own docs warn that a chained combiner
"will execute `return 1` also if the `test` succeeded", and steer complex logic to `if`
([fish language](https://fishshell.com/docs/current/language.html)). **avoid:** boolean chains as routing, even in the
friendliest shell.

**nushell.** Pipelines carry typed values, and a command declares input and output types that the parser checks:
`def inc []: int -> int { $in + 1 }`, then `"Hi" | inc` fails with `nu::parser::input_type_mismatch` before it runs.
Flags are named and typed; piped input arrives as `$in`; `match` destructures records with guards
([custom commands](https://www.nushell.sh/book/custom_commands.html),
[match](https://www.nushell.sh/commands/docs/match.html)).

```nu
def greet [name: string, --age: int]: nothing -> record { { name: $name, age: $age } }
```

- **steal:** check routes against signatures when the line is read. `changes`'s payload must fit `build.fix`'s input
  type, and `--ticket 7` must fit `build`'s arg type, reported like `input_type_mismatch`.

**Elvish.** Output has a byte channel and a value channel. "Elvish has no concept of exit status. Instead, it has
exceptions." `?(...)` turns an exception into a value. If several pipeline stages throw, Elvish throws "a 'composite
exception'" with all of them ([unique semantics](https://elv.sh/learn/unique-semantics.html),
[language reference](https://elv.sh/ref/language.html)).

```elvish
if ?(diff a.txt b.txt) { echo same }
```

- **steal:** a program's struct and its log are two channels. **steal:** if steps ever run in parallel, report every
  failure, not the last. **avoid:** `?()` swallows every exception, which Elvish's own docs warn about. A route like
  `{ error -> X }` must catch only that named answer, not a crash.

**PowerShell.** Objects flow one at a time. A parameter takes pipeline input **ByValue** (the type fits) or
**ByPropertyName** ("only when the input object has a property of the same name as the parameter"). The docs admit
"You can't suggest or force the PowerShell to bind to a specific parameter", and debugging binding needs
`Trace-Command -Name ParameterBinding`
([about_pipelines](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipelines)).
Only the Success stream of seven feeds the pipe
([about_output_streams](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_output_streams)).
`-ErrorAction Inquire` asks a person before going on, and `-PipelineVariable` lets a later stage feed a value back to an
earlier one
([about_commonparameters](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_commonparameters)).

- **avoid:** binding by guessing from type or property name. Naming the input on every route is right; keep it
  required.
- **open question:** ByPropertyName for args (`ci.check` takes `pr` from build's field `pr` unasked) is handy and brings
  the guessing back. If allowed at all, it must show in the compiled data and in the graph.
- **steal:** `-ErrorAction Inquire` shows "send this failure to a person" as a policy on one step. That is one honest
  reading of `@owner.ask?`, but see section 4.1 on `?`.

**Oils/YSH.** `try { ... }` sets `_error.code`; three-way results need `case (_error.code) { (0) ... (1) ... (else) ... }`;
`strict_errexit`, `command_sub_errexit` and others close `set -e`'s holes
([error handling](https://oils.pub/release/latest/doc/error-handling.html)). Procs are process-shaped (status and
streams); funcs return values ([proc and func](https://oils.pub/release/latest/doc/proc-func.html)). J8 notation adds
byte strings to JSON ([J8](https://oils.pub/release/latest/doc/j8-notation.html)).

```ysh
try { grep 'class' *.py }
case (_error.code) { (0) { echo found } (1) { echo 'not found' } (else) { exit $[_error.code] } }
```

- **avoid:** YSH shows how much machinery it takes to bolt three outcomes onto an integer. **steal:** the proc and func
  split matches our log and struct split. **steal:** J8-style strings for struct fields that hold raw tool output, so a
  flow value logs and replays byte for byte.

---

## 2. Regex

### 2.1 Named capture groups versus numbered

Groups are numbered by their opening parenthesis. PCRE2 gives the reason for names: "it can be very hard to keep track
of the numbers in complicated patterns. Furthermore, if an expression is modified, the numbers may change." Python had
names first, PCRE1 copied the syntax at 4.0, Perl added them at 5.10. Names are only aliases: "Named capture groups are
allocated numbers as well as names" ([pcre2pattern](https://www.pcre.org/current/doc/html/pcre2pattern.html)). .NET
numbers named groups after unnamed ones, so one pattern gets different numbers in .NET and in Perl
([.NET grouping](https://learn.microsoft.com/en-us/dotnet/standard/base-types/grouping-constructs-in-regular-expressions)).
Duplicate names split three ways: PCRE2 rejects them at compile time, .NET keeps the last capture, Perl lets one slot
carry two names.

```
(?P<year>\d{4})-(?P<mon>\d{2})     # m.group('year') == m.group(1)
```

- **steal: names as the only identity.** If the compiled flow keys anything by position ("the second stage"), names
  become aliases over numbers, and editing the line moves things. Key states, answers and inputs by name. Section 9.7
  shows n8n shipping exactly this bug.
- **open question: the same program twice.** The sketch keys states by program (`build`), and routes target
  `program.input` (`build.fix`). Once one program runs in two states, those differ. PCRE2's answer (reject at compile
  time, ask for a rename) is the safe default. See section 10.3.
- **steal: newest wins has precedent.** A repeated group keeps the last iteration's value; .NET also keeps every value
  in `Captures`. A current value plus an optional history is our output plus the journal.

### 2.2 Backtracking versus the Thompson NFA, and backreferences

A backtracker tries one choice at a time and backs up; it can take exponential time. Thompson's method runs every state
at once in lockstep, linear in the input. Perl needs "over sixty seconds to match a 29-character string" for
`a?{n}a{n}`. "Regular expressions with backreferences are not regular expressions", and matching them is NP-complete
([Cox, regexp1](https://swtch.com/~rsc/regexp/regexp1.html)). The Pike VM compiles a regex to four instructions (`char`,
`match`, `jmp`, `split`) and may merge two threads at one state because their saved captures "do not influence future
execution" ([Cox, regexp2](https://swtch.com/~rsc/regexp/regexp2.html)).

```
a+b+  compiles to:   0 char a   1 split 0, 2   2 char b   3 split 2, 4   4 match
```

- **steal: a line compiles to a small program you can print.** Keep the node kinds few (run a step, route on an answer,
  fan out like `split`, stop like `match`) and make "show me the compiled flow" a command. The live graph is that
  listing drawn.
- **steal: route only on the current answer.** A backreference makes the next move depend on an earlier capture, and
  that one feature costs linear time. By analogy, a route guard reads only the step's own answer. Memory such as "the
  same reviewer as last round" goes in flow data a program reads, never in a guard that reads history.
- **open question: two tokens at one state.** The Pike VM merges threads only when their data cannot change what
  happens next. If fabsh ever has two tokens at one state, it must say: merge, queue, or newest wins.

### 2.3 Atomic groups, possessive quantifiers, bounded repeats, limits

`(?>...)` locks what it matched so later failure cannot backtrack into it; `\d++` is short for `(?>\d+)`. PCRE2 counts
in `{n,m}` must be under 65536, and a match counter bounds the whole run; `(*LIMIT_MATCH=d)` in a pattern can lower the
host's limit: "the pattern writer can lower the limits set by the programmer, but not raise them"
([pcre2pattern](https://www.pcre.org/current/doc/html/pcre2pattern.html)). RE2 has no backtracking, so it rejects
atomic groups, rejects repeat counts over 1000 at compile time, and caps memory per regex
([RE2 syntax](https://github.com/google/re2/wiki/Syntax), [Cox, regexp3](https://swtch.com/~rsc/regexp/regexp3.html)).

```
(?:review){1,3}            # a bound a person reads
(*LIMIT_MATCH=5000)\w+     # a pattern lowers the host's step budget
```

- **steal: two bounds.** A per-loop count a person reads ("at most 3 fix rounds") plus a global step budget as a
  backstop (`moves: 20`). People think in rounds, not moves. One reading: `{ changes -> build.fix max 3 }`.
- **steal: a line may lower the ceiling, never raise it.** The host or the flow program sets the ceiling. A pasted line
  cannot switch off the safety net.
- **steal: check bounds when compiling.** Reject a missing, zero, negative or over-ceiling bound before anything runs.
  Section 4 shows jq getting 0 and negative wrong across three releases.
- **steal: atomic means committed.** `land.merge` is atomic: no later failure may route back into it. Mark steps that
  cannot be undone, and reject a cycle through them.

---

## 3. sed and awk

### 3.1 sed: labels, `b`, `t`, `T`, hold space

sed reads a line into the pattern space, runs the script, prints, and repeats. `:label` marks a target, `b label` jumps
always, and `t label` jumps "if any substitutions have been made since the most recent reading of an input line or
execution of a t". GNU adds `T`, which jumps if none were. The hold space is one extra buffer (`h H g G x`)
([POSIX sed](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/sed.html),
[GNU sed 6.4](https://www.gnu.org/software/sed/manual/sed.html)). In POSIX, `b`, `t` and `:` cannot be followed by `;`,
so a portable one-line loop needs several `-e`; labels over 8 bytes are unspecified, and the rationale admits old seds
treated `x` and `x ` as different labels. It asks implementors to warn about unused labels and jumps to missing ones.

```sh
echo 1234567 | sed -E -e :a -e 's/([0-9])([0-9]{3})($|,)/\1,\2\3/' -e ta    # 1,234,567
# The sticky flag, run with GNU sed:
printf 'x1\nz2\n' | gsed -e 's/x/X/' -e 's/q/Q/' -e 't hit' -e 's/$/ miss/' -e b -e ':hit' -e 's/$/ hit/'
# X1 hit   <- s/q/Q/ failed, but t jumped because s/x/X/ succeeded two commands earlier
```

- **steal:** `t label` is the closest ancestor of `{ changes -> build.fix }`: a jump to a named place, taken on a result.
  sed's result is one anonymous bit; ours is a named answer.
- **avoid: sticky flags.** `t` asks "did anything succeed since the last reset", not "did this step succeed". A route
  must fire on its own step's answer, never on a run-wide flag.
- **avoid: a one-line form bolted on later.** The label grammar breaks POSIX sed's one-line form. Make the line fabsh's
  main grammar, with a tokenizer where `changes` and `changes ` cannot be two names.
- **steal: what POSIX only recommends, as hard errors.** Every route target exists, every named input exists on its
  program, every answer is routed or falls through on purpose, every state is reachable.
- **avoid: one unnamed scratch buffer.** Scripts built on the hold space are famously hard to read. Prefer named flow
  data.

### 3.2 awk: pattern -> action

"An awk program is composed of pairs of the form: pattern { action }." Every matching rule fires, in order; `next`
stops the rest; BEGIN and END run once; a range `/a/,/b/` keeps hidden on-off state; `getline` pulls input from inside
an action. `-v x=1` is set before BEGIN, while an operand `x=1` between files is set mid-stream
([POSIX awk](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/awk.html)).

```sh
printf 'err 1\nok 2\n' | awk '/err/ {print "seen"} /err/ {print "again"; next} {print "default:", $0}'
# seen / again / default: ok 2    <- both /err/ rules fired
awk 'BEGIN{print n} {print n}' n=7 f    # "" then 7: an operand arrives after BEGIN
```

- **open question: routes or rules.** awk has no edges, only a flat list of guard -> action rules. A flow could be
  written that way: `on review.changes -> build.fix; on ci.red -> build.fix`. The pipe-and-braces form draws better and
  keeps each route by its step; the rule list answers "who handles `red`?" faster. Both compile to the same `on:` maps,
  so fabsh could print either.
- **avoid: fan-out by accident.** Two overlapping guards both fire. An answer must be one tag from a closed set, and two
  routes for one answer is a compile error unless fan-out has its own syntax.
- **avoid: hidden state.** The range pattern is a flip-flop nobody sees. Any "between X and Y" behavior must be a state
  on the graph.
- **steal: args versus inputs.** `-v` versus operand assignment is our split, and awk lets one variable be set both ways
  and then overwritten. Design that out: a route's `x.y` must name a declared input, never an arg.
- **avoid: reading input from inside a step.** `getline` moves data the graph cannot show. Every message a program gets
  should come through a drawn route.

---

## 4. jq

jq is a generator language: an expression gives zero, one or many outputs, and `empty` "backtracks to the preceding
generator expression" ([jq 1.8 manual](https://jqlang.org/manual/)). `a // b` gives `a`'s results that are not `false`
or `null`, else `b`'s. `try EXP catch EXP`; `EXP?` is `try EXP`, which drops the error. `label $out | ... break $out` is
a named exit, resolved lexically, and a `break` with no visible label is a syntax error. `while`, `until`, `repeat`,
`limit` and `first` are library code over recursion, `label`/`break` and `foreach`
([src/builtin.jq](https://github.com/jqlang/jq/blob/master/src/builtin.jq)). Paths are arrays of keys: `getpath`,
`setpath`, `paths`. `$__loc__` gives a file and line.

```sh
jq -nc '[limit(3; repeat(1))]'                               # [1,1,1]
jq -nc '[label $out | 1, 2, break $out, 3]'                  # [1,2]
jq -nc '{} | setpath(["build","args","ticket"]; 7)'          # {"build":{"args":{"ticket":7}}}
jq -nc 'false // "d"'                                        # "d": false counts as no answer
```

Two histories matter. `limit(0; 1,2)` gave `[1]` in 1.6; a negative bound meant **no bound** in 1.6 and 1.7.1, and only
1.8.0 raises an error (each tag's `src/builtin.jq`). And in 1.6, an error raised *after* a `try` was caught by it,
because the error backtracked through the `try`'s choice point
([jq issue 1859](https://github.com/jqlang/jq/issues/1859), reproduced on 1.6, regression test in `tests/jq.test`):

```sh
echo '{}' | jq '(try ["a","b"] catch null) as $s | if ($s|length<2) then $s[0] else ("normal error " | error) end'
# 1.6 prints null and exits 0: the later error was caught by the earlier try
```

- **avoid: the `?` in `@owner.ask?`.** See 4.1.
- **avoid: falsy fallbacks.** `//` treats `false`, `null` and "nothing" alike, and the manual spends a paragraph on how
  `(false, null, 1) // 42` differs from `(false, null, 1) | . // 42`. Answers are explicit tags, never "falsy means the
  other route".
- **avoid: failures that vanish.** `?` and bare `try` turn an error into nothing. An answer with no route is a compile
  error or a named failure, never silence.
- **steal: a route belongs to its own step, by the text.** Issue 1859 is error handling tied to where control passed,
  not where the handler was written. `ci.check { red -> build.fix }` must catch only `ci.check`'s `red`.
- **steal: check jump targets at compile time,** as jq does for `break $label`.
- **steal: loops as library code over a few primitives.** jq has no `while` keyword. That is "loops live only in
  states".
- **steal: spell out a bound's edge cases.** A bound that quietly becomes "no bound" is the worst result.
- **open question: how far a route may reach.** `build.fix` is already a two-key path. Should a route aim deeper
  (`changes -> build.fix.notes`) or pick part of the answer (`changes.comments -> build.fix`)? Step Functions shows where
  that leads (section 7.3). "None, programs reshape" is a valid answer.
- **steal: source spans.** Keep each state's and route's column span from the line in the compiled data, so an error
  and a hovered wire point back at the text.

### 4.1 The `?` clash

`?` already means something in every tradition a fabsh user comes from, and none of them is "a gate that waits for a
person":

| Where | `?` means |
|---|---|
| regex | optional (zero or one), or lazy after a quantifier |
| jq | try, and drop the error |
| TypeScript `a?.b`, Rust `e?` | optional chain; pass the error up |
| CSP `c?x`, occam `c ? x` | **receive** on channel c (section 6) |

In CSP terms `@owner.ask?` sits on the sending side, so a CSP reader reads it backwards. **avoid.** Drop it (`.ask`
already names the input and its type can say it wants a reply) or use a word. Keep `?` free for "optional step", which
is what most readers will expect it to mean.

---

## 5. Goal-directed and pattern languages

### 5.1 SNOBOL4: a goto on success and on failure

Every statement may end in a goto field: `:(L)` always, `:S(L)` on success, `:F(L)` on failure, both in either order.
With no goto, control falls through. Labels are checked only when jumped to, and a bad one stops the run with
"UNDEFINED OR ERRONEOUS GOTO"; gotos may be computed (`:S($TRIM(INPUT))`). A function answers by jumping to `RETURN` or
`FRETURN`. `&STLIMIT` caps statements run (default 50000), and a program can read `&STCOUNT` and route on it
([Griswold, Poage, Polonsky 1968](https://www.mirrorservice.org/sites/www.bitsavers.org/pdf/att/Bell_Labs/snobol4/Griswold_SNOBOL4_Programming_Language_1968.pdf),
pp. 10-11, 118, 127-128).

```
       COLOR = 'RED' | 'GREEN' | 'BLUE'
BRIGHT TEXT COLOR =            :S(BRIGHT)F(BLAND)
```

- **steal:** `{ changes -> build.fix }` is a SNOBOL goto field with more than two outcomes, and the shape has worked on
  one line since 1968.
- **avoid:** labels checked at run time and computed gotos. A target known only when the jump happens cannot be drawn
  before the run. Every route target is a static `node.input`, checked at compile time.
- **avoid:** SNOBOL falls through on *any* outcome with no goto. Our `|` must say which answer it carries.
- **steal:** `&STLIMIT` is `moves: 20`, and routing on `&STCOUNT` means running out should be a named answer you can
  route: `{ limit -> @owner.ask }`.

### 5.2 Icon: success, failure, generators, bounded expressions

An expression produces a result or fails, and failure makes earlier generators produce more values: "goal-directed
evaluation". `e1 | e2` is alternation, `every` drives a generator to the end, and `e \ n` limits it to n results. Most
places are **bounded expressions**: once one produces a result, "all suspended generators in it are discarded", so
nothing backtracks into it. Side effects are not undone: "an assignment expression such as `i := 10` does not perform
data backtracking" ([Griswold and Griswold, 3rd ed.](https://www2.cs.arizona.edu/icon/ftp/doc/lb1up.pdf), ch. 2 and 7).

```icon
if find(s1, s2) > 10 then write("good location")
every write(upto(&lcase, line) \ 3)
```

- **avoid: failure as backtracking.** Every flow step touches the world, so every step is a bounded expression: once it
  answers, the flow commits. A failure goes forward as a named answer. Icon ended up bounding almost everything; we
  start there.
- **open question:** goal-directed choice of who does a step ("ask reviewers in turn until one approves",
  `--by (@scout | @alt)`) is attractive but is a new construct with its own bound, and it clashes with `|`.

### 5.3 Prolog: backtracking and cut

A failed goal retries the most recent choice point. Cut "discard[s] all choice points created since entering the
predicate", and `(C -> T ; E)` "commits to the choices made at its left-hand side"
([SWI-Prolog control](https://www.swi-prolog.org/pldoc/man?section=control)).

```prolog
land(PR) :- ( approved(PR) -> merge(PR) ; request_fix(PR) ).
```

- **avoid:** search by backtracking over steps with side effects. You cannot backtrack a merged pull request.
- **steal:** every `{ tag -> ... }` commits, like `->`: the flow takes one route and drops the rest.

---

## 6. Process calculi and concurrency

### 6.1 CSP

In the 1978 paper, processes name each other: `cardreader?cardimage` is input from the process `cardreader`. There is
no buffering; input commands can be guards, and when several are ready "the choice between them is arbitrary". Pattern
matching on messages: `X(i)?V()` means "input a signal V(); refuse to input any other signal". An input fails if its
source has ended ([Hoare 1978](https://www.cs.cmu.edu/~crary/819-f09/Hoare78.pdf)). The 1985 book moves to named
channels (`c!v`, `c?x`), writes `l.c` for "channel c of a process named l", splits internal choice `P ⊓ Q` (the process
picks) from external choice `P □ Q` (the environment picks, on the first event), writes the pipe as `P >> Q`, and has
checkpoints that restore state from "some cheap but durable medium" ([Hoare 1985, web archive copy of
usingcsp.com](http://www.usingcsp.com/cspbook.pdf), sections 3.2, 3.3, 4.4, 4.5, 5.4).

```
(approved?x -> CI | changes?y -> FIX)       -- whichever answer comes
```

- **steal:** `build.fix` is CSP's `l.c`, with forty years of use. Naming the process (1978) matches `@name`, and
  refusing any other signal matches named inputs.
- **steal, read precisely:** the review step is two choices. Inside the reviewer it is internal choice: the reviewer
  alone picks. In the flow it is external choice: the flow waits for whichever answer comes. The live view should show
  the token waiting at a fork while the child decides.
- **flag:** `?` means receive (section 4.1), and in CSP 1985 `|` is choice while the pipe is `>>`. Shell readers win on
  `|`; say so.
- **steal:** checkpoint and restart restore process state, never outside effects. A restarted step must be safe to run
  twice, or the journal must record that the effect already happened.

### 6.2 Dijkstra's guarded commands

A guarded command is "a statement list prefixed by a boolean expression". In `if ... fi`, no true guard means "the
program will abort"; in `do ... od`, it means proper termination
([EWD 418](https://www.cs.utexas.edu/~EWD/transcriptions/EWD04xx/EWD418.html)).

```
if x >= y -> m := x [] y >= x -> m := y fi
```

- **steal:** the two rules for "no guard holds". An answer no route covers takes the `if` rule: an error, found at
  compile time. A state with no outgoing route takes the `do` rule: the flow ends normally.
- **steal:** loops come from repetition over a guarded choice, not a loop keyword. That is our sketch.

### 6.3 occam

`ALT` runs one ready alternative, and "the language does not define which one"; `PRI ALT` picks by text order. A
**CASE protocol** gives a channel a closed set of tagged message shapes; an input that matches no variant behaves like
`STOP`, a silent deadlock. Timer guards: `time ? AFTER request.time PLUS time.out`, where "the timeout period starts
from the time of the timer input following the request, not from the beginning of the alternation"
([occam 2.1 reference manual](http://www.wotug.org/occam/documentation/oc21refman.pdf), 2.6, 5.4.4, 9.4).

```
PROTOCOL FILES
  CASE
    request; BYTE
    error;   INT16; BYTE::[]BYTE
    halt
:
ALT
  from.server ? reply
    ... replied in time
  time ? AFTER request.time PLUS time.out
    ... missed the deadline
```

- **steal: a CASE protocol is "a program's named answers".** `review.check` declares
  `answers: approved | changes(notes)`, each with its own payload type, and the compiler checks every route against
  it.
- **avoid:** occam's runtime answer to an unhandled tag is a silent `STOP`. Reject it at compile time.
- **steal: deadlines from the request.** For a durable flow, store the deadline as an absolute time in the journal, so
  a restart does not reset the clock. Sketch: `@owner.ask { after 24h -> #team.nudge }` (but see `#`, section 12).
- **open question: two answers at once.** If CI's `red` and review's `changes` both route to `build.fix` and arrive
  together, which wins? Text order (`PRI ALT`) is a rule people can see.

### 6.4 Erlang `receive`

Patterns are tried top to bottom against messages from the front of the queue, and the first match is taken; messages
that match nothing stay in the mailbox. `receive` waits forever unless it has `after T -> ...`; `after 0` fires at once
([Erlang expressions](https://www.erlang.org/doc/system/expressions.html)).

```erlang
receive
    onhook -> disconnect(), idle();
    {connect, B} -> B ! {busy, self()}, wait_for_onhook()
after
    60000 -> disconnect(), error()
end.
```

- **steal:** `after` is one more clause next to the message clauses: a timeout is a route.
- **avoid:** Erlang's timer starts when `receive` starts. A durable flow needs occam's absolute deadline.
- **avoid:** leftover messages that sit unseen. An answer no route takes must show in the compiler and the live view.
- **steal:** `receive` does not care whether the sender is code or a person behind a window. `@owner` is a process you
  send to with no special case, as long as a person step always has an `after` route.

---

## 7. State machines as data

### 7.1 Harel statecharts and SCXML

Harel's statecharts add depth (states inside states), orthogonal regions and broadcast to state diagrams, with arrows
written `event[condition]/action` and history states (from memory; the 1987 paper could not be fetched, and SCXML 3.10
confirms history). SCXML makes this executable XML ([W3C SCXML](https://www.w3.org/TR/scxml/)):

- "If more than one transition matches, the first one in document order will be taken" (3.1.1).
- `<invoke>` starts a child when its state is entered, once the machine is stable; a state entered and left in one
  macrostep never starts its child (3.13). The parent gets `done.invoke.<id>` when the child ends. "If the invoking
  session leaves the state before receiving the done event, the SCXML Processor MUST automatically cancel the invoked
  component" (6.4).
- `<finalize>` runs on each event from the child, before transitions are picked, and may update the data model (6.5).
- `autoforward="true"` copies every external event to the child.
- Errors go on the internal queue as `error.execution` and are "ignored if no transition is found that matches them"
  (3.12.2). "A microstep always terminates. A macrostep may not" (Appendix D).

```xml
<state id="review">
  <invoke id="rev" type="http://www.w3.org/TR/scxml/" src="review.scxml">
    <param name="ticket" expr="ticket"/>
    <finalize><assign location="verdict" expr="_event.data.verdict"/></finalize>
  </invoke>
  <transition event="changes" target="build"/>
  <transition event="done.invoke.rev" cond="verdict=='ok'" target="ci"/>
</state>
```

- **open question, and the biggest one this slice found: who owns a step's life.** In SCXML and XState a child belongs
  to its state: leaving cancels it, coming back starts a fresh one with fresh params. The sketch's
  `changes -> build.fix` sends to an input of a build that is *still running*: a long-lived process addressed by name
  (SCXML `<send target="#_id">`, XState spawn). The sketch says both today ("starts each step as a child", and args fixed
  for the process's life). Only the long-lived reading keeps args and inputs consistent: args once, the fix as an
  input. Lean: steps are long-lived processes, the flow state says which one is active, and leaving a state does not
  end a process unless the flow says so. About 65% sure.
- **steal: final versus mid-run answers.** SCXML separates `done.invoke` from events a child sends mid-run. One clean
  rule: `|` routes the final answer, braces route named mid-run answers.
- **steal: `<finalize>`** is one place to map an answer into flow data before a route is picked.
- **avoid:** errors dropped when nothing matches, and autoforward as a hidden fan-out.
- **avoid (Harel, from memory):** broadcast. Point-to-point named routes are easier to draw.

### 7.2 XState v5

A machine is a config object with implementations named in `setup({...})`
([machines](https://stately.ai/docs/machines)). `invoke` takes `src`, `id`, `input`, `onDone`, `onError`; "The invoked
actor will start when the state is entered, and stop when the state is exited" ([invoke](https://stately.ai/docs/invoke)).
`input` is given once at creation, and "Changing the input will not cause the actor to be restarted"; new data means
"send an event" ([input](https://stately.ai/docs/input)). An event no state handles is a silent no-op
([transitions](https://stately.ai/docs/transitions)). Invoked actors live with their state; spawned ones live until
stopped ([actors](https://stately.ai/docs/actors)). The inspector draws live state diagrams and sequence diagrams
([inspector](https://stately.ai/docs/inspector)).

```ts
loading: { invoke: { id: 'getUser', src: 'fetchUser',
  input: ({ context: { userId } }) => ({ userId }),
  onDone:  { target: 'success', actions: assign({ user:  ({ event }) => event.output }) },
  onError: { target: 'failure', actions: assign({ error: ({ event }) => event.error }) } } }
```

- **steal: XState's input and event split is our args and inputs split,** and it confirms args never change.
- **steal: `input` built from context and the event that caused the move.** A step's args can be filled from flow data
  when the step starts. This does not change which node runs, so the graph stays static (see 8.1).
- **steal:** `onError` next to `onDone` on the step itself.
- **avoid:** an unhandled answer as a silent no-op. Fine for inputs; for answers it hides a stuck flow.
- **steal:** the inspector's two views. A graph shows where the token is; a sequence diagram shows messages between
  `@scout`, `@owner` and the flow, which a graph shows badly.

### 7.3 AWS Step Functions, Amazon States Language

A JSON state machine: `StartAt`, then states of type Task, Choice, Parallel, Map, Wait, Pass, Succeed and Fail, each with
`Next` or `End`. There is no loop construct; "States can have multiple incoming transitions", and a loop is a `Next` or
Choice that points back, just like our fix round ([ASL spec](https://states-language.net/spec.html)). Choice with no
match and no `Default` throws `States.NoChoiceMatched`. `Retry` has `ErrorEquals`, `IntervalSeconds` (1), `MaxAttempts`
(3), `BackoffRate` (2.0), and its count applies across all visits to the state
([error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html)). Retry is tried
before `Catch`, and with nothing caught "the default course of action for the interpreter is to fail the whole state
machine". A person step uses `.waitForTaskToken` and waits until someone calls `SendTaskSuccess`, up to the one-year
execution limit unless `HeartbeatSeconds` is set
([service integrations](https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html)). A history over
25,000 events fails the run ([quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)).

**How values pass (JSONPath mode).** Five filters, in order: `InputPath` picks part of the input; `Parameters` builds the
task's input from it; the task runs; `ResultSelector` reshapes the raw result; `ResultPath` puts the result *into the raw
state input* (default `$` replaces it, `null` drops the result); `OutputPath` picks what the next state sees. A worked
example, built from the spec's rules (AWS's own smaller one is
[here](https://docs.aws.amazon.com/step-functions/latest/dg/input-output-example.html)):

```json
"Review": { "Type": "Task", "Resource": "arn:aws:states:::lambda:invoke",
  "InputPath": "$.job",
  "Parameters": { "ticket.$": "$.ticket", "mode": "check" },
  "ResultSelector": { "verdict.$": "$.Payload.verdict", "notes.$": "$.Payload.notes" },
  "ResultPath": "$.job.review",
  "OutputPath": "$.job",
  "Next": "Route" }
```

| Stage | Value |
|---|---|
| raw input | `{"job":{"ticket":7,"branch":"t7"},"log":["..."],"round":2}` |
| after InputPath `$.job` | `{"ticket":7,"branch":"t7"}` |
| after Parameters (what the task sees) | `{"ticket":7,"mode":"check"}` |
| raw result | `{"StatusCode":200,"Payload":{"verdict":"changes","notes":["fix X"]}}` |
| after ResultSelector | `{"verdict":"changes","notes":["fix X"]}` |
| after ResultPath `$.job.review` (into the raw input) | `{"job":{"ticket":7,"branch":"t7","review":{...}},"log":["..."],"round":2}` |
| after OutputPath `$.job` | `{"ticket":7,"branch":"t7","review":{...}}`: `log` and `round` are gone for every later state |

Then a separate Choice state routes on `$.review.verdict`. In 2024 AWS added a JSONata mode that replaces the five
fields with `Arguments` and `Output`, plus `Assign` for variables
([transforming data](https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html)).

The console shows a graph view and a table view with one shared selection, a timeline column where failed retries show
as segments, per-step input and output tabs with an "Advanced view" of the five filters, and an events table counted
against the 25,000 limit
([execution details](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-view-execution-details.html)).

The same fix round, side by side:

```
ASL:   "Review": {..., "Next": "Route"},  "Route": {"Type":"Choice","Choices":[{"Variable":"$.review.verdict","StringEquals":"changes","Next":"Build"}],"Default":"CI"}
fabsh: review.check --by @scout { changes -> build.fix } | ci.check
```

- **steal: a route needs a payload rule, but one slot, not five.** AWS ran the five-filter design and moved off it. Ours
  could be: a route passes the whole answer to the input, the compiler checks the types fit, and one optional mapping
  is allowed, for example `{ changes -> build.fix(notes: .notes) }`. Typed named inputs avoid ASL's worst trap, where a
  filter silently drops data a later state needs.
- **open question: flow data.** ASL added `Assign` because threading everything through every output hurt. The sketch
  has no place for the round count, the last notes or the PR number from `pushed`. XState has `context`, SCXML a data
  model, ASL variables. We likely need `vars` in the flow data, written on a move.
- **steal: the default for an uncaught error is to fail the flow,** naming the step. And check routes when the flow is
  made: we know each program's answers, which beats ASL's run-time `NoChoiceMatched`.
- **steal: per-route caps next to the global one,** like `MaxAttempts` across visits.
- **steal: person steps get a heartbeat.** Without one, ASL waits a year.
- **avoid:** a separate Choice node to branch. Routing on the step's own named answer gives a smaller graph.
- **steal: graph plus table with one selection, and a visit count** ("build, round 3"), since a graph alone hides how
  many times the loop ran.

### 7.4 BPMN 2.0 and Petri nets

BPMN defines execution with tokens, though engines are "NOT REQUIRED to implement any form of token". A process ends
when no token is left and no activity is active. Several flows into a task act as an exclusive merge, so each token
starts the task again. A parallel gateway fires with a token on every incoming flow. An exclusive gateway takes the
first true condition, else the default, else throws. The inclusive (OR) join waits until no token upstream could still
reach it, a rule over paths in the whole diagram. A boundary event may cancel the task it sits on, or not (never for
errors). A user task goes to a person. `loopMaximum`: "If it is not set, the number is unbounded"
([BPMN 2.0, ch. 13](https://www.omg.org/spec/BPMN/2.0/PDF)).

A Petri net transition is enabled when each input place has a token; firing moves one token from each input to each
output. A **WF-net** has one source `i` and one sink `o`. It is **sound** when from every reachable state `o` is
reachable, when `o` is marked nothing else is, and no transition is dead; soundness holds iff the net with `o -> i`
added is live and bounded. Termination assumes fairness, and "enabling of a task does not imply that the task will be
executed": a task may wait for a user, a message or a time
([van der Aalst 1998](https://users.cs.northwestern.edu/~robby/courses/395-495-2017-winter/Van%20Der%20Aalst%201998%20The%20Application%20of%20Petri%20Nets%20to%20Workflow%20Management.pdf),
a course copy).

```
i -> [build] -> p1 -> [review_ok] -> p2 -> [ci] -> o
                p1 -> [review_changes] -> p0 -> [build]
```

The fix round is a safe one-token net, sound only under fairness: build, changes, build, changes, ... never reaches `o`.

- **steal: our token is a one-token net, which is just a finite state machine.** Keep it so unless parallel regions are
  added on purpose, and then only as structured blocks (a split with its matching join). **avoid** the OR-join: its
  "could a token still arrive?" rule cannot be explained in a live graph.
- **avoid: uncontrolled merges.** Two routes into one input mean each token starts the step again in BPMN. For a
  long-lived step, a second message is just another input; never start a second copy.
- **steal: soundness as a compile check.** Every state reachable from `start`, every state has a path to an end, every
  answer routed.
- **steal: `moves: 20` is what turns fairness into a guarantee,** provided hitting it is its own named end with a
  route. BPMN's unbounded default is the thing to avoid.
- **avoid: data in the token.** If a value seen twice fires a route twice, there are two tokens and the net is no
  longer safe. Moves must be journaled and idempotent, keyed by state visit and answer number. "A confirmed step never
  runs twice" must cover moves, not only steps.
- **steal: enabled is not started.** `@owner.ask` is enabled when the token arrives and starts when the person acts.
  Show "waiting on @owner since 14:02", with a timer.

### 7.5 Temporal, Argo, GitHub Actions

Temporal workflows are code, not data, and the service keeps an event history to recover a run
([events](https://docs.temporal.io/workflow-execution/event)). Signals are "asynchronous write requests", queries are
"read requests" that add nothing to history, and updates are "synchronous, tracked write requests" validated before they
are accepted ([message passing](https://docs.temporal.io/encyclopedia/workflow-message-passing)); handlers "can execute
before the main Workflow method starts" ([TypeScript guide](https://docs.temporal.io/develop/typescript/message-passing)).
A run is terminated past 51,200 events. Continue-as-new "checkpoint[s] your Workflow's state and start[s] a fresh
Workflow" under the same id with a new history, after waiting for handlers to finish
([continue-as-new](https://docs.temporal.io/workflow-execution/continue-as-new)). The web UI shows Timeline, All,
Compact (calls grouped with their results) and JSON views, plus a tree of parent and child runs
([web UI](https://docs.temporal.io/web-ui)).

```ts
export const approve = wf.defineSignal<[ApproveInput]>('approve');
wf.setHandler(approve, (input) => { approvedForRelease = true; });
await wf.condition(() => approvedForRelease);
```

Argo's `depends: "(task-2.Succeeded || task-2.Skipped) && !task-3.Failed"`, where a bare `depends: A` also counts Skipped
as fine ([enhanced depends](https://argo-workflows.readthedocs.io/en/latest/enhanced-depends-logic/)). GitHub Actions
skips every job that `needs` a failed one unless it says `if: ${{ always() }}`
([workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)).

- **steal:** signals are our inputs, queries are reading a program's current value, and updates are a third kind: send
  and wait for an accepted or refused reply. `@owner.ask` is really an update. **open question:** does fabsh need a
  request-reply send next to fire-and-forget? Program's glossary already designs **Call**, not built.
- **steal: continue-as-new for the flow's own journal.** `moves` bounds meaning; a long-lived flow still needs a
  storage bound. Both Temporal and ASL *kill* the run at the cap, so roll over before it.
- **steal:** inputs may arrive before a step waits for them. They queue or follow newest wins; never drop.
- **steal:** Timeline, Compact and JSON map onto graph, grouped moves and raw journal.
- **steal (Argo, Actions):** write the downstream-of-failure default in one sentence. Ours could be: "`|` carries the
  step's main answer; an error answer fails the flow unless routed."

---

## 8. Typed composition

### 8.1 Haskell Arrows

`>>>` composes left to right; `&&&` sends one input to two arrows; `***` splits a pair. `ArrowChoice` adds
`(|||) :: a b d -> a c d -> a (Either b c) d`, which routes on the tag of a sum. `ArrowLoop` adds
`loop :: a (b,d) (c,d) -> a b c`, feeding an output back as input
([Control.Arrow](https://hackage.haskell.org/package/base/docs/Control-Arrow.html)). In `proc` notation, `case` needs
`ArrowChoice`, `rec` needs `ArrowLoop`, and in `f -< x` "the arrow expression on the left may not use variables bound in
the current proc"; using them needs `-<<` and `ArrowApply`
([GHC arrows](https://downloads.haskell.org/ghc/latest/docs/users_guide/exts/arrows.html)). Arrows keep "a static
component that is independent of the input", which monads lose, and a circuit built with `loop` "must include a delay
somewhere" ([Paterson 2001](https://www.staff.city.ac.uk/~ross/papers/notation.pdf), 6.1).

```haskell
review :: A PR (Either Notes Approved)
flow   = build >>> review >>> (buildFix ||| ciCheck)
```

- **steal: a route block is a sum eliminator.** `review.check { changes -> build.fix } | ci.check` is
  `review >>> (buildFix ||| ciCheck)` with n named tags instead of nested `Either`s. The typing rule to copy: the routes
  plus `|` cover the answer type exactly once, and each target input accepts its tag's payload.
- **steal: args are first-order wiring.** The `-<` rule is "args are fixed, inputs are messages". If an arg could decide
  *which* program runs from a run-time value, you need `ArrowApply`, which is as strong as a monad, and the graph is no
  longer known before the run. Args may be filled from flow data at start (7.2), but never pick a node.
- **name it honestly:** the fix round is not `ArrowChoice`, which is acyclic. It is mutually recursive named states with
  fuel, like SNOBOL labels. So the line mixes structured composition (`|`) with gotos (`->`). That is fine; call it a
  labeled state machine, not a pure pipeline.

### 8.2 Kleene algebra with tests

KAT is a Kleene algebra with a Boolean subalgebra of tests. `if b then p else q = bp + b̄q`, and
`while b do p = (bp)* b̄`. Its equational theory is complete for relational models and PSPACE-complete
([Kozen, TOPLAS 1997](https://www.cs.cornell.edu/~kozen/Papers/kat.pdf)).

With tests `a` (approved) and `c` (changes), `a + c = 1`, `ac = 0`:

```
build · review · (c · fix · review)* · a · ci · ...
```

- **steal:** n named answers are n disjoint tests that sum to 1. That gives flow data a small formal meaning, where two
  flows can be checked for equality.
- **open question:** is "is this edited line the same flow as before?" worth building? Decidable, PSPACE-complete in
  general, probably fine at tens of states. No implementation was checked.
- **note:** KAT tests have no side effects. The model must be "act, then test the recorded answer".

### 8.3 Lucid and Lustre

In Lucid every variable is a stream: `x fby y` is x's first value then y; `next` looks one step ahead; `is current`
freezes a value as a constant for an inner clause
([Wadge and Ashcroft 1985](https://worrydream.com/refs/Wadge_1995_-_Lucid,_the_Dataflow_Programming_Language.pdf)). In
Lustre, `pre(E)` is a one-step memory, `E -> F` is E at the first instant then F, `when` and `current` move between
clocks, and the compiler rejects any cycle without a `pre`: "any cycle in the network should contain at least one pre
operator", conservatively, since the exact question is undecidable
([Halbwachs et al., Proc. IEEE 1991](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf)).

```
node EDGE (b: bool) returns (edge: bool);
let edge = false -> (b and not pre(b)); tel.
```

- **steal: every cycle crosses a step boundary.** Each route is an async send plus a new step of the target, a natural
  `pre`, so the fix round is legal. A cycle made only of instant routing must be rejected.
- **avoid, a real gap in the sketch: level versus edge.** "Newest wins, a reader may see the same value twice" is
  Lustre's `current`, a held level. A route that fires on a level fires `build.fix` again when the flow re-reads the
  same `changes` after a restart or a duplicate delivery. Lustre's answer is `EDGE`: fire on a change. Each answer
  carries a round or sequence number, and a route fires once per number.
- **steal:** Lucid's `is current` and Lustre's node parameters are args versus inputs again. The idea is old and sound.
- **avoid:** Lucid's `next` reads the future. Routes react only to answers that already happened.
- **open question: clocks.** A builder may push many times per review. When review reads build's value it samples it.
  Should a route say whether it takes the latest or each one? Lustre makes that explicit.

---

## 9. Node editors and visual dataflow

### 9.1 Pure Data

Messages run depth-first. The leftmost inlet is **hot**: a message there causes output. Other inlets are **cold**: they
"store" a value, and "the last value to be received is the value that is used for the next computation". Retyping a box
creates a new object with new creation args. When one outlet feeds several inlets, the order "depends on the order the
connections were made in" and is "not evident in the appearance of the patch"; `[trigger]` makes it explicit. A pure
message loop is a stack overflow, "However, it is legal to make a loop if there is a [delay] object somewhere in it"
([Pd theory of operation](http://msp.ucsd.edu/Pd_documentation/2.theory.of.operation.htm)). The `.pd` file is the graph
as text: `#X obj x y name args;` and `#X connect src outlet sink inlet;`, indexes counting every box, comments included
([g_readwrite.c](https://raw.githubusercontent.com/pure-data/pure-data/master/src/g_readwrite.c),
[05.counter.pd](https://github.com/pure-data/pure-data/blob/master/doc/2.control.examples/05.counter.pd)).

```
#X obj 125 89 float;     (index 8)
#X obj 182 88 + 1;       (index 5)
#X connect 8 0 5 0;      float -> [+ 1] left inlet (hot)
#X connect 5 0 8 1;      [+ 1] -> float right inlet (cold): stores, does not fire
```

- **steal: three tiers, and we have two.** Creation args (fixed; change them and you get a new object), cold inputs
  (store, newest wins) and a hot input (wakes the program). **open question:** are all fabsh inputs hot? A new budget or
  the latest CI status could be cold. Hot inputs plus "may see the same value twice" means duplicate wake-ups unless they
  carry a de-duplication key. Mark hot and cold in the signature and draw them differently.
- **steal: loops only through something that queues.** fabsh routes are async sends, so the fix round is a `[delay]`
  loop, not a stack loop. Never let a route run the target inside the sender's step.
- **avoid:** fan-out order set by hidden facts such as creation order or screen position.
- **avoid:** number-indexed edges, and Pd's file as a human syntax. It is the one real text-and-graph round trip found,
  and it gets there by giving up readability.

### 9.2 Max/MSP

Max has the same hot and cold inlets, colored red and blue on hover
([assistance](https://docs.cycling74.com/max5/vignettes/core/assistance.html)). Order is "Right-to-left, or bottom-to-top
for objects that are vertically aligned", and "it is the location of the connected inlet, not the path of the
patchcords, that determines the message route", so moving a box can change the run order; feedback loops "are literal
patch-killers" ([tutorial 5](https://docs.cycling74.com/max8/tutorials/basicchapter05)). While stepping a watchpoint, the
next cord shows "an animated green circle". An object box reads `name args @attr value`; args cannot change after
creation, most attributes can ([objects](https://docs.cycling74.com/userguide/objects/)).

```
cycle~ @frequency 440
```

- **avoid:** run order set by layout. The live view lays out automatically, so layout must never feed back into meaning.
- **steal:** the object box is the closest prior art to a typed one-line node: args first, named settings after, and
  args are what you cannot change later. `review.check --by @scout` is the same idea.

### 9.3 Unreal Blueprints

"Execution pins are used to connect nodes together to create a flow of execution"; "Data pins are used for taking data
into a node or outputting data from a node" ([nodes](https://dev.epicgames.com/documentation/en-us/unreal-engine/nodes-in-unreal-engine)).
Branch has named True and False exec outputs
([flow control](https://dev.epicgames.com/documentation/en-us/unreal-engine/flow-control-in-unreal-engine)). In Play you
"should see the pulsating 'Active Wires' as your script executes"; a breakpoint puts "a large, red arrow" over the node;
a watched pin "holds the value that was computed on the most recent time the node containing the pin executed", and a
pin that has not run says so
([debugger](https://dev.epicgames.com/documentation/en-us/unreal-engine/blueprint-debugger-in-unreal-engine)). Reroute
nodes, named reroutes and collapsed graphs are tidy-up tools (from search excerpts of Epic pages that render in
JavaScript). Copy and paste uses a `Begin Object ... End Object` text form not meant to be written by hand.

- **steal:** a fabsh route is exec plus data in one wire: it wakes the target and carries the value. Args are like data
  pins read once at start: draw them as text inside the node, not as a second wire kind.
- **steal:** Branch draws each answer as its own labeled pin. `review.check` draws `approved` and `changes` as labeled
  out-ports.
- **steal:** "most recent value, or not run yet" is our current value. Show both states.
- **steal:** reroutes are display only and never touch the flow data.

### 9.4 Blender geometry nodes

A field socket's link is "drawn as a dashed line"; socket shapes mark single values versus fields; an unconnected input
has "a default value which can be edited" inline
([fields](https://projects.blender.org/blender/blender-manual/raw/branch/main/manual/modeling/geometry_nodes/fields.rst),
[node parts](https://projects.blender.org/blender/blender-manual/raw/branch/main/manual/interface/controls/nodes/parts.rst)).
Inspection shows "data from the last time the node tree has been evaluated", and node timings show "how long a node took
to execute the last time", with frames summing their contents
([inspection](https://projects.blender.org/blender/blender-manual/raw/branch/main/manual/modeling/geometry_nodes/inspection.rst)).
Loops are not back wires: a **repeat zone** is an input node, an output node and a shaded area between, with an
"Inspection Index" to pick which iteration to show
([repeat zone](https://projects.blender.org/blender/blender-manual/raw/branch/main/manual/modeling/geometry_nodes/utilities/repeat_zone.rst)).

- **steal: draw args inline,** as Blender draws an unwired input: `ticket: 7` inside the build node.
- **steal: the repeat zone is the best answer to drawing the fix round.** Shade the steps a cycle covers as one region
  with a round counter, add a picker for which round to inspect, and show the region's total time ("3 rounds, 41 min").

### 9.5 LabVIEW

"A block diagram node executes when it receives all required inputs." Highlight Execution "shows the movement of data
... using bubbles that move along the wires", and it "greatly reduces the speed at which the VI runs". Wiring an output
back to an input inserts a Feedback Node, which "stores data from previous block diagram executions or loop iterations"
([data flow](https://www.ni.com/docs/en-US/bundle/labview/page/block-diagram-data-flow.html),
[execution highlighting](https://www.ni.com/docs/en-US/bundle/labview/page/execution-highlighting.html),
[feedback node](https://www.ni.com/docs/en-US/bundle/labview/page/feedback-node.html); all from search excerpts, since
ni.com renders in JavaScript).

- **avoid: "all inputs arrived" firing.** fabsh is actor-style (one message to one input wakes the program), not
  join-style dataflow. That is why LabVIEW must break every cycle with a stateful node and we do not.
- **steal:** put the loop's bound on the graph where the cycle is, not in hidden settings.
- **avoid:** slowing the run to animate it. The token replays real events at display speed and never paces the flow.

### 9.6 Node-RED

A flow is a JSON array of nodes with `wires`, where `wires[i]` lists the targets of output i
([admin types](https://nodered.org/docs/api/admin/types),
[Node.js](https://raw.githubusercontent.com/node-red/node-red/master/packages/node_modules/@node-red/runtime/lib/nodes/Node.js)).
A node has 0 or 1 inputs; output names are only hover labels
([node HTML](https://nodered.org/docs/creating-nodes/node-html)). Switch forwards to "the corresponding outputs of any
matching rules", all of them by default. A node sets its own status badge:
`this.status({fill:"red",shape:"ring",text:"disconnected"})` ([status](https://nodered.org/docs/creating-nodes/status)).
Link nodes "add a virtual wire from the end of one flow to the start of another"
([flow structure](https://nodered.org/docs/developing-flows/flow-structure)).

```json
{"id":"review","type":"switch","property":"payload.verdict",
 "rules":[{"t":"eq","v":"approved","vt":"str"},{"t":"eq","v":"changes","vt":"str"}],
 "checkall":"false","outputs":2,"wires":[["ci"],["build"]]}
```

In fabsh: `review.check { approved -> ci.check, changes -> build.fix }`.

- **avoid:** numbered ports and a single unnamed input. Node-RED cannot say `build.fix` versus `build.start`.
- **steal: a status badge for "waiting on a person",** set by the program from a small vocabulary: a ring for waiting, a
  color, short text ("asking @owner").
- **steal: link stubs for back routes.** A short stub labeled `-> build.fix` that lights its target on hover, instead of a
  long wire back. Our routes are named sends, so this is honest.
- **avoid:** fire every matching output by default.

### 9.7 n8n

`connections` are keyed by source node name, then by output **index**, each listing `{node, type, index}`
([interfaces.ts](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/workflow/src/interfaces.ts)). IF declares
`outputNames: ['true', 'false']` but stores connections by index
([IfV2.node.ts](https://raw.githubusercontent.com/n8n-io/n8n/master/packages/nodes-base/nodes/If/V2/IfV2.node.ts)). After
reordering Switch outputs, "the outputs are re-ordered on the canvas but the connections are not updated", fixed in 1.37.0
([community bug thread](https://community.n8n.io/t/reorder-outputs-in-switch-does-not-reorder-output-connections/43302),
not a primary doc). The canvas labels each edge "{count} items" or "{count} items total", colors edges by status, puts a
run count on the success tick when a node ran more than once, and marks stale outputs after an edit as "dirty"
([dirty nodes](https://docs.n8n.io/build/understand-workflows/understand-executions/understand-dirty-nodes.md); editor
source `useCanvasMapping.ts`). The Wait node pauses for a webhook or a form, "offloads the execution data to the
database", and has a resume URL per run
([Wait](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/)).

- **avoid: names as display labels over index storage.** n8n shipped the bug. Answer names are the keys in the flow
  data, as `on: { changes: "build.fix" }` already does.
- **steal: counts.** "round 2" on build and "changes x2" on the back route: the cheapest way to show a fix round at a
  glance.
- **steal: a parked, addressed, durable wait.** The token parks on the node with "waiting on @owner", shows where to
  answer, and survives a restart.
- **steal: stale marking.** When build runs again, mark review's and ci's round-1 values stale, so nobody acts on an old
  approval. Newest wins needs this.

### 9.8 ComfyUI

Two JSON forms: the UI workflow (layout, links, widgets) and the "API format" prompt, a map of node id to
`{class_type, inputs}` where each input is a literal or a link `["node_id", output_index]`
([basic_api_example.py](https://raw.githubusercontent.com/comfyanonymous/ComfyUI/master/script_examples/basic_api_example.py)).
The server sends `executing`, `execution_cached`, `progress`, `execution_error` and others
([messages](https://docs.comfy.org/development/comfyui-server/comms_messages)). Cycles are rejected ("Dependency cycle
detected", [graph.py](https://raw.githubusercontent.com/comfyanonymous/ComfyUI/master/comfy_execution/graph.py)); loops
come from a node expanding into a subgraph at run time, with generated nodes mapped back to a `display_id`
([node expansion](https://docs.comfy.org/custom-nodes/backend/expansion)).

```json
"3": {"class_type": "KSampler", "inputs": {"seed": 8566257, "steps": 20, "model": ["4", 0]}}
```

- **steal: meaning and layout apart.** The line compiles to the meaning form only; the live view lays it out the same way
  every time.
- **avoid: literals and links in one map.** Keep `args` and `on` as separate keys, as the sketch does.
- **steal: `display_id`.** Each round draws as the one `build` node with a round picker, not N copies.

### 9.9 TouchDesigner

"Almost all operators will only cook when something is interested in their data": a pull system. "When you see the
Wires between nodes animating (dashed lines animating), it means the upstream node is cooking", and a middle-click shows
how long a node last cooked and how many times ([Cook](https://docs.derivative.ca/Cook)). Parameter references draw as
"grey dashed lines", apart from data wires ([Wire](https://docs.derivative.ca/Wire)). Feedback is an explicit operator
([Feedback TOP](https://docs.derivative.ca/Feedback_TOP)).

- **steal:** if an arg is ever filled from another program's value, draw it as a grey dashed reference, not a route.
- **open question: what the animation means.** Pick one: the dot on a wire is a message in flight, and a glowing node is
  a running program.

### 9.10 Across the editors

- **Text that round-trips:** Pd, Max, Node-RED, n8n and ComfyUI's API JSON all round-trip with their graphs; all but
  ComfyUI's API JSON store coordinates. **No editor has a line a person types for a whole graph.** The nearest are Max's
  object box (one node) and Pd's `connect 0 0 1 0` messages (indexes, not names).
- **Named outputs:** Unreal and n8n name answers; no tool found keys both ends of an edge by name in its saved data. The
  sketch does.
- **Waiting on a person:** only n8n (waiting state, resume URL, kept across restarts) and Node-RED (program-set badge)
  have it.
- **Four ways to draw a cycle without spaghetti:** a zone with a round counter (Blender, LabVIEW), an explicit loop node
  (LabVIEW, TouchDesigner), a back wire with counts (n8n), a virtual wire (Node-RED link nodes, Unreal named reroutes,
  Pd send and receive).

---

## 10. One-line graph syntaxes

### 10.1 Graphviz DOT and Mermaid

DOT's grammar allows chains (`edgeRHS : edgeop (node_list | subgraph) [edgeRHS]`), ports (`node_id : ID [port]`,
`port : ':' ID`), fan-out (`A -> {B C}`), and `strict` "forbids the creation of multi-edges"
([DOT language](https://graphviz.org/doc/info/lang.html)). Mermaid writes `A -->|label| B`, chains, `a --> b & c`, and
edge ids with `A e1@--> B` then `e1@{ animate: true }` ([flowchart](https://mermaid.js.org/syntax/flowchart.html)).

```dot
digraph flow { build -> review [label=pushed]; review -> build:fix [label=changes]; review -> ci [label=approved] }
```

- **steal:** print compiled flow data as DOT or Mermaid for free drawings and diffs. `build -->|pushed| review` is nearly
  a one-to-one print of a route. Mermaid's animated edge ids are close to "a token on the wire"; give each route a stable
  id from `from.answer`.
- **avoid:** taking meaning from DOT. Its ports are for drawing only and it has no idea of an answer.

### 10.2 GStreamer `gst-launch`: the closest match

Elements are `TYPE prop=value`, linked with `!`. A link may name pads on both sides. `name=` gives an instance a name,
and later in the line `name.` or `name.pad` refers back to it: that is how one line writes branches and joins. With no
pad named, adjacent elements link by default
([gst-launch](https://gstreamer.freedesktop.org/documentation/tools/gst-launch.html)). `tee` creates request pads on
demand, and `allow-not-linked` lets it run with none linked
([tee](https://gstreamer.freedesktop.org/documentation/coreelements/tee.html)).

```
gst-launch-1.0 textoverlay name=overlay ! videoconvert ! autovideosink \
  filesrc location=movie.avi ! decodebin3 ! videoconvert ! overlay.video_sink \
  filesrc location=movie.srt ! subparse ! overlay.text_sink
```

- **steal:** `overlay.text_sink` is `build.fix`: a route into a named input of an earlier node, by name. This is how a
  one-line syntax closes a cycle, and it reads well.
- **steal: a written default for the bare link.** `a | b` means `a.<default answer> -> b.<default input>`, each program
  declaring both.
- **steal: `allow-not-linked`,** an explicit per-answer "unrouted is fine here", unlike `set -e`.
- See 10.3 for the gap GStreamer exposes.

### 10.3 Node name versus program name

GStreamer separates an element's type from its instance name (`tee name=t`); FFmpeg writes `filter@id`; pipexec writes
`[ NAME cmd ]`. The sketch uses the program name as the node name, and `.` carries two meanings:
`review.check` reads as "program review, start at input check", while `build.fix` reads as "node build, input fix". Both
break when one flow runs a program twice (two reviewers, `ci.check` before and after a rebase).

- **steal:** an optional instance name, for example `review.check as security --by @scout`, and `.input` always means an
  input of a node. PCRE2's rule from 2.1 applies: two nodes with one name is a compile error.

### 10.4 FFmpeg filtergraph

```
FILTER      ::= [LINKLABELS] FILTER_NAME ["=" FILTER_ARGUMENTS] [LINKLABELS]
FILTERCHAIN ::= FILTER [,FILTERCHAIN]
FILTERGRAPH ::= [sws_flags=flags;] FILTERCHAIN [;FILTERGRAPH]
```

Two link labels with one name make a link; an unlabeled output links "to the first unlabelled input pad of the next
filter"; "In a complete filterchain all the unlabelled filter input and output pads must be connected". "A filtergraph
is a directed graph of connected filters. It can contain cycles." Arguments initialize a filter instance; "Some options
can be changed during the operation of the filter using a command"
([ffmpeg-filters](https://ffmpeg.org/ffmpeg-filters.html), sections 4 and 6).

```
split [main][tmp]; [tmp] crop=iw:ih/2:0:0, vflip [flip]; [main][flip] overlay=0:H/2
```

- **steal: labels as the fallback form.** When a shape is not "a spine plus back routes", labels or an edge list say it.
  Without such a fallback, printing flow data back as a line is not total.
- **steal: the validity rule:** every answer is routed, ends the flow, or is marked as allowed to drop.
- **open question: args versus inputs.** FFmpeg lets some init options change at run time under the same name. Real
  demand exists for "this setting may change live". fabsh can say no and model it as an input with its own name, but
  decide on purpose.

### 10.5 dgsh and pipexec

dgsh, the directed graph shell, writes multipipe blocks `{{ ... }}` with several inputs and outputs, and "These form a
directed acyclic process graph": no cycles. Tools state their channel counts and a negotiation solves the graph before
any work, failing with EX_PROTOCOL; `DGSH_DOT_DRAW` saves the solved graph as DOT
([dgsh](https://www.spinellis.gr/sw/dgsh/dgsh.html),
[dgsh_negotiate(3)](https://github.com/dspinellis/dgsh/blob/master/core-tools/src/dgsh_negotiate.3)). Stored values:
`dgsh-readval -l` waits for the *last* value, `-c` takes the *current* value after the first, `-e` takes the current
value or nothing at once ([dgsh-readval(1)](https://github.com/dspinellis/dgsh/blob/master/core-tools/src/dgsh-readval.1)).
The paper is Spinellis and Fragkoulis, "Extending Unix Pipelines to DAGs", IEEE Transactions on Computers 66(9), 2017.

pipexec writes named processes and named fd edges as separate words, and supports "any directed graph of processes and
pipes", cycles included ([pipexec](https://github.com/flonatel/pipexec)):

```
pipexec -- [ A /usr/bin/cmd1 ] [ B /usr/bin/cmd2 ] "{A:1>B:0}" "{B:1>A:0}"
```

- **steal (dgsh):** the three read modes are a ready vocabulary for newest-wins readers: wait for first, current, final.
  "May see the same value twice" is `-c`.
- **steal (dgsh):** compile, check the whole graph, and print it before anything runs.
- **avoid (dgsh):** DAG only. The fix round needs a cycle.
- **steal (pipexec):** a cyclic graph fits one line when nodes and edges are separate items. That is the general fallback:
  `build ... ; review ... ; build.pushed -> review.check ; review.changes -> build.fix`.

---

## 11. Closer to our problem

- **Expect.** `expect { busy {puts busy\n; exp_continue} -re "failed|invalid password" abort timeout abort connected }`.
  Each new output "is compared to each pattern in the order they are listed"; `eof`, `timeout` and `default` are
  built-in outcomes; `exp_continue` loops ([expect(1)](https://www.tcl-lang.org/man/expect5.31/expect.1.html)). This is
  the nearest thing to a shell routing on named results. **steal:** a few reserved answers every step has (`timeout`,
  `error`, `limit`), routable by name: `@owner.ask { timeout -> land.hold }`. The sketch does not say what happens when a
  person never answers; Expect does.
- **Plan 9 plumber.** Rules end in `plumb to <port>`. With no matching rule, "the message is discarded (giving a write
  error to the sender)"; with `plumb client`, if nothing has the port open the plumber starts the app and the message
  "will be held" ([plumb(6)](https://9p.io/magic/man2html/6/plumb)). **steal:** precise rules for sending to `@name` when
  it is not running: hold, start, or fail. A person is usually "hold", an agent maybe "start". Program's glossary already
  has part of this: a send to a name owed a restart is kept, any other fails with `NoProcess`.
- **sysexits.** A global table of named exit codes (64 to 78), now "deprecated and is retained only for compatibility"
  ([sysexits(3)](https://man.freebsd.org/cgi/man.cgi?query=sysexits&sektion=3)). **avoid:** one global list of answer
  names. Answers are declared per program.

---

## Top 7 lessons, ranked by how much they would change the design

1. **Answers are a closed, declared set per program, and a route block is a checked sum eliminator.** Each program
   declares its answers with payload types (occam's CASE protocol). The braces plus `|` cover them exactly once
   (ArrowChoice's `|||`); `|` carries a declared main answer to a declared default input (GStreamer, FFmpeg's "first
   unlabeled pad"); an answer with no route is a compile error unless it ends the flow or is marked droppable (FFmpeg's
   validity rule, `allow-not-linked`). Every system that left this open failed in its own way: SNOBOL errors at run time,
   occam deadlocks, Erlang leaves the message in the mailbox, SCXML and XState drop it, `set -e` depends on where you
   are. Changes: program signatures grow `answers`, and fabsh's checker gains an exhaustiveness pass. High confidence.
2. **Decide who owns a step's life.** The standard in SCXML and XState is that a child belongs to its state and is
   cancelled on leaving. The sketch's `changes -> build.fix` needs the other model: a long-lived named process the flow
   points at, with args once and the fix as an input. Only that model keeps our args and inputs split consistent.
   Changes: what "the flow starts each step as a child" means in 0121's flow program, and what happens to a step's
   process when the token leaves. About 65% sure the long-lived model is right; certain the choice must be written.
3. **Routes fire on new answers, not on re-read values.** With newest-wins outputs, a restart or duplicate delivery
   re-reads `changes` and fires `build.fix` again (Lustre's level versus `EDGE`, WF-net safety, XState's `onSnapshot`
   versus `onDone`). Each answer carries a round or sequence number; a move fires once per number and is journaled
   (so "a confirmed step never runs twice" covers moves). Consider Pd's hot and cold inputs: cold ones are plain newest
   wins, hot ones need the de-duplication key. Changes: the shape of an answer, and the flow program's journal. High
   confidence the problem is real; medium on the exact fix.
4. **Node name is not program name, and names are the keys.** Give a node an optional instance name (GStreamer `name=`,
   FFmpeg `@id`); `.input` always means an input of a node; two nodes with one name is a compile error (PCRE2). Keep
   answer and input names as keys in the compiled data, never indexes (n8n's reorder bug, regex numbering drift).
   Changes: the grammar of a step and the keys of `states`. High confidence.
5. **Bound loops twice, in words people read.** A per-route cap (`max 3`, like ASL `MaxAttempts` or regex `{1,3}`) plus
   the global `moves` budget; hitting either is a named answer with a route (SNOBOL `&STCOUNT`, awk END); a line may
   lower the host's ceiling but never raise it (PCRE2 `LIMIT_MATCH`); bad bounds fail at compile time (RE2; jq's `limit`
   history); and a long-lived flow rolls its journal over before a storage cap (Temporal continue-as-new). High
   confidence.
6. **Every step has reserved answers, and person steps always have a deadline.** `timeout`, `error` and `limit` exist on
   every step and are routable by name (Expect). The default for an unrouted `error` is to fail the flow, naming the step
   (ASL), never silence (jq `?`, Elvish `?()`). A person or agent step stores an absolute deadline in the journal (occam,
   not Erlang's restarting timer) and shows "waiting on @owner since 14:02" (BPMN user task, n8n Wait). Drop the `?` in
   `@owner.ask?` (section 4.1). High confidence.
7. **Draw the fix round as a zone, and draw args inside the node.** Shade the steps a cycle covers as one region with
   "round 2 of max 3" (Blender repeat zone, LabVIEW), keep one node per program across rounds with a round picker
   (ComfyUI `display_id`, Blender Inspection Index), draw back routes as short labeled stubs with counts (Node-RED link
   nodes, n8n), mark earlier rounds' values stale (n8n dirty nodes), draw args as text inside the node and inputs and
   answers as named ports (Blender, Unreal Branch), park a waiting token with a status badge (Node-RED), and replay real
   events without ever pacing the run (LabVIEW). Pair the graph with a table or timeline on one selection (Step
   Functions, Temporal). Medium confidence: this is the least tested by prior art at our scale.

## Where prior art says the sketch is wrong

1. **`?` in `@owner.ask?`.** Regex, jq, TypeScript and Rust readers read "optional" or "drop the error"; CSP and occam
   readers read "receive", the opposite direction (sections 4.1, 6.1).
2. **What `|` carries is unstated, and it reads as concurrent.** In POSIX, `|` runs both stages at once. In the sketch
   it means "on the main answer, go next", closer to `&&`. SNOBOL's "fall through on anything" and sed's "no label means
   end of script" show the cost of leaving the default implicit (sections 1.1, 3.1, 5.1).
3. **`.` has two meanings.** `review.check` is program plus entry input; `build.fix` is node plus input. It breaks when a
   program appears twice (section 10.3).
4. **Child lifetime is ambiguous.** "Starts each step as a child" plus routes into a running build's input conflict with
   the state-owns-child rule of SCXML and XState (section 7.1).
5. **No place for flow data.** Round count, last notes and the PR number need `vars` and a route-time mapping; without
   them a design drifts toward ASL's five filters, which AWS itself replaced (section 7.3).
6. **Newest wins plus routes gives duplicate moves** unless answers carry a number and moves are journaled (sections
   7.4, 8.3).
7. **`moves: 20` has no route and no human reading.** People think in rounds; prior art adds per-route caps and says
   where a hit cap goes (sections 2.3, 7.3).
8. **`#name` for a room clashes with `#` comments.** The fabsh v1 plan adopts tsh's grammar, where `#` starts a comment
   ([fabsh-v1-PLAN.md](../quests/fabsh-v1-PLAN.md), "tsh"), as in every POSIX shell, rc and fish. It is also the
   natural place for `after 24h -> #team.nudge`. This one comes from the repo, not from prior art.
9. **It is a labeled state machine with gotos, not a pipeline.** Not wrong, but the line mixes structured composition
   (`|`) with gotos (`->`), and Arrows say plainly that the cycle is not a composition (section 8.1). Name it so, and the
   checker's job (reachability, a path to an end, bounded cycles) follows from WF-net soundness.

The same tsh grammar already has `input=value`, `>output` and `<input` ([fabsh-v1-PLAN.md](../quests/fabsh-v1-PLAN.md)),
so named ports on a line are not new to fabsh. A route syntax should be read beside those, not invented apart.

## What this survey cannot tell us

- **Whether people and agents can read and write the line.** No prior art has a typed one-line graph with named routes,
  so nothing here measures it. Only a tryout can: hand a handful of flows to people and to agents, in line form and in
  data form, and count mistakes.
- **Where the line stops scaling.** Every editor turns to spaghetti at some size, and every text form gave up on people
  (Pd's indexes, Blueprint's clipboard). We do not know at how many steps or routes a person reaches for the edge-list
  fallback.
- **Whether named answers fit agents.** Agents give fuzzy answers. Whether a closed set of tags per program holds up, or
  needs an `other` answer, is untested.
- **What journaling every move costs** on the Ledger, in writes and in latency. Nothing here measured it.
- **Absence is not proof.** "No shell routes on named results" means none was found by five searches, not that none
  exists.
- **Sources not read directly:** Harel 1987 (fetch refused; points from memory, history confirmed by SCXML 3.10);
  Hughes 2000 (unreadable PDF; arrow claims rest on Control.Arrow, GHC and Paterson); Murata 1989 and Petri 1962 (Petri
  net definitions quoted from van der Aalst 1998); Thompson 1968 (403; claims rest on Cox); "The AWK Programming
  Language" (not read; awk rests on POSIX and local runs); the CSP book (read from a web archive copy with OCR gaps);
  the SNOBOL4 book (a 1968 scan, one `=` restored from the prose).
- **Claims from summaries or memory:** the Erlang, Control.Arrow, GHC and EWD 418 quotes came through a fetch tool that
  summarizes, so wording may differ slightly; LabVIEW quotes and some Unreal ones are from search excerpts of pages that
  render in JavaScript; Blueprint clipboard details, ComfyUI's on-canvas highlight, TouchDesigner's components and
  Prolog not undoing side effects are from memory.
- **Unchecked behaviors:** whether libavfilter really runs a cyclic filtergraph (only the doc sentence was checked);
  how es decides whether a rich return is true; whether jq 1.7 and 1.8's `//` catch left-side errors; whether Stately
  Studio turns code back into a diagram; Step Functions' exact graph colors; any KAT equivalence checker at our size.
