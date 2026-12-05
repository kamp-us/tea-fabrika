// The laws every Ledger passes, as test support: each provider's tests run them, and no entry point ships them. Each group lives in `./laws/`, one file each, and this file hands them on; each file's header names its laws.
// A runner gives a `Subject`: how to make an empty ledger of its own kind with some settings, given as the Ledger and the RemoteLedger, or a `RemoteSubject`,
// which gives the RemoteLedger alone, as a client over a connection has it. `suite`, `waits`, `follows` and `streams` take a `RemoteSubject`, so a stub runs them.
// `transactions`, `spans` and `stamps` need the Ledger itself; `admissions` and `admissionSpans` take an `AdmissionSubject`. A ledger that passes these
// answers as every other one does, through any stub or connection.
// Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached in every run.
export { type AdmissionSubject, admissions } from "./laws/admissions.test-support.ts";
export { admissionSpans } from "./laws/admission-spans.test-support.ts";
export type { RemoteSubject, Subject, SuiteOptions } from "./laws/common.test-support.ts";
export { follows } from "./laws/follows.test-support.ts";
export { spans } from "./laws/spans.test-support.ts";
export { stamps } from "./laws/stamps.test-support.ts";
export { streams } from "./laws/streams.test-support.ts";
export { suite } from "./laws/suite.test-support.ts";
export { transactions } from "./laws/transactions.test-support.ts";
export { waits } from "./laws/waits.test-support.ts";
