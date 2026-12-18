# `ghostty_terminal_vt_write_until`, one small experiment

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3633. Check file: `until-check.mjs`. Run it from the worktree root:

```sh
node fabrika/prototype/ghostty-tile/until-check.mjs                                  # small, then our trimmed
node fabrika/prototype/ghostty-tile/until-check.mjs ghostty-vt-1.1.0-small.wasm      # one file, by name
```

13 checks, 13 pass, on both `ghostty-vt-1.1.0-small.wasm` and `ghostty-vt-1.1.0-ours-trimmed.wasm`. No file but this
one and `until-check.mjs` was touched. `core.mjs` is used as it is: the check calls the export through `g.x`.

## The answers

1. **Hear the note and pin its row in one step, no gap in time? Yes.** The call stops right after the note's last
   byte. The wrapper makes the tracked ref there, then writes the rest. Check 2: 40 lines, note, text, 60 more lines,
   screen already scrolled. The marker reads `FIRST row of block`, column 0, not a continuation row. A pin made after
   the whole write instead reads an empty row. Check 5: 300 blocks, 300 pins, 80 to 40 to 100 to 80, 300 of 300 held
   at every width.
2. **Drop the unknown-sequence callback and its trampoline for this job? Yes.** Check 3: with the byte limit left at
   0 and a callback installed anyway, the callback ran 0 times. The wrapper sliced the note out of the bytes between
   the start stop and the end stop and got the same text the old callback gets (byte for byte, both terminators). The
   core still swallowed the note: nothing of it on screen, and the screen equals the old way's screen.

"Partly" applies to one thing only: the trampoline goes away only while no other callback is wanted. `core.mjs` has
no other callback wired yet. Bell, title and the reply-to-the-program callback (`WRITE_PTY`, for device queries) are
all C function pointers too. The first of them brings the trampoline back.

## The wrapper's write loop

```
write(bytes):                                   # copy bytes into wasm memory once, not per piece
  off = 0; from = 0                             # from: where this chunk's part of an open note starts
  while off < len:
    stop = write_until(mem + off, len - off, OSC_START | OSC_END)
    if stop is NO_VALUE:                        # all consumed, no boundary: -4 here, not an error
      if open: carry += bytes[from .. len]      # a note cut by the end of the chunk
      break
    at = off + stop.consumed
    if OSC_END reached and open:
      note = carry + bytes[from .. at - 1]      # the ending byte is at at-1, not content
      open = false; carry = empty
      if stop.end in (ST_ESC, ST_C1, BEL) and note starts with "7770;" and main screen:
        emit(parse(note), track(cursor row))    # nothing is writing: touch the terminal freely
    if OSC_START reached: open = true; carry = empty; from = at
    off = at
```

Keep `open` and `carry` between chunks. That is all the state. The library keeps the parser state itself.

## What it removes

- **The split in `view.mjs`** (`indexOf`, `oscEnd`, `partialTail`, `S.held`, `writeAndListen`). The JS no longer scans
  for the note. It also no longer holds bytes back: today a note cut at a chunk end keeps its half in `S.held`, and the
  text from `ESC ]` on is not drawn until the next chunk. With the stops, every byte is written at once. Only the
  note's own bytes are copied aside.
- **The heard-queue and the pin-after-write step.** The pin is made inside the loop.
- **`stale_place`, `epoch` and the resize counter in `service-ghostty.ts`.** The service can make the marker inside
  `write` and put it in the `heard` event. The service notes already ask for this ("Pin during the write"). There is no
  place to go stale.
- **The unknown-sequence callback and its trampoline,** for this job (see the answer above).

## What it does not remove

- **A first row that is not where the cursor is.** If the note comes when the cursor sits in pending wrap (a row filled
  to the last column, nothing after it yet), the cursor still reports that full row, and the text after the note
  starts on the next one. Check 4h: the pin reads the full row, `NEXT` is on the row below. The old callback way reads
  the same cursor, so this is no new bug. The terminal reports `CURSOR_PENDING_WRAP`, so a wrapper can see it. It
  cannot pin a row that does not exist yet.
- **The alternate screen.** The stop does not skip it. The wrapper reads `activeScreen` at the stop and skips the pin
  there, as `view.mjs` does now.
- **Marker lifetime.** Who releases the marker, the poll for `has_value` after each write, and pruning (a marker on a
  pruned row lets go) are all as before.
- **Reading the note's text.** The wrapper parses `block=N;from=WHO;loud=LEVEL` itself, and caps what it copies
  (the check caps at 512 bytes).
- **Telling notes from other strings by number.** See surprise 2.
- **Cost.** See the timings. It is not faster.

## The awkward cases

- **(a) A note cut across chunks.** Tried every cut point of one note (55 splits with ST, 54 with BEL) and a feed of
  one byte per chunk. All correct: one note heard, the pin on the right row, the screen equal to a single plain write.
  - Cut inside the number (`ESC ] 77`): the first half returns the START stop (at the `]`), then `NO_VALUE` for the
    `77`. The wrapper sets `open` and carries `77`. The second half returns the END stop with the rest.
  - Cut inside the payload: the same, carrying `7770;block=7`.
  - Cut between ESC and the backslash: the first half returns the END stop (`ST_ESC`) and the wrapper emits and pins
    right there. The second half starts with the backslash, which is no boundary: `NO_VALUE`, nothing to do.
  - Cut between ESC and `]`: the first half is `NO_VALUE` (a bare ESC). The second half returns the START stop at its
    first byte (consumed 1).
