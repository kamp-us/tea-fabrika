---
summary: Every program a person can open in a Fabrika tile today, what each reads and sends, and the pipes that really run
---

# Fabrika's real programs and real pipes

Read-only inventory, repo at `3b6b97bea` (main). Every claim cites a repo-relative path. "Today" means the frozen
version (`programs/`, `packages/`, `apps/`); "next" means `next/` (see `AGENTS.md`, "Two versions").

**Headline:** every program a person can open in a tile and every pipe that runs is in **today's** version. `next/` has
six programs, no shell (`fabsh` is not built), and no pipes: its programs declare `outputs: {}` except checklist's
`done`, which the runner does not send yet (`next/programs/checklist/README.md:82-84`).

## The table

Today's app programs (listed for a tile's tsh in `apps/fabrika/src/tsh.ts:270-288`):

| Program                                                                                | Version | Job                                                            | In                                                                                                                                                                                         | Out                                                                  | Pipeable                                                                            | Actions (a person can DO)                                                                              |
| -------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `tracker`                                                                              | today   | tickets on the ledger, list/file/comment/close                 | flags: none; inputs: one per command (`file`, `comment`, `close`, `reopen`, `answer`_, `rate_duplicate`_, `make_area`_, `rename_area`_, `merge_area`*, `skip_onboarding`, `query`, `quit`) | `ticket`: the number of the ticket the person opens, once per change | out: yes (ticket number). In: no real upstream; nothing outputs its command structs | file, comment, close, reopen, answer an ask, accept/dismiss duplicate hint, make areas, search, filter |
| `ticket`                                                                               | today   | one ticket laid out like a Linear issue, answers its open ask  | flag `ticket` (optional, waits); input `ticket` (number) plus commands `comment`, `answer`*, `close`, `reopen`, `quit`                                                                     | `ticket`: the ticket it shows, once per change                       | in: ticket number; out: ticket number                                               | answer the ask (pick + note), comment (can request changes), close, reopen                             |
| `trace`                                                                                | today   | one job's span waterfall, or one ticket's lanes on a timeline  | flags `id` or `ticket`; inputs `id` (trace id), `ticket` (number), `any` (anything, read as nothing) plus `toggle`, `choose`, `seek`, `step`, `quit`                                       | none                                                                 | in: yes (ticket, trace id, or anything); out: no, always the end of a line          | open/close rows, pick a row's detail, replay facts with ‹ › Live                                       |
| `map`                                                                                  | today   | React Flow map of today's pipeline programs, lit by one ticket | flag `ticket`; input `quit`                                                                                                                                                                | none                                                                 | no (takes no piped ticket)                                                          | read only (quit)                                                                                       |
| `markdown`                                                                             | today   | draws any markdown it is told, like `glow`/`less`              | flag `text`; input `text` (string), `quit`                                                                                                                                                 | none                                                                 | in: string; out: no                                                                 | scroll and quit only (`less` keys)                                                                     |
| `counter`                                                                              | today   | smallest program with a window: counts presses                 | input `press` (`plus`/`done`)                                                                                                                                                              | `n`: the count, once done                                            | out: integer (`counter \| double`)                                                  | press +1, done                                                                                         |
| `pipeline`                                                                             | today   | runs one tracker ticket through every step (one lane)          | flag `ticket`; no inputs                                                                                                                                                                   | `ticket` once at start; `line` one per step and per question         | out: ticket number (to `trace`)                                                     | none in itself: no window; questions are answered in `ticket`/`tracker`                                |
| `experiments`                                                                          | today   | every experiment on the ledger, one row each                   | none                                                                                                                                                                                       | `row` per experiment, `markdown` the list                            | out: string via `markdown`                                                          | none (no window)                                                                                       |
| `experiment`                                                                           | today   | one experiment's write-up and runs                             | flag `n`                                                                                                                                                                                   | `page`, `markdown`                                                   | out: string via `markdown`                                                          | none (no window)                                                                                       |
| `compare`                                                                              | today   | two runs of one experiment, metric by metric                   | flags `n`, `a`, `b`                                                                                                                                                                        | `comparison`, `markdown`                                             | out: string via `markdown`                                                          | none (no window)                                                                                       |
| `turn`                                                                                 | today   | one turn of a summoned agent (`@scout ...`)                    | flag `to`; inputs `prompt`_, `allow`_                                                                                                                                                      | `told`, `status`, `ask`, `said`, `result`                            | not seen in any pipe                                                                | type a prompt; answer the agent's permission ask `allow? [y/N]`                                        |
| small: `say` `seq` `double` `upper` `sleep` `true` `false` `tally`                     | today   | tsh's tiny Unix-style programs                                 | `double` n, `upper` text, `tally` add                                                                                                                                                      | `say` said, `seq` n, `double` n, `upper` text, `tally` total/refused | yes, typed                                                                          | none (no windows)                                                                                      |
| desk words: `split` `focus` `workspace` `turn` `fold` `zoom` `close` `asks` `keys` ... | today   | tile layout commands, as programs                              | flags only                                                                                                                                                                                 | none                                                                 | no                                                                                  | they are the actions                                                                                   |

