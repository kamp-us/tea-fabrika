/**
 * Who opened a change request: a host account, or the ghost when the host no longer has that account.
 *
 * **Details**
 *
 * The ghost holds no id, name or login, so nothing can be granted, mentioned or sent to it: a program that wants a `HostAccount` from an author
 * matches the `Account` case. Two ghosts are equal, and two accounts are equal by id. A deleted author is not a missing one: the host says someone
 * stood there, so the ghost is a case of its own and never an empty `Option`.
 */
import { Schema } from "effect";

import { HostAccount } from "./HostAccount.ts";

/**
 * An author the host has: the host account that opened it.
 *
 * @category models
 */
export class Account extends Schema.TaggedClass<Account, { readonly brand: unique symbol }>()(
  "Account",
  {
    account: HostAccount,
  },
) {}

/**
 * The stand-in for an author the host no longer has. It holds nothing.
 *
 * @category models
 */
export class Ghost extends Schema.TaggedClass<Ghost, { readonly brand: unique symbol }>()(
  "Ghost",
  {},
) {}

/**
 * Schema for an author: an account or the ghost. Match it with `Author.match`.
 *
 * @category models
 */
export const Author = Schema.Union([Account, Ghost]).pipe(Schema.toTaggedUnion("_tag"));

export type Author = typeof Author.Type;

/**
 * The ghost, one value.
 *
 * @category models
 */
export const ghost: Ghost = new Ghost({});
