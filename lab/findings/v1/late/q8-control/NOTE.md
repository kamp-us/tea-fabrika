# q8 control: Undo never says it took back work that already ran outside

## Prediction

A plain list of steps, each marked `local` or `outside`, and an undo that reports only the local ones as taken back, gets the behavior with no special mechanism.
I expect the test to pass: the undo result names the outside step as "not taken back" and the made-up recorder still holds its one send.
