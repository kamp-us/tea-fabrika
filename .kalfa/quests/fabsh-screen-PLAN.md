# Plan: build fabsh's screen, the approved guideline page S1 to S19 (screen ticket 3570, page pull request 3637)

Ticket https://github.com/kamp-us/tea-fabrika/issues/3570, its progress note
https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7762434459 (rulings 1 to 8u), and the page
`.kalfa/guidelines/programs/fabsh-screen.md` from https://github.com/kamp-us/tea-fabrika/pull/3637, approved
2026-12-16. There is no build ticket yet: it is filed once the owner says yes to this plan. Version: new work in
`kalfa/` and `fabrika/`. `frozen/` is not touched and nothing builds on it. Read against `origin/main` at `4c9249d1b`.

The prototype is a throwaway on branch `umut/try-fabsh-color-tokens` at commit `473ba124c`
(`fabrika/prototype/fabsh-try/`: `fabsh-try.mjs`, `README.md`, `complete-check.mjs`). The build rewrites what it
showed. It takes no code from it. The 16 measured dark shades of decision 0151 are data, not code, and are taken from
its theme lab as values.

**The doubt, at the top (70%): which terminal library.** I recommend none for drawing: a pure painter of our own on
Effect's `Terminal` service. The known way is Ink, whose `<Static>` the page's S2 cites, and Ink 8.0.0 already does
what our painter must do (rows printed above a live part, bracketed paste, an IME cursor, resize). My reasons and the
switch rule are under "The terminal library". The pure core is the same either way, so a wrong pick costs one slice
(about 400 lines), not the build.

```text
the whole idea: three pure functions and one thin edge
  rows      (event, reader, cast)                  -> one printed row, never changed again          S2 to S6, S8 to S11
  bottom    (waiting questions, line, settings)    -> the rows above and below the prompt          S7, S16, S17 to S19
  complete  (line so far, room's names and lines)  -> what Tab fills, the list, the faint guess    S10, S17, S18
  edge      keys, paste, size in; bytes out, in a terminal the person already has (ruling 8o)
```

## The answer

- **One new package, `@kalfa/fabsh` (`kalfa/fabsh/`), next to its glossary.** Its root entry is pure: the screen's
  input schemas, rows, bottom rows, the one parse of a line, completion and the prompt's tea machine. `./node` is the
  terminal edge. `./memory` is an in-memory room, the stand-in that tests and a person's try run on. 3572 already
  fixes that "fabsh, the shell and its language, is one package, `kalfa/fabsh`". 75%.
- **The pure parts depend on none of the five open tickets (85%).** They take the screen's own input: events, the
  cast with each actor's starter, and who may answer each question, as plain data. Where that data comes from waits:
  rooms and the permission check on 3572, a process's starter on the kernel (0142 says it is not sized), activity on
  presence. Checked against the code: `kalfa/program` carries no sender and no starter today, and
  `libfabrika/src/rooms/` holds only a glossary. So the pure core must not import them, and it does not need to.
- **A real room waits.** It waits on 3572, on the laptop host that the map says "is not designed" and has no ticket
  (Findings 1), and on the kernel pieces the map lists. It does not wait on 3510, 3511 or 3516. The tile (3633) is
  not promised here.
- **The first run draws with plain terminal output (8o), and every step prints as its own row (8p).** Only the bottom
  rows change. Look-back waits for the owner's word on smaller call 17.
- **Dark only (8i, 8t), and no screen reader work (8n).** The light look's token values are filled from the theme
  lab's draft so the token build passes, and nothing offers the light look in the first run.

## The 19 principles: which become laws

The PR's Kind column is the start. Where I disagree, the last column says why. A law's test title is the principle's
own words, as the guidelines skill asks, such as `it("S2: a printed row never changes")`.

