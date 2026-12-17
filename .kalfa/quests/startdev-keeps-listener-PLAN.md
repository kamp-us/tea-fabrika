# Plan: ticket 2866, startDev keeps a caller's RuntimeLifecycle listener

Ticket https://github.com/kamp-us/tea-fabrika/issues/2866. Version: `next/` (`next/packages/libfabrika` and one file
in `next/apps/fabrika`). Branch `fabrikalfa/startdev-keeps-listener`, read against `origin/main` at `821cd0a`.
Installed: effect 4.1.3, `@alchemy.run/cloudflare-runtime` 2.0.0-beta.85 (patched), alchemy 2.0.0-beta.85,
`@effect/vitest` and fast-check from the catalog.

```ts
// The whole idea. Alchemy calls one hook for every workerd start, exit, restart and stop. Today libfabrika's
// startDev puts only its own observer there, so a caller's is lost. After this change both hear each event:
// libfabrika's first, then the caller's, whose throw is logged and dropped, never thrown into Alchemy.
yield *
  startDev(options, deploy).pipe(
    Effect.provideService(RuntimeLifecycle, (event) => heard.push(event)),
  );
// workerd start, pid 27001 -> libfabrika queues it (brain `started`), heard = [start]
// caller throws on an exit -> one warning "a caller's runtime listener failed"; Alchemy's loop goes on
```

## The answer

- **The bug.** `next/packages/libfabrika/src/node/dev/dev.ts` line 393 builds `local` from `Context.empty()` and adds
  only its own `RuntimeLifecycle`. The deploy hands `local` to Alchemy's providers, so whatever `RuntimeLifecycle`
  the caller provided never reaches Alchemy.
- **The fix, in libfabrika.** `startDev` reads the caller's listener with `yield* RuntimeLifecycle` (a
  `Context.Reference` whose default does nothing, so callers that provide nothing are unchanged). Its own hook queues
  the event as today, then calls the caller's listener inside `Effect.sync`, run with the `context` startDev already
  captures for bindings, and a failure is logged as a warning and dropped.
- **The workaround goes.** `next/apps/fabrika/src/instance.ts` loses `listener`, `services`, `own` and `both`, and
  passes `local` to `stack` as it did before https://github.com/kamp-us/tea-fabrika/pull/2865. Keeping both would
  call the caller's listener twice, and W2's `toEqual([start])` would go red, so they land in one pull request.
- **The laws.** A new law K1 in libfabrika, next to the dev laws, holds the behavior on a stand-in deploy. fabrika's
  W2 (`next/apps/fabrika/src/local-instance.integration.test.ts`) stays as it is and must still pass.

## How others do it