`*` = `personOnly`: no agent tool exists for it.

`next/` programs (shipped list in `next/apps/fabrika/src/table.ts:6-10`):

| Program                             | Version | Job                                           | In                                                                        | Out                                  | Pipeable              | Actions                                  |
| ----------------------------------- | ------- | --------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------ | --------------------- | ---------------------------------------- |
| `fabrika/checklist`                 | next    | example program: a list of items to check     | `add`_, `rename`_, `remove`*, `check`, `uncheck`; queries `left`, `items` | output `done` declared, not sent yet | no (no pipes in next) | add, remove, check/uncheck in its window |
| `fabrika/counter`                   | next    | counter, the first real next program          | `inc`, `dec`, `reset`                                                     | none                                 | no                    | +, -, reset                              |
| `fabrika/tezgah`                    | next    | the window manager, as a program              | `attach`, `did` (split_right, split_down, close)                          | none                                 | no                    | split, close (keys)                      |
| `fabrika/inbox`                     | next    | notices from the brain as rows; no screen yet | no ports; the brain writes letters directly                               | none                                 | no                    | none yet                                 |
| `fabrika/chaos`                     | next    | bounded fault experiment                      | `start`_, `stop`_                                                         | none                                 | no                    | start, stop                              |
| `pipeline/queue`, `pipeline/merger` | next    | merge queue and one landing                   | mail (`Enqueue`, `Land`, ...), `resume`*                                  | none                                 | no                    | resume after a stop                      |

## Today's programs, one by one

### tracker

- Entry: `programs/tracker/src/index.ts:216` (`name: "tracker"`), window `programs/tracker/src/window.tsx`.
- Job: "Tickets on the ledger, and a window to work them, with the open pull requests of the connected repositories
  beside them." (`programs/tracker/README.md:3-4`)
- In: one input per command, each its own struct (`programs/tracker/src/index.ts:219-270`). Reads the ledger's
  `tracker/ticket/<n>/inbox` streams and `tracker/areas` (`programs/tracker/README.md:28-31`, `:149-150`).
- Out: `ticket`, the opened ticket's number, once per change (`programs/tracker/src/index.ts:271-272`;
  "A pick goes down a pipe", `programs/tracker/README.md:87-89`). If the reader ended, the tracker ends too.
- Actions: file, comment, close, reopen, answer an open ask with one button per pick plus a note
  (`programs/tracker/README.md:83-86`), accept/dismiss duplicate hints, make areas, search and filter. Keys in
  `programs/tracker/README.md:178-184` (j/k, Enter, o/x/a, `/`, `c`, Ctrl+Enter, q).
- Real pipes: `tracker | trace`, `tracker | ticket | trace` (see "Real pipes found").

### ticket

- Entry: `programs/ticket/src/index.ts:60`, window `programs/ticket/src/window.tsx`.
- Job: "One ticket in a tile of its own, laid out like a Linear issue: the title, one "your turn" card, the body, a row
  per fact that opens in place, a comment box, and a properties panel on the right." (`programs/ticket/README.md:3-4`)
- In: flag `ticket` (left out, it waits); input `ticket` takes a ticket number from a pipe
  (`programs/ticket/src/index.ts:63-83`); commands `comment`, `answer` (person only, `:71-74`), `close`, `reopen`,
  `quit`. Reads through the tracker's own machine and cells (`programs/ticket/README.md:5-6`).
