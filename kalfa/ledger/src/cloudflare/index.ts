/**
 * The Cloudflare entry point of `@kalfa/ledger`: the Ledger in a Durable Object of its own, and the stub every other object reaches it through.
 *
 * **Details**
 *
 * The app owns the Durable Object class, as Transport's gateway leaves its class to the app. Its class builds `layer`, the full Ledger on the object's own
 * SQLite, and hands the platform what `serve` gives: the four `Calls`, each taking data and answering data. Every other object provides `stub` of that class's
 * namespace, a RemoteLedger with no transaction, so a transaction and every admission run in the Ledger object only (decisions 0076 and 0090). It reaches the
 * platform only through Alchemy (decision 0018), an optional peer: only an app that imports this entry point loads it.
 */
export { type Calls, layer, ROW_LIMIT, serve } from "./LedgerObject.ts";

export { stub } from "./Stub.ts";
