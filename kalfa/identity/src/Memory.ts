/**
 * The `@kalfa/identity/memory` entry point: a membership log and an `Accounts` site, each kept in the process.
 *
 * **Details**
 *
 * `make` and `layer` give a new, empty membership log; `accounts(site)` gives a new memory site and `MemorySite`, the control that scripts what it answers.
 * It imports no package of this repository.
 */
export { layer, make } from "./MemoryLog.ts";
export { accounts, MemorySite, type Scripted } from "./MemoryAccounts.ts";
