PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.

# fabsh flows: write, run, steer

**The question.** How does a person write, run and steer a typed flow inside fabsh, the shell? A flow routes one
program's answers to other programs' inputs, and the checker reads those routes the way TypeScript reads a call. This
prototype puts that language in a shell pane and tries four different shapes for it, switchable on one page.

**Where it comes from.** The syntax and type rules are the ones that won the composition test in
[`../compose/`](../compose/README.md): structural fit, renames in the line, and brands that say what a string means. The
older line parser is [`../fabsh/parse.ts`](../fabsh/parse.ts). The shell rules are the approved fabsh guideline
(`.kalfa/guidelines/programs/fabsh.md`), except its pipe rule: a pipe is now the simplest flow.

## Run it

Double-click `index.html`. It is plain browser JavaScript as classic `<script src>` files: no build, no server. To
serve it instead, `python3 -m http.server` in this folder and open `http://127.0.0.1:<port>/`.

- `?variant=A` to `?variant=D` picks a variant; the pill at the bottom center and the left and right keys cycle them.
- Variant A is built. B, C and D are stubs that say "coming"; each lives in its own `variant-x.js`, which another agent
  replaces.

| File | What it holds |
| --- | --- |
| `core.js` | The engine, on `window.Flow`: programs, parse, check, roles, completion, preview, and a run on a step clock. No DOM. |
| `switcher.js` | Mounts the variant named by `?variant=` and draws the pill. |
| `variant-a.js` | Variant A, "Classic shell with jobs". |
| `variant-b.js`, `variant-c.js`, `variant-d.js` | Stubs, to be replaced. |
| `index.html` | Loads `core.js`, the four variants, then `switcher.js`, into a 1200 by 800 pane. |

## The language

Spellings are placeholders. A flow is lines of steps; each step's braces route its answers.

```text
// land.fabsh: one ticket, from first push to done
args --ticket number

build --ticket $ticket as b    { pushed -> r.check, stuck -> stopped }
review.check --by @scout as r  { approved -> c.check, changes max 2 -> b.fix }
ci.check as c                  { green -> done, red max 3 -> b.fix { head: sha, notes: [log] } }
```

```text
script    = statement ((newline | ";") statement)*          `//` starts a comment
statement = "args" ("--" name type)+ | gate | chain
chain     = step ("|" step)*                                  `a | b`: a's one open answer to b's one input
step      = program ("." input)? ("--" flag value)* ("as" name)? block?
gate      = "all" "of" "(" step "." answer ("," step "." answer)* ")" "as" name block
block     = "{" (route (("," | newline) route)*)? "}"
route     = answer ("by" field)? ("max" N)? "->" target ("&" target)*
target    = ("done" | "stopped" | step "." input) mapping? ("within" duration)?
mapping   = "{" field (":" expr)? ("," field (":" expr)?)* "}"
expr      = path | "$" name | "text" | number | "[" expr ("," expr)* "]" | mapping
path      = name ("." name | "[]")*
```

Inside braces a newline is a space, so a route block can span lines. At the top level a newline ends a statement.

**The programs** are JSON Schema documents in `core.js` (`PUBLISHED`). `format` is the brand (`git.commit`, `person`,
`duration`). Each output lists which cases are `answers`; the rest are progress, which no route takes. An input with
`sentBy` is not routable: `runtime` (fabsh sends `started`) or `asked-person` (ask's `reply`).

| Program | Flags | Inputs | Answers (progress) |
| --- | --- | --- | --- |
| build (friend A) | `--ticket integer` | `started` (runtime), `fix { head: git.commit, notes: list of string }` | `pushed { head }`, `stuck { reason }` (writing) |
| review (friend B) | `--by person` | `check { head }` | `approved { head }`, `changes { head, notes }` (reviewing) |
| ci (friend C, Python) | none | `check { head }` | `green { sha }`, `red { sha, failed: integer, log }` (running) |
| ask | `--who person` | `question { text }`, `reply` (asked person only) | `yes`, `no` (waiting) |
| merge | none | `merge { head }` | `merged { head }`, `refused { reason }` |

Every step also answers `error { message }` (when it crashes), and `timeout { after }` when a route into it has
`within`. A saved script is a program too: it takes its `args`, takes `started`, and answers `done` and `stopped`.

**The rules the checker enforces**, each a diagnostic with a code:

| Code | When |
| --- | --- |
| `route-does-not-fit` | An answer does not fit the input. A route is a TypeScript call: `red -> b.fix` is `fix(red)`. Fields fit structurally, names count, extras are dropped, one value fits a list as a list of one. The hint writes the map, and a `fix` applies it. |
| `brand-unchecked` (warning) | One side has a brand and the other does not. Two different brands are an error. |
| `answer-not-routed` | An answer case has no route. Progress needs none. |
| `cycle-without-cap` | A loop where no route has a `max`. |
| `unknown-program`, `unknown-input`, `unknown-answer`, `unknown-step`, `unknown-flag`, `unknown-field`, `unknown-arg`, `unknown-type` | Each with a did-you-mean when one is close. |
| `reply-not-routable` | A route into ask's `reply`, or into the runtime's `started`. |
| `gate-member-routed` | A route from a gate member's answer: the gate takes all of them. |
| `pipe-ambiguous` | `a \| b` where a has not exactly one open answer, or b not exactly one input. |
| `arg-does-not-fit`, `arg-unchecked` (warning), `missing-arg` | A flag value against the program's args. `number` into `integer` is a warning, checked on arrival. |
| `answer-routed-twice`, `duplicate-step`, `by-twice`, `key-unbranded` (warning), `within-on-end`, `gate-field-clash`, `map-twice`, `map-list-kinds`, `syntax` | The rest. |

## The engine API (`window.Flow`)

Every view reads one analysis of the text, cached by text. Colors, Tab, carets and did-you-mean never read the line on
their own.

### Shared shapes

```js
// A span: one token of the line with its role. Every span of the text gets one.
{ from, to, text, role, reason?, info?, err? }
// role: program | step | input | answer | flag | value | keyword | op | punct | comment | field | type
//       | job | verb | agent | text | unknown
// reason: why it is unknown, in words ("there is no step `r` on this line. Did you mean `b`?")
// info:   a short note for a tooltip ("--ticket: integer", "step b, runs build")
// err:    'error' | 'warning' when a diagnostic covers it

