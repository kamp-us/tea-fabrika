---
summary: What happens to a saved message after the runner loses its wake and alarm.
---

# When a sleeping runner needs another wake

A durable inbox can keep a message even after the last way to wake its reader is gone. These optional trials use the real Kalfa runner, Ledger and SQLite Durable Objects on local workerd. The programs are test fixtures. Neither trial needs a prompt, an account or a deployed service.

## Run the probes

From the checkout root with dependencies installed, run

```sh
python3 -I -B .kalfa/research/room-recovery/hosted/run.py
python3 -I -B .kalfa/research/room-recovery/hosted/run.py --retry
```

For a separate copy, run these from the unpacked folder and adjust the checkout path as needed.

```sh
python3 -I -B hosted/run.py ../tea-fabrika
python3 -I -B hosted/run.py ../tea-fabrika --retry
```

We used Python 3.12, Node 26.13, pnpm 12.26, Vitest 5.1.2 and workerd 1.20261026.1. The first probe takes about 11 seconds. The second takes about 190. Both require permission to start workerd and listen and connect on a free port on `127.0.0.1`. A sandbox that blocks loopback can leave the fixture waiting at setup.

[run.py](run.py) reads the setup and observers from [Runner.integration.test.ts](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/Runner.integration.test.ts#L39-L178). It assembles just one test in a fresh temporary directory, links the package's installed dependencies there and points Vitest's root there. It prints the observations and removes the temporary test, link and reports on exit. It leaves the source fixture and earlier test reports alone. The [local Alchemy setup](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/deploy.test-support.ts#L53-L120) starts the Worker with local state and a separate temporary home. Disposing the test runtime stops it and releases that home.

## Suppress both ways to wake

[probe.ts](probe.ts) uses two objects on one Ledger. The [fixture Waker](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/runner-worker.test-support.ts#L170-L193) drops both objects' notifications. We deliberately clear one object's alarm and reset both objects. We send each one the same addition twice under the same delivery id. Each inbox keeps one entry.

We leave both runners alone for 5.2 seconds, more than two fixture recheck intervals, then inspect the separate Ledger. In the [captured run](probe.json), the control produced one output. The runner without an alarm produced none. Setting a new alarm on that object produced one output. Two more alarms left one output and a total of 7. This exercises additional wakes. It does not force redelivery of a particular Cloudflare alarm id.

## Fail before setting the guard

[retry.ts](retry.ts) uses [inject.ts](inject.ts) to wrap just the test runner's alarm handler. It writes a durable attempt count and throws before the [normal guard](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/internal/runner.ts#L495-L503) can be set. The Waker drops the notification. We make no call to the runner for 180 seconds. That spans the [documented retry delays](https://github.com/cloudflare/cloudflare-docs/blob/1dba1e2ea668bec7d4a6c51884e296541140a8a0/src/content/docs/durable-objects/api/alarms.mdx#L124-L131) of 2, 4, 8, 16, 32 and 64 seconds. Then we clear the injected fault through a storage probe, wait 5.2 seconds, read the Ledger again and explicitly set another alarm.

The [initial 140-second run](retry.json) recorded retry counts 0 through 6. The last arrived 139.49 seconds after we started observing. Actual delivery times can vary. No alarm remained. Clearing the fault alone produced no output and no new alarm over the next 5.2 seconds. Setting one fresh alarm produced one output, `end:letter-1`, and a total of 7. The probe now allows 180 seconds for variation. If retry 6 has not appeared by then, it reports an inconclusive result and exits with a failure before clearing the fault.

[The Ledger removes a ready wait before invoking its Waker](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/ledger/src/cloudflare/internal/parking.ts#L166-L219). A failed wake is dropped. A later append to that stream need not find any waiter. To promise progress while all prompts are closed, some path must eventually revisit each eligible obligation even after a failed wake. The reader also needs a turn in which it can recognize and advance that obligation. A wake grants no [authority to restart an exhausted service](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7862666045).

## Limits

The fixture rechecks every two seconds and sets its guard one second ahead. The [runner defaults](https://github.com/kamp-us/tea-fabrika/blob/fc4abe6c7/kalfa/program/src/cloudflare/internal/settings.ts#L21-L28) are five minutes and ten seconds. Neither is a guaranteed completion time. An ordinary transient Ledger failure can use the runner's own retry path. The injected exception happens earlier. Clearing an alarm deliberately does not establish spontaneous platform loss. Neither trial exercises hosted supervision, a live room, a production outage or an external side effect.
