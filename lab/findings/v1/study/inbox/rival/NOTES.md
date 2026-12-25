# Notes: build inbox on the rival

Plain facts for the study. Nothing here was tidied after the fact.

## The first attempt

- It compiled the first time. `npx tsc --noEmit -p findings/v1` gave no error in my files. It prints two errors in
  `findings/v1/x/ids/Things.ts`, a file that is not mine and that I did not touch or read.
- There was no first compile error.
- There was no wrong result in a test. The three tests I wrote first passed on the first run. A fourth test (two takes
  at once, odd build names, bad payloads) also passed on its first run.
- Tries: one. So there is no separate `first attempt` commit: the first attempt is the commit.
- The hidden checks have not run on it. "Passed" here means my own four tests only.

## Counts

- Program: `inbox.ts` 189 lines, `open.ts` 57 lines. Tests: 146 lines.
- Casts (`as`): none. `grep " as "` finds five lines: two imports and three comments.
- Payload types written by hand: three, the argument types of the questions `build`, `inbox` and `mine` in
  `outputs`. The same three shapes are written a second time as schemas in `questions`, for the argument check.
  I also wrote one `Model` type by hand, for the helpers outside the handlers.
- Time: about 3 minutes from the brief to green tests, by the box's clock.

## Each time I opened the kernel

- Once: `lab/candidates/joined/test/support.ts`, the file that the test kit re-exports. I needed to know what `exit`,
  `kill` and `said` do, since the kit only passes them on. I read nothing else under `lab/candidates/joined/`.

## What I read

The spec, the port, `rival/Machine.ts`, the first 110 lines of `rival/pages.ts`, `test/kit.ts`, the first 80 lines
of `test/rival.test.ts`, and the support file above. I ran `ls` on `study/inbox`, `rival` and `test` and saw file
names only. I ran `grep` for schema spellings over `rival/*.ts`, so I saw a few lines of `Undo.ts` and `Others.ts`.
I read no `w-` folder, not `candidate2/`, no other folder under `study/`, and no ticket.

## Decisions the spec left to me

- `Settled` carries the outcome the build has already, not the one that was sent.
- The same `result` again is `ok` also when the build is `taken`. Only `closed` refuses it.
- Closing a closed build is checked before `NotYours`, so anyone gets `ok`.
- The `closed` announcement's `by` is the closer. The `by` of the `build` question stays the taker, or `null`.
- A snooze with the same `until` is `ok` only after the other checks. Someone else's taken build still gives
  `NotYours`.
- `BadTime` is checked last, as the table orders it. `until` is a plain number in the payload so that `1.5` and `-1`
  reach the handler. An `until` that is not a number at all (a string) does not reach it.
- Not in the spec, so I picked names: an input that is not declared gives `failed` `UnknownInput`. A question that is
  not known gives `UnknownQuestion`. A question with a bad argument gives `BadArgument`. A payload that does not fit
  gives `failed` with the tag of whatever error the kernel raised. I did not pin that tag in a test.
- The announcements are read from the saved file with the kit's `said`. They are not kept in the model.
- `close` on the port kills the program, the same as the first half of `reopen`.

## What I wanted and did not find

- An output's argument has no schema. `M.output` takes a schema for the result only. So `open.ts` checks arguments
  with its own table (`questions`), and each shape is written twice.
- No helper that turns a machine into something like the port: failure to `{ tag, data }`, events as a list. I wrote
  it in `open.ts`. A tagged error is an `Error`, so I strip `name`, `message`, `stack` and `cause` by hand.
- A way to say "ok, and nothing changed". It turned out to exist: give only `answer`. The step is still kept and
  counted, which is what makes the message id answer the same later.
- A failure type that is checked against the handler. `M.input` does type `Machine.fail(...)` against `error`, which
  was enough.

## Warnings for the next person

- Keep the order of the checks in each `run`. The spec says "the first that applies", and the order is the behavior.
- Builds are looked up with `Object.hasOwn`. Do not write `model.builds[name]` directly: a build named `toString` or
  `__proto__` would be found by mistake.
- If you add a question, add it in two places: `outputs` in `inbox.ts` and `questions` at the bottom of the file.
- If you add a field to a build, old saved records will not have it. Make it optional or the saved model will not
  decode. I did not test a change of the saved shape.
- If you add a failure with a field named `name`, `message`, `stack` or `cause`, `open.ts` will drop that field.
- `open.ts` uses the lab's test kit to open the program. It is the only way to open one that I was shown.

## What this cannot tell us

- Whether the hidden checks pass. I guessed at five points of the spec (listed above).
- Whether a stranger can change it. Nobody has tried.
- Anything about outside work (`outside`, `asks`) or libraries (`uses`): this application needs neither, so the
  hard parts of the API were not used.
- `pnpm lint` was not run. Only `oxfmt`, `tsc` and my tests ran.

## The end

- Branch: `claude/study-inbox-rival`.
- Commit: the one that adds this file. Its hash is in the session's last report, since a file cannot hold its own hash.
- My own tests: 4 of 4 pass (`npx vitest run findings/v1/study/inbox/rival/` from `lab/`).
- The two hardest things: (1) turning a kernel failure into the port's `{ tag, data }`, since nothing in the API
  does it and the error objects carry `Error` fields. (2) Reading the spec's order of failures and its "ok again,
  changes nothing" cases closely enough to guess what the unseen checks want, above all `Settled` and the snooze by
  a stranger.
