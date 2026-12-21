/**
 * The `@kalfa/identity/test` entry point: the laws every membership log passes (`suite`), the sender admission law (`admissions`), the laws every `Accounts`
 * adapter passes (`accounts`), and the laws of the link flow over an adapter (`linkLaws`).
 *
 * **Details**
 *
 * A runner calls each from a test file of its own, with a subject that builds what it tests. It imports no package of this repository.
 */
export { accounts, type AccountsSubject, type Scripted } from "./AccountsTest.ts";
export { linkLaws } from "./LinkTest.ts";
export {
  type AdmissionSubject,
  admissions,
  type Subject,
  suite,
  type SuiteOptions,
} from "./MembershipTest.ts";