- **(b) BEL.** END stop, `end` is `BEL`, byte `0x07`, and the BEL is consumed. No dangling byte.
- **(c) Two notes back to back.** START, END, START, END, four stops. Both pins land on the same row, which is right:
  the cursor did not move.
- **(d) Known sequences.** Yes, the boundaries report them too: OSC 2 (title) and OSC 8 (link, open and close) each
  gave a START and an END stop. Order seen: `2,8,8,7770`. The wrapper tells them apart by the number at the start of
  the content. The core still acted on them: 4 link cells, title read back. Unlike the old callback, which is never
  told about numbers the core knows.
- **(e) 5,000 short lines, a note before each (320 KB, 10,000 stops).** Median of 5 runs after one warm-up, Node
  26, `small`:
  - plain `vt_write`, notes ignored: 1.50 ms (min 0.50)
  - until loop, start and end, no parse, no pin: 1.95 ms
  - until loop, end only, pin, no parse: 5.26 ms
  - until loop, start and end, parse, no pin: 7.61 ms
  - **until loop, start and end, parse, pin: 11.20 ms**
  - **the tile's way today (JS split, callback, pin): 11.93 ms**

  `ours-trimmed` gives 0.95, 2.78, 5.50, 7.18, 11.35 and 12.67 ms. The runs move about 10% between runs. So the
  new loop is about as fast as today's, a few percent faster. The stops cost little (1.95 against 1.50 ms). The cost is
  the pin (about 3.6 ms for 5,000, with the cursor reads) and the parse (about 5.6 ms for 5,000, mostly decoding text
  and joining pieces). Neither is changed by this call.

- **(f) A resize between the stop and the rest.** Allowed. No error, no lost bytes. Tried at the START stop (note
  open), at the END stop for a BEL note (stream at ground) and at the END stop for an ST note (parser holding an ESC),
  each going 80 to 40, 80 to 120 and 80 to 7, after 30 lines of 120 characters that reflow. All nine: the pin reads the
  first row of the text, column 0. The control, the service's way (note the cursor in the callback, resize, pin at the
  noted place), reads `before 015 xxxx...` instead of `TARGET first row`. That is the `stale_place` problem, shown.
- **(g) A note that ends badly.** CAN or SUB in the note: END stop with `end` CANCELLED, and the old callback never
  hears it either. The wrapper drops it. `ESC [` inside the note: END stop with `end` ST_ESC, and the old callback
  hears it as a normal note (content cut at the ESC). The wrapper hears it the same. So both ways agree.

## Surprises

1. **Pruning staleness inside a single write, which nobody had named.** Check 4j: 400 blocks of 9 rows in one write,
   scrollback limit 100 lines. The service's way (note the screen-space place in the callback, pin after the write
   returns) had 38 right, 198 on the wrong row and 164 on no row at all, of 400. Screen space shifts when the top of
   history is pruned, and the shift happens during the same write. The service notes say screen space "does not move"
   through scrolling. It holds without a scrollback limit and does not hold with one. A pin at the stop was right 41
   times and wrong 0 times (the other 359 had already lost their rows to pruning and said so with `has_value` false).
   The tile's way avoids this today only because it splits and pins after every note.
2. **The boundaries fire for every OSC, not just unknown ones.** Each OSC costs two stops and a short copy. A program
   that prints many links (OSC 8) pays for each. A cheaper plan, not tried: ask for START only, peek at the first bytes
   after it, and ask for END only while inside a note.
3. **The START stop is after the `]`, the END stop is after the ESC, not after the backslash.** `consumed` includes
   the stop byte. The content is `[start stop, end stop - 1)`. With `ST_ESC` the backslash is the first byte of the
   next call. A pin made at that END stop is made while the parser still holds the ESC. That is fine (the cursor is
   not affected), and a resize there is fine (4f).
4. **`NO_VALUE` is `-4` and means all input was consumed.** It is the normal result of a chunk with no more boundaries,
   not an error. A loop that treats any non-zero as failure would break on every chunk.
5. **Both of these use the same bytes the old callback gets.** Check 3 compares them. No difference was found for
   the cases tried.
6. **`GROUND` is not needed.** The loop never asks for it. Not tried beyond reading the guide.
7. **The same code runs on the trimmed build.** The export and its behavior are the same in `ours-trimmed`. 13 of 13.
   The call lives in the core, not in a feature that the trim removes.

## What this cannot tell us

- Only Node 26 and `vt-1.1.0`. No browser, no Electron, no Safari or Firefox. The call is plain wasm, so a browser
  should match, but nobody ran it.
- The timings come from one laptop, five runs a case, with one note shape and a 24 row screen. They show the order of
  size, not a benchmark. The 5,000 pins cost was not run on a screen with a long history past the scrollback limit.
- Writes were whole strings. No live program, no pty, no write burst bigger than 320 KB.
- 8-bit introducers (C1 bytes) were not exercised beyond the guide. A UTF-8 encoded U+009C inside a note did not end
  it (the rest of the line was swallowed), so a program that sends C1 terminators is not covered here.
- No other callback was tried with the trampoline, so "the trampoline goes away" is only true while none is wanted.
- The service layer, `view.mjs` and `core.mjs` were not changed. The loop here lives in the check file. How it fits
  Effect (the marker's owner, when the `heard` event fires) is not tried.
- The 512 byte copy cap was never hit. A foreign OSC string longer than that (a big OSC 52 clipboard write) was not
  tried.
- The cases with a very large note (over 4 KB) and a note that never ends were not tried.
