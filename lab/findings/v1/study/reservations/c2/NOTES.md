# Notes: reservations on candidate 2

## First attempt, as it was

- Committed as `first attempt` before any fix.
- It did not compile the first time. First compile error, in `open.ts`, not in the program:
  `open.ts(31,7): error TS2322: Type 'Promise<{ tag: string | undefined; data: any; }[]>' is not assignable to type 'Promise<readonly { readonly tag: string; readonly data: unknown; }[]>'.`
  The cause was `const [tag] = Object.keys(event)`, which may be undefined. Fixed with `Object.entries`.
- `program.ts` had no compile error on the first try.
- No wrong result in a test. My one test passed on the first run, compile error and all (vitest does not type check).
- Tries: 2 (the first attempt, then the one-line type fix and a second test).

## Counts

- Program: `program.ts` 91 lines. Port adapter: `open.ts` about 40 lines.
- Casts (`as`): 0 in the program. 3 in `open.ts`: the thrown error to an object with `_tag`, `copy.p.view as any`
  for a read with a payload (copied from the `query` helper), and the result of `run` to `Promise<unknown>`.
- Payload types written by hand: 0. Handler payloads are inferred from the Rpc schemas. `type Hold` is taken from
  its schema.

## The kernel

- I did not open `lab/candidates/joined/kalfa/`. I opened `lab/candidates/joined/test/support.ts`, which the kit
  re-exports, to learn what `one` returns (`kill`, `stop`, `tell`, `exit`) and the shape `said` gives.
- I listed the folder `lab/findings/v1/` once with `ls`, so I saw the names of the `w-` folders and `rival`. I read
  no file in them.

## Decisions

- One state, `holds`, an array of `{ room, hour, who }`. Simple to read, and rooms are few.
- `hour` is `Schema.Number` in the payload, so a hour like `9.5` or `7` reaches the handler and gets `Closed`.
  With `Schema.Int` it would die in decoding and not be a declared failure.
- `Closed` is checked before `Taken`.
- `NotHeld` carries `data: {}`.
- `cancel` does not check the hour range: an hour outside it is never held, so it gives `NotHeld`.
- `read` with an hour outside the range for `holder` gives `null`.
- A failure that is not one of the four declared ones (a bad payload, an unknown input or read) comes back as
  `failed` with tag `Refused` and the error as text.
- Events are read from the ledger file with the kit's `said`, so they survive `reopen` with no code of mine.

## What I wanted and did not find

- A said way to turn a thrown failure into its tag and fields. `open.ts` searches the thrown value for an object
  whose `_tag` is one of the four names. I did not check what the wrapper around it looks like.
- A typed way to call a read with a payload from outside. The only example is `(p.view as any)("read:name", payload)`.
- A said way to list events through the program. I used the file reader from the test kit.

## Warnings for the next person

- A new failure needs three places: its class, the input's `error` union in `program.ts`, and the name list in
  `failure` in `open.ts`. Miss the last and the port shows `Refused`.
- `toLayer` wants `outputs: {}` and `reads` even when one is empty.
- The two-claimers test sends both claims at once on one process. It passed, so steps run one at a time, but I did
  not test two processes on one folder.
- A third test was added after the push of the second commit: a repeated id for a failed reply after reopen, an
  unknown input and a bad read payload (both give `failed`). It passed on the first run.
- Not tested: a kill in the middle of a step, the same id with a different payload.
- Time: the whole task had about ten minutes on the clock, so the tests are thin.