- **Erlang/OTP `gen_event`.** One event manager, many handlers; `notify` hands each event to every handler in turn. A
  handler that crashes does not take down the manager or the other handlers
  (https://www.erlang.org/doc/apps/stdlib/gen_event.html, "if a handler function fails ... the event handler is
  deleted"; from memory, not re-read this session). Our hook is that manager with two handlers. We differ in one
  thing: a failed caller listener is logged and kept, not deleted. See "Calls" below.
- **Node's `EventEmitter`.** A listener that throws stops `emit`, and later listeners never run. That is the failure
  we avoid: here a throw would fail workerd's start or end Alchemy's restart loop
  (`@alchemy.run/cloudflare-runtime/src/core/Runtime.ts`, `onStart` at line 286, the loop's calls at 310 to 334).
- **Effect.** `RuntimeLifecycle` is a `Context.Reference` with a do-nothing default (`core/Runtime.ts` line 35),
  documented as "Observe local workers without taking ownership of their restart loop". Effect's own place where
  several observers share one slot is loggers: `Logger.layer(loggers, { mergeWithExisting })`
  (`node_modules/effect/src/Logger.ts` line 1195) keeps a set. There the default replaces; here replacing would
  break the brain's start, so startDev always adds beside.
- **In this repo.** The workaround in `instance.ts` from https://github.com/kamp-us/tea-fabrika/pull/2865 is the shape,
  already reviewed: own first, then the caller's, via `Effect.runSyncWith(services)` and
  `Effect.catchCause(... Effect.logWarning(...))`. This plan moves it one level down. The pattern
  `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md` asks exactly this: record, then drop, inside a span.
- **Settled notes.** `rg -il "RuntimeLifecycle|lifecycle hook|caller's listener|observer|listener"` over
  `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/runbooks` found only the swallowed-failures pattern above. No
  `GLOSSARY.md` exists under `next/`. The prior plan `.kalfa/quests/workerd-noted-PLAN.md` (open question 1 and
  Findings) leaned libfabrika at 70% and was kept in fabrika only by its brief; `next/AGENTS.md`'s test ("would a
  from-scratch client have to write it again?") says libfabrika.

## The shape

### Product: `dev.ts` (sketch, about 12 lines with comments)

```ts
// Near the top of startDev, beside `context`.
// A caller's own listener for Alchemy's workerd events. Alchemy's default does nothing.
const listener = yield * RuntimeLifecycle;

// Alchemy calls this inside workerd's start and its restart loop, where a throw fails the start or ends the loop.
// So the caller's listener never throws into it: a failure is logged with the caller's own logger and dropped.
const tell = (event: RuntimeEvent) =>
  Effect.runSyncWith(context)(
    Effect.sync(() => listener(event)).pipe(
      Effect.catchCause((cause) => Effect.logWarning("a caller's runtime listener failed", cause)),
    ),
  );

const local = Context.empty().pipe(
  Context.add(RuntimeLifecycle, (event) => {
    // ...as today: observed, the clean cause on a start, Queue.offerUnsafe(events, observed)
    tell(event);
  }),
  Context.add(ControlPlugin, {/* as today */}),
);
```

- `context` is the one startDev already takes for bindings (`Effect.context<never>()`, line ~248). It carries the
  caller's logger and the `brain.instance` span, so the warning lands as an event on that span, as the pattern asks.
- The doc comment's **Details** gains one sentence: "`deploy`'s lifecycle hook also calls the caller's
  `RuntimeLifecycle` listener, after the driver's own; a throw from it is logged as a warning and dropped."
- `RuntimeEvent` is already imported. No new import.

### Product: `instance.ts` (removes about 16 lines)

```ts
// Gone: the RuntimeLifecycle import, `listener`, `services`, `own`, `both`, and `Context` from the effect import
// (its only uses were Context.get and Context.add).
(local, scope) => {
  const engine = /* as today */;
  return deploy({ stack: stack(built, checked, local), stage: "local", dev: true, scope }).pipe(/* as today */);
};
```

## One value traced through

1. A test runs `localInstance(...)` with `Effect.provideService(RuntimeLifecycle, note)` (W2, or `SuiteRoot.instance`).
2. fabrika's `instance.startDev` calls libfabrika's `startDev`. It runs `yield* RuntimeLifecycle` and gets `note`.
3. startDev builds `local` with its hook and hands it to `deploy`; Alchemy's `RuntimeLive` reads the hook (line 58).
4. workerd listens; Alchemy calls `hook({ type: "start", worker: "fabrika", pid: 27001 })`.
5. The hook queues `{ event, cause }` for the event fiber, then `tell(event)`: `note` runs and pushes the event.
6. If `note` throws, `catchCause` turns it into one warning on `brain.instance`; the hook returns normally.
7. The event fiber folds the start, writes `started` to the outbox, and `startRuntime` finishes. Both heard it.

## Laws

| Id  | Kind                                                 | Where                                                                             | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Inputs                        | Plant (product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | test, integration (stand-in deploy, no real process) | new `next/packages/libfabrika/src/node/dev/dev-listener.laws.integration.test.ts` | With a caller listener in place: the caller hears exactly the events Alchemy's hook was given, in order (the deploy's first start, then a tail the law fires through the same hook after startDev answered); the hook itself never throws; the brain still starts (`started` reached the `brain` call); and there is exactly one warning "a caller's runtime listener failed", on the logger the caller provided, per event the listener threw on. With no listener, the brain starts and no such warning is logged. | Generated: (a), (q), (t), (e) | (q)(e) main's `dev.ts`, caller's listener never read: `heard` is empty. (q) the caller's listener put in place of the driver's: startup never sees its start, the law's `Effect.timeout("30 seconds")` fails. (t) no catch: the first start's throw fails the deploy, or the law's own call of the hook throws. (t) a `try/catch` that rethrows anything not `instanceof Error`: a thrown string, `undefined` or plain object escapes. (t) catch with no log, or `Effect.runSync` without `context`: the warning never reaches the provided logger. (t)(e) the listener dropped after its first throw, as `gen_event` does: later tail events are not heard. (e) the caller called only for `start` events: an exit, restart or stop is not heard. (a) a warning logged for every event, or whenever the listener is the default: the no-listener run logs one. |
| W2  | test, integration                                    | `next/apps/fabrika/src/local-instance.integration.test.ts`, unchanged             | A caller's listener hears the workerd start beside libfabrika's, which still starts the brain, also when it throws.                                                                                                                                                                                                                                                                                                                                                                                                  | As today                      | (both) workaround kept beside the fix: the caller hears the start twice. Fix landed but `instance.ts` replaces `local`'s hook with only the caller's: brain never starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

K1 is an `it.live.prop` (`@effect/vitest`), seed 119120, `runsFor({ fast: 4, full: 12 })`, as W2 is. Live, not
`it.effect`, for the same reason W2 gives: the "caller in place of the driver's" plant hangs, and only a live
`Effect.timeout` turns a hang red rather than waiting for Vitest's own limit. It follows
`.kalfa/patterns/effect-tests-run-in-it-effect.md` otherwise: no `runPromise`, no `async` body, a scoped temp home
(`Effect.acquireRelease` around `mkdtemp`/`rm`, or `FileSystem.makeTempDirectoryScoped`). It is an integration file
like its neighbors because the outbox writes real files under `home`; no signal, no `launchctl`, no Electron, so it
is safe anywhere.

K1's harness, a sketch on the neighbors' parts (`dev-errors.laws.integration.test.ts`'s `deploy`, `bodyText`,
`rssLayer`):

```ts
// Sketch. The deploy fires the generated first start and listens; the law keeps the hook to fire the tail.
let hook: (event: RuntimeEvent) => void = () => {};
const deploy = (local: Context.Context<never>) =>
  Effect.gen(function* () {
    hook = Context.get(local, RuntimeLifecycle);
    hook({ type: "start", worker: "listener", pid: first });
    yield* plugin(local).start({ "fabrika-control": 27002 });
  });
// fetch stand-in: pushes each "brain" call's args[0] to `brain`, answers `{ value: [] }` for info, else null.
// logger: Logger.make that pushes { level, message } to `logs`; provided with Logger.layer([logger]).
yield *
  startDev({ name: "listener", port: 18787, build, home, ...BRAIN }, deploy).pipe(
    listener._tag === "absent"
      ? Function.identity
      : Effect.provideService(RuntimeLifecycle, caller),
    Effect.timeout("30 seconds"),
  );
for (const event of tail) expect(() => hook(event)).not.toThrow();
// heard == [first start, ...tail]; brain tags contain "started";
// warnings == number of events the listener threw on (0 for (a) and (q))
```

## Generators

- **(a) absent.** No `RuntimeLifecycle` provided: Alchemy's default. The brain starts; no warning.
- **(q) quiet.** A listener that records each event and returns.
- **(t) throws.** A listener that records each event, then throws on a generated subset of them (one boolean per
  event, the first start included). The thrown value is generated: an `Error`, a string, `undefined`, `null`, a plain
  object. Reaches the catch past the record, and each non-Error case reaches past an `instanceof Error` guard.
- **(e) tail.** 0 to 4 events fired through the hook after startDev answered, each of Alchemy's four kinds
  (`start` with any integer pid, so also one libfabrika refuses; `exit`, `restart` with a delay, `stop` with
  `intensity` or `restart_failed`), with `exitCode` and `signal` as `dev.laws.integration.test.ts`'s `step` makes
  them. The caller hears even a start libfabrika refuses: its pid check is libfabrika's own, after the queue.

The first start's pid is a whole number above zero, so startDev answers; a bad first pid is L13's subject, not this
law's.

## Calls (decided, not questions)

- **The fix lives in libfabrika, not fabrika.** `next/AGENTS.md`: a from-scratch client would write it again. 95%.
- **Driver's listener first, then the caller's.** The driver's only queues, so nothing the caller does can cost the
  brain its start; same order as the reviewed workaround. 95%.
- **A failed caller listener is logged and kept, not removed as `gen_event` does.** The one real caller, the suite
  root (https://github.com/kamp-us/tea-fabrika/pull/2865), notes pids; a single failed note should not stop every
  later note. W2 already encodes "keeps calling". Events are rare (one per workerd start, exit, restart or stop), so
  a listener that always throws costs a few log lines. 85%.
- **Warning level, the workaround's message, on `brain.instance`.** Pattern `effect-swallowed-failures-leave-a-trace`:
  record, then drop, inside a span. 90%.
- **K1 in a new file, not appended to `dev.laws.integration.test.ts`** (932 lines, a different subject). 80%.
- **No type law.** `RuntimeLifecycle` is a `Context.Reference`, so `startDev`'s requirements cannot grow by it, and
  fabrika's own typecheck of `local-instance.ts` (which provides no listener) already holds that. 85%.
- **Not a setting.** Nothing here is a choice a user would make.

## Files

| File                                                                          | Change                                                             | Product lines expected   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------ |
| `next/packages/libfabrika/src/node/dev/dev.ts`                                | read `listener`, add `tell`, call it in the hook; one doc sentence | +12                      |
| `next/apps/fabrika/src/instance.ts`                                           | drop the workaround; `stack(built, checked, local)`                | -16                      |
| `next/packages/libfabrika/src/node/dev/dev-listener.laws.integration.test.ts` | new, K1                                                            | 0 (about 130 test lines) |
| `next/apps/fabrika/src/local-instance.integration.test.ts`                    | none; W2 must pass as it is                                        | 0                        |

No other `next/apps/fabrika` file is touched (another lane is editing its integration files).

## Size

1. **One slice, about 1 agent hour.** K1 first, seen red on main (`heard` empty for (q) and (t)); then `dev.ts`;
   then `instance.ts`. They land whole: the fix without the removal calls the caller twice and turns W2 red; the
   removal without the fix drops the caller's listener again. Checks: `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec vitest run` on K1 and W2 by path, then `turbo run test typecheck --affected` and
   `pnpm check`.

## Words

No new domain words. `listener` stays a local name for the function given to Alchemy's `RuntimeLifecycle`, as in
https://github.com/kamp-us/tea-fabrika/pull/2865; there is no `GLOSSARY.md` under `next/` to add it to.

## What this plan cannot tell us

- K1 runs on a stand-in deploy. That the event crosses Alchemy's real provider layers is held by fabrika's W3
  (`src/settings-start.integration.test.ts`, real workerd), which this change does not touch and should keep green.
- Whether `Effect.context<never>()` taken in startDev carries a `Logger.layer` the caller provided is read from
  Effect's source (`Logger.layer` is `Layer.effect(CurrentLoggers, ...)`), not run. K1's warning count checks it.

## Findings

- **A stale path in a comment, still there.** `next/apps/fabrika/src/local-instance.integration.test.ts` line 20
  points at `next/packages/libfabrika/src/node/dev/local-dev.test.ts`, which does not exist; the files are
  `local-dev.laws.test.ts` and `local-dev.integration.test.ts`. Raised in `.kalfa/quests/workerd-noted-PLAN.md`
  Findings and not fixed. Out of bounds here: another lane owns that file now.

## Open questions

None for the owner.