- Out: `ticket`, the ticket it shows, once per change (`programs/ticket/src/index.ts:84-85`).
- Actions: answer the ask, comment, close, reopen. A write lands on the ticket the window was on when typed, even if a
  new one came down the pipe (`programs/ticket/README.md:33-35`). It cannot open another tile: the panel names a command
  to type instead (`programs/ticket/README.md:41-42`).

### trace

- Entry: `programs/trace/src/index.ts:210`, window `programs/trace/src/window.tsx`.
- Job: "One job's trace, or one ticket's lanes, in a tile of its own." Job view: a waterfall, "one bar per span, nested
  by parent", modeled on "Elm's debugger, Redux DevTools, and Jaeger's span detail" (`programs/trace/README.md:3-9`).
  Ticket view: one section per lane (trace id), each on its own time axis, with a fact stepper
  (`programs/trace/README.md:10-13`). Matches the glossary: a trace is "a tree of spans" with one trace id
  (`kalfa/telemetry/GLOSSARY.md:8-10`).
- In: flags `id`, `ticket`; inputs `id`, `ticket`, and `any`, which lets trace sit at the end of any line and reads
  nothing (`programs/trace/src/index.ts:213-234`; `programs/trace/README.md:138-154`). With no flag it shows its own
  line's job.
- Out: none (`programs/trace/src/index.ts:236`). Always last in a line.
- Actions: toggle rows, choose a row's detail, seek and step through facts (‹ › Live), treegrid keys
  (`programs/trace/README.md:24-35`, `:197-204`). Reading, not editing: nothing it does writes a fact.

### map

- Entry: `programs/map/src/index.ts:17`; data `programs/map/src/map.ts`; window `programs/map/src/window.tsx`.
- Job: "A map of today's programs in a tile of its own, drawn with React Flow." (`programs/map/README.md:3`)
- In: flag `ticket` only; input `quit` (`programs/map/src/index.ts:20-24`). **No piped input.**
- Out: none.
- Actions: none beyond quit. "A box does not open its program" (`programs/map/README.md:41-42`).
- No real pipe. An open wish exists as a ticket title: "tracker | ticket | map: the map should take a ticket"
  (`fixtures/ask-desk/cases.json:48`), and `apps/fabrika/README.md:757` says "The map takes no ticket from a pipe yet."

### markdown

- Entry: `programs/markdown/src/index.ts:33`, window `programs/markdown/src/window.tsx`.
- Job: "Draws any markdown it is told, as `glow` or `less` draws it in a terminal: in a window of its own."
  (`programs/markdown/README.md:3-4`)
- In: flag `text`; input `text` (string), each one replaces the page; `quit` (`programs/markdown/src/index.ts:36-44`).
- Out: none.
- Actions: read only. Keys like `less`: q, j/k, space/b, g/G (`programs/markdown/README.md:36`).

### counter

- Entry: `programs/counter/src/index.ts:30`, window `programs/counter/src/window.tsx`.
- Job: "The smallest program with a window. It counts presses of +1 until done, and says the count."
  (`programs/counter/README.md:3`)
- In: `press` (`plus` or `done`). Out: `n`, once done (`programs/counter/src/index.ts:32-33`).
- Actions: press +1, done.

### pipeline

- Entry: `programs/pipeline/src/index.ts:24`; lane logic `packages/pipeline/src/stages/pipeline/`.
- Job: "One line in an app tile runs one tracker ticket through every step." (`programs/pipeline/README.md:3`)
- In: flag `ticket`; no inputs (`programs/pipeline/src/index.ts:27-30`).
- Out: `ticket` once at start ("for `trace` or `map` to open"), `line` per step and per question
  (`programs/pipeline/src/index.ts:31-33`). Note: the output says map, but map has no ticket input, so
  `pipeline | map` does not fit (unverified by running; inferred from `programs/map/src/index.ts:20-24`).
- Actions: none in itself. It asks a person eight kinds of question, "each answered in the ticket window"
  (`programs/pipeline/README.md:147-152`).

### experiments, experiment, compare

- Entries: `programs/experiments/src/index.ts:43`, `programs/experiment/src/index.ts:19`,
  `programs/compare/src/index.ts:23`.
- Jobs: "Every experiment on the ledger, newest first" (`programs/experiments/README.md:3`); "One experiment: its page
  as data ... then the same page as markdown" (`programs/experiment/README.md:3-4`); "Two runs of one experiment, side
  by side" (`programs/compare/README.md:3`).
