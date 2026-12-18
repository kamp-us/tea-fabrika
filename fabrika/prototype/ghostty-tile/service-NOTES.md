# Can the wrapper be an Effect service another drawing could replace?

Throwaway prototype for [ticket 3633](https://github.com/kamp-us/tea-fabrika/issues/3633). Not product code.

## The answer

**Yes, with two edits to the shape `core.mjs` has.** A `TerminalCore` service that says nothing about WebAssembly was
filled by two layers (Ghostty, and a 144-line array-of-lines fake), and two drawings written once ran over both with no
change. The two edits: the layer must own the callback's timing (it cannot run an Effect), and a marker made from a
heard sequence needs a rule for the time between hearing and pinning (this try uses a counter, `epoch`; the real
wrapper should pin during the write).

Evidence, from `node fabrika/prototype/ghostty-tile/service-check.ts` (14 PASS, 3 DIFF, 0 FAIL, 0.2 s, three runs the
same):

- Drawing one (last rows) and drawing two (blocks) print identical text over both layers at 80 columns, before and after
  80 to 40 to 80.
- The stream delivered `7770;block=1`, `=2`, `=3` in order on both. A `changed` event followed each resize.
- Ghostty after 80 to 40: the two short rows' markers name the same text, and the 68-character row's marker names its
  first 40 characters. After 40 to 80 all three are back to what they were.
- Freed, counted at the wasm boundary (the exports are wrapped with counters): 1 terminal made and freed, 3 markers made
  and freed, in both close orders (markers' scope closes first, or the layer's does). No marker is freed twice.
- After close, `write` and `row` fail with `closed`, and a marker read fails with `marker_released`. With the `closed`
  guard removed, the same check crashes with an uncaught exception (the call runs on freed memory). With the epoch
  check removed, the stale-place check fails.
- A marker whose row Ghostty pruned gives one `markerLost` event, and reads as none.

## The contract

`service.ts`, 115 lines. One service, `TerminalCore`, key `@kampus/prototype-ghostty-tile/service.TerminalCore`.

```ts
write(bytes)  resize(cols, rows)  size  historyLength  totalRows
row(space: "screen" | "history", y) -> Option<Row>      // Row = { text, wraps, continues }, plain data
events: Effect<Stream<TerminalEvent>, never, Scope>     // subscribes; sees events from that moment
mark(at: Place) -> Effect<Marker, TerminalError, Scope> // released when the caller's scope closes
Marker = { id, where: Effect<Option<Place>>, row: Effect<Option<Row>> }   // none = row pruned
TerminalEvent = heard { content, terminator, truncated, at } | changed { cause } | markerLost { marker }
TerminalError reason = closed | marker_released | stale_place | binding
```

Invalid states:

- **A marker cannot be read against another terminal**, because no call takes a marker and a terminal. A marker is read
  through itself and closes over its own terminal. This is by shape, not by a check.
- **A freed marker cannot be read** only at run time: the read fails with `marker_released`, in the error channel, so a
  drawing must handle it. The type system cannot say "this value is dead once that scope closes", so this is not
  unrepresentable. Said plainly: the contract makes it hard, not impossible.
- **A place from before a resize cannot be marked.** `Place` carries `epoch` (a resize counter). `mark` refuses an older
  one with `stale_place`. Without it, a place would silently name a row that had moved.

## What fit an Effect service easily

- **Memory.** `Effect.acquireRelease` for the terminal, for the 8 bytes the layer allocates, for each marker. Closing the
  layer's scope frees them in reverse order. Both close orders pass.
- **Rows as plain data.** `Row` is `{ text, wraps, continues }`. No cell, no style, no handle leaves the layer.
- **BigInt handles.** `core.mjs` reads a row and a cell as `u64` BigInts, but only inside one call and never stores one.
  Nothing BigInt crosses the service, so `Schema.Int` and plain objects work. The one handle the layer holds is a marker's
  pointer, a number, inside the marker's closure.
- **Sync calls.** Every call is a synchronous wasm call. `Effect.try` inside `Effect.suspend` turns a throw into
  `binding` and a closed terminal into `closed`. No async anywhere, so fibers never interleave inside a call, and the
  shared scratch memory in `core.mjs` is safe.
- **Events.** A `PubSub` plus `PubSub.subscribe` and `Stream.fromSubscription`. Ordered, and a late subscriber misses
  earlier events, which the contract says.
- **A second layer.** The fake is 144 lines and needed nothing from the contract that Ghostty did not also need.

## Where the binding fought the service shape

1. **The callback runs inside `write`, and is a plain function.** It cannot run an Effect, and phase 1 says never write
   to the terminal from it. The layer's callback copies the sequence into an array and touches nothing else, and `write`
   publishes the array after the library call returns. Reading from it is fine: the cursor and the history length read
   correctly inside the callback (probed, not only assumed).
2. **`core.mjs` has no cursor getter.** A heard sequence needs the cursor's cell, or the consumer cannot pin the block's
   row. The layer allocated its own 8 bytes and called `ghostty_terminal_get` with `CURSOR_X` and `CURSOR_Y` through
   `ghostty.x`, and read `term.ptr`. Both are internals of `core.mjs`.
3. **Hearing and pinning are apart in time.** The consumer of the stream runs after the write returns, and a write may
   hold many lines. The place the callback saw (cursor, in screen space) stays right through scrolling, because screen
   space does not move, but not through a resize. So `Heard.at` carries `epoch` and `mark` refuses a stale one. This makes
   the race honest, not gone: a consumer slower than a resize gets `stale_place`. The check waits for the drawing to
   catch up (`caughtUp`) before it resizes, and that waiting is a symptom.
4. **No marker-lost signal from the library.** `has_value` is a question, not an event. After each write and resize the
   layer asks every live marker. That is work proportional to the markers on every write.
5. **The terminal frees its own markers.** `Terminal.free()` frees every marker still open, so a marker's release after
   the layer closed would free it twice. The marker's release checks the layer's `closed` flag. Both orders are counted.
6. **The `history` space does not stop at the end of history** (phase 1, surprise 3). The layer bounds it with
   `historyLength` so `row("history", y)` past the end is none, as the contract says.
7. **The callback is never released.** `core.mjs` grows the function table by one for each `onUnknownSequence` call and
   never takes the entry out. Closing the layer frees the terminal, but the table keeps the closure (and so the layer's
   arrays and the PubSub) for the life of the module. One entry per terminal. Not measured further.
8. **`core.mjs` has no types.** The check needed `allowJs` and the layer takes its binding as
   `Awaited<ReturnType<typeof loadGhostty>>`. `g.x` is `any`. A real wrapper needs types for the module.
9. **Plain `let` state in the layer** (`closed`, `epoch`, the marker map), not `Ref`, because the callback reads it from
   inside a synchronous wasm call. Effect state would force an Effect there.

## What the real wrapper should do differently

- **Pin during the write.** In the callback's list, after `vt_write` returns and before anything else runs, make the
  marker for each heard sequence and hand it in the `heard` event. That removes `epoch`, `stale_place` and `caughtUp`.
  The marker needs an owner: either the event's consumer's scope, or an explicit release.
- **Make the loaded module a service.** `layer(ghostty, options)` takes the module as an argument. The pattern says a
  needed service is in the layer's requirements, so a `Ghostty` service (the loaded wasm) belongs under it.
- **Read through the render state, not grid refs** (phase 1, surprise 8: about 0.15 ms a row). Drawing one reads rows one
  at a time.
- **Type the binding, own the scratch memory, and free the table entry.**
- **Decide the marker-lost cost** before many markers: a poll per write may need to become a batch or a library signal.

## Style copied from

- `fabrika/packages/libfabrika/src/ledger/Ledger.ts`: contract file, `Context.Service<Self, {...}>()("key")` with the
  type written out, `Schema.TaggedError` with `reason: Schema.Literals([...])` and `cause: Schema.optional(Schema.Defect())`,
  type-only imports of `Effect` and `Stream`, doc comments with `@category`.
- `fabrika/packages/libfabrika/src/ledger/LedgerSql.ts`: a layer in a sibling file, `export const layer = (...) =>
  Layer.effect(Service, Effect.gen(...))`, read as `Module.layer(...)` through `import * as`.
- `fabrika/packages/libfabrika/src/transport/Wire.ts` (`Answer`, `Admission`): `Schema.TaggedUnion({ ... })`, matched with
  `.match` and `.matchOrElse`; and `fabrika/packages/vitest/src/TestDatabase.ts`: `Effect.acquireRelease` for a resource.
- `.kalfa/patterns/effect-services-and-layers.md`, the rules it holds.

Where it departs: no `Effect.fn` for every function (the contract's calls are plain); state is `let`, not tea (a
prototype service, not a program); the layers are named `service-*.ts` because the folder's rule is that every file here
does.

## Files and sizes

| File                    | Lines | Holds                                                   |
| ----------------------- | ----: | ------------------------------------------------------- |
| `service.ts`            |   115 | the contract                                            |
| `service-ghostty.ts`    |   224 | the layer over `core.mjs`                               |
| `service-fake.ts`       |   144 | the layer over an array of lines                        |
| `service-drawings.ts`   |   113 | drawing one (`lastRows`) and drawing two (`blocks`)     |
| `service-check.ts`      |   336 | the run, the PASS, FAIL and DIFF lines                  |
| `service-tsconfig.json` |     5 | the typecheck's config: the repo's base, plus `allowJs` |

Run: `node fabrika/prototype/ghostty-tile/service-check.ts` (Node 26 strips the types).
Typecheck: `node_modules/.bin/tsc -p fabrika/prototype/ghostty-tile/service-tsconfig.json` (TypeScript 7.0.2 with
effect-tsgo 0.74.2, no output, exit 0; it was confirmed to report an injected error).

## What this cannot tell us

- **Nothing is drawn.** Both drawings print text. Whether the contract is enough for a real tile (cells, styles, links,
  selection, a cursor, a viewport that scrolls) is not tried. `Row` drops cells and styles on purpose.
- **The fake is not a second real terminal.** It is 144 lines that share the author's idea of the contract. A second real
  implementation (say, a different library) could want things the contract lacks. It shows only that the contract does
  not demand WebAssembly.
- **The race in point 3 is shown and refused, not measured.** Under real load, with output faster than the consumer, nobody
  here knows how often `stale_place` would fire.
- **No live program, no input.** Keys, paste, mouse and the replies a terminal writes back (the write-to-pty callback) are
  not in the contract. Those are callbacks too, and may fit worse than this one: they need a stream the other way.
- **Memory is counted by calls, not bytes.** The frees are counted at the wasm boundary. The module's memory, the table
  entry's growth (point 7) and a long session are not measured.
- **Performance.** Three hundred lines and a few rows. Nothing about a burst of output, and a poll per marker per write.
- **One engine.** Node 26 only. The browser run of `core.mjs` was phase 1's; this was not run in Chromium.
- **Type-level guarantees were not tried further.** A branded marker per terminal, or a scoped `use` that cannot leak the
  marker, might make "freed marker" unrepresentable. This try used the run-time refusal.
