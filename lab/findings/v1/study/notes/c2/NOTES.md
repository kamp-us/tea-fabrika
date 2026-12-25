# Notes for the study: notes with a brief, on candidate 2

Time: about 10 minutes of clock in all, so the work is small and some things are not checked. See the end.

## The first attempt, as it was

- It is the commit named `first attempt`.
- It compiled the first time. `npx tsc --noEmit -p findings/v1` gave no error, so there is no first compile error.
- The first wrong result in a test: after `reopen`, sending `changed` again under the same message id gave
  `{"_id":"Exit","_tag":"Failure","cause":{"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}}` where the first
  reply was expected.
- Cause: my host puts the notebook's notes into Brief's payload. A third note had been saved since, so the resend had
  the same id with other content. The kernel calls that a defect.
- Tries: 2. The second passed.

## Counts

- Program: 212 lines (`notebook.ts` 45, `brief.ts` 76, `open.ts` 91 after the fix). One test file, 40 lines.
- Casts: 3 in `open.ts` (`p.p.view as any`, `as Promise<unknown>`, `payload as object`), 1 in the test. None in the two
  programs.
- Payload types written by hand: none. Every payload type comes from a schema.

## Each time I opened the kernel

- Once, after the first wrong result: `lab/candidates/joined/kalfa/Process.ts` (the comment on `send`) and `Store.ts`
  (`accept`), to learn what the same id with another payload does. Answer: it is a defect.
- I also read `lab/candidates/joined/test/support.ts`, which the test kit imports, for `exit`, `kill`, `stop`, `said`.

## Decisions

- Brief is its own program on its own folder (`<dir>/brief`), the notebook on `<dir>/notebook`. Brief imports no
  notebook code.
- Brief hears the notebook through the host. Before `connect` and before each `changed`, `open.ts` asks the
  notebook's public `notes` question and hands the answer to Brief in a `notes` field of the payload. So a note saved
  after `connect` is known before the next `changed` is answered.
- The handed notes are kept in `<dir>/handed/<message id>.json` before the first send, so a resend carries the same
  content. This is a third small saved record, owned by the host.
- Announcements live in two records. `matched` carries a hidden `heard` count (how many notes Brief knew then). The
  host merges: a `matched` comes after the `saved` of every note it had heard. The port never shows `heard`.
- `search` and Brief's match are plain substring tests, case kept.
- An unknown input or question gives `failed` with `UnknownInput` or `UnknownQuestion`.
- A failure's tag is found by a text match on the exit for `Empty` or `NotConnected`. A new failure must be added to
  that pattern in `open.ts`.

## What I wanted and did not find

- A way for one program to ask another program a question, or to listen to its events, from inside a step. I did not
  look long, so it may exist. I wired it in the host.
- One ordered stream of announcements over two programs.
- A helper that turns an exit into a failure tag.
- A read with a payload in the test kit itself. I copied the `query` helper.

## Warnings for the next person

- The same message id with other content kills the process. Anything the host adds to a payload must be the same on a
  resend.
- The test kit imports vitest (`afterEach`), so `open.ts` only runs under vitest.
- Ids are `count + 1`. If notes can ever be deleted, use a counter.

## Not done, not checked

- A crash between writing the handed file and the send was not tested.
- Whether the process still works after a defect was not tested.
- Only one test, one path. Search leaving no trace was not tested by me; it is a `reads` entry, which the API says
  leaves nothing on record.
- I read no forbidden folder. `ls lab/findings/v1/study/` showed me the names `futures` and `reservations` only.
