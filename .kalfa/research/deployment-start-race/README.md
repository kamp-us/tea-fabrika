---
summary: Can an upgrade miss a start or restart, and can reading the active version after a lost reply strand a run?
---

# Can a worker miss an upgrade?

Yes. In this [OTP 29.2 experiment](./otp-start-race.escript), the upgrade returned
`{ok,[]}`. A new worker and a replacement both ran B's callback on A's state.
Neither received a call to `code_change/3`. See [the deployment ticket](https://github.com/kamp-us/tea-fabrika/issues/3757)
for the decisions.

## Reproduce the OTP upgrade

With Erlang/OTP 29.2, its compiler and SASL, run both commands from this directory.
Each starts a fresh VM. The script builds two versions of a small application in
a temporary folder under `TMPDIR` or the current directory and removes it on exit.

```sh
escript otp-start-race.escript
escript otp-start-race.escript default
```

The script holds two callbacks open and starts
[`release_handler:upgrade_app/2`](https://github.com/erlang/otp/blob/4a11817e5a5d17296c59884a4639e6e81ea56da3/lib/sasl/src/release_handler.erl#L919-L960).
When a suspension request reaches one worker's mailbox, the script asks that
worker to exit normally. Expect a supervisor report. The supervisor
[restarts a permanent child even after a normal exit](https://github.com/erlang/otp/blob/4a11817e5a5d17296c59884a4639e6e81ea56da3/system/doc/design_principles/sup_princ.md#L446-L458).
While the second request waits, the script checks the replacement, adds another
child and verifies both started on A. It then releases the second worker.

Five runs with `soft_purge` and five with the default `brutal_purge` all passed
the [same assertions](./otp-start-race.escript). The callback reports its code
version separately from the version stored in the state.

| Worker                         | Started on | Callback after upgrade | State after upgrade | Conversions |
| ------------------------------ | ---------- | ---------------------- | ------------------- | ----------- |
| `before`, already running      | A          | B                      | B                   | 1           |
| `during`, newly added          | A          | B                      | A                   | 0           |
| `restarted`, replacement       | A          | B                      | A                   | 0           |
| `gate`, second worker          | A          | B                      | B                   | 1           |
| `later`, started after upgrade | B          | B                      | B                   | 0           |

The [release handler](https://github.com/erlang/otp/blob/4a11817e5a5d17296c59884a4639e6e81ea56da3/lib/sasl/src/release_handler_1.erl#L378-L432)
lists supervised processes once for the suspend instruction. It converts only the
process IDs it [successfully suspended](https://github.com/erlang/otp/blob/4a11817e5a5d17296c59884a4639e6e81ea56da3/lib/sasl/src/release_handler_1.erl#L477-L501).
Both new IDs appeared after that list was taken.

## What can a Cloudflare deployment tell us?

Cloudflare [lists the latest deployment serving traffic first](https://github.com/cloudflare/cloudflare-typescript/blob/a676afa514671711518f0d45421f65f9091d26a2/src/resources/workers/scripts/deployments.ts#L56-L82).
Even at 100% B, [default deferred updates](https://github.com/cloudflare/cloudflare-docs/blob/a5d90a3adb0b65ece950f9af6138ba9e3d84aa96/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx#L13-L33)
allow an active Durable Object to accept requests on A while another starts on B.
If a [deployment request](https://github.com/cloudflare/cloudflare-typescript/blob/a676afa514671711518f0d45421f65f9091d26a2/src/resources/workers/scripts/deployments.ts#L41-L54)
to switch to B times out, seeing A first cannot rule out that request taking
effect after the read.

## What if the handler dies after sending B?

Run `python3 check.py` here with Python 3.8 or later and assertions enabled
(no `-O`). The [model](./check.py) checks 149 cases. Six orderings cover a paused
run, three cover a new start winning the race and 70 cover the switch winning
for each of two host outcomes. A run is stranded as soon as the version it
has committed to is unavailable.

- Reopening on a read of A stranded a run in **28 of 149** cases. In 21, the
  host removed A after the run committed. In 7, the run committed after A was gone.
- Waiting for proof stranded a run in **0 of 149** cases.

In the failure the script prints, the switch wins and the handler sends B,
then dies. Its replacement reads A. Run `t7` commits to A. The host then
applies the original request and removes A.

The model assumes atomic Ledger decisions, one plan, at most one host request
and an accurate read at one instant. It varies when `t7` starts or restarts and
when unrelated `ci` starts. The replacement sees only saved state. The proof
event assumes the resulting version is available and no earlier write or older
instance can affect the changed work. An old process can still be alive.

## Limits

The OTP experiment controls the timing and uses a callback that accepts both
state formats. It covers one local application upgrade. The model assumes proof
eventually arrives and supplies no way to obtain it. Neither experiment measures
how often a race occurs or tests a full release, real crash, retry, payment,
Kalfa or Cloudflare.
