/**
 * What a host account is: a name the host knows, a person's or the bot's, by the host's own numeric id.
 *
 * **Details**
 *
 * Two accounts are the same when their ids are. The name is only shown, since a login can be renamed and the id cannot. An account whose
 * host did not say whether it is a person or a bot has no `kind`, and nothing guesses one.
 */
import { Equal, Hash, Schema } from "effect";

/**
 * Schema for the host's own number of an account: a whole number above 0.
 *
 * @category models
 */
export const AccountId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/AccountId"),
);

export type AccountId = typeof AccountId.Type;

/**
 * Schema for whether the host says an account is a person or a bot.
 *
 * @category models
 */
export const AccountKind = Schema.Literals(["person", "bot"]);

export type AccountKind = typeof AccountKind.Type;

/**
 * A name the host knows. Two are the same when their ids are; `name` is only shown. `kind` is absent when the host did not say it.
 *
 * @category models
 */
export class HostAccount extends Schema.Class<HostAccount, { readonly brand: unique symbol }>(
  "@kalfa/codehost/HostAccount",
)({ id: AccountId, name: Schema.String, kind: Schema.optionalKey(AccountKind) }) {
  [Equal.symbol](that: Equal.Equal): boolean {
    return Schema.is(HostAccount)(that) && that.id === this.id;
  }

  [Hash.symbol](): number {
    return Hash.number(this.id);
  }
}
