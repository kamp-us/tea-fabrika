/**
 * Admissions: each package or the app adds a rule that lets an entry in or refuses it, inside the append, so what the rule appends commits with the entry.
 *
 * **Details**
 *
 * A package declares a plain Effect tag whose service is a `LedgerAdmission`, and gives its Layer with `Layer.succeed` or `Layer.effect`. The app hands a
 * provider's layer the list of tags, in its order: `MemoryLedger.layer(settings, [Identity, Quota])`. Every admission must let the entry in, and the first
 * refusal fails the append as `AdmissionRefused` with the tag's key and the reason, keeping nothing.
 */
import type { Context, Result } from "effect";

import type { Entry, Revision } from "./Entry.ts";
import type { Transaction } from "./Ledger.ts";

/**
 * An entry on its way in: the stream, id, type, body and metadata it will be kept with, before the Ledger gives it a place. What an admission is asked about.
 *
 * @category models
 */
export type Incoming = Pick<Entry, "stream" | "id" | "type" | "body" | "metadata">;

/**
 * The stream revision committed before this atomic change, and a key unique to this provider.
 * Only valid inside this admission. Without it, read the whole stream.
 *
 * @category models
 */
export type Prefix = (stream: string) => {
  readonly ledger: object;
  readonly committed: Revision;
};

/**
 * One admission's rule: synchronous, inside the append's transaction. `Result.void` lets the entry in; a failure refuses it, with its reason as short text a
 * person reads. Anything thrown is the package's defect, and so is an answer that is no `Result`.
 *
 * @category models
 */
export type Admit = (
  entry: Incoming,
  tx: Transaction,
  prefix?: Prefix,
) => Result.Result<void, string>;

/**
 * What an admission's tag gives. A package declares `class Quota extends Context.Service<Quota, LedgerAdmission>()("app/Quota") {}`.
 *
 * @category models
 */
export interface LedgerAdmission {
  readonly admit: Admit;
}

/**
 * Any admission a provider's layer takes. Its `key` is the admission's name in `AdmissionRefused`.
 *
 * @category models
 */
export interface AnyAdmission extends Context.Key<unknown, LedgerAdmission> {}
