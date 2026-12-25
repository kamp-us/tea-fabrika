# w-talk: the log

How one program uses another, on candidate 2. Each hypothesis below was written before its test ran.

## Hypotheses (written first)

1. **Asking.** A step cannot wait, so an ask is a `Command`. If the inner message id is the command's own request id
   (kept with Brief's step), a kill of Brief between ask and answer gives one note. If the wiring makes a fresh id per
   run, the same kill gives two notes. A read asked this way has its answer kept in Brief's record, because a command's
   result is kept. A library built from the contract can give `notebook.save({ text })` as one typed line.
2. **Listening.** The kernel's `Connection` decides: `since: "now"` (the default) gives none of the ten, `since: "first"`
   gives all ten. The API of candidate 2 has no word for it: it is the host's call. Each event comes once across a kill
   of Brief. The place read so far is kept by the connection, under the receiver's id, not by Brief.
3. **Any notebook.** The `saved` event carries `{ id }` and no word of who said it. Two notebooks into one input give
   Brief `1` and `1` and no way to tell them apart.
4. **Cycles.** Nothing stops a loop. Notes announces, Brief saves, Notes announces. The author must stop it.
5. **Undo.** Brief's step that asked is `Blocked, asked`. The honest take back is a second ask: the notebook's own
   `archive`, with an id made from the first ask's id, so it runs once.
6. **Watch.** Not expected to fit in the time. Said so in the report if it did not run.

## Decisions

- `pages.ts` holds Notes' contract and code in one file. Brief imports the name `Notes` from it and uses only the
  declaration (`Notes.declaration`). A contract file of its own is a finding, not something this folder may change.
- The wire between two processes is a host service (`Wire`), as in the kernel's `examples/Desk.ts`.

## Results

See `REPORT.md`.

## Round 2

Round 1: 9 of 10 passed. The one that failed is a finding. After Brief was killed and reopened, nothing came: the
connection holds the old process object, not the id `brief`, and warns `Unavailable` once a second for ever. The host
must connect again under the same name. Hypotheses for round 2, written before the run:

- 2c. With the connection made again under the same name, Brief hears 1, 2, 3, each once.
- 2d. The same after a kill of Notes: the host connects again from the new Notes, and each event comes once.
- 2e. An event that Brief's handler dies on is refused on Brief's record, and the next event still comes. The refused
  one is lost to Brief's state: nothing brings it again.
- 6. Watch's scan answers after the notebook was replaced: the note lands in the new notebook, once, because the ask
     is made in the answer's step and the wire looks up the notebook when it runs. A kill of Watch while the scan runs:
     the scan runs twice, the note is saved once.

## Round 3

Hypothesis, before the run: the host's wire can be upstream's `RpcClient` from `../w-rpc/client.ts`, with Brief's
request id in the `kalfa-message-id` header. Then the kill test of experiment 1 gives one note, as with the plain wire.

## Round 4

The author's guard ("do not answer my own notes") held 4 times of 4 with a fast wire. Hypothesis, before the run: with
a wire whose answer is 100 ms late, the event of Brief's own note comes before the answer to its save, the guard does
not know the id yet, and the loop is back.

## Results

Round 1: 9 of 10. Round 2: 13 of 13. Round 3: 14 of 14. Round 4: 15 of 15, and every hypothesis of rounds 2 to 4
held. Hypothesis 2 of round 1 was wrong in one part: "each event once across a kill of Brief" needs the host to
connect again. Not run: Undo on Brief itself, the order of two listeners, typed failures. See `REPORT.md`.
