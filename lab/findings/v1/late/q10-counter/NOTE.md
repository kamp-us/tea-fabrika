# q10-counter, by the director

The worker for this probe never started: the platform refused its start for a limit, and one later ask did not
start it either. So the director ran it.

Prediction, written first: of the 41 rounds, the last does not switch, and the first switches on an empty folder.
So 39 rounds switch a record that holds something.

Command, from `lab/`: `npx vitest run findings/v1/late/q10-counter/`

Saw: 1 test, passed. Rounds that open the changed version: 40 (points 0 to 39). Of these, the round at point 0 opens
it before any move was played, on a folder with no saved step. Point 40 never opens it. So the count that tests the
change on a record with something in it is 39, on both APIs.

What this cannot show: whether a switch on an empty folder can ever differ from a fresh start. Here it did not.
