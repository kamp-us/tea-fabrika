# q5-control

Prediction: a plain buffer that holds a preview's requests and drops them on reject will leave the real recorder at 0.
It needs no special mechanism, only that the preview never gets the real sender.

## What ran

Command, from `lab/`, after `npm install` (the four setup scripts were not run, the test needs none of them):

```sh
npx vitest run findings/v1/late/q5-control
```

Saw: 1 test file, 1 test, passed (vitest 5.1.2, 270 ms).

`control.test.ts` reads `study/futures/two-futures/input.json`. It builds the two starting notes, opens preview B as
a copy of the notes plus a local outbox, and runs `b1` (save "pay rent") with the outbox as the sender. The outbox
holds 1 request and the recorder of real requests holds 0. Reject drops the copy and the outbox. The recorder still
holds 0 and the original still has its two notes. A last save with the real sender puts 1 in the recorder, so the
recorder does count.

The prediction held. The plain way is to pass the sender in as an argument and give the preview a local one.

## What this cannot show

It uses its own small `save`, not the lab's Notes program, so it cannot show that the lab's code keeps a preview
from the real sender, nor what happens after a restart, on adopt, or when code reaches the sender some other way.