| | Principle | PR kind | Here | Laws (below) and slice | Why, where I differ |
|---|---|---|---|---|---|
| S1 | for the first run, the pane is an old school terminal | taste | law, in part | L1, L41, L42; slices 1, 4 | Columns in cells and the prompt naming the room are countable, and the try broke the first. The font is the terminal's: nothing to build |
| S2 | plain lines are the floor, a printed row never changes | law | law | L2, L3; slices 1, 3, 4 | |
| S3 | view source | law | law | L4, L5; slice 1 | |
| S4 | quiet when fine | law | law | L6, L7, L8; slices 1, 3 | |
| S5 | a line is as loud as it concerns you | law | law | L9, L10; slice 1 | The screen reader half (one proposal) is parked by 8n |
| S6 | four kinds of line, and only a question waits | law | law | L11, L12; slice 1 | That a notice and a step read apart by their words stays taste: their words are the flow's |
| S7 | a waiting question is held above the prompt, with a key | law | law | L13 to L18; slice 3 | |
| S8 | a refusal stays with whoever sent the line | law | law | L19 to L22; slices 1, 2, 3 | Who sees an edge's refusal is not decided (0143), so no law covers it |
| S9 | an ending says how and why | law, taste for a restart | law | L23 to L25; slices 1, 5 | "A restart is said once" is countable, so it is a law too |
| S10 | a name that is used carries `@` | law | law | L26, L27; slice 2 | |
| S11 | who is behind a line is always said | law | law | L28; slice 1 | How several names are spelled is a lean (`ada + scout`, 0149's placeholder) |
| S12 | the process list keeps name, id and life apart | law | law, waits in part | L29; slice 6 | How a life is spelled is smaller call 14, not ruled |
| S13 | a working sign passes | law | law, waits | L30; slice 7 | Where the sign sits and its words are not designed: owner question 3 |
| S14 | color is a token, a color that must leave sits only where it can be repainted | law and lint | law and type | L31, L32; slices 1, 4, 5 | No lint: a tone is a closed union, so the core cannot hold a raw color. The type holds it |
| S15 | an actor's color comes from the person who started it | law | law | L33, L49, L50; slices 1, 5 | |
| S16 | only the question that Tab answers wears your turn | law | law | L34; slice 3 | |
| S17 | Tab fills what is sure, and Enter is exact | law | law | L35 to L38; slices 2, 3 | |
| S18 | the faint guess learns from the room | law | law | L39; slices 2, 3 | |
| S19 | where the list sits and how it opens are settings | law | law | L40; slices 3, 4 | |

Not codified, each with why: the font and size (S1, the terminal's own config), the shade values themselves (taste,
measured by the token build's contrast law instead), the words a flow uses for its steps (the flow's), anything a
screen reader hears (8n), the light look (8t).

## User stories for the build ticket

One per codified principle, for the ticket's spec until each is built:

- As ada, I see every row of the room once, in time order, and no row changes after it prints (S2, S3).
- As ada, a line of mine that is taken prints nothing of its own, and a row about me is louder than one that is not
  (S4, S5).
- As ada, only a question waits on me, it sits above my prompt with the line that answers it, and Tab steps through
  the waiting ones (S6, S7, S16).
- As ada, a line of mine that is refused shows its no under it, on my screen only, with one guess (S8, S10).
- As noor, when a flow ends I see how, why and who stopped it, and that its name is free (S9).
- As noor, every row says everyone behind it, and its color says whose it is (S11, S15).
- As ada, `ps` tells two runs under one name apart (S12), and a typing sign goes away by itself (S13).
- As ada, Tab fills only what is sure, Enter sends exactly what I see, and the faint guess comes from my lines and
  then the room's (S17, S18), wherever my settings put the list (S19).

## How others do it

- **Elm.** The view is a pure function of the model, and a message that changes nothing draws nothing new. Here the
  bottom rows are the view. A printed row is output the model no longer owns, so it leaves the machine as a Cmd
  (page S2, Elm line). tea 0.40.1's `defineMachine` and its testing helpers `expectCmdSequence` and
  `expectReplayDeterministic` are what the laws use (read in `node_modules/@demlik/tea/docs/reference/`).
- **Erlang/OTP.** A process ends with an exit reason. A supervisor ends its children in reverse start order and then
  itself, and the observer lists each process by its Pid (page S9, S12; decision 0141's checked pages). That order is
  why a flow's ending row comes after its steps' rows (call C11).
- **Ink 8.0.0** (npm, read this session): `<Static>` "permanently renders its output above everything else", `usePaste`
  turns on bracketed paste, `useCursor` places the cursor for an IME, and `incrementalRendering` redraws only changed
  lines. It warns: "When the terminal is resized narrower, ghost lines may briefly appear".
- **Node's readline**, which Effect's `NodeTerminal` uses. Run here on Node 26.13.0: Shift+Tab arrives as `tab` with
  `shift`, a paste arrives as `paste-start`, its keys one by one (an `enter` among them), then `paste-end`, and an
  Escape followed within 50 ms by a key arrives as that key with `meta`.
- **fish and readline** for completion and the faint guess, **WeeChat** for the four loudness levels, **Discord** for
  the typing sign that expires, **NO_COLOR** for color off: each is cited in the page's Why lines and its research
  files.

## The terminal library

**Recommendation (70%): no drawing library.** The edge is Effect's `Terminal` service (`effect` 4.2.1, with
`NodeTerminal.make` from `@effect/platform-node` 4.2.1, both in the lockfile) for keys and size, `string-width` for
cells, and a painter of our own: a pure function from the last frame and the next one to the bytes that get there.

Why:

- **The view has to be plain data anyway.** The same rows go to a terminal, to a log file (L46), to `log @t7`, to
  look-back and later to the tile. With Ink, React components would be a second view over those rows.
- **A pure painter runs on any node.** `(frame, frame, size) -> bytes` runs in tests, on Node and later in the brain or
  a tab, which "protocols first, and a browser is always a client" asks of every boundary. Ink needs Node streams.
- **Modes are resources in a scope.** Raw mode, bracketed paste and the cursor are acquired and released by Effect, as
  `fabrika/AGENTS.md` asks. Ink manages them itself.
- **No new runtime.** Ink brings React's reconciler, yoga's WebAssembly and 24 direct dependencies, and takes Tab and
  Shift+Tab for its focus manager and Ctrl+C for exit until each is turned off.

Cost: we own about 250 lines Ink already has (counting wrapped rows by cells, moving the cursor inside the bottom
rows, a repaint after resize). `effect/Terminal` and `NodeTerminal` are marked `@stability unstable` in 4.2.1, and
`NodeTerminal`'s default ends key input on Escape, Ctrl+C and Ctrl+D, so fabsh must call `NodeTerminal.make(() =>
false)`. Its Escape timeout is a fixed 50 ms.

**The switch rule.** The painter's laws (L2, L42 to L45) run on `@xterm/headless` 6.0.0, not on our painter's own
account of itself. If they are still red after one agent day, or the painter passes 400 lines, the edge moves to
Ink 8.0.0 (peer React `>=19.3.0`; the catalog has 19.3.1), with `<Static>` fed by the same printed rows. The core and
every other law stay.

Version facts: `string-width` 8.3.0 is in the lockfile only through `yargs` 18.2.0, so it gets a catalog entry (npm's
newest is 9.0.0, Node 22 and up). `@xterm/headless` is not in the lockfile; the catalog already pins `@xterm/xterm`
6.0.0, so the headless build of the same version goes in as a dev dependency. `fast-check` is 4.10.2 and
`@effect/vitest` 4.2.1.

## What of the older plan still holds

`.kalfa/quests/fabsh-v1-PLAN.md` planned fabsh v1 for `next/`: today's terminal rebuilt in a tile of ghostty-web,
with tsh's grammar and twelve built-ins. Its tile, its `process.keys` and `process.screen` frames, its jobs, `attach`,
`tell`, `;`, `&&` and the shared history file do not carry over: 0138 and 0141 replaced the grammar and the words, and
8o moved the first run out of the tile. What holds:

- Cells counted, not characters, for wide characters and emoji (its "Cells counted as Ghostty counts them").
- A pasted newline never runs a line (its bracketed paste row, bash 5.1's default).
- Keys named by readline's own command names, and Ctrl-C clears the line and touches no process (also 0138).
- The reader and the line editor as pure code with their laws, before anything is on screen (its slice S1).
- One parse that colors, completes and refuses (its "the check", now the fabsh page's "One grammar, and every view
  reads it").

## The shape

All sketches. Names from the glossaries: Actor and Name (fabsh), Question, Notice, Refusal, `ended`, Released,
Typing indicator and Activity (rooms). New words are under "Words".

### The screen's input

```ts
// sketch: kalfa/fabsh/src/screen/Event.ts, Effect Schema, every union tagged _tag
// a process id or a person's id, never a name
const ActorId = Schema.String.pipe(Schema.brand("@kalfa/fabsh/ActorId"))

// Who an actor is, for color (0151) and for `ps` (S12). A kind exists here only for color: a person holds a hue.
const Actor = Schema.Union([
  Schema.TaggedStruct("Person", { id: ActorId, name: Name }),
  Schema.TaggedStruct("Started", { id: ActorId, name: Schema.Option(Name), starter: ActorId, startedAt: Instant }),
  Schema.TaggedStruct("Unstarted", { id: ActorId, name: Schema.Option(Name) }),        // fabsh itself, the root's
])

const Senders = Schema.NonEmptyArray(ActorId)          // everyone behind a message (0143), the first is who typed it

