// The laws every Ledger passes, exported as `/test`. Each group lives in `./laws/`, one file each, and this file hands them on; each file's header names its laws.
// A runner gives a `Subject`: how to make an empty ledger of its own kind with some settings, given as the Ledger and the RemoteLedger, or a `RemoteSubject`,
// which gives the RemoteLedger alone, as a client over a connection has it. `suite`, `waits`, `follows` and `streams` take a `RemoteSubject`, so a stub runs them.
// `transactions`, `spans` and `stamps` need the Ledger itself; `admissions` and `admissionSpans` take an `AdmissionSubject`. A ledger that passes these
// answers as every other one does, through any stub or connection.
// Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached in every run.
export { type AdmissionSubject, admissions } from "./laws/admissions.ts";
export { admissionSpans } from "./laws/admission-spans.ts";
export type { RemoteSubject, Subject, SuiteOptions } from "./laws/common.ts";
export { follows } from "./laws/follows.ts";
export { spans } from "./laws/spans.ts";
export { stamps } from "./laws/stamps.ts";
export { streams } from "./laws/streams.ts";
export { suite } from "./laws/suite.ts";
export { transactions } from "./laws/transactions.ts";
export { waits } from "./laws/waits.ts";
