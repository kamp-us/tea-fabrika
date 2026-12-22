/**
 * The root entry point of `@kalfa/program`: a program with named states, run as a stream on a journal.
 *
 * **Details**
 *
 * The core on the memory journal: an init runs once before the first message, each step reads its message's delivery id and metadata, a
 * typed error of a step keeps the process going unless its program answers once, a defect ends it, and a process started again on its journal runs again only the step that
 * did not end. A supervised program starts again after a defect, by its restart `Schedule`, and the `Supervisor` records each restart and
 * stop. A step's tools keep their answers on the journal, so a step run again gets them back. The journal on the Ledger is the `./ledger` entry point.
 */
/**
 * A callable program, or a declaration checked with `inspect`, `implement` and `bind`. A step reads its delivery with `Step`.
 *
 * @category programs
 */
export * as Program from "./Program.ts";

/**
 * A state: `make`.
 *
 * @category programs
 */
export * as State from "./State.ts";

/**
 * A tool: `make` and `Key`.
 *
 * @category programs
 */
export * as Tool from "./Tool.ts";

export {
  /**
   * The journal service, and `Journal.layerMemory`.
   *
   * @category services
   */
  Journal,
} from "./Journal.ts";

export {
  /**
   * The process service: `startChild`, `terminateChild`, `whereis`, `send`, `monitor` and `demonitor`, as tools inside a step and as a
   * plain service outside one, the process name, pid, place, exit reason, ref and down message schemas, `Process.layerMemory`, every child in
   * one place in memory, and a process's own timers: `startTimer`, `cancelTimer` and the `Timeout` message, whose ref is the same `Ref` a
   * monitor answers.
   *
   * @category services
   */
  Process,
} from "./Process.ts";

export {
  /**
   * The Supervisor service, which records each restart and each stop of a supervised program. `@kalfa/program/memory` keeps them in memory.
   *
   * @category services
   */
  Supervisor,
} from "./Supervisor.ts";
