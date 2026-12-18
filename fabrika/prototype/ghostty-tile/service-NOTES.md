# Can the wrapper be an Effect service another drawing could replace? Second try, with the industry's names

Throwaway prototype for [ticket 3633](https://github.com/kamp-us/tea-fabrika/issues/3633). Not product code. This page
replaces the first try's notes. The first try's three problems are in "What changed".

## The answer

**Yes, and the contract got simpler where it mattered.** A `TerminalCore` service that says nothing about WebAssembly is
filled by two layers (Ghostty, and a 169-line array-of-lines fake). Two drawings, written once, run over both.

The three changes the owner asked for all held:

1. **The names are xterm.js's, then libghostty's.** The name table below has one row per public name, with the file and
   line in the reference where the name is. Three names are ours (`TerminalCore`, `TerminalError` and its reason `binding`), and each row says why.
2. **A gone marker is one state.** `markerLine(id)` gives a line or none. Pruned, disposed and never existed all give
   none. No error for a gone marker is left. A drawing holds an id and never frees one.
3. **The wrapper pins while it writes.** `write` is a loop over `ghostty_terminal_vt_write_until`. At the end of an OSC
   someone watches, it registers a marker on the cursor's row, then writes the rest. `stale_place`, `epoch` and the
   callback are gone.

Evidence, from `node fabrika/prototype/ghostty-tile/service-check.ts` (31 PASS, 6 DIFF, 0 FAIL, about 0.4 s, three runs
the same):

- A resize between a sequence and the next write: 6 cases (ST and BEL, 80 columns to 40, 120 and 7). The marker is on the
  first row of the text after it, every time. The first try refused the place.
- A sequence cut in half across two writes: every cut point of an ST note (40 runs) and a BEL note (39 runs), and one
  byte per write. One event, the marker on the right row, and the screen equals the library's own plain write.
- 400 blocks of 9 rows in one write, scrollback limit 100: 18 markers read their own block's first row, 382 read as
  gone, none on a wrong row. `until-NOTES.md` measured 198 on a wrong row for the old way.
- Each of the 382 gone markers gave exactly one `onMarkerDispose` event.
- An id that never existed, one that was disposed and one whose row was pruned all give none. Disposing a gone marker,
  or an id that never existed, is not an error.
- The drawing reads its events only after three resizes, with no waiting between them. Every marker is still on its own
  row. The catch-up wait before a resize is gone.
- Freed, counted at the wasm boundary: 1 terminal made and freed, 3 markers made and freed, every wasm allocation
  freed, in both close orders (the drawing disposes the markers first, or the layer closes with them live). Nothing is
  freed twice, and a use after close frees nothing.
- After the layer closes, every call fails with `disposed` and never runs on freed memory.
- `write` made no plain `vt_write` call and no callback: the function table has the same length before and after.

## The contract

`service.ts`, 113 lines. One service, `TerminalCore`, key `@kampus/prototype-ghostty-tile/service.TerminalCore`.

```ts
write(data)  resize(cols, rows)  cols  rows  scrollbackRows
getLine(tag: PointTag, y) -> Option<Line>      // Line = { wrap, wrapContinuation, translateToString(trimRight?) }
registerOscHandler(ident) -> Stream<OscSequence>   // in a Scope; OscSequence = { data, terminator, markerId }
markerLine(id) -> Option<number>               // a line in `screen` space, or none: gone, for any reason
disposeMarker(id)                              // does nothing for a gone marker
onWriteParsed  onResize  onMarkerDispose       // each: Effect<Stream, never, Scope>
TerminalError reason = disposed | binding
```

- **The core knows OSC numbers and markers.** It never says "block". That word is in `service-drawings.ts` only.
- **A marker is an id.** The terminal makes it during the write and owns it. Plain data crosses the service, so a drawing
  cannot hold a freed handle. No call takes a marker and a terminal together, so a marker from one terminal cannot be
  read against another.
- **A gone marker is not an error.** A disposed terminal is: every call fails with `disposed` once the layer's scope
  closes.
- **A sequence heard on the alternate screen is not reported.** xterm.js adds markers to the normal buffer only.

## Name table

References are in the worktree root, under `.ghostty-src/` (a local checkout of both references, not committed).
`xterm` is `.ghostty-src/xterm-6.0.0.d.ts`. `libghostty` is `.ghostty-src/include/ghostty/vt/`.

| Name                                                   | From                  | Where in the reference                                                                                            |
| ------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `write`                                                | both, same word       | xterm `:1253`; libghostty `terminal.h:3293` (`ghostty_terminal_vt_write`)                                         |
| `resize`                                               | both, same word       | xterm `:1034`; libghostty `terminal.h:3206` (`ghostty_terminal_resize`)                                           |
| `cols`, `rows`                                         | both                  | xterm `:836`, `:829`; libghostty `terminal.h:2674`, `:2681` (`TERMINAL_DATA_COLS`, `_ROWS`)                       |
| `scrollbackRows`                                       | libghostty            | `terminal.h:2799` (`TERMINAL_DATA_SCROLLBACK_ROWS`). xterm has no name for the count (see below)                  |
| `getLine`                                              | xterm                 | `IBuffer.getLine` `:1548`                                                                                         |
| `PointTag`, and `active` `viewport` `screen` `history` | libghostty            | `point.h:77` (`GhosttyPointTag`); the four tags `:66`, `:69`, `:72`, `:75`                                        |
| `Line`                                                 | xterm, shortened      | `IBufferLine` `:1596`. Named for what `getLine` returns                                                           |
| `Line.wrap`                                            | libghostty            | `screen.h:281` (`ROW_DATA_WRAP`): this row goes on in the next row                                                |
| `Line.wrapContinuation`                                | libghostty            | `screen.h:288` (`ROW_DATA_WRAP_CONTINUATION`): this row goes on from the row above                                |
| `Line.translateToString(trimRight?)`                   | xterm                 | `IBufferLine.translateToString` `:1632`. libghostty has no row text                                               |
| `registerOscHandler(ident)`                            | xterm                 | `IParser.registerOscHandler` `:1864` (on `parser` `:852`; we drop the `parser.`)                                  |
| `OscSequence`                                          | libghostty, shortened | `GhosttyTerminalUnknownOscSequence` `terminal.h:637`                                                              |
| `OscSequence.data`                                     | xterm                 | the callback's `data` `:1864`. It is what follows `ident;`. libghostty's `content` keeps the number               |
| `OscSequence.terminator`, `"ST"`, `"BEL"`              | libghostty            | `terminal.h:657` (`terminator`); `osc.h:122`, `:125` (`OSC_TERMINATOR_ST`, `_BEL`)                                |
| `OscSequence.markerId`                                 | xterm, joined         | `IMarker` `:483` and its `id` `:487`. `markerId` says it is an id and not an object                               |
| `markerLine(id)`                                       | xterm, joined         | `IMarker.line` `:493`. Ours gives none where xterm gives -1                                                       |
| `disposeMarker(id)`                                    | xterm, joined         | `IDisposable.dispose` `:467`, as `IMarker` extends it `:483`                                                      |
| `onWriteParsed`                                        | xterm                 | `Terminal.onWriteParsed` `:976`                                                                                   |
| `onResize`                                             | xterm                 | `Terminal.onResize` `:983`, same `{ cols, rows }`                                                                 |
| `onMarkerDispose`                                      | xterm, joined         | `IMarker.onDispose` `:503`. On the terminal, so the name says which thing is disposed                             |
| `scrollback` (layer option)                            | xterm                 | `ITerminalOptions.scrollback` `:251`. Same meaning as libghostty's `SCROLLBACK_MAX_LINES` `terminal.h:2373`       |
| `TerminalError.reason` `disposed`                      | xterm                 | `Terminal.dispose` `:1205`: "once the terminal is disposed it should not be used again"                           |
| `TerminalCore`                                         | **ours**              | Both libraries say `Terminal` (xterm `:813`, libghostty `types.h:196`). The brief fixed `TerminalCore`; see below |
| `TerminalError`, `TerminalError.reason` `binding`      | **ours**              | Neither library has an error for "the layer under the service threw"                                              |

"Joined" means an xterm name plus a word that says what it belongs to, because our call is on the terminal and xterm's
is on the marker.

One shape differs and is not a name: xterm hands each OSC to a callback, and `registerOscHandler` gives a `Stream`. That is how
Effect says the same thing, and it ends with the scope as xterm's `IDisposable` ends with `dispose()`.

### Where the two libraries disagreed, and what I picked

- **`isWrapped` against `wrap` and `wrap_continuation`: libghostty's.** xterm's `isWrapped` means "this row goes on from
  the row above" (`:1600`, "wrapped from the previous line"). That is libghostty's `wrap_continuation`, not its `wrap`.
  Read cold, `isWrapped` sounds like "this row wraps", which is the opposite. libghostty has two flags with two clear
  names, and xterm has one flag that is easy to read backwards.
- **History size: libghostty's `scrollbackRows`.** xterm has `IBuffer.baseY` (`:1531`, "the top of the bottom page") and
  `length` (`:1536`, "the amount of lines in the buffer", history plus the active rows). Neither says scrollback or
  history, so a reader works the count out. libghostty has a field for it.
- **OSC data: xterm's `data`.** libghostty's `content` includes the number. The caller already named the number when it
  registered, so the number is noise.
- **Text of a line: xterm's `translateToString`.** libghostty has no row text, only cells. The cost is a function on a
  value that is otherwise plain data. It closes over a string, no handle.
- **The service's own name: `TerminalCore`, kept.** Both libraries call the thing `Terminal`. The brief names the contract
  `TerminalCore`, so I kept it. Renaming it `Terminal` is one word in five files, and the service key changes.
- **A disposed terminal: xterm's `disposed`.** The first try said `closed`, which is Effect's word for a scope. The
  contract talks about a terminal, so xterm's word fits. The risk is a reader mixing "disposed marker" (gives none) with
  "disposed terminal" (an error). The doc comment says which is which.

## What changed from the first try, and what each change removed

| Change                                                           | What it removed                                                                                                                            |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The terminal makes the marker and owns it; a drawing holds an id | `mark`, the `Marker` object with two Effects, `Place`, the marker's scope, the `released` and `lost` flags, `marker_released`              |
| A gone marker is one state (none)                                | The `markerLost` event as a separate idea (now `onMarkerDispose`, for a pruned and a disposed marker alike), the second way to be gone     |
| The marker is made at the end of the sequence, inside `write`    | `stale_place`, `epoch`, the resize counter, `Heard.at`, the `heard` list, `caughtUp` in the drawing, the wait before a resize in the check |
| `write` is a `write_until` loop                                  | The unknown-sequence callback and its table entry, the layer's 8-byte cursor slot, the `TerminalEvent` union of three cases                |
| Watch by number: `registerOscHandler`                            | The block-shaped string match in the layer's event; the drawing matches its own `block=N` in `data`                                        |
| Errors: `disposed` and `binding`                                 | Two of the four reasons                                                                                                                    |

What it added: 12 members on the contract against 8, but 3 types (`PointTag`, `Line`, `OscSequence`) against 5 (`Place`,
`Space`, `Row`, `Marker`, `TerminalEvent`). `registerOscHandler` and the three `on...` calls are
streams, so more members is more subscriptions, not more ideas. The loop is about 95 lines in `service-ghostty.ts`. The
fake got 25 more lines to hold a cut sequence and to count watchers.

Drawing two: `Entry`, the `Result` per marker and `Scope.provide(core.mark(at), scope)` are gone. It keeps
`{ block, markerId }` and asks the terminal for lines. It never makes or frees a marker.

## What in the binding still fights an Effect service

1. **`core.mjs` has no wrapper for `ghostty_terminal_vt_write_until`.** The layer calls the raw export through
   `ghostty.x`, reads the stop struct from `ghostty.types` and `ghostty.dv`, and owns the memory for it. What was missing
   from `core.mjs`: a `writeUntil` on `Terminal`, a reader for the stop struct (`consumed`, `reached`, `end`), and a
   helper that copies bytes into wasm memory once for a whole loop. `core.mjs` was not edited.
2. **A write loop is synchronous, so its state is plain `let`s.** `open` (the carried sequence), `nextId` and the marker
   map are not Refs, because Effect state would put an Effect in the middle of a wasm call.
3. **The library never says a marker lost its row.** It only answers when asked. After every write and resize the layer
   asks every live marker. That is work proportional to the markers, on every write.
4. **A marker lives until its row is pruned or the drawing disposes it.** The terminal owns it, so a drawing that never
   calls `disposeMarker` keeps one tracked ref per watched sequence for as long as the row stays in scrollback. With no
   scrollback limit, that is for good.
5. **Every OSC costs two stops, not only the watched ones.** `until-NOTES.md` (surprise 2) names a cheaper plan that was
   not tried.
6. **The drawing sees an event a little after the write.** The marker is already right, so this is no longer a
   correctness problem. A drawing that reads straight after a write may not have seen the event yet. The check waits on
   the drawing's own count, once, before it reads. There is no handle that says "everything written so far was seen".
7. **Separate streams are separate queues.** `onWriteParsed` and the OSC stream are two `PubSub`s, so their order against
   each other is not promised. Each one is in order.
8. **Two fibers writing at once** each publish their own events in order, but the two writes' events can interleave. A
   write itself never does.
9. **`core.mjs` has no types.** `ghostty.x` and `ghostty.types` are `any`. A real wrapper needs types for the module.
10. **The loaded module is an argument to `layer`.** The pattern says a needed service is in the layer's requirements, so
    a `Ghostty` service (the loaded wasm) belongs under it. Not done.
11. **A cursor in pending wrap pins a full row.** If the sequence comes after a row filled to the last column, the marker
    is on that full row, and the text after it starts on the next. `until-NOTES.md` (4h) has the same limit. Not handled.

## Files and sizes

| File                    | Lines | Holds                                                                   |
| ----------------------- | ----: | ----------------------------------------------------------------------- |
| `service.ts`            |   113 | the contract (first try: 115)                                           |
| `service-ghostty.ts`    |   320 | the layer over `core.mjs`, with the `write_until` loop (first try: 224) |
| `service-fake.ts`       |   169 | the layer over an array of lines (first try: 144)                       |
| `service-drawings.ts`   |    97 | drawing one (`lastRows`) and drawing two (`blocks`) (first try: 113)    |
| `service-check.ts`      |   824 | the runs, the PASS, FAIL and DIFF lines (first try: 336)                |
| `service-tsconfig.json` |     5 | the typecheck's config: the repo's base, plus `allowJs`                 |

Run: `node fabrika/prototype/ghostty-tile/service-check.ts` (Node 26 strips the types).
Typecheck: `node_modules/.bin/tsc -p fabrika/prototype/ghostty-tile/service-tsconfig.json` (TypeScript 7.0.2 with
effect-tsgo 0.74.2, no output, exit 0; it reported an injected type error and exited 0 again once removed).
Format and lint: `oxfmt --ignore-path=/dev/null` and `oxlint --ignore-path=/dev/null` on the five `.ts` files, both clean.

Broken on purpose, then restored: pinning after the whole write (7 checks fail: the blocks line, both reflow lines, the cut
sequence, the 400 blocks, the gone kinds and the known sequences), and a disposed marker treated as an error (the run
dies on the first `markerLine` of a disposed marker, exit 1).

## Style copied from

- `fabrika/packages/libfabrika/src/ledger/Ledger.ts`: contract file, `Context.Service<Self, {...}>()("key")` with the
  type written out, `Schema.TaggedError` with `reason: Schema.Literals([...])`, type-only imports of `Effect` and
  `Stream`, doc comments with `@category`.
- `fabrika/packages/libfabrika/src/ledger/LedgerSql.ts`: a layer in a sibling file, `export const layer = (...) =>
  Layer.effect(Service, Effect.gen(...))`, read as `Module.layer(...)` through `import * as`.
- `fabrika/packages/libfabrika/src/transport/Wire.ts` and `fabrika/packages/vitest/src/TestDatabase.ts`: `Effect.acquireRelease`
  for a resource.
- `.kalfa/patterns/effect-services-and-layers.md`, the rules it holds.

Where it departs: no `Effect.fn` for most functions (the contract's calls are plain); state is `let`, not tea (a
prototype service, not a program); the layers are named `service-*.ts` because the folder's rule is that every file here
does.

## What this cannot tell us

- **Nothing is drawn.** Both drawings print text. Whether the contract is enough for a real tile (cells, styles, links,
  selection, a cursor, a viewport that scrolls) is not tried. `Line` drops cells and styles on purpose.
- **The fake is not a second real terminal.** It is 169 lines that share the author's idea of the contract. It shows only
  that the contract does not demand WebAssembly. A real second library could want things the contract lacks.
- **The name table is checked by reading, not by a tool.** Nobody ran xterm.js. The names come from its typings and from
  libghostty's headers, and "same meaning" is my reading of the comments.
- **Speed.** The 400-block write is the biggest run: 801 `write_until` calls. Nothing was timed. `until-NOTES.md` says
  the loop is about as fast as the old way for 5,000 notes, with the pin and the parse as the cost. The sweep of every
  marker after each write is not measured.
- **Many markers.** Point 4 above is shown by reading the code, not by a run with thousands of markers and no scrollback
  limit.
- **No live program, no input.** Keys, paste, mouse and the replies a terminal writes back are not in the contract. Those
  are callbacks too, and may fit worse: they need a stream the other way, and bring the trampoline back.
- **Only the cases in the check.** An OSC over 512 bytes is dropped whole and was not exercised. Nor were 8-bit (C1)
  terminators beyond what `until-NOTES.md` says, an OSC that never ends, or UTF-8 cut in the middle of a character at the
  end of a write (the carry holds bytes, so it should work, but no run cut one).
- **One engine.** Node 26 only, the small wasm build only. Not run in a browser.
- **Type-level guarantees were not tried.** A branded id per terminal would make "an id from another terminal" a type
  error. This try treats an unknown id as gone, which is the rule the owner chose.
