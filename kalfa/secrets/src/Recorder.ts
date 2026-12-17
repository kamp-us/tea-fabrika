/**
 * What a use of a secret leaves behind: a fact a recorder writes, and the slot that takes it.
 *
 * **Details**
 *
 * A fact says the name, the store and the version of one use, and never a value. It is a Schema, so a ledger saves exactly those
 * fields and refuses a name, a store id or a version that is none when it reads them back.
 */
import { Context, type Effect, Schema } from "effect";

import type * as Errors from "./Errors.ts";
import * as Name from "./Name.ts";

/**
 * A secret's value was fetched.
 *
 * @category facts
 */
export class Fetched extends Schema.TaggedClass<Fetched, { readonly brand: unique symbol }>()(
  "Fetched",
  {
    name: Name.SecretName,
    store: Name.StoreId,
    version: Name.Version,
  },
) {}

/**
 * A signing key signed. It holds the version that signed, never the bytes it signed or the signature.
 *
 * @category facts
 */
export class Signed extends Schema.TaggedClass<Signed, { readonly brand: unique symbol }>()(
  "Signed",
  {
    name: Name.SecretName,
    store: Name.StoreId,
    version: Name.Version,
  },
) {}

/**
 * A signing key's name met a version newer than the ones kept, or was rotated: it was replaced.
 *
 * @category facts
 */
export class Rotated extends Schema.TaggedClass<Rotated, { readonly brand: unique symbol }>()(
  "Rotated",
  {
    name: Name.SecretName,
    store: Name.StoreId,
    version: Name.Version,
  },
) {}

/**
 * A generated signing key was made: its first version.
 *
 * @category facts
 */
export class Generated extends Schema.TaggedClass<Generated, { readonly brand: unique symbol }>()(
  "Generated",
  {
    name: Name.SecretName,
    store: Name.StoreId,
    version: Name.Version,
  },
) {}

/**
 * Every kind of fact a use can leave.
 *
 * @category facts
 */
export type Fact = Fetched | Signed | Rotated | Generated;

/**
 * The slot that takes a fact. An app fills it with a ledger, `@kalfa/secrets/ledger`; the memory store fills it with a list, for tests.
 *
 * @category services
 */
export class Recorder extends Context.Service<
  Recorder,
  {
    /** Writes a fact. It fails with its own failure or the Ledger's, and is refused when the Ledger will not keep it. */
    readonly record: (fact: Fact) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;
  }
>()("@kalfa/secrets/Recorder") {}
