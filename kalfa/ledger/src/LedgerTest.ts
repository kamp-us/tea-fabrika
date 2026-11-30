// The laws every Ledger passes, exported as `/test`. Each group lives in `./laws/`, one file each, and this file hands them on.
// A runner gives a `Subject`: how to make an empty ledger of its own kind with some settings, given as the Ledger and the RemoteLedger, or a `RemoteSubject`,
// which gives the RemoteLedger alone, as a client over a connection has it. `suite` (A1 to A6, B1, B2, B4, C1 to C3, K1 to K4, X4, L1, L2), `waits` (W1 to W5) and
// `streams` (N1 to N5) take a `RemoteSubject`, so a stub runs them. `transactions` (G1, T2 to T7, T10, T12, L4), `spans` (S1 to S6, T8, T9, X1, X2, L3) and `stamps`
// (H3 to H9) need the Ledger itself; `admissions` (R3 to R11) and `admissionSpans` (R12, R13) take an `AdmissionSubject`. A ledger that passes these answers as
// every other one does, through any stub or connection.
// Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached in every run.
export { type AdmissionSubject, admissions } from "./laws/admissions.ts";
export { admissionSpans } from "./laws/admission-spans.ts";
export type { RemoteSubject, Subject, SuiteOptions } from "./laws/common.ts";
export { spans } from "./laws/spans.ts";
export { stamps } from "./laws/stamps.ts";
export { streams } from "./laws/streams.ts";
export { suite } from "./laws/suite.ts";
export { transactions } from "./laws/transactions.ts";
export { waits } from "./laws/waits.ts";