- In: no inputs, only flags. Out: a data output plus `markdown` (a string), printed only into a pipe or window.
- Actions: none. "No machine and no window" (`programs/experiments/README.md:45`).

### turn (summoned agent)

- Entry: `packages/fabrika/src/agents/summon/turn.ts:79`; listed only when the host keeps summoned agents
  (`apps/fabrika/src/tsh.ts:287`).
- Job: "One turn of a summoned agent: tells it a prompt, shows where it is, asks the person what it asks, and prints its
  reply once, whole." (`packages/fabrika/src/agents/summon/turn.ts:81-82`)
- In: `prompt` (person only), `allow` (person only). Out: `told`, `status`, `ask`, `said`, `result`
  (`turn.ts:86-113`). Typed as `summon claude haiku high as scout`, then `@scout <question>`
  (`packages/fabrika/src/shell/summon.ts:7-8`).
- No real pipe found.

### small programs and desk words

- `say`, `seq`, `double`, `upper`, `sleep`, `true`, `false`, `tally` in `packages/fabrika/src/shell/small.ts:24-140`.
  `tally`: "Keeps a running total of the numbers it is told" (`small.ts:130`).
- Desk words `split`, `focus`, `workspace`, `turn`, `fold`, `zoom`, `close`, and `show` words (`asks`, `info`, `bars`,
  `sync`, `host`, `palette`, `projects`) are programs that only tell the desk what to do
  (`apps/fabrika/src/desk/words.ts:26-27`, `:51-130`). A person's only; agents' socket does not list them
  (`words.ts:2`).

### Terminal tsh only (not in the app's tiles)

`bin/tsh` lists `acp`, `ship`, `review-scripted`, `review`, `plan`, `deliver`, `build`, `operate`, and the desk's
`desk`, `desk-demo`, `answer` (`packages/pipeline/src/tsh/fabrika-list.ts:20-34`, `packages/pipeline/src/tsh/fabrika.ts`,
`packages/pipeline/src/tsh/desk.ts:436`). Their ports are listed in `programs/map/src/map.ts:35-118`, for example
`review` in `pr`, out `verdict`/`passed`/`note`; `ship` in `pr`/`ask`/`forget`. No windows.

### The MCP tools, cross-checked

The fabrika MCP's program tools are made one per input, `<program>_<input>`, and none for a person-only input
(`packages/fabrika/src/mcp/tools.ts:1-35`). `job`, `line`, `runs`, `stop`, `restart` are the host's own tools, not
programs (`tools.ts:3-4`). So `runs` is not a program. The tool list (counter_press, map_quit, markdown_text,
ticket_*, trace_*, tracker_*) matches today's inputs above; pipeline and the experiments programs have no inputs, so no
tools.

## next/ programs, one by one

- **checklist**, `next/programs/checklist/src/program.ts:152`, window `src/window.tsx`. "The example program for
  `next/` ... It is small, and it uses the parts a program has" (`next/programs/checklist/README.md:3-5`). Inputs and
  who may send them: `next/programs/checklist/README.md:23-29`. View `{items, left}`, queries `left` and `items`,
  output `done` declared but "the runner does not send outputs yet" (`README.md:76-84`). The window shows boxes and a
  remove button; Enter in the add field adds (`README.md:91-94`).
- **counter**, `next/programs/counter/src/program.ts:26`: `inc`, `dec`, `reset`, `outputs: {}` (`:31-36`).
- **tezgah**, `next/programs/tezgah/src/program.ts:287`: "the window manager of `next/` ... as a program in the brain"
  (`next/programs/tezgah/README.md:3-4`). A new tile always shows `fabrika/checklist` (`program.ts:14`, `README.md:42-44`).
- **inbox**, `next/programs/inbox/src/program.ts:47`: "holds notices from the brain as rows ... It shows nothing on
  screen" (`next/programs/inbox/README.md:4-5`). "Asks, messages, replies ... stay in later tiers" (`README.md:31-32`).
- **chaos**, `next/programs/chaos/src/program.ts:4`: `start`, `stop`, person only.
- **pipeline/queue** and **pipeline/merger**, `next/programs/pipeline/src/Queue.ts:263`, `Merger.ts:426`: the merge
  queue, `outputs: {}`; `resume` person only (`Queue.ts:284`). Not in the app's shipped list (`next/apps/fabrika/src/table.ts`).
