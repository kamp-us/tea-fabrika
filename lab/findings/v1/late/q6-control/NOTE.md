# q6-control

Prediction: a plain `from` field copied into the envelope by hand keeps the sender through one forward, with no
special mechanism. It will pass, but nothing stops the forwarder from leaving the field out or writing its own name.

## What ran

Command, from `lab/` after `npm install`: `npx vitest run findings/v1/late/q6-control`

Saw: 1 file passed, 2 tests passed, 118 ms. The four `setup.mjs` steps were not run, since
[`control.test.ts`](./control.test.ts) imports only vitest.

- Test 1: "ada" says "hello" to a relay, the relay copies `by` into what it sends the room, and the room stores
  `{ id: 1, by: "ada", text: "hello" }`. The sender is known after one forward with a plain field and nothing else.
- Test 2: a relay that writes `by: "relay"` is believed the same way. The room cannot tell an honest copy from a
  false one.

So the plain way gets the behavior only when every forwarder chooses to copy the field. The same input was not run
through `w-sender/Room.ts`, where no payload names the speaker; that is the example worker's part.

What this cannot show: whether the lab's `Sender` in the step keeps the first sender through a forward, or what the
room sees when the forwarder is another program on a real host, since both programs here are plain objects in one
test.
