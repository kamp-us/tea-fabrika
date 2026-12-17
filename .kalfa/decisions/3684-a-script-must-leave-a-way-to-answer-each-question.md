# A script must leave a way to answer each question

A caller can hide the only input that answers a question in a script it calls. We chose the
[check before start](../guidelines/programs/fabsh.md#endings-questions-and-notices) because a warning
would let a flow pay for two repairs before anyone discovers they cannot answer a third request for changes.

## Considered options

Checking each file by itself misses a caller that exposes the wrong input. Letting a person reach inside the
caller would break the [rule that a script alone sends to its steps](3580-a-name-started-in-a-room-is-open-and-what-a-script-started-is-closed.md).
Following the inputs through the called scripts costs an extra check. It still cannot predict
[who may answer](3630-no-rule-in-fabsh-names-a-kind-of-member-the-four-things-closed-to-agents-become-permissions-that-start-off.md)
when the question opens.

In the [three scripts](https://github.com/kamp-us/tea-fabrika/blob/09fa2cdf69388c12541988bea32ac488bbd1b167/kalfa/program/prototype/flow-run/tracker/choices/paths.md),
`repair` reaches the builder through two inputs called `fix`. The journal also takes `notes`. Directing
`repair` to the journal passed the old checker and left the builder waiting. The
[experiment](https://github.com/kamp-us/tea-fabrika/blob/09fa2cdf69388c12541988bea32ac488bbd1b167/kalfa/program/prototype/flow-run/tracker/choices/check-paths.txt)
caught it by following the inputs. It supplied the intended answers for these examples. How a direct
question declares its possible answers is still open.
