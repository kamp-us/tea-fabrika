# ghostty-tile, phases 1 and 2 of a throwaway prototype

Not product code. It answers one question from
[the ticket](https://github.com/kamp-us/tea-fabrika/issues/3633): can a wrapper of our own around Ghostty's core
(libghostty-vt, built for the web) draw fabsh in a tile? Phase 1 draws nothing. It asks whether the core works from
JavaScript at all. Phase 2 (at the end of this file) draws fabsh-try in a tile. It has no tests and no dependencies, and nothing imports it. A later phase imports `core.mjs`.

```sh
node fabrika/prototype/ghostty-tile/check-core.mjs                              # the checks in Node
node fabrika/prototype/ghostty-tile/check-browser.mjs                           # the same checks in headless Chromium
node fabrika/prototype/ghostty-tile/check-core.mjs ghostty-vt-1.1.0.wasm        # any file in ./wasm, by name
node fabrika/prototype/ghostty-tile/measure.mjs <path to the old ghostty-web ghostty-vt.wasm>
bash fabrika/prototype/ghostty-tile/build.sh                                    # Zig and the source from nothing, then our builds
```

Everything under `wasm/` is committed, so the checks run without Zig.

## Answers

Both check scripts print a PASS or FAIL line per check, with the values they saw. 17 pass in Node on every module listed
below, and in Chromium 156 on the prebuilt small, the prebuilt fast, our trimmed and our minimal.

| Question                                               | Answer                                         | Evidence                                                                                                                                                                                |
| ------------------------------------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Builds to WebAssembly at `vt-1.1.0`?                | Yes, with upstream's own command, no patch.    | `build.sh`: Zig 0.17.0, commit `58deb5fb92503433c9da25047f9e7932b0ef1a2c`, 30 s.                                                                                                        |
| 1. Loads in Node? In a browser page?                   | Yes, both. No imports needed.                  | check 1 in both runs: 219 exports, `WebAssembly.instantiate(bytes, {})`.                                                                                                                |
| 2. Feed it bytes?                                      | Yes.                                           | check 2: 300 lines in, the last line read back from active row 22.                                                                                                                      |
| 2. Read cells, text and style, from the active screen? | Yes.                                           | check 4: bold, 256 color `{palette:208}`, truecolor `{rgb:[10,200,30]}`, italic plus underline. Check 4b: a wide character and an emoji are two cells.                                  |
| 2. Read cells from history?                            | Yes.                                           | check 3: 301 history rows, `history[0]` is line 0. Check 6b makes a marker in history space.                                                                                            |
| 2. Hear a private escape sequence?                     | Yes, once a max size is set.                   | check 5: `7400;block=12` with ST, `7400;block=13` with BEL, and `7400;block=14` cut across two writes. OSC 2 (known) is never reported. Check 5b: with max bytes 0 nothing is reported. |
| 2. Keep a marker on a row through scroll?              | Yes.                                           | check 6: a marker on line 7, then 150 more lines. Same line, same offset.                                                                                                               |
| 2. Through a resize 80 to 40 that reflows long lines?  | Yes.                                           | check 6: line 7 goes from 3 rows to 6 rows. A marker at offset 0 stays on the first row. A marker at offset 60 moves to row 2 column 20. Both still read the same text.                 |
| 2. Through widening again?                             | Yes.                                           | check 6: 40 to 100 columns, 3 rows again, offsets 0, 60 and 85 on the same row. Then 100 to 80: back where it began.                                                                    |
| 2. A marker whose row is pruned?                       | It lets go. It never points at the wrong text. | check 8: the marker reports no value, `point()` and the snapshot say no value, the handle is still safe to free. See surprise 4.                                                        |

The marker check is built to break: line 7 is 239 characters long and sits far up in history (history is 301 rows deep
by the first look). Three markers sit on it (offset 0, offset 60 on the same row, offset 85 on the second wrapped row).
Each phase rebuilds the whole logical line from the row wrap flags and compares it to the text written, and compares
the offset into the line and the single character under the marker.

## What was built, and what it cost

| Item               | Value                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zig                | 0.17.0 (`minimum_zig_version` in the tag's `build.zig.zon`). Tarball from ziglang.org, sha256 `b607e9b9234790a008116ae5bdb71c6243b84b9fb42a53a9e70fde41c06c536a`, equal to `download/index.json`. |
| Zig download       | 53,985,220 bytes, 421 MB unpacked. The download took about 9 minutes on this connection.                                                                                                          |
| Ghostty            | tag `vt-1.1.0`, commit `58deb5fb92503433c9da25047f9e7932b0ef1a2c`                                                                                                                                 |
| Command            | `zig build -Demit-lib-vt -Dtarget=wasm32-freestanding -Doptimize=ReleaseSmall` (upstream's `example/wasm-vt/README.md`, unchanged)                                                                |
| Patches to Ghostty | None. The size of the patching is zero.                                                                                                                                                           |
| Zig package cache  | 64 MB, filled on the first build.                                                                                                                                                                 |

Build times on this laptop (Apple silicon, one build at a time, Zig's caches kept in the worktree):

| Build                                                | Time |
| ---------------------------------------------------- | ---- |
| default, first ever (fetches Ghostty's dependencies) | 76 s |
| default, fresh compile cache, package cache warm     | 30 s |
| trimmed                                              | 19 s |
| trimmed with snapshot                                | 20 s |
| minimal                                              | 18 s |

The default build is byte-for-byte repeatable: two builds gave sha256 `edb1f323...a63029`.

### Sizes

Bytes. gzip is level 9, brotli is quality 11 (`node:zlib`). `measure.mjs` prints these and the sha256 of each file.

| Module                                                                        |       Raw |    gzip |  brotli |
| ----------------------------------------------------------------------------- | --------: | ------: | ------: |
| prebuilt fast (`ghostty-vt-1.1.0.wasm`, ReleaseFast)                          | 1,275,254 | 386,094 | 288,652 |
| prebuilt small (`ghostty-vt-1.1.0-small.wasm`, ReleaseSmall)                  |   875,305 | 314,287 | 245,081 |
| ours default (upstream's command)                                             |   969,908 | 317,328 | 245,794 |
| ours trimmed                                                                  |   783,098 | 236,138 | 180,735 |
| ours trimmed plus snapshot                                                    |   879,452 | 285,767 | 220,469 |
| ours minimal                                                                  |   711,916 | 202,591 | 154,063 |
| old `ghostty-web` 0.4.0 (`ghostty-vt.wasm`, read from `frozen/`'s pnpm store) |   423,045 | 125,202 |  98,868 |

The flags, from `build.sh`:

- trimmed: `-Dvt-features=-all,+render-state,+input-encode,+selection,+color,+grid-introspection`. This is upstream's
  suggestion for an interactive terminal, plus `grid-introspection`, which holds the grid refs, the cell and row
  getters and the tracked refs that `core.mjs` uses.
- trimmed plus snapshot: the same plus `+snapshot`.
- minimal: `-Dvt-features=-all,+grid-introspection,+input-encode`. No render state, no selection, no color.

Reading the table:

- The prebuilt small file is not what upstream's command makes. The release workflow runs Binaryen's `wasm-opt -O3`
  over the ReleaseSmall output. Ours is 94,603 bytes bigger raw (10.8%) and 3,041 bytes bigger in gzip (1%), so over
  the wire the step is nearly free to skip. Binaryen is not installed here, so the step was not run.
- Trimming is worth it. Trimmed is 25% smaller than the prebuilt small file in gzip, minimal is 36% smaller.
- Even minimal is about 1.6 times the old package in gzip (202,591 against 125,202). The newer core does more, and
  nobody here knows what share of that a fabsh tile can drop. Trimmed is 1.9 times.
- `snapshot` costs 96,354 bytes raw and 49,629 in gzip. See surprise 6.

### The module's exports

219 exports, 0 imports, the same names and kinds in every build below, including the trimmed ones. A feature that is
left out keeps its exports, and they return `GHOSTTY_UNSUPPORTED` (-8). The old package has 77 exports and one import
(`env.log`).

By the word after the `ghostty_` prefix: `key` 23, `focus` 1, `paste` 2 (plus `terminal_paste`), `terminal` 29,
`mouse` 17, `osc` 8, `color` 12, `mode` 1, `unicode` 2, `size` 1, `style` 2, `sys` 2, `cell` 2, `row` 2, `sgr` 9,
`formatter` 7, `render` 27, `selection` 9, `search` 10, `snapshot` 12, `kitty` 17, `grid` 5, `tracked` 5, `build` 1,
`version` 1, `type` 1, `sized` 1, `alloc` 1, `free` 1, `wasm` 5, and three plain exports: `memory`, `__stack_pointer`,
`__indirect_function_table`.

For the next phase, these are all present as exports in every build: the render state (`ghostty_render_state_*`, 27),
key encoding (`ghostty_key_event_*`, `ghostty_key_encoder_*`), mouse encoding (`ghostty_mouse_event_*`,
`ghostty_mouse_encoder_*`), focus and paste (`ghostty_focus_encode`, `ghostty_paste_is_safe`, `ghostty_paste_encode`,
`ghostty_terminal_paste`), and hyperlinks (`ghostty_grid_ref_hyperlink_uri`). In the trimmed build, `render_state_new`,
`key_encoder_new` and `mouse_encoder_new` each return success. In the minimal build `render_state_new` returns -8. Not
called beyond that: nobody here has driven them yet.

`core.mjs` is 400 lines. `checks.mjs` is 339.

## Which module to use, and what the fast one does

`core.mjs` takes bytes or a URL, so the module is the caller's choice. The checks default to the prebuilt small file.
Output is identical, character for character, from the prebuilt small, the prebuilt fast and our minimal build, in
Node. The browser run passes 17 of 17 on small, fast, trimmed and minimal. So the fast file behaves the same on these
checks; it is 46% bigger raw and 23% bigger in gzip.

The prebuilt files came from `https://release.files.ghostty.org/libghostty-vt/1.1.0/`. Their sha256 equal the lines
in that release's `SHA256SUMS` (kept in `wasm/`):

- `ghostty-vt-1.1.0.wasm`: `9f8d64ca39a1a74391dcf3bfff0eb4f6899c51a613b499581b5566ba64120acf`
- `ghostty-vt-1.1.0-small.wasm`: `88a0576be140e0e2202b8308973f72dc4a218a0802f3223593fadcb816a2101b`

The signature in `SHA256SUMS.minisig` was not checked: `minisign` is not on this machine and was not installed. The
key to check it with is printed in the tag's `PACKAGING-LIBGHOSTTY.md`.

An unofficial npm binding named `libghostty-vt` exists (0.6.3, from `prime-radiant-inc/ts-libghostty`). It was not
installed or read.

## Surprises

1. **A function pointer is a table index, and JS cannot put a plain JS function there.** The unknown-sequence callback
   is a C function pointer. In WebAssembly that is an index into `__indirect_function_table`, and a table only holds
   wasm functions. `core.mjs` carries a 33-byte hand-written wasm module that imports a JS function and re-exports it,
   then grows the table by one and puts it in. It works. Every callback (bell, title, write-to-pty and the rest) needs
   the same trick.
2. **Struct arguments go by pointer, and the 64-bit cell and row are BigInts.** `ghostty_terminal_grid_ref` takes a
   pointer to a `GhosttyPoint` (24 bytes, tag at 0, x at 8, y at 12). `GhosttyCell` and `GhosttyRow` are `u64`, so
   `ghostty_cell_get(cell, ...)` wants a BigInt. `ghostty_type_json()` gives every offset and enum value, and
   `core.mjs` reads enums from it instead of hard-coding them. Every read from wasm memory takes a fresh view, since
   memory can grow during any call.
3. **The `history` point space does not stop at the end of history.** The header says history ends at the row before the
   active area. With 301 history rows, `history` row 301 exists and is active row 0 (the check prints it as a NOTE).
   `screen` row 325 (one past the end) does not exist. `core.mjs` callers must bound history reads with
   `historyLength` (`SCROLLBACK_ROWS`).
4. **A scrollback limit is coarse, because pruning drops a whole page.** With a limit of 30 lines at 80 columns, history
   grows to 573 rows, then falls to 1 row in one step (line 596 of the test). The step is a page. A page holds fewer
   rows when the terminal is wider: at 200 columns it fell at 231 rows, at 40 columns at 1,133. A marker on a pruned
   row gets `has_value` false, and `point` and `snapshot` return no value (-4). The handle is still valid and can be
   freed or moved with `set`. A marker on a surviving page is untouched. The library never gave a marker a wrong row.
   So a fold far up in history can vanish without a signal other than `has_value`; the host must watch for it.
5. **The prebuilt small file is not upstream's command.** It is that command plus `wasm-opt -O3` (see Sizes).
6. **A tracked marker's snapshot needs the `snapshot` feature, not only `grid-introspection`.**
   `ghostty_tracked_grid_ref_snapshot` returned -8 in the trimmed build, so reading the cell under a marker failed
   there (6 of 17 checks, all the marker ones) until `core.mjs` fell back to resolving the marker's position and reading
   the cell through `ghostty_terminal_grid_ref`. With that fallback, the trimmed build passes 17 of 17 without
   `snapshot`. The header's feature note says the same thing in one line, easy to miss.
7. **Marker position after reflow.** A marker on the first cell of a long line stays on its first row. A marker in the
   middle of a line moves with its cell to the row the reflow puts it on. After widening, all three are back to where
   they started, and the offset into the line is the same in every phase.
8. **The default read path is slow on purpose.** Reading a row through grid refs takes about 0.15 ms (24 active rows in
   3.9 ms, 500 history rows in 34 ms, one row near the end of 3,000 in 0.06 ms). The guide says grid refs are not for
   render loops. A tile that draws rows will want the render state.
9. **The module needs no imports,** unlike the old package, which imports `env.log`. Instantiating with `{}` is enough.
10. **No lines were lost to the split OSC.** `7400;block=14` arrived as `ESC ] 7400;blo` and then `ck=14 BEL` in two
    writes, and was reported once, whole.

## What the API gave for the next phase

- Make the terminal with `ghostty_terminal_new(0, slot, cols, rows)`. Set `SCROLLBACK_MAX_BYTES` yourself: the default
  is 10,000 bytes, and like the lines limit it is only checked a page at a time. `core.mjs` sets it to 64 MB and
  takes lines as the real limit.
- The unknown-sequence callback runs inside `vt_write`. Do not write to the terminal from it. `core.mjs` copies the
  content out in the callback. A host that wants a marker on the block's first row should make it after the write
  returns, as check 6 does, by finding the row that holds the block's first line.
- Rows come with `wrap` and `wrapContinuation` flags, which is how a logical line is rebuilt. A row also carries the
  OSC 133 prompt state and each cell the OSC 8 link target (check 7).
- A wide character is a `wide` cell followed by an empty `tail` cell. Join `ch` from every cell and the text is right.

## What this cannot tell us

- Nothing is drawn. Whether rows as real DOM text feel right, copy well, or read well in a screen reader is phase 2.
- Folding is not tried. A marker holding a block's first row is shown to survive. Hiding the other rows is drawing.
- No live program. The checks write bytes from strings. Keys, paste and mouse from a real pty are untried, and so is a
  burst of output large enough to show write speed (3,000 lines took 2.4 ms in Node, and that is all).
- One browser, one engine: headless Chromium 156 through Playwright 1.64.1. Not Safari, not Firefox, and not the
  window's own Electron (Electron is never started here).
- The prebuilt files' signature is unchecked, and `wasm-opt` was not run, so a build of our own is not the file upstream
  ships.
- The trimmed builds were checked only for what the checks read. A feature left out can still break something these
  checks never touch.
- Memory over a long session, and the cost of many tracked markers (each adds bookkeeping to every write), are not
  measured.
- Only the tag `vt-1.1.0` was tried. No newer commit.

---

# Phase 2: draw fabsh in a tile

Phase 2 draws rows as real DOM text, folds blocks, and wires keys, paste and the wheel to a real program in a real
pty. It adds no dependency. Nothing outside `fabrika/prototype/` changed.

## Try it

```sh
node fabrika/prototype/ghostty-tile/tile.mjs            # prints: [tile] open http://127.0.0.1:<port>/
node fabrika/prototype/ghostty-tile/tile.mjs --port=7633
node fabrika/prototype/ghostty-tile/check-tile.mjs      # headless Chromium, 23 cases, about 90 s
```

The page shows the tile (80 by 28) running `fabsh-try --ids` in line mode, a state panel, and the buttons "print 500
rows", "burst 5000 rows", "narrow (40)", "normal (80)", "wide (100)", "fold the oldest block", "small scrollback
(prune)" and "restart program". Click a block's first row to fold it. The server listens on 127.0.0.1 only and checks
the `Host` and `Origin` headers, so another website cannot type into the pty. The check starts its own server, drives
the page with real key presses, clipboard paste and wheel, saves three screenshots next to this file
(`screenshot-tile-styles.png`, `screenshot-tile-fold.png`, `screenshot-tile-lookback.png`), and stops the browser, the
server and the pty by pid.

Last run: 23 passed, 0 failed (headless Chromium 156, Playwright 1.64.1, Node 26, Python 3.14).

## Answers

**A. Can the tile draw rows as real DOM text? Yes.**

- A wrapped line copies as one line: a 239-character line over 3 rows copied with Meta+C as 239 characters and no
  newline (the tile's copy handler joins rows by the wrap flags).
- Wide characters and emoji land in the right columns: each wide cell is an inline block of `calc(var(--cw) * 2)`, and
  the measured DOM columns were A=0 B=1 宽=2 字=4 C=6 D=7 😀=15, as the grid says. The fixed width is what keeps
  the columns right: a glyph from a fallback font has its own width.
- Bold, italic, faint, underline, strike, inverse, 256 colors, truecolor, a colored background and the cursor all show
  (computed styles checked, screenshot saved).
- Own scroll over the whole history, drawing only the rows near the viewport: 6,200 rows in all, 43 to 58 rows in the
  DOM at the top, middle and end.
- Draw time: a burst of 5,000 rows (`flood 5000`, about 680 KB in about 1,150 chunks) gave 926 frames, a mean of
  1.3 ms and a worst of 2.4 ms per frame. Feeding the bytes took about 80 ms. Block bookkeeping took at most 1.6 ms.
  Reading 60 rows through the render state took 0.0024 ms a row. The grid-ref path from phase 1 took 0.053 ms a row,
  so the render state is about 22 times cheaper for reading many rows.

**B. Can a fold be rows the tile does not draw, far up the history? Yes.**

- Block #4 (12 rows) at row 7, with 6,700 rows below it: after the click the DOM shows row 7, one line "11 rows
  hidden (tall)", then row 19, which is where the next block starts. No row from inside the block is drawn. A hash of
  the text and wrap flags of terminal rows 0 to 6,630 is the same before and after.
- Resize: a block with one 239-character line, then 80, 40, 100, 80 columns. It is 3, 6, 3, 3 rows. The fold hides
  2, 5, 2, 2 rows, covers the same logical line, and the row after the fold is the next block's first row each time.
  The tall block hides 11 rows at every width.
- A fold while rows arrive: folded block #4638 (6 rows), 381 more blocks arrived, and the rows around the fold
  were the same before and after.
- A marker lost to pruning: with a 30-line scrollback limit, history went from 7,488 to 45 rows and 4,993 of 5,047
  markers were lost (a prefix, the oldest). The tile drops those blocks' folds (3 of them) and a fold on a surviving
  block stays. Wrong text under a surviving block: 0.
- The alternate screen (fabsh look-back, PgUp): the tile draws only the alternate screen, draws no fold rows, keeps
  the folds in its state, and shows them again after `q`.
- The newest block cannot be folded. Its last rows are the program's live rows (the prompt), so folding would hide the
  thing the person types into. The tile says "still open".

**C. Do keys, paste and the wheel reach the program? Yes, with one caveat on the wheel.**

- Typed a line while 12 blocks arrived, then Enter: the program got the exact bytes. Tab, Backspace, Shift+Tab
  (`\x1b[Z`), Escape and the arrows all did the right thing in the program. Ctrl+D ended it and the tile said "exited
  with 0".
- PgUp sent `\x1b[5~`, the program went to the alternate screen and drew look-back, and `q` came back.
- Paste of two lines: when the program has not asked for bracketed paste, the core's encoder turns the newline into
  `\r` and the program ran the first line. After the program asked (mode 2004), the program got
  `\x1b[200~echo one\nhelp\x1b[201~` and nothing ran.
- Wheel on the main screen scrolls the tile's own history and sends nothing. On the alternate screen it sends arrow
  keys (6 up gave 6 `\x1b[A`). With mouse tracking on, the core's mouse encoder gives `\x1b[<64;x;yM` and
  `\x1b[<65;x;yM`.
- The caveat: the mouse tracking case is a dry run. fabsh-try never turns tracking on, so the real program never saw
  a mouse report. The encoder output is checked, the round trip is not.
- The tile resizes the pty with itself (a `size` message to the bridge, which sets the window size).

**D. How loud is a line? Mapped, not heard.**

- `hum` goes to a region with `aria-live="off"`, `note` and `say` to `polite`, `ask` to `assertive`. After a flood
  the counts were none 723, polite 424, assertive 2, and wrong region 0.
- A block is announced when it closes or after a 150 ms settle. In a flood only the newest 5 are announced and the
  rest are counted as "not read" (3,920 in the run). The state panel prints what went where.
- No screen reader was run. This says where text goes, not how it sounds.

## What I wrote, in lines

| File                         | Lines           | What                                                                          |
| ---------------------------- | --------------- | ----------------------------------------------------------------------------- |
| `view.mjs`                   | 746             | the tile: draw, fold, keys, paste, wheel, announce, panel, the test hooks     |
| `core.mjs`                   | 837 (437 added) | render-state reader, key encoder, mouse encoder, paste, mode and scroll calls |
| `tile.mjs`                   | 159             | server: static files, hand-written WebSocket, Host and Origin guard           |
| `bridge.py`                  | 84              | Python `pty` bridge: fork, window size, resize, hang up on exit               |
| `tile.html`                  | 242             | page, CSS, buttons, panel, three live regions                                 |
| `check-tile.mjs`             | 830             | the 23 cases, screenshots, cleanup by pid                                     |
| `../fabsh-try/fabsh-try.mjs` | +65 -3          | see below                                                                     |

The tile itself (`view.mjs`, `tile.html`, and the 437 core lines) is about 1,400 lines. The server and bridge are
about 240. The check is the largest file.

Flags and words added to `fabsh-try.mjs` (the base behavior is unchanged):

- `--keylog=PATH` appends the bytes of each stdin chunk, as JSON, to a file. The check reads it to see what the
  program really got.
- `--bpaste` asks for bracketed paste (`\x1b[?2004h`) and handles `\x1b[200~ ... \x1b[201~` (newlines inside become a
  space, and the paste is not submitted). It switches it off again on quit.
- `--demo` prints three raw blocks at the start: `styles`, `long` and `tall`.
- Words you can type: `flood N` (N rows in one write, in blocks of 1 or 3 rows, with wide characters and a few
  150-character rows), `tall N`, `long` (one 239-character line), `styles` (every style, wide characters, emoji).

## Surprises

- **`ghostty_wasm_take_opaque` empties its slot.** Reuse a handle and you must write it back first. I did not, and the
  second row of every read had wrong styles and empty grapheme text. It looked like a render bug.
- **The core does not decide wheel to arrows.** It gives you the modes and a mouse encoder. The host decides: own
  scroll on the main screen, mouse reports when tracking is on, arrow keys on the alternate screen when mode 1007 is
  on (and 1007 is on by default).
- **Pruning goes a page at a time.** A 30-line limit took history from 7,488 to 45 rows and killed 4,993 markers at
  once, not one by one. A fold UI has to expect a whole run of blocks to turn "lost" in one write.
- **The unknown-sequence callback forces the tile to split writes.** The callback may not touch the terminal, so the
  tile cuts the byte stream right after each `OSC 7770` terminator, writes the piece, and then puts the marker on the
  cursor row. A partial sequence at a chunk end is held for the next chunk. Cost in the burst: 3,955 markers in 15 to
  22 ms, which is small.
- **Each callback shape needs its own trampoline.** `write_pty` and the others are not wired. The tile gets no
  answers to terminal queries (cursor position, device attributes) because nothing sends them back.
- **The newest block cannot fold.** See B. It is a rule the design needs, and it is not obvious until the live row
  sits under the block's text.
- **fabsh-try rows never wrap on their own** (its `cut()` truncates to the width). Wrapped rows only come from the
  new `long` word and from reflow after narrowing. A real shell would wrap everywhere.
- **The pty turns `\r\n` into `\r\r\n`.** Harmless here.
- **Cell width is a measured float.** 80 columns came out as 79 until I added 1 px of slack, and 28 rows came out as
  27 until I counted the 2 px border in the tile height. A cell grid built from text width needs this care.
- **The tile replaces only the rows that changed** each frame, not the whole list. I did not measure the whole-list
  version, so I cannot say how much this saves.
- **Not handled:** IME and any text input that is not a keydown, hyperlinks (the core knows the link target, the tile
  does not draw it), selection past the drawn window (the browser can only select what is in the DOM), and scroll
  anchoring when automatic pruning shifts rows under the reader.
- **A click can be lost** if the row is redrawn between press and release. The check clicks again, up to 6 times.
  It happened in the check while rows were arriving. Folding on `pointerdown`, or pausing redraw while a press is
  down, would probably fix it. Not tried.

## What the core made easy

- Reading rows. The render state gives, for each row, cells, styles, colors, wrap flags and a stable row id. The tile
  reads only what it draws and does not keep a copy of the grid.
- Tracked markers. A marker moves with its row through scroll, resize and reflow, and says when its row was pruned.
  That is the whole fold anchor. The tile keeps no row numbers of its own.
- Key and mouse encoding that follows the program's modes (application cursor keys, mouse tracking, alternate scroll),
  and paste encoding with the bracketed case.
- Reflow. Narrowing to 40 columns and back moved the markers and the wrap flags correctly with no code from us.

## What `ghostty-web` gave for free that we wrote

From the class list of `ghostty-web` 0.4.0 in `frozen/` (I read the type file, not the code, so this is the list, not
a review): `CanvasRenderer`, `SelectionManager`, `InputHandler`, `KeyEncoder`, `FitAddon`, `LinkDetector`,
`UrlRegexProvider`, `Terminal`. We wrote our own versions of the first five, in about 1,400 lines, and not the last
three.

- **Renderer.** DOM rows with fixed-width wide cells, style classes, a cursor overlay, a sizer for own scroll, and a
  draw window. `ghostty-web` draws to a canvas, so it needs none of this. It also does not get what DOM text gives: browser
  selection, copy, find in page, and text for a screen reader.
- **Selection and copy.** The browser does it for DOM text. We wrote only the wrap-joining copy handler.
- **Input.** Key events to bytes with the encoder, paste, wheel rules, focus. About 150 lines.
- **Fit.** Measure a cell, compute columns and rows, resize the terminal and the pty.
- **Not written:** links and URL detection.
- **Not in `ghostty-web` at all:** blocks, folds, live regions, a pty bridge.

## What this cannot tell us

- No screen reader was run. D says where text goes, not what a person hears. How a screen reader treats
  rows that come and go as the window scrolls is untested.
- One browser, one engine: headless Chromium 156. Not Safari, not Firefox, not the window's own Electron (never
  started here). Font fallback for wide characters and emoji is the thing most likely to differ.
- A fake shell. fabsh-try is a program we wrote for this. A real shell, `vim`, `less`, `tmux`, a program that asks
  terminal queries, one that turns on mouse tracking: none ran. The mouse path is a dry run.
- One pty at one size. No two tiles, no drag-to-resize while output flows, no tab hidden for an hour.
- Draw time is for Chromium on a fast laptop with the window not under load. A slow machine, a high-DPI screen or a
  CPU throttle was not tried. The mean frame cost is the DOM write plus the render-state read, and both scale with the
  window (about 50 rows), not with history.
- Memory over a long session. The run reached 7,500 rows and about 5,000 markers. A day of output was not tried.
- Folds are lost on reload. They live in the tile, not the terminal.
- IME, accessibility focus order, touch, and a right-to-left line were not tried.
- The check mixes real input (keys, clipboard, wheel) with page hooks (`window.__tile`) for reading state. A bug in a
  hook would hide a bug in the tile. The keylog from the program itself is the independent witness for what keys sent.
- The server and bridge are a demo: one pty per page load, no authentication beyond the Host and Origin check, and no
  limit on what the program can do as the person who started the server.
