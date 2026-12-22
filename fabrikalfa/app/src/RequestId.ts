/**
 * How a bot write's request is named: the asker's own id for it, and the keyed digest the service keeps in place of its contents.
 */
import { EntryId } from "@kalfa/ledger";
import { Schema } from "effect";

/**
 * The id an asker makes for one bot write before its first send, and sends again with every retry. It has the Ledger's own id shape. It is
 * kept and shown in the open, so it holds nothing private.
 *
 * @category models
 */
export const RequestId = EntryId.pipe(Schema.brand("fabrikalfa/RequestId"));

export type RequestId = typeof RequestId.Type;

/**
 * The HMAC-SHA-256 of a request's contents under the Worker's digest key, as 64 lowercase hex digits.
 *
 * @category models
 */
export const RequestDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("fabrikalfa/RequestDigest"),
);

export type RequestDigest = typeof RequestDigest.Type;

/**
 * A request as a write start names it: its id and its digest, never one without the other.
 *
 * @category models
 */
export const Identified = Schema.Struct({ id: RequestId, digest: RequestDigest });

export type Identified = typeof Identified.Type;
