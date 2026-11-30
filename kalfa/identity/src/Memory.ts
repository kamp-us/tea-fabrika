/**
 * The `@kalfa/identity/memory` entry point: a membership log and an `Accounts` site, each kept in the process.
 *
 * **Details**
 *
 * `make` and `layer` give a new, empty membership log; `accounts(site)` gives a new memory site and `MemorySite`, the control that scripts what it answers.
 * It imports no package of this repository.
 */
// oxlint-disable-next-line no-restricted-imports -- this file is the /memory entry point the ban guards, so it re-exports the memory log by design.
export { layer, make } from "./MemoryLog.ts";
export { accounts, MemorySite, type Scripted } from "./MemoryAccounts.ts";
