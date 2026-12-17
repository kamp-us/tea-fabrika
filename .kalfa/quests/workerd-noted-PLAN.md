# Plan: ticket 2858, localInstance's workerd is noted in the suite root

Ticket https://github.com/kamp-us/tea-fabrika/issues/2858. Version: `next/` (`next/apps/fabrika`, plus one row group in
the root `.oxlintrc.json` block). Branch `fabrikalfa/workerd-noted`, read against `origin/main` at `5fc917e`
(https://github.com/kamp-us/tea-fabrika/pull/2778 and https://github.com/kamp-us/tea-fabrika/pull/2857 merged).
Installed: effect 4.1.3, `@alchemy.run/cloudflare-runtime` 2.0.0-beta.85 (patched), alchemy 2.0.0-beta.85, vitest
5.1.2, oxlint 1.90.0, fast-check 4.10.2.

**Doubt first (70%).** The brief keeps the work in `next/apps/fabrika`, so the product change goes in fabrika's
`src/instance.ts`. By `next/AGENTS.md`'s own test ("would a from-scratch client have to write it again?") the same
four lines belong in libfabrika's `startDev` (`next/packages/libfabrika/src/node/dev/dev.ts`), which today drops a
caller's lifecycle observer. Either place passes every law below; only W2's file moves. Open question 1.

```ts
// The whole idea, as a sketch. Alchemy already reports every workerd start, with its OS pid, through its own
// lifecycle hook. The product lets a caller listen beside libfabrika; the suite root listens and notes the pid.
const root = yield * SuiteRoot.provided;
const { instance, workerd } = yield * root.instance(built, options); // localInstance, with a listener
// workerd start (pid 4242)  -> root/pids/4242 written
// workerd exits, 4242 gone  -> root/pids/4242 removed
// worker SIGKILLed          -> note stays; main Vitest's sweep SIGTERMs 4242 (SIGKILL after 5 s)
```

## The answer

- **Where workerd is spawned.** Alchemy's `Workerd.serve` (`@alchemy.run/cloudflare-runtime/src/core/workerd/Workerd.ts`,
  `makeNode`, line 386) calls `node:child_process` `spawn` itself. The `Workerd` service is built from
  `WorkerdLive` inside `RuntimeServices.ts` (line 120, `Layer.provide(Workerd.WorkerdLive)`), so a caller cannot
  swap the spawn. Injecting the spawn is closed to us without a patch.
- **The seam that already exists.** `Runtime.start` (`core/Runtime.ts`, line 268) calls
  `lifecycle({ type: "start", worker, pid })` from `onStart`, with the real child pid, once workerd listens. The
  hook is `RuntimeLifecycle`, a `Context.Reference` with a do-nothing default, documented as "Observe local workers
  without taking ownership of their restart loop". libfabrika's `startDev` puts its own observer into the `local`
  context (dev.ts line 394) and fabrika's stack hands `local` to Alchemy's providers (`alchemy.run.ts` line 27).
- **The product change.** `src/instance.ts` reads the caller's `RuntimeLifecycle` (default: nothing) and adds it
  beside libfabrika's in `local`. `dev.ts` and every caller that provides nothing behave as today. Product code
  imports only Alchemy's own reference, never test support.
- **The test side.** `SuiteRoot.instance(built, options)` runs `localInstance` with a listener that notes each
  started workerd pid and forgets it only once that process is gone. Lint bans importing `local-instance.ts` in the
  three fixture files, so the two callers (one-file's P16 and `servedCounter`, settings-start's `instrumented`)
  must go through the suite root.
- **Other callers.** About 20 more files call `localInstance` with real workerd (listed in Findings). They do not
  change here: they are integration files outside the lint block. Each joins by moving to `root.instance` and adding
  its path to the block, one later ticket.

## How others do it

- **Erlang/OTP.** A port's OS process is not killed when its owner dies; the port only closes its pipes, so a
  program that ignores EOF outlives the VM. The OTP answer is a helper that owns OS pids and kills them when the
  owner goes: `erlexec` (its C++ `exec-port` tracks every child pid and kills them when the Erlang side exits) and
  Elixir's MuonTrap. From memory, not re-read this session. Our suite root is the same shape: main Vitest is the
  helper, `pids/` is its list.
- **Process groups and `PR_SET_PDEATHSIG`.** Linux can signal a child when its parent dies, but Node has no API for
  it and macOS has none at all. Killing the worker's whole process group from main would need the worker's group id,
  and workerd shares the group with the worker, so a group kill must never hit main. Rejected.