const RoomEvent = Schema.Union([
  Schema.TaggedStruct("Typed",    { at: Instant, senders: Senders, line: Schema.String, to: Schema.Option(ActorId) }),
  Schema.TaggedStruct("Talk",     { at: Instant, senders: Senders, text: Schema.String }),             // a `#` line
  Schema.TaggedStruct("Step",     { at: Instant, flow: ActorId, step: Name, words: Schema.String,
                                    outcome: Schema.Option(Schema.Literals(["done", "stuck"])),      // passed, failed
                                    attempt: Schema.Int }),                           // S4: shown when > 1
  Schema.TaggedStruct("Question", { at: Instant, id: QuestionId, flow: ActorId, words: Schema.String,
                                    answer: Schema.String,                     // the line that answers it, "@t8 raise"
                                    answerers: Schema.Array(ActorId),          // from the permission check, 3572
                                    spend: Schema.Option(Spend) }),            // 8r: { from: Money, to: Money }
  Schema.TaggedStruct("Closed",   { at: Instant, question: QuestionId,
                                    how: Schema.Union([Answered, Withdrawn]) }),  // answered, or its flow is gone
  Schema.TaggedStruct("Notice",   { at: Instant, from: ActorId, words: Schema.String }),
  Schema.TaggedStruct("Refusal",  { at: Instant, line: Schema.String, reader: ActorId,  // shown to its sender alone
                                    failed: ActorId, reason: Schema.String, guess: Schema.Option(Schema.String) }),
  Schema.TaggedStruct("Ended",    { at: Instant, actor: ActorId, how: EndHow, why: Schema.Option(Schema.String) }),
  Schema.TaggedStruct("Restarted",{ at: Instant, actor: ActorId, life: Schema.Int }),
  Schema.TaggedStruct("Released", { at: Instant, name: Name, actor: ActorId }),
])
// EndHow: done | stopped (by ActorId) | killed (by ActorId) | stopped (why, a script's ending) | crashed (exit reason).
// `done` is ended well; every other case is ended badly (S9).

// Not a RoomEvent, so it cannot reach the log (S13, a type law):
const Activity = Schema.TaggedStruct("Activity", { actor: ActorId, doing: Schema.Literals(["typing", "working"]),
                                                   since: Instant })
```

`at` is the event's `arrivedAt`, the referee's clock (`fabrika/AGENTS.md`). The amount on a question (8r) is a fact
the flow must record when it asks: the flow program's build owes it (Findings 3), and a flow that spends without
saying so shows no amount.

### The output

```ts
// sketch: kalfa/fabsh/src/screen/Row.ts
type StayTone = "plain" | "faint" | "done" | "stuck" | { _tag: "Actor"; family: Family; shade: Shade }
type LeaveTone = "running" | "turn" | "turn-quiet"          // only on rows that can be repainted (S14)
interface Text<T> { readonly value: string; readonly tone: T }
interface PrintedRow { readonly texts: ReadonlyArray<Text<StayTone>> }             // the type holds S14's first half
interface BottomRow  { readonly texts: ReadonlyArray<Text<StayTone | LeaveTone>> }

