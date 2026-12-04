/**
 * The Cloudflare entry point of `@kalfa/ledger`: the Ledger in a Durable Object of its own, and the stub every other object reaches it through.
 *
 * **Details**
 *
 * The package gives the Ledger object's whole class: `LedgerObject(settings, admissions)` is a class an app extends, exports and binds as a SQLite Durable
 * Object, and its objects answer the four `Calls`, each taking data and answering a promise of data. An app that writes its own class builds `layer`, the
 * full Ledger on the object's own storage, and answers what `serve` gives. Every other object provides `stub` of the class's namespace, a RemoteLedger with
 * no transaction, so a transaction and every admission run in the Ledger object only (decisions 0076 and 0090). It reaches the platform through the
 * platform's own module and types, with nothing of Alchemy (decision 0110).
 */
export {
  type Admissions,
  type Calls,
  layer,
  type LedgerClass,
  LedgerObject,
  ROW_LIMIT,
  serve,
  type Storage,
} from "./LedgerObject.ts";

export { stub } from "./Stub.ts";
