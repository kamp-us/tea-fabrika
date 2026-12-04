/**
 * The test entry point of `@kalfa/program`: the laws every journal passes.
 *
 * **Details**
 *
 * `suite` is the laws, J1 to J6, as one Vitest `describe` block: a journal's own test file calls it with a fresh layer for each run. It
 * imports Vitest, so only a test imports this entry point.
 */
export { type Subject, type SuiteOptions, suite } from "./laws/journal.ts";