type Loudness = "hum" | "say" | "tell" | "call"
const classify: (event: RoomEvent, reader: ActorId) => Option<Loudness>   // None: not for this reader (a refusal)
const print:    (event: RoomEvent, reader: ActorId, cast: Cast, settings: RowSettings) => Option<PrintedRow>
```

The row's columns: the time `HH:MM` in the reader's zone, the name column (`fabsh.name-width`, 8 cells, then a
space), the sign, the words. Signs: `>` a typed line, `#` talk, `?` a question, `·` a step, a notice, a refusal and
ended well, `!` ended badly (the try's, page S6 and S9).

### The prompt's machine

```ts
// sketch: kalfa/fabsh/src/prompt/Prompt.ts, a tea machine (defineMachine)
interface Model {
  readonly reader: ActorId
  readonly room: RoomName                         // the prompt names it: "land-7> " (8t, call 7)
  readonly cast: Cast                             // actors and starters, grown by events
  readonly waiting: ReadonlyArray<Question>       // open questions this reader may answer, oldest first
  readonly lines: ReadonlyArray<LineSeen>         // typed lines in this room, for the faint guess and the list order
  readonly editor: Editor                         // the line, the cursor, an open list, a paste in progress
  readonly stuckOnce: boolean                     // S8: the prompt wears stuck until the next line
  readonly activity: ReadonlyArray<Activity>
  readonly settings: ScreenSettings
  readonly size: { columns: number; rows: number }
  readonly now: Instant
}
type Msg =
  | { _tag: "Arrived"; event: RoomEvent } | { _tag: "Key"; key: Key } | { _tag: "Paste"; text: string }
  | { _tag: "Resized"; columns: number; rows: number } | { _tag: "Ticked"; now: Instant }
  | { _tag: "Answered"; result: Taken | Refused }                 // the room's answer to a line this prompt sent
  | { _tag: "Felt"; activity: Activity } | { _tag: "SettingsRead"; settings: ScreenSettings }
type Cmd = { _tag: "Print"; rows: ReadonlyArray<PrintedRow> } | { _tag: "Send"; line: string } | { _tag: "Exit" }
const view: (model: Model) => { rows: ReadonlyArray<BottomRow>; cursor: { row: number; column: number } }

// The lit row is derived, never stored: the waiting question whose `answer` equals the line (S16, 8q).
const lit = (m: Model): Option<QuestionId> => findFirst(m.waiting, (q) => q.answer === m.editor.line)
```

Deriving the lit row settles two things the try kept by hand: a hand-typed answer lights its row, and when noor
answers t7 first, ada's line `@t7 fix` lights nothing, so the accent goes back to the top row at rest.

### The one parse, and completion

```ts
// sketch: kalfa/fabsh/src/line/Read.ts
// The fabsh page: "Colors, Tab, refusals and did-you-mean all read the same parse."
type Role = "program" | "word" | "flag" | "value" | "name" | "new-name" | "talk" | "unknown"
interface Part { readonly from: number; readonly to: number; readonly role: Role; readonly reason: Option<string> }
const read: (line: string, room: Names) => { kind: LineKind; parts: ReadonlyArray<Part> }
// LineKind from the first thing on the line (0138): input (@name), talk (#), use (from, use), word (the six), program
// A name is [A-Za-z][A-Za-z0-9_-]* after @, so `@t7:` reads as the name t7 and then `:` (call C7).

// kalfa/fabsh/src/line/Complete.ts
const complete: (line: string, cursor: number, room: Names) => Completion
type Completion =
  | { _tag: "Fill"; line: string; cursor: number }               // one fits: the whole word and a space
  | { _tag: "Share"; line: string; cursor: number; list: ReadonlyArray<string> }   // the shared start, then the list
  | { _tag: "Hint"; words: string }                              // after `as`: "a new name"
  | { _tag: "Nothing" }
const suggest: (wrong: string, room: Names) => Option<string>    // the one guess for a refusal: a capital, then a typo
const guess: (line: string, reader: ActorId, lines: ReadonlyArray<LineSeen>, from: "room" | "own" | "off")
  => Option<{ rest: string; whose: Option<ActorId> }>
```

`read` and `suggest` are the name part of fabsh's own early check (0138), not a second copy: the language build
extends this module. The receiver's check at its door waits on 3572.

### The edge

```ts
// sketch: kalfa/fabsh/src/node/Terminal.ts, entry point @kalfa/fabsh/node
const paint: (before: Frame, printed: ReadonlyArray<PrintedRow>, after: Frame, theme: Theme, size: Size) => string
// Frame: the bottom rows and the cursor as last drawn. The bytes: go to the top of the bottom rows, clear them, write
// the new printed rows, write the bottom rows, place the cursor. Each width is counted in cells (string-width).
const open: (seat: Seat, theme: Theme) => Effect<void, TerminalLost, Terminal | Scope | SettingsOf<ScreenSettings>>
// Not a TTY: printed rows only, plain, one per line (L46). NO_COLOR: no color codes (L47).

// kalfa/fabsh/src/Seat.ts, the contract only (a service file holds only its contract)
class Seat extends Context.Service<Seat, {
  readonly events: Stream<RoomEvent>                         // the room as this reader may read it, in log order
  readonly activity: Stream<Activity>
  readonly send: (line: string) => Effect<Taken | Refused>   // 0138's door: waits until taken or turned down
}>()("@kalfa/fabsh/Seat") {}
```

`@kalfa/fabsh/memory` is a Seat in memory that plays a script of events on a timer and takes answers, `#` lines and
`stop`. It is the stand-in for every law and for a person's try. The real Seat waits (slice 9).

### Settings

Declared once with `@kalfa/config`'s `Setting.make`, in `kalfa/fabsh/src/Settings.ts`. The host names the app and so
the file; fabrika's entry uses `fabrika`. Each is a live setting with person and repo scope.

| Key | Values | Starts | Source |
|---|---|---|---|
| `fabsh.questions` | a whole number, 1 or more | 3 | 8k |
| `fabsh.list` | `below`, `over`, `row`, `inline` | `below` | 8g, 8s |
| `fabsh.open` | `tab`, `at`, `all` | `tab` | 8g, 8s |
| `fabsh.guess` | `room`, `own`, `off` | `room` | 8s |
| `fabsh.name-width` | cells, 4 or more | 8 | "every limit is a setting"; the try's 8 |
| `fabsh.typing-expiry` | a duration | `10 s` (Discord) | slice 7, waits on owner question 3 |

Not settings, each with why: the signs and the columns' order (one look for the room, ruled with the page); a
capital (8g: never a setting); the keys (they are rows of one key table, `fabsh.next-question: tab`, as
`foundations/keys.md` says; a person's overlay comes with the keys file, not here, call C14).

### Theme

`@kalfa/fabsh` ships no color values. The edge takes a `Theme`, a map from each tone to a color, and with none it
prints plain. fabrika's entry passes the dark look built by `@kampus/fabrika-design`, whose token files gain the 16
actor shades (four families of four, numbered, not named for hues, as the theme lab found) and fabsh's own component
tokens for the typed line's roles, which point at semantic ones (ruling 5). The token build must accept an owner
with no stylesheet (progress note point 6).

## One value traced

The room `land-7`. ada and noor are people. forge was started by ada, scout by noor. Two flows run at once, with a
repeat, a crash and restart, a race, a stop and a name taken again. Printed rows are shown once; the third column says
what differs on the other screen.

```text
event (arrivedAt)                      ada's screen                                           noor's screen
01:10 Typed ada "land ... as t7"       01:10  ada      >  land --ticket 7 --builder @forge    same row, say
                                                          --reviewer @scout as t7
01:10 Step t7 started (attempt 1)      01:10  t7       ·  started: builder, ci, reviewer,      same, hum
                                                          merger                       (t7 wears ada's shade 3)
01:11 Typed noor "land ... as t8"      01:11  noor     >  land --ticket 8 as t8               same
01:12 Step t7 builder running          01:12  t7       ·  builder: running     (plain: S14)   same
01:13 Step t8 builder running          01:13  t8       ·  builder: running                     same (noor's shade 3)
01:44 Step t7 ci failed, attempt 1     01:44  t7       ·  ci: failed footer.spec.ts:41, back to builder  (stuck tone)
01:46 Ended forge crashed              01:46  forge    !  ended: crashed (exit: timeout)      same
01:46 Restarted forge life 2           01:46  forge    ·  restarted, life 2   (said once)    same
01:52 Step t7 ci running, attempt 2    01:52  t7       ·  ci: running, try 2   (S4: only now) same
01:58 Talk noor "@scout is ... c11?"   01:58  noor     #  @scout is the footer fix in c11?  same
01:58 Talk noor, the same again        01:58  noor     #  @scout is the footer fix in c11?  same, no count (S4)
02:14 Question q7 t7, answerers        02:14  t7       ?  ada or noor: fix the 2 notes, or land as is?
      [ada, noor], answer "@t7 fix"    bottom: ? <tab> @t7 fix   noor may too   waiting 0m   noor: a call too,
                                                                                            "ada may too"
02:31 Question q8 t8, answerers [ada], 02:31  t8       ?  ada: budget is at $20. raise it, or stop?
      spend $20 to $40                 bottom: ? <tab> @t7 fix   noor may too   waiting 17m  noor: the same row is a
                                               ?       @t8 raise   $20 to $40   only you may  say, no bottom row
                                                                                            (she started t8 but
                                                                                            may not answer)
ada presses Tab                        line "@t7 fix", t7's row lit; Tab again: "@t8 raise", t8's row lit
                                       Shift+Tab: back to "@t7 fix". She waits.
02:40 Typed noor "@t7 fix", taken;     02:40  noor     >  @t7 fix                             noor's own line
      Closed q7 answered by noor       bottom: t7's row goes. ada's line still reads "@t7 fix" (L18). It lights no
                                       row, so t8's row is the top one and wears the quiet accent (S16 at rest).
02:41 ada presses Enter: Send "@t7     02:41  ada      >  @t7 fix                             nothing (S8)
      fix"; Refused by t7 after a race 02:41  to you   ·  t7's question was answered by noor at 02:40
                                       land-7> in the stuck tone, once                        (words: call 15)
03:10 Typed ada "stop @t7"             03:10  ada      >  stop @t7                            same
03:10 Ended t7's steps, last started   03:10  t7       ·  merger: ended (stopped with t7)     owner question 4:
      first: merger, reviewer, ci,     ...                                                    maybe one row only
      builder                          03:10  t7       ·  builder: ended (stopped with t7)
03:10 Ended t7 stopped by ada          03:10  t7       !  stopped by ada                      same, t7's last word
03:10 Released t7                      03:10  t7       ·  the name t7 is free                 same
03:12 Typed noor "land --ticket 9      03:12  noor     >  land --ticket 9 as t7               same
      as t7", a new id                 (the new t7 wears noor's shade 4)
03:13 ada types "log t7", Enter        03:13  ada      >  log t7      (her screen only)       nothing
                                       03:13  to you   ·  a name carries @. did you mean: log @t7
03:13 ada types "log @t7"              prints the new run's rows only: its id was looked up when the line was read
ada types "ps"                         @t7  k52  life 1  working  started by noor             (life spelling: call 14)
                                       @t8  k41  life 1  waiting  started by noor             (q8 still waits)
                                       @forge k12 life 2 working started by ada               (state words plain)
```

What the trace checks: two flows in turns print in time order (L2); the failure at 01:44 is on its own row (L3); the
repeat prints twice (L7); the restart is said once (L24); noor's view of q8 is quieter (L10); the race keeps ada's line
(L18) and refuses her alone (L19); the ending is t7's last row (L25); `log @t7` means the new id (L4); `ps` keeps two
runs under one name apart (L29).

## Laws

Every test is Vitest with `fast-check` where it says so. A law named "model" is a `fc.commands` run against a small
reference model in the test. The stand-in terminal is `@xterm/headless` fed the painter's bytes, with Effect's
`TestTerminal` (since 4.1.8) for keys. No law needs a real terminal, a signal or Electron, so none is host-only: the
painter's whole output is bytes, and the headless terminal reads them the way xterm.js does. What it cannot show is
named under "What this cannot tell us".

| Id | Test title (the principle's words) | Kind | Inputs | Plant: the wrong rule in product code that turns it red |
|---|---|---|---|---|
| L1 | S1: every row puts its time, name and sign in the same cells | test | (a)(b)(d) | pad the name column by `.length`, so a wide name moves the sign |
| L2 | S2: a printed row never changes | test, model | (b)(d)(f)(g) | repaint a flow's row when its next step arrives (the old fold), or recolor it; on xterm, a bottom-row repaint that clears one row too many |
| L3 | S2: every step prints as its own row, and nothing is folded | test | (b) | fold a flow's steps into `ci: passed +7 earlier` |
| L4 | S3: `log @t7` prints every row about t7, unchanged, in order, below | test | (b6)(c) | pick rows by loudness (drops ada's answer and the merge); pick by name, not id (mixes the old and new t7) |
| L5 | S3: a typed line shows as it was typed | test | (h) | trim or squeeze spaces in a typed line |
| L6 | S4: a line that is taken prints nothing of its own | test | (b)(f) | print `ok` after Taken |
| L7 | S4: a thing said again prints again, with no count | test | (b2) | collapse a repeat into `(x2)` |
| L8 | S4: a run number shows only on a step run again | test | (b) | print `try 1` on every step |
| L9 | S5: every reader sees the same words; only loudness differs | test | (b)(c) | rewrite a question's words for a reader who may not answer |
| L10 | S5: a line is as loud as it concerns you | test | (b4)(c) | make a question a call for whoever started its flow |
| L11 | S6: only a question wears `?` | test | (b)(d) | take the sign from words that end in `?` (noor's talk row) |
| L12 | S6: a refusal, an ending and a question read by their words with color off | test | (b)(j) | draw an ended step with `·` and the word `passed` |
| L13 | S7: at most N waiting rows, oldest first, and the last counts the rest | test | (g)(i) | newest first; count the rows shown instead of the rest |
| L14 | S7: the lit question always has a row | test, model | (g)(f) | no slide: the lit fourth question has no row |
| L15 | S7: Tab steps through the answers, past either end is the empty line | model | (g)(f) | wrap from the last answer to the first |
| L16 | S7: a waiting row says its answer, who else and its wait, and the amount goes last | test | (g2)(e) | drop the amount before "only you may" in a narrow pane |
| L17 | S7: a row goes when its question is answered or its flow is gone, and stays across a restart | test | (b3) | drop the row on Restarted; keep it after Ended |
| L18 | S7: an answer that lands first leaves the person's line as it was | model | (b)(f) | clear the line on Closed |
| L19 | S8: a refusal shows only on its sender's screen, right under its line | test | (b5)(c) | print the refusal for every reader |
| L20 | S8: a refused name gets one guess | test | (h3)(h4)(h5) | no guess when the first word is a name (`t7 fix`); two guesses |
| L21 | S8: the prompt wears the stuck tone once, until the next line | model | (f) | keep it stuck after the next line |
| L22 | S8: a no with several names says which one failed | test | (b5) | name the first sender always |
| L23 | S9: an ending is said once, how and why, and stop and kill name who typed them | test | (b3) | one sign for done and stopped; drop `by ada` |
| L24 | S9: a free name says so at that moment, and a restart is said once | test | (b3)(b6) | print a row per restart attempt; skip Released |
| L25 | S9: the ending is the flow's last word | test, model | (b3) | the memory Seat keeps playing queued steps after `stop` (the try's bug) |
| L26 | S10: a used name carries `@`, and a program named as an argument stays bare | test | (h1)(h2) | refuse every bare word that matches a name or a program, so `help land` is refused |
| L27 | S10: a name ends where name letters end | test | (h6) | split names on spaces only, so `@t7:` reads as `t7:` |
| L28 | S11: a row names everyone behind it, and a `to you` row names its reader | test | (b5)(c) | print the first sender only |
| L29 | S12: `ps` keeps name, id, life, state and starter apart | test | (b6)(a) | key `ps` rows by name; print the state word in its state tone |
| L30 | S13: a working sign never enters the log, and goes away by itself | type and test | (f) | append an Activity to the printed rows; never expire it |
| L31 | S14: a printed row wears only colors that stay true | type and test | (b) | color `running` or `started` in a step row |
| L32 | S14: color never carries a meaning alone | test | (b)(d)(e)(j) | measure a bottom row's width on its styled text, so color on fits fewer rows than color off (the try's bug) |
| L33 | S15: an actor's color comes from the person who started it | test | (a) | color an agent by a hash of its own name; give fabsh a hue |
| L34 | S16: only the question that Tab answers wears your turn | test, model | (g)(f) | put the accent on every row that waits on you |
| L35 | S17: Tab fills what is sure, and writes a name's real capitals | test | (h)(i) | fill the first of several candidates |
| L36 | S17: Enter sends exactly the line as shown | model | (f)(h3) | Enter takes the faint guess, or fixes `@Scout` |
| L37 | S17: a new name gets a hint, never a list | test | (h) | list the room's names after `as` |
| L38 | S17: the list orders names by who spoke last, then by name, with no description | test | (b)(h) | order by name only |
| L39 | S18: the faint guess takes your lines first, says whose, and stops at a taken new name | test | (b)(h)(i) | room lines before your own; guess `as t7` while t7 is taken |
| L40 | S19: a setting changes where and how the list shows, never what a line means | model | (f)(i) | the `inline` place eats the space after a filled word |
| L41 | S1: the prompt names its room | test | none needed | print `fabsh$ ` |
| L42 | S1: wide characters never break the bottom rows | test | (d)(e) | count `.length` for the bottom rows' height |
| L43 | a paste never sends a line | model | (f2) | treat `enter` between paste-start and paste-end as Enter |
| L44 | keys that arrive at once act as keys typed one by one | model | (f3) | decode only the first key of a chunk |
| L45 | a resize while typing keeps the line and repaints the bottom rows | test | (e2)(f) | no repaint on resize |
| L46 | any log can hold fabsh: with no terminal, only plain printed rows | test | (b)(j) | write the bottom rows when stdout is not a TTY |
| L47 | NO_COLOR prints no color | test | (j) | ignore NO_COLOR |
| L48 | the terminal is left as it was found, even on a failure | test | (j) | set raw mode and bracketed paste outside a scope |
| L49 | every actor shade reads at 4.5:1 on the dark ground | test (the token build's contrast law, widened) | (k) | add a shade at 4.3:1 |
| L50 | a token fabsh owns needs no stylesheet | test | (k) | keep the rule that an owner lists a stylesheet |

L30 and L31 are type laws first: `Activity` is not a `RoomEvent`, and a `PrintedRow` holds only `StayTone`, each with
an `@ts-expect-error` line in a `*.types.test.ts`. The test half covers what the type cannot: the expiry, and that a
step's `running` word gets no tone at all.

## Generators

- **(a) a cast.** One to four people; each starts zero to seven things (past three, shades come around again), some
  started by a thing that a person started; one or two actors nobody started, fabsh among them. Plant L33.
- **(b) a room's events.** One to five flows at once, steps in turns, outcomes, attempts above one, talk, typed lines
  and answers, in time order. Plants L2 to L4, L6, L8, L9, L11, L31, L38, L46.
  - **(b2) a repeat:** the same talk twice in a row. Plant L7.
  - **(b3) endings:** done, stopped by a person, killed, a crash and restart, a flow stopped with open questions and
    live steps. It passes the order check and reaches the ending rules. Plants L17, L23 to L25.
  - **(b4) a reader who started a flow but may not answer its question.** It passes "is it about my thing" and reaches
    the answerers check. Plant L10.
  - **(b5) refusals:** one sender, and several names behind one message with one that failed. Plants L19, L22, L28.
  - **(b6) a name reused:** a flow ends, its name is released and a new run takes it. It passes the name lookup and
    reaches the id. Plants L4, L24, L29.
- **(c) readers:** every person in the cast, each in turn. Plants L4, L9, L19.
- **(d) text:** ASCII, wide CJK, emoji with joiners, combining marks, and rows longer than the pane. Plants L1, L42.
- **(e) sizes:** 20 to 200 columns. **(e2)** a resize between two keys. Plants L16, L45.
- **(f) keys:** printable, Tab, Shift+Tab, Escape, Enter, Right, Backspace, Ctrl-C, Ctrl-D. **(f2)** a paste with
  newlines. **(f3)** a run of keys delivered as one chunk. Plants L15, L21, L30, L36, L40, L43, L44.
- **(g) waiting questions:** zero to eight, the setting at one to five, a lit one anywhere. **(g2)** some with an
  amount, in narrow panes. Plants L13 to L16, L34.
- **(h) lines:** program lines with flags and `@names`, against the cast. **(h1)** a bare word that names an actor.
  **(h2)** a program named as an argument, `help land`. **(h3)** `@Scout`: well formed, it passes the parse and reaches
  the exact lookup. **(h4)** a typo one or two letters off, `@scuot`. **(h5)** a name as the first word, `t7 fix`.
  **(h6)** a name followed by `:` or `.`. Plants L5, L20, L26, L27, L35 to L37.
- **(i) settings:** every value of `fabsh.list`, `fabsh.open`, `fabsh.guess`, and `fabsh.questions` from one to five.
  Plants L13, L39, L40.
- **(j) the terminal's setting:** a TTY or not, NO_COLOR set or not, a failure part way. Plants L12, L32, L46 to L48.
- **(k) token values:** the 16 dark shades, and one below the floor. Plants L49, L50.

## Files

| File | What | Product lines expected |
|---|---|---|
| `kalfa/fabsh/package.json`, `tsconfig.json`, `tsconfig.build.json`, `tsdown.config.ts`, `vitest.config.ts`, `README.md`, `LICENSE`, `boundary-rules.json` | the package, `.`, `./node`, `./memory`, `./Settings`; imports `@kalfa/config`, `effect`, `@demlik/tea`, `string-width` | 120 |
| `kalfa/fabsh/src/screen/Event.ts` | the screen's input schemas | 180 |
| `kalfa/fabsh/src/screen/Row.ts` | tones, `print` | 220 |
| `kalfa/fabsh/src/screen/Loudness.ts` | `classify` | 60 |
| `kalfa/fabsh/src/screen/Color.ts` | a tone from the starter chain (0151) | 80 |
| `kalfa/fabsh/src/screen/Log.ts` | the rows `log @x` prints | 50 |
| `kalfa/fabsh/src/screen/Ps.ts` | `ps` rows | 90 |
| `kalfa/fabsh/src/screen/Waiting.ts` | the waiting rows: window, count, fit to the width | 180 |
| `kalfa/fabsh/src/screen/Activity.ts` | the working sign's words (slice 7) | 50 |
| `kalfa/fabsh/src/line/Read.ts` | the one parse | 250 |
| `kalfa/fabsh/src/line/Complete.ts` | `complete`, `suggest` | 240 |
| `kalfa/fabsh/src/line/Guess.ts` | the faint guess | 100 |
| `kalfa/fabsh/src/line/Editor.ts` | the line editor's state and keys | 300 |
| `kalfa/fabsh/src/line/Keys.ts` | the key table, by readline's command names | 60 |
| `kalfa/fabsh/src/prompt/Prompt.ts` | the tea machine and `view` | 260 |
| `kalfa/fabsh/src/Seat.ts` | the contract | 40 |
| `kalfa/fabsh/src/Settings.ts` | the setting group | 80 |
| `kalfa/fabsh/src/node/Cells.ts`, `Paint.ts`, `Input.ts`, `Terminal.ts` | the edge | 420 |
| `kalfa/fabsh/src/memory/Seat.ts` | the stand-in room | 220 |
| `kalfa/fabsh/src/index.ts`, `node/index.ts`, `memory/index.ts` | entry points | 30 |
| `kalfa/fabsh/src/**/*.test.ts`, `*.types.test.ts`, `*.test-support.ts` | the laws and generators | (tests, about 3,500) |
| `kalfa/fabsh/GLOSSARY.md` | the words below | (prose) |
| `kalfa/AGENTS.md` | Fabsh's place in the import order: above Configuration | (prose, 2 lines) |
| `fabrika/packages/fabrika-design/tokens/color/*.toml` | 16 actor shades, fabsh's component tokens | (data, about 30 files) |
| `fabrika/packages/fabrika-design/src/build/schema.ts`, `tokens.ts` | an owner with no stylesheet | 40 |
| `fabrika/packages/fabrika-design/src/theme-colors.ts`, `token-names.json` | regenerated by `pnpm tokens` | (generated) |
| `fabrika/apps/fabrika/src/entry/fabsh.ts` and a `fabsh` script in its `package.json` | starts `@kalfa/fabsh/node` on the memory Seat with the dark theme | 80 |
| `pnpm-workspace.yaml` | catalog: `string-width`, `@xterm/headless` | (2 lines) |
| `.changeset/fabsh-screen.md` | a minor note for the new package | (prose) |

About 3,500 product lines and 3,500 test lines in all.

## Size

Each slice lands whole as its own pull request.

1. **Rows (start now).** The package, the input schemas, `print`, `classify`, `Color`, `Log`. Laws L1 to L12,
   L19, L22 to L24, L28, L31, L33, L41. 12 files, about 1,000 product lines, 6 agent hours.
2. **The parse and completion (start now).** `Read`, `Complete`, `Guess`. Laws L20, L26, L27, L35, L37 to L39.
   4 files, about 600 lines, 5 agent hours.
3. **The bottom rows and the prompt's machine (start now, after 1 and 2).** `Waiting`, `Editor`, `Keys`, `Prompt`,
   `Settings`. Laws L13 to L18, L21, L30's type half, L34, L36, L40, L43, L44. 6 files, about 900 lines, 7 agent hours.
4. **The terminal edge, the memory Seat and fabrika's entry (start now, after 3).** Laws L2's painter half, L25, L32,
   L42, L45 to L48. 8 files, about 800 lines, 7 agent hours. After this slice a person can run fabsh in their own
   terminal on a scripted room, dark only.
5. **Tokens (start now, alone).** 16 shades, fabsh's component tokens, the owner rule. Laws L49, L50. About 35
   files, 40 code lines, 3 agent hours. Slice 4 reads its values once it lands; until then the entry passes the state
   tokens only, and names print plain.
6. **`ps` (start now; lands after owner question 2).** `Ps.ts` and the `ps` word on the memory Seat. Law L29.
   2 files, about 120 lines, 2 agent hours.
7. **The working sign (waits for owner question 3, and its feed waits for 3572).** `Activity.ts`, its row in
   `Waiting`, the expiry setting. Law L30's test half. 2 files, about 100 lines, 2 agent hours. The words and the
   expiry are pure and can be built once the owner answers; a real feed of typing and activity needs a room to carry
   it, which is 3572's.
8. **Look-back (waits for owner question 1, smaller call 17).** The full-screen view on the alternate screen: PgUp,
   arrows, `q`. Three files, about 250 lines, 4 agent hours, if the answer is yes.
9. **A real room (waits for 3572, the laptop host, and the kernel pieces).** A Seat over the room's events and
   fabsh's door, `kalfa program fabsh exec` (0138). It also needs the flow program to emit a question's amount
   (Findings 3) and its ending after its steps (C11). Not sized: its shape depends on 3572's answer.

Slices 1, 2 and 5 can run side by side. 1 to 6 total about 30 agent hours.

## How the prototype's gaps land

| Gap seen in the try | Where |
|---|---|
| steps still print after `stopped by ada` (S9) | L25 on the memory Seat (slice 4); the real order is the flow program's (Findings 2) |
| `log @t7` leaves out the answer and the merge (S3) | L4, slice 1: rows chosen by id and by who they are sent to, never by loudness |
| `ps` prints a name and a step only (S12) | L29, slice 6 |
| no working sign (S13) | slice 7, after owner question 3 |
| `@scuot hi` and `t7 fix` get no guess (S8) | L20, slice 2 |
| one name per row (S11) | L28, slice 1 |
| no amount on a spending answer (8r) | L16, slice 3; the flow must carry it (Findings 3) |
| the list in a fixed order (8s) | L38, slice 2 |
| one screen only (S5, S8) | L9, L10, L19: every law runs for every reader in (c) |
| wide characters, and color off showing fewer waiting rows (S1) | L1, L32, L42 |
| typed words, not settings (S19, 8k, 8s) | the setting group, slice 3; L40 |
| paste, fast typing, a resize while typing, three or more flows | L43, L44, L45, and (b) runs up to five flows |
| a real room | slice 9, waits |

The design review's open gaps:

- **Where a name ends** (`@t7:`): slice 2, L27, call C7.
- **The answer race** (smaller call 15): the screen part is settled by 0138 ("the receiver after a race. When two
  people clash, only the one who lost sees it") and the fabsh page ("The prompt is the person's"), so the line stays
  and Enter sends it (L18, L19, slice 3). The refusal's words are the flow's and stay a lean until the flow is built.
- **A waiting question when its flow restarts:** a restart keeps the id and the state (0140), so the question stays
  open and its row stays (L17).
- **Copying a `to you` row:** out of scope. Copy is the terminal's own; the tile's real text is 3633's question.
- **"Any log can hold fabsh" with plain output:** L46, slice 4.

## Words

For `kalfa/fabsh/GLOSSARY.md`:

- **Room log**: the rows the room has printed on one screen, oldest at the top. A row in it never changes.
  _Avoid_: log alone (the Ledger's word for its one order), history, scrollback, transcript
- **Row**: one line of the screen: a printed row in the room log, or a bottom row. _Avoid_: line (what a person
  submits), entry (the Ledger's), message, item
- **Bottom rows**: the rows fabsh may repaint, around the prompt: the waiting questions, the open list, the prompt line.
  _Avoid_: footer, status bar, live area, input box
- **Loudness**: how much a row concerns one reader: a hum, a say, a tell or a call. _Avoid_: priority, level, severity
- **Hum**, **say**, **tell**, **call**: a flow's step; talk and typed lines; told to you alone; a question that waits on
  you. _Avoid_: info, message, DM, alert
- **Reader**: the person whose screen it is. _Avoid_: viewer, user, client
- **Tone**: the token a stretch of text is drawn in. _Avoid_: color (the tone names a token, not a value), style
- **Seat**: one reader's place in one room as fabsh holds it: the events they may read in order, their activity, and
  the one way to send a line. _Avoid_: session (Agents'), connection, subscription, feed, channel
- **Guess** (the faint guess) and **list** (the open list): as the page uses them. _Avoid_: suggestion, autocomplete,
  popup, menu

## Calls I made (the owner may undo any)

- **C1, the library:** no drawing library, a painter on `effect/Terminal`. 70%, the doubt at the top.
- **C2, where it lives:** `@kalfa/fabsh` with `.`, `./node`, `./memory`; the theme comes from fabrika's entry in
  `fabrika/apps/fabrika`, since kalfa may not import fabrika-design. 75%. Doubt: a small app of its own may read
  better than one more entry in the app.
- **C3, screen-owned input:** the screen takes its own schemas, mapped from the room's real ones later. 85%. Doubt:
  if 3572 puts rooms inside `kalfa/fabsh`, the room's message type may replace `RoomEvent`, which costs one mapping.
- **C4, the line editor runs in the terminal program for the first run.** 0036 and the fabsh page put the editor
  "in its model", the fabsh process in the brain. 8o makes fabsh a terminal program, and the laptop host is not
  designed. The editor is a pure tea machine, so it can move later. 80%. Findings 1.
- **C5, the lit row is derived from the line.** It makes smaller call 16 follow from 8q and 8f at rest. 90%.
- **C6, the race:** the line stays and Enter sends it; see the review gaps. 85%.
- **C7, a name is `[A-Za-z][A-Za-z0-9_-]*`.** The glossary's own edges, `@ci: passed` and `@reviewer.check`, need a
  name to end before `:` and `.`. Case is kept, and matched exactly. 85%.
- **C8, a paste never sends, and its newlines become spaces.** 65%. Doubt: a `#` line may want its newlines.
- **C9, a name too long for its column pushes that row's sign right; nothing is cut.** S11 says who is always said.
  70%. Doubt: that row's columns no longer line up (L1 then holds only for rows whose names fit).
- **C10, the signs:** `>`, `#`, `?`, `·`, `!`, as the try. 85%.
- **C11, a stopped flow's steps end first, then the flow's ending, OTP's order.** 65%, and owner question 4 asks
  whether those steps get a row each.
- **C12, "your own lines" for the guess are yours in this room's log,** not a history file. 75%.
- **C13, `ps` prints its state words plain,** since a printed row cannot be repainted (S14). 90%.
- **C14, the keys are one table of rows,** with no personal overlay in the first run. 80%.
- **C15, a typed line prints in the room once it is taken; its sender sees it at once.** And a refused line shows on
  no one else's screen, the PR's lean on S8. 80%.
- **C16, a person's hue is picked by the order people joined the project,** the same for every reader. 70%; owner
  question 5.

Smaller calls 8, 10, 14, 15, 16, 17 and 18 stay leans. Call 8 blocks nothing: the list's place is a setting either
way. Call 10 is after the first run. Call 14 is owner question 2. Call 15 is mostly settled (C6). Call 16 follows from
8q (C5). Call 17 is owner question 1. Call 18: the count follows 8k's words, "the last row counts the rest", and
saying where the rest are is not built.

## Open questions

Only the owner can answer these. Each is about what a person sees.

1. Look-back in the first run (smaller call 17)? Every step is its own row now, so the terminal's scrollback shows the
   same rows. My lean: yes, 60%, since it is one of the two places a leaving color can sit.
2. A life in `ps` (smaller call 14): `@t7  k41  life 2` or `@t7  k41.2`? My lean: the first, 65%.
3. Where the working sign sits and what it says. My lean: one row above the waiting questions, `scout working ·
   noor typing`, gone after 10 seconds, the time a setting. 65%.
4. When ada stops t7, do its four steps each print `ended`, or does `t7 ! stopped by ada` say it once? My lean: one
   row, since each thing is said once (S4), 65%. Either way the ending is t7's last row.
5. How a person's hue is picked: by the order people joined the project, the same on every screen? 70%.

Later, not for these slices: who sees the no when an edge's send is refused (0143). Edges in a room come with the flow.

## What this cannot tell us

- Nothing here ran. Every size is a guess from the try's size and today's packages.
- `@xterm/headless` is one terminal. Real terminals disagree on some emoji widths, and `string-width` follows Unicode's
  tables, not any one terminal's.
- The memory Seat is a stand-in. Nobody has worked in a real room, and slice 9's shape waits on 3572.
- Ink was read, not run. The switch rule is the check.
- Dark only. The light values are the theme lab's draft, unchecked by a person, and no color-blind check was run.

## Findings

1. **The line editor's home and the laptop host have no record for a terminal run.** Decision 0036 says "`fabsh` is an
   ordinary process in the brain with its line editor state in its model", and the approved fabsh page says the same.
   Ruling 8o makes fabsh "one terminal program" in a terminal the person already has. The map (3464, "Not yet
   specified") says "what hosts the run on the laptop is not designed", and no ticket holds it. So where the fabsh
   process runs during the first run, and whether 0036 needs a note, is open. C4 picks for this build only.
2. **No record says a flow's ending is its last event.** 0141: "A flow is gone for good on `done!`, `stopped!`, `stop`
   and `kill`. Its steps end then". Read literally, the steps' `ended` events come after the flow's ending, which
   breaks S9's "the ending was not t7's last word" for every stop. OTP's supervisor ends its children first. The flow
   program's build should say its order.
3. **The flow program owes a question's amount (8r).** "A flow's question must carry the amount" is ruled on the
   screen ticket only. The agent step answer (3515) gives a run a dollar budget that asks a person, and no record says
   its question carries the from and to amounts. Nothing is lost yet, since no flow code is on main.
4. **`NodeTerminal`'s default layer ends input on Escape.** `@effect/platform-node-shared` 4.2.1, `NodeTerminal.ts`:
   `defaultShouldQuit` returns true for `escape`, Ctrl+C and Ctrl+D, and `layer` uses it. Any kalfa program that uses
   the default layer for a line editor loses Escape. Not a bug, a trap worth a line in a pattern page.
