# q10-control

Prediction: a plain loop over the 40 moves that counts a switch when the next point differs from the current one gives 39,
because the last move lands on the point it is already on. No special mechanism is needed to get that count.

## What ran

Command, from `lab/`, after `npm install` only (the four setup scripts were not needed, the test opens no app):

```sh
npx vitest run findings/v1/late/q10-control
```

Saw: 1 test file passed, 1 test passed, 182 ms.

The test is `control.test.ts`. It imports only the script and counts with two plain loops. The script has 40 moves.
The change tests try 41 points, 0 to 40. The client switches when it is about to play move `n`, and moves run 0 to 39.
So 40 points switch (0 to 39) and point 40 does not.

My prediction was wrong on the number. I said 39. The count is 40 real switches out of 41 points. The part about the
last point was right: it does not switch.

So each `change.test.ts` loop, `n <= script.length`, plays 41 runs, and the last one is the old program from start to
end with no change.

This cannot show that `playAcross` itself opens the new program 40 times: the loops copy its condition by reading
`run.ts`, they do not call it or record its opens.
