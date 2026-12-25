# The named failure on the joined kernel, and the caller who believes "outdated"

**The joined kernel's answer for a saved reply that today's code cannot read makes a careful caller run the work
twice. The named failure, put in by hand, stops that, and it costs one test: the one that pins the old word.**
6 tests of mine, green on the first run, and the lab's suites on both kernels. From `lab/`:
`npx vitest run findings/v1/x/named-join/`.

The `reply-ways` worker said both halves and ran neither ([its report](../reply-ways/REPORT.md)). The joined
kernel ([`../join/kernel`](../join/REPORT.md)) holds the `outdated` patch: an unreadable saved reply is answered
with `StepRefused`, reason `outdated`. The kernel's own words for `StepRefused` are "Nothing of it is kept, and
the process goes on." For a kept step that is false.

## The smallest counterexample

A program adds crates to an order and answers `{ crates }`. A caller adds 3, and the reply is lost on the way back.
A later version answers `{ crates, unit }`. The caller asks again under the same id. It follows what each failure
says of itself: after `StepRefused` nothing is kept, so it sends again under a new id. After
`ReplyUnreadable` with `replied` the step was kept, so it sends nothing more.

| Kernel                       | What the caller is told      | What it does        | Crates on the order |
| ---------------------------- | ---------------------------- | ------------------- | ------------------- |
| Either, no change of version | the first reply              | nothing more        | 3                   |
| The joined kernel            | `StepRefused`, `outdated`    | sends again, new id | **6**               |
| With the named failure       | `ReplyUnreadable`, `replied` | nothing more        | 3                   |

The same holds after a reopen: the old id gives the same answer on each kernel, and the totals stay 6 and 3. A
declared failure of the first version that the later one can still read comes back as itself on both.

## The swap

[`kernel/`](./kernel/) is the joined kernel with `outdated` replaced by the worker's `named` by hand:
17 lines in and 8 out in `Process.ts` ([`named-on-joined.diff`](./named-on-joined.diff)). The worker's patch
did not apply as a patch, since both change the same two lines.

## What the lab's suites say

The kernel's own suite and the folders `w-doors`, `w-contract`, `w-time`, `w-sender`, `w-replace` and `candidate2`,
run with `../join/join.sh` on each kernel, one after the other ([`suites.json`](./suites.json)):

| Kernel                 | Tests | Pass | Fail | Skip |
| ---------------------- | ----- | ---- | ---- | ---- |
| The joined kernel      | 250   | 234  | 14   | 2    |
| With the named failure | 250   | 233  | 15   | 2    |

One test changes its answer: `w-contract/patched.test.ts`, "an answer and a failure that no longer read are a
refusal with the reason outdated". It pins the old word. The 14 that fail on both are the ones the join worker
listed: tests that state the behavior before a patch. The kernel's own suite is 152 pass and 3 fail on both.

## Against my guess

The count is 2 times the wanted work on the control: right (6 for 3). The named failure in under 25 changed
lines: right at the edge, 25 lines of diff. The kernel's own suite stays at 152 and 3: right. Only tests that pin
the word `outdated` change: right, and it is one test, not several.

## What this cannot tell us

- The caller is one I wrote to follow the kernel's words. A caller that never sends again after `StepRefused` is
  not hurt. Nobody has counted what real callers do.
- One program, one kind of change (a new required field), one machine.
- `ReplyUnreadable` is in the kernel's `Trouble`. How it crosses a wire is not built: candidate 2's wiring and the
  rival's do not add it to an input's failures, and the door on upstream's server
  ([`../door-rpc/`](../door-rpc/REPORT.md)) names the process's failures by hand, so it would need a sixth name.
- The suites ran once on each kernel.
