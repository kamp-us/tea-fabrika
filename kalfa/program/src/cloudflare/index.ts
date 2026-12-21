/**
 * The Cloudflare entry point of `@kalfa/program`: the runner, a Durable Object that hosts processes, one place per object, and sleeps between
 * wakes.
 *
 * **Details**
 *
 * `RunnerObject(options)` is a class an app extends, exports and binds as a SQLite Durable Object beside its `LedgerObject`. Each object runs
 * its processes' steps in wakes: after a start, when the Ledger wakes it for a new inbox entry, and at its one alarm, set to the earliest of
 * its processes' timers and its recheck. A wake loads what is due from each journal and inbox on the Ledger, runs it, writes what the next wake
 * needs and ends: nothing is kept in memory, so the object sleeps. `start` starts a process in one, typed by its program. Inside a step on the
 * runner, `Process.send` and `Process.whereis` work; registered runners also supervise programs with bounded waits.
 */
export {
  type Calls,
  type Cause,
  defaults,
  type LedgerOf,
  type RunnerClass,
  RegisteredRunnerObject,
  RunnerObject,
  type RunnerOptions,
  Settings,
  start,
  type StartCall,
  type StartSpec,
} from "./RunnerObject.ts";
export { startHosted } from "./internal/registered.ts";
export { supervise } from "./internal/supervision.ts";