- **Effect.** A scoped resource owns its finalizer (`Effect.acquireRelease`), which is how Alchemy kills workerd on a
  plain close. A finalizer never runs on SIGKILL, which is why https://github.com/kamp-us/tea-fabrika/pull/2778 moved
  cleanup to main. `Context.Reference` is Effect's tool for a service with a default
  (`node_modules/effect/AGENTS.md`, "Context.Reference").
- **In this repo.** `SuiteRoot.spawn` (https://github.com/kamp-us/tea-fabrika/pull/2857): note before the child is
  handed back, forget only after it stopped. `src/workerd.test-support.ts` already finds workerd under a pid with
  `ps` (`tree`, `killWorkerd`); W3 reuses it.

## The shape

### Product: `src/instance.ts` (sketch, about 6 lines)

```ts
import { RuntimeLifecycle } from "@alchemy.run/cloudflare-runtime/core/Runtime";

export const startDev = Effect.fn("instance.startDev")(function* (built, options) {
  // A caller's own listener, beside libfabrika's: Alchemy's hook has a do-nothing default, so dev.ts adds nothing.
  const listener = yield* RuntimeLifecycle;
  // ...as today...
  return yield* start({ ... }, (local, scope) => {
    const own = Context.get(local, RuntimeLifecycle);
    const both = Context.add(local, RuntimeLifecycle, (event) => {
      own(event);
      listener(event);
    });
    // ...deploy({ stack: stack(built, checked, both), ... }) as today
  });
});
```

`own` runs first: libfabrika's observer only queues, so a listener that throws cannot cost the brain its start.
`alchemy` is already imported here as a devDependency; `@alchemy.run/cloudflare-runtime` is one too, so this adds no
new kind of import. If `lint:boundaries` objects, it moves to `dependencies`.

### Test support: `e2e/suite-root.test-support.ts` (sketch, about 65 lines)

```ts
import type { RuntimeEvent } from "@alchemy.run/cloudflare-runtime/core/Runtime";
import { RuntimeLifecycle } from "@alchemy.run/cloudflare-runtime/core/Runtime";

import { localInstance } from "../src/local-instance.ts"; // cheap: it imports instance.ts lazily
import { alive, GRACE } from "./suite-root.sweep.ts"; // `alive` becomes an export, unchanged

const Started = Schema.Int.check(Schema.isGreaterThan(0)); // a pid that names one process

/** One workerd this listener noted: the Worker it serves and its OS pid. */
type Noted = { readonly worker: string; readonly pid: number };

class SuiteRoot {
  // ...from, provided, folder, note, forget, spawn as today...

  /** A listener for Alchemy's lifecycle hook that notes each workerd it hears start. On an exit or stop it
   *  forgets each pid it noted for that Worker whose process is gone; on release it waits up to GRACE for the
   *  rest to end and forgets those. A pid still running stays noted, so the sweep can end it. A failed note
   *  (the root already swept) is dropped, never thrown into Alchemy's callback. */
  watch(running: (pid: number) => boolean = alive) {
    // acquireRelease: acquire makes the list and the listener; release polls `running` every 50 ms with
    // Effect.sleep (so Node can reap a SIGKILLed child), up to GRACE, then forgets what ended.
    // -> { listener: (event: RuntimeEvent) => void; workerd: Effect.Effect<ReadonlyArray<number>> }
  }

  /** localInstance, with every workerd it starts noted in this root while it runs. */
  instance(...args: Parameters<typeof localInstance>) {
    return Effect.gen({ self: this }, function* () {
      const { listener, workerd } = yield* this.watch(); // released after the instance: finalizers run in reverse
      const instance = yield* localInstance(...args).pipe(
        Effect.provideService(RuntimeLifecycle, listener),
      );

      return { instance, workerd };
    });
  }
}
```

The listener's events are matched on Alchemy's `type` field (`Match.discriminator("type")`), with `start`, `exit`,
`restart` and `stop` each handled: `restart` does nothing, `exit` and `stop` forget what ended. The list of noted
entries is a plain array in the closure, not a tea machine: it has no states, only add and remove, like
`replacements` in libfabrika's dev.ts. My call, from the "every state machine is a tea machine" rule's wording.

### Callers (sketch)

```ts
// src/settings-start.integration.test.ts, `instrumented`: the last line.
const root = yield* SuiteRoot.provided;
return yield* root.instance({ ...built, brain }, { ...input, home }); // callers read `.instance.url`

// e2e/one-file.visual.test.ts, servedCounter: the server row now names the workerd pid.
const served = yield* owned(
  "server",
  startupFixture(...).pipe(Effect.flatMap((fixture) => root.instance(built, fixture)), Effect.provide(...)),
  () => Effect.void,
  (s) => ({ port: Number(new URL(s.instance.url).port), pid: s.workerd()[0] }), // the first noted workerd pid
);
// P16: the same `root.instance` inside its explicit scope.
```

`workerd` is a read, not a value, because the list changes on a restart. `owned`'s facts function is synchronous, so
the read is a plain function, `workerd: () => ReadonlyArray<number>`, in `watch` and `instance` both (the `Effect`
form in the sketch above becomes this). My call; it only picks how the code does what the ticket says.

### Lint (`.oxlintrc.json`, the last block)

Two more `paths` entries under `no-restricted-imports`, the same block, the same three files:

```jsonc
{ "name": "./local-instance.ts", "message": "Start a local instance with SuiteRoot.instance (next/apps/fabrika/e2e/suite-root.test-support.ts), which notes its workerd so main Vitest's sweep ends it if this worker is killed." },
{ "name": "../src/local-instance.ts", "message": "<the same>" }
```

The block's comment gains one line: a local instance goes through the suite root too. oxlint matches the import's
written source, and https://github.com/kamp-us/tea-fabrika/pull/2857 saw a dynamic `import()` plant go red under
this rule, which P16 and `servedCounter` use.

## One value, traced

1. `servedCounter` calls `root.instance(built, fixture)`. `watch` makes an empty list; `localInstance` runs with
   `RuntimeLifecycle` set to the listener.
2. `instance.ts` reads that listener, and in the deploy callback adds `both` to libfabrika's `local`.
3. Alchemy's `Runtime.start` spawns workerd (pid 4242). It listens; `onStart(4242)` calls `both`:
   libfabrika queues its `started`, and the listener writes `<root>/pids/4242` and keeps `{ worker: "fabrika", pid:
   4242 }`.
4. The `server` row records `{ acquired: "server", port, pid: 4242 }`. The test holds there (L16's `server` hold).
5. L16 sends the child Vitest SIGINT. Main exits; its `exit` listener runs `sweep(root)`: SIGTERM to 4242, wait,
   SIGKILL if needed, remove the root. Vitest's watchdog SIGKILLs the worker; no finalizer runs.
6. L16's `leftBehind` finds 4242 gone, the port closed and the home gone.
7. On a plain end instead: the instance's scope closes, Alchemy SIGKILLs 4242; then the watcher's release polls
   until `alive(4242)` is false and removes `pids/4242`.

## Laws

Every new law runs in CI. W1 and W2 send no signal and touch no real workerd; W1 runs in PR CI. W3 and W4 send real
signals and start real workerd, so they are `*.integration.test.ts` and `*.visual.test.ts`, which `pnpm test`
excludes, as `suite-root.integration.test.ts` does today.

| Law | Kind                            | File                                                     | Holds                                                                                                                                                                                                                                                                                                            | Inputs                                                                                                                                                                                                                                              | Plant (product or support code that turns it red)                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | test, PR CI                     | `e2e/suite-root.test.ts`                                 | After every event, the notes in the root are exactly the started pids not yet known gone. After release, a pid is forgotten only if `running` said it ended; a pid still running stays noted. A start never notes a pid that is not a whole number above zero. A failed note does not throw.                     | Generated event sequences (a) to (f), stand-in `running`; the law's root is `SuiteRoot.from` of a folder made with `root.folder("w1.")` plus its own `pids/`, so the fake pids sit in a nested folder no sweep reads and never reach a real process | (a) the listener ignores `start`; (a) `exit` forgets nothing; (b) `exit` forgets every noted pid, whatever its Worker or liveness; (c) the `Started` guard dropped; (d) release forgets all without asking `running`; (e) entries kept in a `Map` keyed by Worker, so a second start replaces the first and its note is never forgotten; (f) `note` failure rethrown |
| W2  | test, integration               | `src/local-instance.integration.test.ts` (deploy mocked) | A caller's `RuntimeLifecycle` hears the start event, and libfabrika's still starts the brain.                                                                                                                                                                                                                    | One fixed event, the mock's start of pid 27001. Generating more adds nothing: the mock fires one kind, and W1 covers the kinds.                                                                                                                     | `instance.ts` does not add `listener` (the caller hears nothing); `instance.ts` puts `listener` in place of libfabrika's (libfabrika's `started` never resolves, so the law gives `localInstance` a 30 s `Effect.timeout` and fails on it, rather than wait for Vitest's own limit)                                                                                  |
| W3  | test, integration, real workerd | `src/settings-start.integration.test.ts`                 | While a real instance runs, `workerd` equals the pids of every `workerd` under this process (`tree(process.pid)`), each noted in the root. After `killWorkerd` and Alchemy's restart, the old pid's note is gone and the new pid is noted. After the scope closes, both processes are gone and neither is noted. | One scenario. Why no stand-in: only the real stack shows the event crossing Alchemy's provider layers and the pid being the real workerd's; W1 holds the same rules on a stand-in first.                                                            | `instance.ts` does not add `listener` (`workerd` is empty); the listener never forgets on `exit` (the old pid stays noted); `root.instance` provides the listener only after `localInstance` has started (nothing heard)                                                                                                                                             |
| W4  | test, visual, scheduled run     | `e2e/resources.laws.visual.test.ts`                      | Pinned: a one-file child held at `server`, then sent SIGINT, leaves no workerd, listener or home. The existing generated one-file walks gain the same check wherever they hold at `server` or later.                                                                                                             | Pinned plus the existing walks                                                                                                                                                                                                                      | `servedCounter` back on bare `localInstance` (lint stops that, so the plant is `root.instance` without the `provideService`): workerd survives with parent 1, as the 2778 probe saw                                                                                                                                                                                  |
| W5  | lint                            | `.oxlintrc.json`                                         | The three fixture files cannot import `local-instance.ts`, statically or with `import()`.                                                                                                                                                                                                                        | n/a                                                                                                                                                                                                                                                 | `instrumented` back on `import { localInstance } from "./local-instance.ts"`; P16 back on `import("../src/local-instance.ts")`                                                                                                                                                                                                                                       |

R1 to R7 stay as they are. R1 already holds that the sweep ends any noted pid, SIGTERM first and SIGKILL for one that
ignores it; W3 holds that workerd's pid is the one noted, and W4 holds the two together end to end.

## Generators

For W1. Each case is a list of events from Alchemy's real order (`Runtime.ts` lines 297 to 333: a `start`; then
either the scope closes, or an `exit`, then `stop`, or `restart` and a new `start`), plus a `running` stand-in that
says which pids are still alive at each step and at release.

- **(a)** One Worker, one to four generations: start, exit, restart, start, and so on, ending open or with `stop`.
  Exited pids read as gone.
- **(b)** Two Workers' sequences interleaved, no shared pid. One Worker exits while the other's pid still runs.
- **(c)** A `start` whose pid is 0, negative, fractional or `NaN`, among valid ones. Passes the event match and
  reaches only the `Started` guard.
- **(d)** Release with some noted pids that `running` keeps alive past `GRACE` (the stand-in clock is Effect's test
  clock, so no real wait) and some that end during the wait.
- **(e)** A second `start` for the same Worker with no `exit` between, the first pid still running. Passes the event
  match and the guard, and reaches the list's bookkeeping.
- **(f)** The root's `pids` folder removed partway (as after a sweep), then more events. Reaches the note's failure
  path.

Seed 119120 (AGENTS shared seed), `runsFor({ fast: 50, full: 200 })` as R3 does. W1 uses `it.effect.prop` so
`TestClock` drives `GRACE`.

## Files

| File                                                             | Change                                                                  | Product lines expected      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------- |
| `next/apps/fabrika/src/instance.ts` (70 lines)                   | read the caller's `RuntimeLifecycle`, add it beside libfabrika's        | +6                          |
| `next/apps/fabrika/e2e/suite-root.test-support.ts` (62)          | `watch`, `instance`                                                     | 0 (test support, about +65) |
| `next/apps/fabrika/e2e/suite-root.sweep.ts` (60)                 | export `alive`                                                          | 0 (+1 word)                 |
| `next/apps/fabrika/e2e/suite-root.test.ts` (227)                 | W1                                                                      | 0 (about +120)              |
| `next/apps/fabrika/src/local-instance.integration.test.ts` (337) | W2                                                                      | 0 (about +35)               |
| `next/apps/fabrika/src/settings-start.integration.test.ts` (606) | `instrumented` on `root.instance`, its two callers read `.instance`, W3 | 0 (about +70)               |
| `next/apps/fabrika/e2e/one-file.visual.test.ts` (562)            | P16 and `servedCounter` on `root.instance`; the `server` row gets `pid` | 0 (about +5)                |
| `next/apps/fabrika/e2e/resources.laws.visual.test.ts` (354)      | W4's pinned `server` hold for `ONE_FILE`                                | 0 (+3)                      |
| `.oxlintrc.json`                                                 | W5's two `paths` entries and one comment line                           | 0 (about +9)                |

Every file stays well under 1,000 lines.

## Size

1. **The hook.** `instance.ts` and W2. Lands alone: nothing provides a listener yet, so nothing else changes.
2. **The listener.** `watch`, `instance`, `alive` exported, W1. Lands alone: no fixture uses it yet.
3. **The callers and the lint.** settings-start, one-file, the lint rows, W3, W4. Needs 1 and 2.

About 3 agent hours, most of it W3 and W4 runs: W3 needs a box that may start workerd, W4 a box with Chromium
(`FABRIKA_TEST_DEPTH=full` for the walks).

## Words

No new domain word. "Note", "forget", "suite root" and "sweep" are the ones
https://github.com/kamp-us/tea-fabrika/pull/2778 set, in `e2e/suite-root.global-setup.ts`'s header. The app has no
`GLOSSARY.md`. `listener` is a local name for the function handed to Alchemy's `RuntimeLifecycle`, not a domain
word; _Avoid_ "watcher" and "observer" for it in comments, since libfabrika's comments already say "the runtime's
callback".

## What this plan cannot tell us

- **The listening window.** Alchemy calls `onStart` only after workerd listens (`Workerd.ts` line 232). A worker
  killed between spawn and listen, about a second per start, leaves that workerd unnoted. Closing it needs an Alchemy
  patch (a spawn-time event), open question 2.
- **Processes Alchemy starts without `Runtime.start`.** None found in the installed source (`.serve(` appears only
  in `Runtime.ts`), but W3 compares against `ps`, so a second workerd under the process would turn it red and say so.
- **dev.ts's workerd.** settings-start's `dev()` and the first-window fixture start dev.ts with `SuiteRoot.spawn`;
  dev.ts's own workerd is a grandchild the sweep does not see. L16's `server` hold on `FIRST_WINDOW` passes today, so
  dev.ts's own group stop seems to cover it, but nothing here proves it for a dev.ts that is SIGKILLed.
- **Whether workerd outlives a killed worker on every system.** On the Linux cloud box that ran W4, a
  SIGKILLed worker left only a defunct workerd, its port closed, even with nothing noted. There W4's
  pinned law, with the workerd unnoted, goes red only through its check that the server row names its
  pid, not through a workerd left running. The 2778 probe saw workerd outlive the worker, with parent 1.
- **Lint holds three files by name,** as before. The other real-workerd callers stay unnoted until they join.

## Findings

- **libfabrika's `startDev` drops a caller's lifecycle observer.** `next/packages/libfabrika/src/node/dev/dev.ts`
  line 393 builds `local` from `Context.empty()` and adds its own `RuntimeLifecycle`; whatever the caller provided
  never reaches Alchemy. This plan works around it one level up (open question 1).
- **About 20 more files run `localInstance` against real workerd** and none notes its pid: `src/` `worker-monitor`,
  `port-home.laws`, `instance-records`, `tasks-wire`, `worker-usage`, `worker-supervision`, `file-services.laws`,
  `input-recording`, `tezgah-runner.laws`, `worker-mail`, `instance-one-file`, `hands-launcher`,
  `scheduled-job-alarm`, `memory-replace.laws`, `worker-quotas` (all `.integration.test.ts`), the support files
  `start-child`, `env`, `record-wire`, and `e2e/` `chaos-revoke.integration`, `electron-launchd.visual`,
  `reload.test-support`, `client-protocol.test-support`, `node/P19Brain.test-support`. Found with
  `rg -l localInstance`; none mocks `alchemy/Deploy`. Worth one follow-up ticket.
- **A stale path in a comment.** `src/local-instance.integration.test.ts` line 20 points at
  `next/packages/libfabrika/src/node/dev/local-dev.test.ts`, which does not exist; the files there are
  `local-dev.laws.test.ts` and `local-dev.integration.test.ts`.

## Open questions

1. Hook in libfabrika `startDev` (4 lines, every client gets it) instead of fabrika `instance.ts`? Lean libfabrika,
   70%; plan uses `instance.ts` per brief.
2. Patch Alchemy for a spawn-time pid event, closing the listen window? Lean no for now, ticket it, 75%.
3. Follow-up ticket for the ~20 other real-workerd callers? Lean yes, 85%.
