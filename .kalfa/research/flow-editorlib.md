---
summary: Can a terminal line editor library (node:readline, Effect's Terminal and Prompt, Ink, terminal-kit, Enquirer, Inquirer, Clack, reedline) carry fabsh's four editor slots plus multi-line drafts in any terminal, or should we build it in house, and what does each way cost in files, lines and agent hours.
---

# The fabsh terminal line editor: in house or on a library

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)): [flow-interactive.md](flow-interactive.md)
P6 wants a terminal editor with four slots (a validator that says complete, incomplete or wrong; a highlighter; ghost
text accepted a token at a time; a menu with descriptions) plus multi-line drafts. It must run in any terminal with no
Fabrika. Its decision 5 says build it in house (50%) at about 600 lines and 14 agent hours, and says "I read no editor
library". This file reads the libraries and tests the in-house guess. **Every spelling below is a placeholder.** The
shapes are the proposal.

**Method.** I read library source from the published packages (downloaded without running install scripts), the Node
source and docs, the Effect 4.2.1 source that this repo installs, and reedline's source (shallow clone). I ran one
experiment: I built a small editor with all four slots, tested it in 12 unit tests and in a real 80-column terminal
(tmux), and checked it with an in-process terminal emulator. Read on 2026-12-08 with Node 26.13.0. No model ran. Cost
in dollars: $0.00. The experiment code was not kept (this file is the only file I may write), so its shapes are shown
below and its numbers are mine.

## Answer first

