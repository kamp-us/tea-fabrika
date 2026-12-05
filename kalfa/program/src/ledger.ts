/**
 * The ledger entry point of `@kalfa/program`: the journal, the processes and the Supervisor's records, each kept on the Ledger.
 *
 * **Details**
 *
 * Each asks only for the `RemoteLedger`, so it runs the same over a connection as in memory. `JournalLedger.layer()` gives the `Journal`,
 * `ProcessLedger.layer({ place })` gives `Process` with each life's facts on `processes/<process name>` and each process's input on
 * `inbox/<process name>`, which `InboxLedger.LiveNameAdmission` guards inside the Ledger, and `SupervisorLedger.layer` gives the
 * `Supervisor` with its records on `supervisor/<process name>`. `ProcessLedger.readRegistry` lists every live process on the ledger.
 */
/**
 * The inbox on the Ledger: `streamOf`, Program's `LiveNameAdmission` and its `admission` layer, and Program's `Stamp`, its `stamp` layer and its
 * `Slot`.
 *
 * @category layers
 */
export * as InboxLedger from "./InboxLedger.ts";

/**
 * The journal on the Ledger: `layer`, its `Settings` and `ProgramUnavailable`.
 *
 * @category layers
 */
export * as JournalLedger from "./JournalLedger.ts";

/**
 * Processes on the Ledger: `layer`, `readRegistry`, `streamOf` and the fact schemas.
 *
 * @category layers
 */
export * as ProcessLedger from "./ProcessLedger.ts";

/**
 * The Supervisor's records on the Ledger: `layer` and `streamOf`.
 *
 * @category layers
 */
export * as SupervisorLedger from "./SupervisorLedger.ts";