- `@kalfa/program` (`kalfa/program/README.md:1-4`) is a library for writing programs, not a program a person opens.
- `fabsh` does not exist in code yet: only named in `next/AGENTS.md`, decision 0036, and as the planned default tile in
  `next/programs/tezgah/src/program.ts:13`.

## How a pipe between tiles works today

1. **One line, one tsh.** A pipe is typed as one tsh line in one tile (`a | b | c`). tsh parses it
   (`packages/fabrika/src/shell/grammar.ts`) and checks it before anything starts: each output must fit the next
   program's input by its schema (`packages/fabrika/src/shell/check.ts:9-22`). A typed fit wins; only when none fits
   does an `any` input take the upstream's _first_ output, "as a Unix pipe carries stdout and not stderr"
   (`check.ts:17-21`, `programs/trace/README.md:152-154`). `seq --to 3 | upper` is refused at the `|`
   (`packages/fabrika/src/shell/README.md:16-19`). `>name` picks a named output (`packages/pipeline/src/tsh/check.test.ts:84`).
2. **Start last first, then wire.** tsh starts the stages last first, so each downstream runs before its upstream
   (`packages/fabrika/src/shell/execute.ts:509-540`). `pipe(from, output, to, input)` in
   `packages/fabrika/src/program/program.ts:1853-1920` tells each value `from` sends on `output` to `to`'s `input`, in
   the same host process. When the writer ends, the input closes; a tell that fails breaks the pipe and fails the writer
   "the way a write to a closed pipe kills the writer" (`program.ts:1858-1868`).
3. **Each windowed program gets a tile.** "A line with several windows opens in place": in `tracker | ticket | trace`
   the tracker covers the typed-in tile and the ticket and trace open as new tiles beside it, each a third
   (`apps/fabrika/README.md:449-453`). "The line carries the ticket picked" (`:454-457`). The line's tiles share one of
   six tints (`apps/fabrika/README.md:458-459`, `apps/fabrika/src/pipes.ts:13`). Only the first tile has a tsh
   (`README.md:460-461`). Each run with a view has its own port, `run:<id>` (`README.md:494-500`).
4. **Closing one tile** ends that one process; neighbors follow the pipes, and the tracker fails on its next pick:
   "tracker sent ticket down a pipe that answered stopped" (`apps/fabrika/README.md:471-475`).
5. **The bottom line** shows what the focused tile takes and sends, by `Shell.fedBy`, never its commands
   (`apps/fabrika/README.md:387-392`).
6. **Not possible:** two tiles started separately cannot be piped together after the fact. Nothing found that wires
   existing runs; a window cannot open another tile (`programs/ticket/README.md:41-42`, `programs/trace/README.md:220-221`).

**next/:** no pipe runs. Decisions say how it will work: programs meet by saved mail, a pipe is shell syntax over it
(`.kalfa/decisions/0020-programs-meet-by-mail.md:3`); the reader gets the writer's whole current value, newest wins
(`.kalfa/decisions/0021-pipe-carries-whole-value.md:3`). The approved plan [`pipe-PLAN.md:1-17`](https://github.com/kamp-us/tea-fabrika/blob/54247f2a0abdc0151f1dd08df926632a4e0811f8/.kalfa/quests/pipe-PLAN.md#L1-L17) adds a
`pipe` Cmd in the library with no shell, and says its tracker and ticket "in next/ are made up". No `piped`/`pipe_ok`
code exists under `next/` (searched). The pipe PR 1458 closed unmerged (`.kalfa/research/fabrika-family-direction.md:154`).

## Where a person answers an agent's question today

- **The ticket window** (`programs/ticket/`): the "your turn" card answers the open ask; it sends `answer {ticket, ask,
  pick, note, saw}` and the fact lands as `answered` by `user:owner` (`programs/ticket/README.md:15-18`). Only a person
  answers (`:39-40`).
- **The tracker window's ticket page**: "An open ask has a box ... one button per pick and a note. A click sends
  `answer`." (`programs/tracker/README.md:83-86`)
- **The top bar's asks list** (`apps/fabrika/src/asks.ts`, `C-b a`) counts every open ask and focuses the tile that shows
  the ticket, or turns the tracker to it. "You answer in the ticket's own tile." (`apps/fabrika/README.md:412-419`) An
  agent's ask never shows on the bottom line (`README.md:391-392`).
- **A summoned agent's permission ask** is answered in the tile's terminal: tsh prints it with `allow? [y/N]`
  (`packages/fabrika/src/program/person.ts:80-83`; `turn.ts:100-107`).
- Terminal tsh only: `desk` lists what waits and `answer --ask <id> --reply "..."` answers
  (`packages/pipeline/src/tsh/desk.ts:23-26`).
- The pipeline's eight question kinds (`approve`, `exam_merge`, `merge`, `step`, `rounds_spent`, `exam_touched`,
  `exam_conflict`, `spend`) are all answered in the ticket window (`programs/pipeline/README.md:147-152`).