// A diagnostic.
{ code, severity: 'error' | 'warning' | 'note', from, to, message, hint?, fix?, whole? }
// fix:   { from, to, text } to replace in the line; applying it is the hint, done
// whole: true when it is about the line as a whole (no caret)

// env: what the prompt knows beyond the line. All optional.
{ jobs: { t7: run, ... }, agents: ['@scout'], people: ['@owner', '@scout'], me: '@owner' }
```

### Reading a line

- **`Flow.roles(text, env?)`** returns spans for coloring, in order. Shell words (`jobs`, `t7.b.fix --notes "x"`,
  `@scout why?`) get roles too.
- **`Flow.check(text, env?)`** returns `{ ok, kind, diagnostics, flow?, command? }`.
  - `kind` is `'flow'`, `'empty'`, or a shell word: `'help' | 'clear' | 'programs' | 'jobs' | 'status' | 'stop' | 'fg' |
    'save' | 'send' | 'reply' | 'message'`.
  - `flow` (only when `kind` is `'flow'` and there are no errors) is the flow data below.
  - `command` (for a shell word) holds what it names: `{ job, step?, input?, value?, answer?, name?, agent?, words? }`.
    A `send` reports a missing branded field as a `note` when the run can fill it from the current round.
- **`Flow.needsMore(text)`** is true while a `{` is open or the text ends in `|`, `->`, `&`, `,` or `(`: Enter should
  start a new line.
- **`Flow.complete(text, cursor, env?)`** returns `{ from, to, prefix, slot, items, hint }`. Replace `text[from..to]`
  with an item's `insert`.
  - An item is `{ label, insert, kind, detail, note, fit? }`; `fit` is `'fits' | 'warn' | 'map'`.
  - `slot` says what the cursor expects: `start`, `program`, `flag`, `flag-value`, `new-name`, `answer`, `route-mod`,
    `target`, `target-input`, `map-field`, `map-value`, `key-field`, `type`, `member`, `member-answer`, `job`,
    `job-step`, `job-input`, `send-field`, `reply`.
  - After `->`: only inputs the answer fits, best first. A clean fit, then a fit with a warning, then a fit with a map
    (its `insert` carries the map, ranked by how many of the answer's fields it uses). `done` and `stopped` last. Each
    item's `note` says why it fits.
  - After `as b {`: the answers of `b` with no route yet. After `--`: the flags with their types. After a flag: the
    `$args` that fit, and people for a `person` flag. After `as`: no items, a `hint` that a new name has nothing to
    complete.
- **`Flow.preview(text)`** returns `{ nodes, edges, key, diagnostics }`, tolerant of a half-typed line.
  - A node is `{ id, kind: 'step' | 'gate' | 'end', label, program?, known, input?, args?, answers?, progress?, open,
    timeout?, member?, members? }`. `open` lists answers still unrouted.
  - An edge is `{ from, answer, to, input, kind: 'route' | 'pipe' | 'member' | 'end', max, within, by, map, status:
    'ok' | 'warn' | 'error', loop, notes }`. `loop` marks edges in a loop with no cap.

### Programs and scripts

- **`Flow.programs()`** and **`Flow.describe(name)`** return `{ name, version, by, host, args, inputs, answers,
  progress, script, published }`, types written the way a person reads them (`{ head: git.commit }`).
- **`Flow.define(name, text)`** saves a clean line as a script: `{ ok, diagnostics, program }`. After it, `name` is a
  program everywhere: in roles, check, completion and run. Its `done` and `stopped` answer the fields their routes
  share; a warning says so when the shapes differ.
- **`Flow.samples`**: `firstTry` (three errors), `land` (clean, one warning), `keyed` (rounds by head, a gate, an ask
  with `within`), `pipe`, `replyRoute` (an error).
- Helpers: `Flow.fits(valueTy, inputTy)`, `Flow.show(ty)`, `Flow.read(jsonSchema)`, `Flow.fmt(value)`,
  `Flow.injections`, `Flow.verbs`.

### Flow data (what `check` returns as `flow`)

```js
{
  text, lone, name,                // lone: one step, no braces; its answers come back to the shell. name: its `as`.
  args:  { ticket: { type: 'number', ty } },
  steps: { b: { program: 'build', version: '1.0.0', input: null, args: { ticket: { arg: 'ticket' } }, timeout: null } },
  gates: { g: { members: [{ step: 'r1', answer: 'approved' }], answers: { met, unmet } } },
  routes: [{ id: 'c.red', from: 'c', answer: 'red', max: 3, by: null, text,
             sends: [{ to: 'b', input: 'fix', map: { head: { path: ['sha'] }, notes: { list: [{ path: ['log'] }] } }, within: null }] }],
  key:   { step: 'b', answer: 'pushed', field: 'head', brand: 'git.commit' } | null,
  start: ['b'],                    // steps whose program takes `started` and whose line names no other input
  ends:  { done: [{ ty, from }], stopped: [...] },
}
```

### Running

**`Flow.run(flow, args?, { seed = 42, name })`** returns a run. A lone step of a saved script runs the script itself,
so `land --ticket 7 as t7` gives a job whose steps are `t7.b`, `t7.r`, `t7.c`. A script inside a bigger flow runs as
one step with a child run; its events come through as `child` events. It throws, with `code: 'missing-arg'`, when the
flow's args are not all given.

The run is driven by a step clock: nothing happens until you call `tick()`. The fake programs are deterministic for a
seed and the same sequence of human actions.

| Method | Does |
| --- | --- |
| `run.tick()` | One tick: due events from outside (reruns, repeats), then sends arrive, then each step works. Returns the state. |
| `run.send(step, input, value, { by })` | A person sends by hand, checked against the input's type. A missing branded field (`head`) is filled from the current round and reported in `filled`. Returns `{ ok, diagnostics, filled, value }`. |
| `run.reply(step, 'yes' \| 'no', { as })` | Only for an ask step, only as the asked person, only while it waits. |
| `run.stop(why?)` | Ends every step it started; sends on the way are dropped and counted. |
| `run.inject(type \| { type, step? })` | An awkward case. Returns `{ ok, state }`; `ok` is false when it could not apply now, and a `fact` event says why. |
| `run.state()` | A plain copy of the whole state, below. |
| `run.on(fn)` | `fn(state, freshEvents)` after every change; returns an unsubscribe function. |
| `run.quiet()` | True when the run has ended and nothing more will happen. |

The awkward cases (`Flow.injections`):

| Case | What happens |
| --- | --- |
| `ci-rerun` | CI goes green, then a rerun says running, then red on the same sha. |
| `repeat-push` | build sends the same `pushed` twice; the second is dropped by key. |
| `late-approval` | build gets one more fix and pushes a new head; then an approval for the old head arrives. |
| `person-away` | The asked person never answers. With `within`, ask answers `timeout`; without it, it keeps waiting. |
| `host-restart` | Every step resumes from its journal, sends on the way are kept, and ci comes back as 2.0.0 (`red.failed` is now text). Each route from ci is re-checked; one that no longer fits is held. |
| `step-crash` | The busiest step answers `error`; unrouted, the run stops. |

The state:

```js
{
  name, tick, status: 'running' | 'done' | 'stopped', end: { kind, value, why, t } | null, seed, quiet,
  round: { by: 'b.pushed by head', n, value, seen: [...] } | null,
  steps: [{ name, program, version, args, status: 'idle' | 'working' | 'waiting' | 'answered' | 'stopped' | 'crashed',
            case, value, round, handled, owed, journal, inbox, waitingFor, question, child }],
  gates: [{ name, members, got, decided }],
  caps:  [{ id, route, max, used, left }],
  pending: [{ id, from, to: 'r.check', value, at }],
  held: { routeId: why },
  declarations: { build: '1.0.0', ci: '2.0.0', ... },
  trace: [event, ...],
}
```

An event is `{ seq, t, kind, says, ... }`. `says` is a plain sentence any variant can print as it is. The kinds:
`start`, `arrive`, `progress`, `answer`, `send`, `reply`, `fact`, `inject`, `restart`, `declaration`, `stop`, `end`,
`child`. An `answer` also has `step`, `case`, `value`, `round`, `note?`, and a `mark`:

| Mark | Meaning |
| --- | --- |
| `routed` | Sent on (`to: ['r.check']`, `cap: { used, max }` when the route has a max). A route takes each answer once. |
| `late` | About an older round's key than the current one: recorded, never routed. Only with `by`. |
| `dropped` | The same key again, the same answer again, nothing asked for it, a gate that already decided, or the run already ended. `why` says which. |
| `unrouted` | No route, a `max` used up, or a held route. The run stops. |

### What a run decides, so variants agree

- A step answers once per input it takes. An answer nobody asked for is dropped.
- With `by head` on a route, each new head starts a round. An answer whose branded field (`git.commit`) names another
  head is late. The same head again is dropped by key.
- Without `by`, the same answer with the same value as last time is dropped by key, and a late approval is routed (a
  `fact` says the run could not tell).
- A gate takes every non-progress answer of its members. `met` when each member gave its listed answer; `unmet` as soon
  as one gave another. Answers after that, in the same round, are dropped.
- A send arrives one tick after it is made.

## Variant A: Classic shell with jobs

The bash and fish model. A scrollback and a prompt that follows it.

- Typing is colored live from `Flow.roles`. An unknown name is red with a wavy underline, and the live diagnostics under
  the line say "error" in words, so color is never the only cue.
- Under the line, debounced: each diagnostic with its caret, its hint, and an "apply" button for its `fix`.
- Tab opens a completion list from `Flow.complete` (one item is taken at once). A `{` left open makes Enter start a
  new line; Shift+Enter always does.
- Enter on a clean line runs it as a job: `[1] t7 started`. A line with `args` is a script: fabsh says to `save` it and
  run it by name.
- Events print as log lines as the clock ticks. Pause, step, speed and seed sit in the bar.
- Words: `jobs`, `t7`, `t7.b`, `t7.b.fix --notes "..."`, `t7.a yes` (you are @owner), `stop t7`, `fg t7`, `save land`,
  `land --ticket 7 as t8`, `programs`, `help`, `clear`, `@scout ...`. Ctrl-C clears a typed line, or stops the
  foreground job when the prompt is empty.
- The awkward-case strip calls `run.inject` on the foreground job. The state panel on the right shows that job whole on
  every change: steps, round, gates, caps, sends on the way, held routes, declarations and the full trace with marks.
- Up walks the history, which starts with the three sample scripts, so the first Up shows the first try.

## For the agents building B, C and D

- Register `window.Variants.B = { name, mount(root, Flow) }` in `variant-b.js`; return a cleanup function from `mount`
  that stops your timers and runs and removes your styles.
- `root` is the 1200 by 800 pane, sized by its id. Style inside it; do not set its size.
- Read everything through `Flow`: never parse a line yourself. Drive runs with your own clock (`tick()`), and pass
  `env.jobs` so roles, check and completion know your jobs.
- Keep fabsh's own sentences sans and what a person types mono.

## What this cannot tell us

- No person has used it. Every check was a script in a browser and in Node.
- The fake programs decide by a seeded random number, tuned so seed 42 shows a review round and two red CI runs. Real
  timing, real CI and real people are not in it.
- Opening `index.html` over `file://` was not tried in a browser here (the test browser refuses `file:`). The page
  loads only classic scripts and fetches nothing, so it should work; `history.replaceState` is wrapped in case a browser
  refuses it there.
- One variant of four exists. Whether a shell is the right home for a multi-line flow at all is what B to D are for.