**Build it in house, as a small pure core, and borrow three small things.** No library I read carries all four slots
plus multi-line drafts in a Node program. The only one that does is reedline, and it is Rust. The prompt libraries
(Enquirer, Inquirer, Clack, Effect's `Prompt.Text`) ask one question and return, and have no highlighter or ghost text.
Ink gives a renderer and nothing else we need. terminal-kit is the closest Node library and still lacks the validator,
multi-line input, token-at-a-time ghost text and menu descriptions.

What to borrow:

1. **Effect's `Terminal` service** (`effect/Terminal`, 214 lines, already in the repo) for key events, screen size and
   writing. It is a test seam, since `Terminal.make` builds a fake.
2. **`string-width`** (2 dependencies) for column widths. My first renderer counted code points and put the cursor on the
   wrong row for Japanese text; swapping it in fixed that.
3. **`@xterm/headless`** (0 dependencies, dev only) so a test can feed a frame to a terminal emulator and read the rows
   back. All three layout bugs I hit were row or width counting, and this catches them with no pty.

**What it costs.** The estimate in flow-interactive.md P6 (about 600 lines) holds. I read 14 hours as too high.

| Piece | Files | Lines (code) | Lines (tests) | Agent hours |
| --- | --- | --- | --- | --- |
| Slot types, pure `step`, pure `render`, thin shell (what I built) | 4 | 240 dense (about 320 formatted) | 70 | about 1 to 2, not timed |
| The rest of v1 (list in "What the small build left out") | 2 to 3 more | about 230 | about 250 | 5 to 7 |
| Total v1, in house | 5 to 7 | about 550 | about 320 | 6 to 9 (my pick: 8) |
| Optional: reverse search, undo, kill ring, `$EDITOR` key | 1 to 2 | about 190 | about 100 | 3 to 4 |

So flow-interactive.md's option A (6 files, 1,000 lines, 25 hours) drops to about 19 hours. **How sure:** 75% that
in house is right (up from 50%, since the small build worked). 60% on 8 hours. 85% that no Node library carries the
slots. 90% on "do not use Ink, Enquirer, Inquirer or Clack as the editor".

What would change my mind: a Windows or screen-reader failure I could not test (see the end), or a decision to ship
vi mode. A production Ink app I read has about 6,200 lines for its text buffer and input component, plus 1,850 for vim
keys (lesson 10). Scope is the whole risk.

## The four slots, by candidate

| Candidate | Validator (complete, incomplete, wrong) | Highlighter | Ghost text, a token at a time | Menu with descriptions | Multi-line draft you can edit |
| --- | --- | --- | --- | --- | --- |
| `node:readline`, public API | no | no (an undocumented `colorize` option works in 26.13, absent in 22) | no | no (completer returns strings) | no (internal only, Node 24+) |
| `node:repl` | `Recoverable` means incomplete; wrong is an eval error after Enter | no (the `writer` colors output) | preview is internal | strings | no (earlier lines are already sent) |
| Effect `Terminal` | n/a | n/a | n/a | n/a | n/a (it is the seam, not the editor) |
| Effect `Prompt.Text` | on Enter only, one string | no | no | no | no |
| Effect `Prompt.Custom` | what we write | what we write | what we write | what we write | what we write (a render loop) |
| Ink 8 with `ink-text-input` | no | draw it ourselves | no | draw it ourselves | `ink-multiline-input` 0.1.0 |
| terminal-kit `inputField` | length only | `tokenHook`, same printable width | whole completion on Tab | strings only | no |
| Enquirer | on submit | no | no | separate prompt | no |
| Inquirer (`@inquirer/input`) | on submit | `transformer`, visual only | no | separate prompt | `editor` opens `$EDITOR` |
| Clack | on submit | no | no | separate prompt | `multiline`, Enter twice submits |
| reedline (Rust) | two values (`Complete`, `Incomplete`) | yes | yes, by token | yes, four menu kinds | yes |

"What we write" means the library gives a loop and we write the editor: the in-house case with a different loop.

## Lessons, ranked

Ranked by how much each changes the design, then by how many sources agree.

### 1. Steal: split the editor into a pure core, a pure renderer and a thin shell

- **Source:** [Effect `Terminal`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/Terminal.ts),
  [Effect `Prompt.Custom`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/cli/Prompt.ts),
  [reedline's README](https://github.com/nushell/reedline/blob/main/README.md), and my small build.
- Effect's custom prompt is already this shape: a state, `process(input, state)` returns the next action, `render(state)`
  returns a string, `clear(state)` returns the string that erases the last frame. Reedline lists the same parts
  (`EditMode`, `Validator`, `Highlighter`, `Completer`, `Hinter`, `Prompt`).
- My build: `step(state, key, slots) -> state` (120 lines), `render(state, slots, width) -> { out, cursorRow, inputRows }`
  (63 lines), and a shell of 43 lines that does raw mode, key events and writes. The 12 unit tests call only `step` and
  `render`, so they need no terminal and ran in about 70 ms.
- I ran the same `step` and `render` inside Effect's `Prompt.Custom` with a fake `Terminal`. About 25 lines of adapter,
  and the scripted keys returned the right two-line draft. So the shell is replaceable and the core is the product.
- **Use:** write `step` and `render` as plain functions over plain data. Put no Effect in them. The shell is where Effect
  lives.

### 2. Steal: reedline's slot split, but make the validator three-valued

- **Source:** reedline's [validator](https://github.com/nushell/reedline/blob/main/src/validator/mod.rs),
  [hinter](https://github.com/nushell/reedline/blob/main/src/hinter/mod.rs),
  [completer and `Suggestion`](https://github.com/nushell/reedline/blob/main/src/completion/base.rs),
  [prompt_toolkit input docs](https://github.com/prompt-toolkit/python-prompt-toolkit/blob/main/docs/pages/asking_for_input.rst),
  [Jupyter completeness reply](https://jupyter-client.readthedocs.io/en/stable/messaging.html#code-completeness).
- Reedline's validator has two results, `Complete` and `Incomplete`. On `Incomplete` the engine inserts a newline and
  keeps reading (source: `engine.rs`, the `ValidationResult::Incomplete` arm). A wrong line is not its concern: Nushell
  reports it after Enter.
- prompt_toolkit's validator raises an error with a `cursor_position`, runs while you type by default, and the docs
  say the cursor moves there. Jupyter's reply has four values, complete, incomplete, invalid, unknown.
- A reedline `Suggestion` has `value`, `description`, `style`, `span` and `append_whitespace`: our menu item (text, the
  declaration's one-line description, the span it replaces).
- **Use:** `complete`, `incomplete`, `wrong`, with `wrong` carrying a diagnostic and optionally a cursor place. On Enter,
  `complete` submits, `incomplete` inserts a newline, `wrong` stays and shows the first message. This matches
  [flow-interactive.md](flow-interactive.md) P6. Reedline gives us no `wrong`, so that part is ours.

### 3. Avoid: a prompt library as the editor

- **Source:** [`@inquirer/core`](https://github.com/SBoudrias/Inquirer.js) (13.0.0 package),
  [`@inquirer/input` options](https://github.com/SBoudrias/Inquirer.js/tree/main/packages/input),
  [Enquirer](https://github.com/enquirer/enquirer), [Clack](https://github.com/bombshell-dev/clack), Effect's `Prompt.Text`.
- All of them ask one question, then return. `@inquirer/input` has `validate` on submit and a `transformer` that is
  "purely visual". Enquirer's `Input` adds history. Clack's `multiline` submits on a double Enter. Effect's text prompt
  handles the basic keys and validates only on Enter, with one error string.
- `@inquirer/core` shows what sits underneath: a muted `node:readline` interface whose `rl.line` is the buffer, so it
  inherits readline's limits, and a hand fix for the right-edge case (`atRightEdge`, add a line).
- **Use:** none of them. Keep one idea: Inquirer's `editor` prompt opens `$EDITOR`, the cheap answer for a long script
  (lesson 11).

### 4. Avoid: patching `node:readline` or `node:repl` internals

- **Source:** [Node readline docs](https://nodejs.org/api/readline.html), [Node repl docs](https://nodejs.org/api/repl.html),
  [`interface.js`](https://github.com/nodejs/node/blob/main/lib/internal/readline/interface.js),
  [pretty-repl](https://github.com/mongodb-js/pretty-repl) 4.0.2.
- The public completer returns `[[strings], matchedPart]`: no description, no kind. `node:repl` has multi-line input
  through `repl.Recoverable`, which is our `incomplete`, but the lines already sent are not editable, and `preview` is off
  with a custom `eval`.
- Main-branch `interface.js` has an internal multi-line mode and a `colorize` hook. I ran it: on Node 26.13.0,
  `createInterface({ colorize })` colors the line as you type. No doc mentions it, the private methods are now symbols,
  and the v22.x branch has none of it (0 matches; v24.x has 10). The same program would act differently on Node 22 and 26.
- pretty-repl is the cost in practice. To highlight input it subclasses `REPLServer` and overrides `_refreshLine`,
  `_writeToOutput` and `_moveCursor` (323 lines), and says the write path changed "since Node.js 24".
- **Use:** `node:readline` only for what it documents: `emitKeypressEvents`, and a plain `question` as the fallback when
  there is no terminal (lesson 5).

### 5. Steal: Effect's `Terminal` as the seam, and its capability check

- **Source:** [`NodeTerminal.ts`](https://github.com/Effect-TS/effect/blob/main/packages/platform/node-shared/src/NodeTerminal.ts),
  [`Terminal.ts`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/Terminal.ts),
  [`TerminalCapabilities.ts`](https://github.com/Effect-TS/effect/blob/main/packages/effect/src/cli/TerminalCapabilities.ts)
  (read from the 4.2.1 package).
- `Terminal` has `columns`, `rows`, `size` (a queue of resizes), `readInput` (a queue of `{ input: Option<string>,
  key: { name, ctrl, meta, shift } }`), `readLine` and `display`. The Node version wraps `emitKeypressEvents`, makes a
  readline interface with `escapeCodeTimeout: 50`, and enters raw mode only while key input is read.
- **Trap:** by default Esc, Ctrl-C and Ctrl-D end the key queue (`defaultShouldQuit`). An editor needs those keys, so call
  `make(() => false)` and handle quit ourselves. Bare `emitKeypressEvents` waits 500 ms before it believes a lone Esc
  (`ESCAPE_CODE_TIMEOUT`). My first build hit this in tmux: Esc, then Ctrl-C 0.3 s later, did not clear the line; with
  a 50 ms wait it did.
- `TerminalCapabilities` reads `NO_COLOR`, `FORCE_COLOR` and `TERM=dumb` and says `canColor`, `canAnimate`, `canPrompt`.
  These modules are marked `@stability unstable`; the repo already imports `effect/cli` in `kalfa/cli` and `kalfa/config`,
  so it is no new kind of risk, but keep the shell thin.
- **Use:** the shell talks only to `Terminal`. If `canPrompt` is false, read one plain line (my build did this in 6
  lines with `readline.question`; I ran it with a pipe and with `TERM=dumb`).

### 6. Steal: multi-line from the validator first, then Alt+Enter and Ctrl+J, never Shift+Enter alone

- **Source:** [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/), reedline's
  [`keybindings.rs`](https://github.com/nushell/reedline/blob/main/src/edit_mode/keybindings.rs), Node's
  [`utils.js`](https://github.com/nodejs/node/blob/main/lib/internal/readline/utils.js), and my key probe.
- The kitty spec says legacy terminals give "no way to use modifiers other than ctrl and alt", map different keys to one
  code, and must be asked for the better mode (opt in, query with `CSI ? u`). Apple's Terminal is not in its list of
  terminals that implement it (kitty, alacritty, foot, ghostty, iTerm2, Microsoft Terminal, WezTerm, Warp, rio, more).
- I fed byte forms to Node's key parser. Enter is `return`. Ctrl-J is `enter`. Alt+Enter is `return` with `meta`.
  Shift+Enter in the kitty form (`CSI 13;2u`) is `undefined`, and in the xterm `modifyOtherKeys` form it is garbage
  characters. So only Enter, Ctrl-J and Alt+Enter are safe in a bare terminal. Reedline binds Alt+Enter and Shift+Enter
  to newline, and Ctrl-J to Enter (the reverse of what I used).
- **Use:** a draft grows because the validator says `incomplete`: no special key, works everywhere. Add Alt+Enter and
  Ctrl+J as explicit newlines (placeholders). Shift+Enter is a bonus where the terminal reports it, never the only way.

### 7. Steal: turn on bracketed paste, and turn it off on every exit

- **Source:** Node's `utils.js` (key names `paste-start`, `paste-end`), [Ink's `usePaste`](https://github.com/vadimdemedes/ink),
  reedline's README, and my paste test.
- Node's parser knows the paste markers but nothing turns the mode on (no `2004` in `interface.js` or `repl/utils.js`).
  Inside a paste, a newline arrives as an `enter` key, so an editor that ignores the markers submits on the first line.
- My build writes the on code, keeps a `paste` flag between the markers, and inserts newlines as text. A pasted two-line
  draft landed whole in tmux, and Enter then submitted it.
- **Use:** write the off code at every exit, including a crash and Ctrl-Z. Not tested: a hard kill (open).

### 8. Steal: row counting is where the bugs live, so test against a real terminal emulator

- **Source:** [`@xterm/headless`](https://github.com/xtermjs/xterm.js) 6.0.0, [`string-width`](https://github.com/sindresorhus/string-width),
  `@inquirer/core` `screen-manager.js` (`atRightEdge`), Node's `interface.js` (`kRefreshLine` writes a space when text ends
  exactly at the edge).
- The settled example line is 114 characters, so it wraps at 80 columns on a normal laptop terminal.
- Bugs I met: (1) a note under the line that wrapped to two rows but was counted as one, so Ctrl-C left the old line on
  screen; (2) a history entry that was a two-line draft, shown as ghost text with its newline, which broke every later
  row count; (3) wide characters counted as one column. A line exactly as wide as the terminal needs the same trick Node
  and Inquirer use: write a space to force the wrap.
- Fixes: hand-wrap the note, show only the first line of a hint, use `string-width`. I then fed frames to `@xterm/headless`
  (no dependencies, runs in Node): its cursor row agreed with the renderer's for the 114-character line, the exact-width
  line and the Japanese line (at 80, 80 and 20 columns).
- **Use:** a test helper that renders a state at a width into a headless terminal and returns rows plus cursor. Unit
  tests stay pure; one tmux smoke script runs at the end.

### 9. Steal: ghost text is one line, accepted a token at a time, and Enter never accepts it

- **Source:** [fish interactive docs](https://fishshell.com/docs/current/interactive.html) (as in
  [flow-interactive.md](flow-interactive.md) lesson 6), prompt_toolkit's auto suggestion section, reedline's `Hinter`
  trait (`complete_hint`, `next_hint_token`), [`@inkjs/ui` TextInput](https://github.com/vadimdemedes/ink-ui).
- prompt_toolkit: the right arrow or Ctrl-E inserts the suggestion, Alt-F its first word. Reedline's trait has the whole
  hint and the next token as two methods. Both match fish.
- `@inkjs/ui`'s `TextInput` has `suggestions`, but its `submit` inserts the suggestion and submits it, and Right does not
  accept (I read `use-text-input-state.js`). That would run a line the person never read. terminal-kit's hint is accepted
  only by Tab, as a whole completion.
- My build: Right accepts one token (`/^\s*\S+/`), End or Ctrl-E all, Enter ignores it. Test: type `bui` with a one-entry
  history, then Right, Right, End. The cursor went from column 10 to 12, 21 and 44 in tmux.
- **Use:** the same keys (placeholders). Ghost text comes from `expected`, the "route every case" skeleton and history
  ([flow-interactive.md](flow-interactive.md) P6), never from text the checker rejected.

### 10. Avoid: Ink as the editor

- **Source:** [Ink 8.0.0](https://github.com/vadimdemedes/ink) readme and package,
  [`ink-text-input` 6.0.0](https://github.com/vadimdemedes/ink-text-input), `ink-multiline-input` 0.1.0, and a production
  Ink app's [`text-buffer.ts`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/components/shared/text-buffer.ts)
  and [`InputPrompt.tsx`](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/ui/components/InputPrompt.tsx).
- Ink needs React 19.3 or newer, Node 22 or newer, has 23 direct dependencies and about 6,000 lines of built JavaScript.
  It supports bracketed paste, a real cursor (`useCursor`, for input methods), the kitty protocol and a screen reader mode
  (`INK_SCREEN_READER`). `ink-text-input` is 117 lines: left, right, backspace, insert, a fake cursor, no word motion,
  history, ghost text or validator.
- The production app wrote its own buffer anyway: 4,285 lines in `text-buffer.ts`, 1,939 in `InputPrompt.tsx`, 1,849 for
  vim keys (main, read 2026-12-08), with paste placeholders and per-script word motion. That is what an editor grows into
  when scope is open, and it shows Ink does not remove the editor work.
- Ink would save `render` and `io`, about 100 of my 240 lines, which are the bug-prone part. It would cost React and 23
  packages in a package whose point is "usable alone". A shell prints and moves on; Ink wants to own a screen region for
  the life of the app (`<Static>` is its escape for scrollback).
- **Use:** none for fabsh. A terminal pane in Fabrika built on Ink later is a separate call.

### 11. Open: events while you type, a plain mode, and `$EDITOR`

- **Source:** reedline's [`external_printer.rs`](https://github.com/nushell/reedline/blob/main/src/external_printer.rs),
  Effect's `Prompt.Custom` (`events` overload), Ink's screen reader section, `TerminalCapabilities`,
  [flow-interactive.md](flow-interactive.md) lesson 2.
- A fabsh session has long-lived steps that answer while you type. Reedline's `ExternalPrinter` prints above the line and
  keeps editing below. `Prompt.Custom` races an `events` queue against key input, so an outside event re-renders with no
  key. The same queue can carry a tier 2 result stamped with its text version; drop it if the stamp is not the buffer's.
  Not tested: printing above a frame with a menu open, a burst of events, and whether `Prompt.run` per line (raw mode is
  re-acquired each time, with a 10 ms idle time) drops typed-ahead keys between lines.
- Ghost text is dim text after the cursor, so a screen reader that speaks the row may read text the person did not type.
  I read no source that tests this, so I claim only that a plain mode must exist: no ghost text, no menu, no redraw,
  chosen by `canPrompt`, `TERM=dumb` or a flag.
- A long script is better edited in the person's editor. Reedline ("external editor") and Inquirer (`editor`) have it;
  about 25 lines as an optional key.

## By source area

What each area gave beyond the lessons.

- **`node:readline` and `node:repl`.** The documented surface is the `completer` shape, readable `rl.line` and `rl.cursor`,
  history options and `emitKeypressEvents`. Nothing documented colors input, shows a hint or takes a menu. What we take
  is the key parser: bytes to `{ name, ctrl, meta, shift }`, paste markers, surrogate pairs. Cost: a few lines.
- **Effect `Terminal` and `Prompt`.** The seam (lesson 5) and a render loop (lessons 1, 11). The `Action` constructors are
  module-local, but `Prompt.ActionDefinition` is exported, so we build ours with `Data.taggedEnum`, as I did. Its frame
  eraser counts `line.length` (color codes included) and is not exported, so a colored frame needs our own `clear`.
  Cost: about 25 lines of adapter. Buys: the loop, cancel handling, a fake terminal. Risk: both are tagged unstable.
- **Ink.** Lesson 10. Ink 8.0.0 was published 2026-10-03; `ink-text-input` and `@inkjs/ui` in May 2024.
- **terminal-kit** 3.1.4 (2026-07-19). The closest Node library. `inputField` has `history`, `autoComplete` with a menu,
  `autoCompleteHint`, `tokenHook` (per-token style, same printable width) and a fixed list of key actions. Missing:
  a validator beyond min and max length, any way I found to insert a newline, hint acceptance by token, menu
  descriptions, bracketed paste (no `2004` in `lib`). 4.1 MB unpacked; `inputField.js` alone is 1,069 lines.
- **Enquirer, Inquirer, Clack.** Lesson 3. Enquirer 2.4.1 (2023-07-28). `@inquirer/core` 13.0.0 (2026-12-06), 8
  dependencies. `@clack/core` 1.6.0 (2026-11-09). They fit an installer's questions, not a prompt that lasts all day.
- **reedline and prompt_toolkit.** Reedline 0.53.0 (commit of 2026-12-04) lists three edit modes, a validator, a
  highlighter, four menu kinds, history with search, a hinter, transient prompts, OSC 133 prompt markers, a status line,
  the external printer, undo, clipboard, external editor, bracketed paste, the kitty protocol and mouse. Its `src` is
  69,707 lines (inline tests not separated): painting 17,952, engine 11,121, menus 9,769, edit modes 6,837, history 3,890,
  completion 922, hinter 480, highlighter 288, validator 72. So the four slots are tiny and the editor around them is the
  product. I found no npm wrapper (one registry search). Use from Node would need a Rust crate, per-platform builds and a
  Rust-to-JS callback on every key: "more than 25 hours", not costed. prompt_toolkit is the cleanest written account of the
  same slots plus multi-line.

## A small build I ran

Shapes (the whole slot contract is 11 lines):

```ts
type Verdict = { state: "complete" | "incomplete" | "wrong"; message?: string }
type Span = { from: number; to: number; style: string }
type Item = { text: string; desc?: string }
type Completion = { from: number; to: number; items: Item[] }
type Slots = {
  validate(text: string): Verdict
  highlight(text: string): Span[]
  hint(text: string, history: string[]): string           // the rest of the line, dim, after the cursor
  complete(text: string, cursor: number): Completion
}
step(state, key, slots): State                              // pure
render(state, slots, columns, final?): { out, cursorRow, inputRows, totalRows }   // pure
```

- **Lines:** `slots` 11, `core` 120, `render` 63, `io` 43, so 237 dense lines (my guess is about 320 once a formatter breaks
  lines at 120 columns; three lines are over 120). Demo slots for the settled example (3 programs, habit error for `&&`,
  menu data) took 62 lines and are not counted: the checker supplies those. 12 tests, 68 lines.
- **What it does:** insert and delete, word motion, Ctrl-A, E, K, U and W, history, up and down inside a draft, a Tab menu
  with descriptions (Tab cycles, Enter applies, Esc closes), ghost text, three-state Enter, Alt+Enter and Ctrl+J,
  bracketed paste, Ctrl-C, Ctrl-D, wrapping at any width, and a plain `readline.question` fallback with no terminal.
- **What I ran:** 12 unit tests (pass, about 70 ms). A tmux session at 80 columns: the 114-character example line
  (wrapped to two rows, Enter submitted it), the Tab menu, a `&&` line that stayed with the habit message, a draft grown by
  an incomplete line, ghost accept by token with cursor columns checked, a bracketed paste of two lines, Alt+Enter,
  Ctrl-D. `TERM=dumb` and a pipe (fallback worked). The `Prompt.Custom` adapter with a fake terminal. `@xterm/headless`
  row checks. Bugs found by running: the unwrapped note, the multi-line ghost and the 500 ms Esc (in tmux), and wide
  characters (in the emulator).
- **What the small build left out** (my estimates in dense lines, v1 marked with a star): wide characters through
  `string-width` (5)\*, a history file with load, save and duplicates (40)\*, redraw on resize (30)\*, a stale-result stamp
  and an events queue (40)\*, printing above the frame (30)\*, restoring modes on exit and signals (30)\*, capability
  check (15)\*, the Effect adapter (40)\*, menu paging and filter while typing (40), reverse search (70), undo and redo (35),
  kill ring (25), `$EDITOR` key (25). Starred items are about 230 lines; the rest are about 190.

What this does not show: that the editor feels good, that it works on Windows, or that a person can learn it. It shows
that the four slots and multi-line fit a small pure core, and where the bugs are.

## Proposals for our language

Every spelling is a placeholder. Estimates are mine, in files, lines (code and tests) and agent hours.

### P1. The editor is a pure core plus a thin shell (lessons 1, 5)

Files: `slots.ts` (types, shared with the `Analysis` of [flow-interactive.md](flow-interactive.md) P1), `editor-core.ts`
(`step`), `editor-render.ts` (`render`), `editor-session.ts` (the `Terminal` shell and plain-mode fallback), plus tests.
About 550 lines of code, 320 of tests, 8 hours (6 to 12). 75%. **Agrees** with flow-interactive.md P6 on the four slots and
the line count. **Conflicts** with its 14 hours (I read 8) and with "I did not read a library": I did, and the
answer is the same, for different reasons.

### P2. Slots read the one `Analysis`, not the parser (lesson 2)

The slots in "A small build" are views over [flow-interactive.md](flow-interactive.md) P1's `Analysis`: `validate` reads
`state`, `highlight` reads the tree and resolved kinds, `hint` reads `expected`, `complete` is P2 there. The editor holds
no grammar. 0 extra files. **Agrees** with flow-interactive.md P1 and P2 and with [flow-shells.md](flow-shells.md)
(one declaration drives check, completion and hints). Where the editor needs more than one value (`wrong` with a
cursor place), `diagnostics` already has it ([flow-parsing.md](flow-parsing.md) P4, P9).

### P3. Keys, as placeholders (lessons 6, 7, 9)

| Key | Does | Source of the default |
| --- | --- | --- |
| Enter | submit on `complete`, newline on `incomplete`, stay on `wrong` | reedline validator, flow-interactive.md P6 |
| Alt+Enter, Ctrl+J | newline always | reedline (Alt+Enter), Node key probe |
| Right, End (at the end of the line) | accept one ghost token, accept all | fish, prompt_toolkit |
| Alt+Right or Ctrl+Right | next word, or one ghost token at the end | prompt_toolkit |
| Tab, Esc | open or cycle the menu, close it | shells in general |
| Up, Down | move inside a draft, then history | reedline |
| Ctrl+C, Ctrl+D | clear, quit on an empty line | every shell |

"Enter never accepts ghost text" is the one rule I would keep whatever else changes (lesson 9). Everything else can move
after a first-contact trial ([flow-usability.md](flow-usability.md)).

### P4. A plain mode, chosen by capability (lessons 5, 11)

If `canPrompt` is false, `TERM=dumb`, or a flag asks, read one line with no ghost text, no menu and no redraws. A
`.fabsh` script file and agent calls never use the editor at all (`fabsh/check` takes text). 1 file or part of P1, 40
lines, 1 hour. 80%. **Agrees** with [flow-shells.md](flow-shells.md) (checks do not depend on the editor).

### P5. Test in three layers (lessons 1, 8)

1. Pure unit tests over `step` and `render`: key sequences in, buffer, cursor and state out. Include the awkward cases from
   my build: a pasted newline, a history entry that is a multi-line draft, a line exactly as wide as the terminal, Ctrl-C
   after an error note, a stale result.
2. A headless terminal helper (`@xterm/headless`, dev only) that checks rows and cursor at chosen widths.
3. One tmux smoke script, run by hand (it sends keys to a real terminal), not part of `pnpm check`.

About 320 lines of tests, inside P1. 80%. None of it starts Electron or sends signals, so the repo's rule on laptop tests
holds; a real pty test is not needed.

### P6. Events while typing (lesson 11, open)

`printAbove(text)` and a stamped `Verdict` arrive through the `events` queue of `Prompt.Custom`, or through our own loop.
About 70 lines and 2 hours, inside P1's total. 55%: not built, and whether per-line `Prompt.run` drops typed-ahead keys is
untested. **Agrees** with flow-interactive.md lesson 2 (a stale result is dropped).

### P7. Cost by option

| Option | New files | Lines | Agent hours | What breaks | Sure |
| --- | --- | --- | --- | --- | --- |
| A. In house, pure core, Effect `Terminal`, `string-width`, headless tests (P1) | 5 to 7 | 550 + 320 tests | 6 to 9 | Windows and screen readers untested | 75% |
| A+. A plus the optional keys (reverse search, undo, kill ring, `$EDITOR`) | +1 or 2 | +190 + 100 tests | +3 to 4 | scope grows | 70% |
| B. `Prompt.Custom` as the loop, our core inside | A minus `io` | 505 + 320 | 6 to 9 | two unstable modules; per-line scope | 65% |
| C. Ink renders, we write buffer, keys, slots | 5 to 6 | 450 + 250 | 8 to 10 | React 19.3 and 23 packages | 25% |
| D. terminal-kit `inputField` | 1 plus glue | 150 | 4 | no validator, no multi-line, no token accept | 10% |
| E. `node:readline` plus `colorize` and patches | 2 | 200 | 4 | Node 22 vs 26 differ; private symbols | 5% |
| F. Enquirer, Inquirer or Clack | n/a | n/a | n/a | one question, then return | 5% |
| G. reedline through an addon or sidecar | Rust crate + builds | not costed | more than 25 | JS callbacks per key, per-platform builds | 10% |

B and A differ only in who owns the loop. I lean A with a shell that reads only `Terminal` (B's adapter is the same 25
lines), so the choice can be made late and the unstable `Prompt` module stays out of the core.

## Where this agrees and conflicts with earlier files

- **Agrees:** [flow-interactive.md](flow-interactive.md) P6 (four slots like reedline, a validator with three states,
  ghost text by token, no model source), its lesson 2 (one stamped result), [flow-parsing.md](flow-parsing.md) P4
  (one expected set feeds message, completion and "incomplete"), [flow-shells.md](flow-shells.md) P2 (completion is a pure
  function of declarations and text), the settled "fabsh runs without Fabrika".
- **Changes:** flow-interactive.md decision 5 (build in house, 50%) becomes yes, 75%, with the three borrowings above. Its
  14 hours becomes 8 (6 to 12). Its P7 option A drops from about 25 to about 19 hours.
- **Conflicts, mildly:** flow-interactive.md P6 says Enter on `incomplete` adds a line. I keep that and add that Enter on
  `wrong` stays and shows the message, which it does not say. Whether a second Enter on the same `wrong` text should print
  every diagnostic is open.
- **Touches:** [flow-usability.md](flow-usability.md) (keys and ghost text are spellings a trial should vary: keep the key
  table in one file) and [flow-parsing.md](flow-parsing.md) P8 (UTF-16 offsets): the editor counts code points and display
  columns, so it must convert, or a cursor lands inside an emoji.

## Decisions for the owner

Yes or no, with a lean; none is decided here. (1) Build in house, pure core, Effect `Terminal` shell: yes, 75%.
(2) `string-width` at runtime and `@xterm/headless` in dev: yes, 85%. (3) Enter never accepts ghost text, Right and End
do: yes, 85%. (4) Alt+Enter and Ctrl+J are the explicit newline keys in v1, Shift+Enter a bonus: yes, 70%. (5) Ship a
plain mode and name it in the first prompt: yes, 80%. (6) Reverse search, undo, kill ring and vi keys wait for the first
trial: yes, 70%.

## What this cannot tell us

- **Whether it feels right.** No person used the build. Key choices come from other editors, not a trial. It had no
  history file and no resize handling, and I did not time it: the 8 hours are my reading of 237 lines, 3 bugs and a list
  of what is left, with a wide range (6 to 12).
- **Other terminals and Windows.** I ran tmux on one Mac and an emulator in Node. I did not run Windows Terminal, iTerm2,
  Apple Terminal, GNOME Terminal, a Linux console, ssh or a terminal inside an editor. Node's key parser and Effect's raw
  mode should work on Windows, but I read no source for that.
- **Screen readers, input methods, wide text.** I read no source that tests ghost text or a redrawn menu with a screen
  reader, and ran none. I checked Japanese width only; emoji sequences, right-to-left text and a cursor between UTF-16
  halves are untested. Resize redraw is naive and untested.
- **Effect's unstable modules.** I read 4.2.1 only and do not know how `Prompt` and `Terminal` change between minors (the
  repo's peer range is `^4.2.0`).
- **reedline from Node** is not costed past "more than 25 hours". **The Fabrika window's editor** (likely CodeMirror, per
  [flow-interactive.md](flow-interactive.md)) is a different program and is not covered.

### Sources read in full, in part, or only through a summary

- **Read as source:** Effect 4.2.1 `Terminal.ts` (all), `cli/Prompt.ts` (types, `Custom`, run loop, text prompt),
  `TerminalCapabilities.ts` (detect part), `NodeTerminal.ts` (all); Node's `emitKeypressEvents.js` (all),
  `readline/utils.js` (key table), `readline/interface.js` (refresh, multi-line, constructor; not all 1,692 lines),
  `repl/utils.js` (preview setup); reedline's validator, hinter, completer (`Suggestion`), highlighter (trait),
  keybindings (Enter lines), external printer (header), `engine.rs` (the `Incomplete` arm), README; terminal-kit
  `inputField.js` (options, key handlers; not the redraw code); `ink-text-input` and `@inkjs/ui` text input (all);
  `@inquirer/core` `screen-manager.js` and `key.js`; Enquirer `input.js`; pretty-repl's constructor, `_refreshLine` and
  `_moveCursor`; a production Ink app's file list, sizes and the exported names at the top of `text-buffer.ts` (not its code).
- **Read as docs text:** Node `readline.md` and `repl.md` (parts quoted), Ink's readme (sections named), the kitty keyboard
  protocol page (problems and query sections), prompt_toolkit's `asking_for_input.rst` (validation, suggestion,
  multiline), the `@inquirer/input`, `@inquirer/editor` and `@clack/prompts` readmes.
- **Run, not only read:** Node's key parser on 18 byte sequences; `createInterface({ colorize })` on Node 26.13.0; my small
  build in tmux and in an emulator; the `Prompt.Custom` adapter with a fake terminal; a grep of the Node v22.x and v24.x
  branches for the internal names (counts only).
- **Not read, or only skimmed:** the rest of Effect's prompts and CLI parser; blessed and neo-blessed (metadata only);
  xterm.js's own readline add-on (a search result only); libedit, replxx, linenoise, rustyline; PSReadLine's source;
  Windows console and ConPTY docs; any paper on terminal editor usability or screen readers; Warp, Fig, inshellisense.
- **No summarizing fetch tool stood between me and any source above.** Pages came through `curl` with tags stripped,
  package files through `npm pack` (install scripts off), GitHub through `gh api` and raw files. Registry and path
  searches found related packages; I used them only to find names.
