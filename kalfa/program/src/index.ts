/**
 * The root entry point of `@kalfa/program`: a program with named states, run as a stream on a journal.
 *
 * **Details**
 *
 * This is the first slice: the core on the memory journal. Init, typed errors that keep a process going, recovery, tools and the ledger
 * journal come in later tickets.
 */
/**
 * A program: `make`, `inputs` and `outputs`.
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

export {
  /**
   * The journal service, and `Journal.layerMemory`.
   *
   * @category services
   */
  Journal,
} from "./Journal.ts";