- next/: nowhere yet. Checklist's person-only inputs are the closest (`next/programs/checklist/README.md:23-29`).

## Real pipes found

Runs in a test (today):

- `tracker | ticket | trace`: `apps/fabrika/src/tsh.test.ts:646` ("carries the pick down `tracker | ticket | trace`"),
  `apps/fabrika/e2e.ts:2252`, `:2300`.
- `tracker | ticket`: `apps/fabrika/e2e.ts:2163`, `:3370`.
- `tracker | trace`: `apps/fabrika/src/tsh.test.ts:750`.
- `ticket --ticket 7 | trace`: `apps/fabrika/src/tsh.test.ts:723`.
- `pipeline --ticket 1 | trace`: `apps/fabrika/lane-e2e.ts:221`; fit checked `apps/fabrika/src/tsh.test.ts:850`.
- `seq --to 3 | tally | trace`: `apps/fabrika/src/tsh.test.ts:775` (trace fed on `any`, `:856`).
- `counter | double`: `apps/fabrika/src/tsh.test.ts:695-703` (prints `double 2`).
- `seq --to 3 | double`: `apps/fabrika/src/tsh.test.ts:301`, `apps/fabrika/e2e.ts:994`.
- `say --text 'hi there' | upper`: `packages/pipeline/src/tsh/shell.test.ts:151`.
- `experiments | markdown`, `experiment --n 170 | markdown`, `compare --n 170 | markdown`:
  `programs/markdown/src/pipe.test.ts:49`.
- `review-scripted ... | ship --mode read`: `packages/pipeline/src/tsh/shell.test.ts:389`; `review | ship` tests in
  `packages/pipeline/src/stages/review/program.test.ts:323`.

Docs only (not found run in a test):

- `plan ticket=<url> | desk`: `packages/pipeline/src/tsh/desk.ts:26`.
- `pipeline --ticket 117 | trace`: `programs/pipeline/README.md:8`.
- Wires inside the pipeline, in code: `plan.planned -> asks.planned`, `build.opened -> review.pr`,
  `review.passed -> ship.pr` (`programs/map/src/map.ts:129-145`).

The app's own summary: "Few real lines. `tracker | ticket | trace`, `tracker | trace` and `pipeline --ticket N |
trace` are the lines whose programs pipe a ticket." (`apps/fabrika/README.md:756-757`)

**No real pipe** for: `map`, `turn`, `tracker` as a reader, `markdown` as a writer, `trace` as a writer, any `next/`
program. No `crew` or `inbox` program exists today; `inbox` exists only in `next/` with no ports and no screen.

## What this cannot tell us

- Nothing was run. Every "runs in a test" claim is read from test code, not from a passing run today.
- `pipeline | map` not fitting is inferred from the two declarations, not checked by tsh.
- How next/'s counter gets a tile is not clear: tezgah's new tile is always checklist (`next/programs/tezgah/README.md:42`).
- Whether the desk word `turn` and the summon program `turn` collide in one tile's list was not checked.
- Today's app is frozen (`.kalfa/decisions/3519-one-top-folder-per-domain-frozen-in-its-own-workspace-kalfa-a-thin-host.md`), so this inventory describes what a person
  can use now, not what `next/` will offer. The next/ pipe plan's program shapes are explicitly "made up".
- The terminal-only stage programs (`ship`, `review`, `build`, `operate`, `deliver`, `plan`, `acp`, `desk`) got a
  short pass only: their ports come from the map's data (`programs/map/src/map.ts`), which its test holds to the code.
