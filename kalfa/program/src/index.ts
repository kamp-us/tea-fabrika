/**
 * The root entry point of `@kalfa/program`: a program with named states, run as a stream on a journal.
 *
 * **Details**
 *
 * The core on the memory journal: an init runs once before the first message, each step reads its message's delivery id and metadata, a
 * typed error of a step keeps the process going, and a defect ends it. Recovery, tools and the ledger journal come in later tickets.
 */
/**
 * A program: `make`, `init`, `inputs` and `outputs`, and a step's delivery: `Step`, `DeliveryId`, `Metadata` and `deliver`.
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
