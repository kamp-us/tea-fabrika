// Y9, the link's types: what `behind` and `accounts` answer, the fields of a link, an outside account and the `linked` change, that no value the port
// answers has a token, and the calls of `Membership` and `Accounts`. They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run:
// each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines and takes its values as
// parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Option } from "effect";

import type { Accounts, Authorizing, OutsideAccount } from "./Accounts.ts";
import type * as Change from "./Change.ts";
import type * as Ids from "./Ids.ts";
import type { Link } from "./Key.ts";
import type { Membership } from "./Membership.ts";
import type { Project } from "./Project.ts";

type Show = Extract<Authorizing, { readonly _tag: "show" }>;

type Authorized = Extract<Authorizing, { readonly _tag: "authorized" }>;

// Y9. Plant: add `links` to `Membership` (the Membership line fails); add `token` to `Authorizing.authorized` (its token line fails); answer `behind` as an
// Effect (its line fails).
const linkTypes = (
  project: Project,
  human: Ids.HumanId,
  account: OutsideAccount,
  key: Ids.KeyId,
) => {
  expectTypeOf(project.behind(account)).toEqualTypeOf<Option.Option<Ids.HumanId>>();
  expectTypeOf(project.accounts(human)).toEqualTypeOf<ReadonlyArray<OutsideAccount>>();
  expectTypeOf(project.behind(account)).not.toExtend<Effect.Effect<unknown, unknown, unknown>>();
  expectTypeOf(project.accounts(human)).not.toExtend<Effect.Effect<unknown, unknown, unknown>>();
  expectTypeOf(project.links).toEqualTypeOf<ReadonlyArray<Link>>();

  // A link, an account and a `linked` hold exactly these fields: no token, no login, no human the signer did not sign as.
  expectTypeOf<keyof Link>().toEqualTypeOf<"account" | "human" | "linkedBy">();
  expectTypeOf<Link["human"]>().toEqualTypeOf<Ids.HumanId>();
  expectTypeOf<Link["linkedBy"]>().toEqualTypeOf<Ids.KeyId>();
  expectTypeOf<keyof OutsideAccount>().toEqualTypeOf<"site" | "id">();
  expectTypeOf<OutsideAccount["site"]>().toEqualTypeOf<Ids.Site>();
  expectTypeOf<OutsideAccount["id"]>().toEqualTypeOf<Ids.AccountId>();
  expectTypeOf<keyof typeof Change.Linked.Type>().toEqualTypeOf<"_tag" | "project" | "account">();

  // No value the port answers has a token.
  expectTypeOf<"token" extends keyof Show ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<"token" extends keyof Authorized ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<"token" extends keyof OutsideAccount ? true : false>().toEqualTypeOf<false>();
  expectTypeOf<keyof Authorized>().toEqualTypeOf<"_tag" | "account">();
  expectTypeOf<Authorizing["_tag"]>().toEqualTypeOf<"show" | "authorized">();

  // The calls: Membership gains none, and Accounts is a site and one stream.
  expectTypeOf<keyof Membership["Service"]>().toEqualTypeOf<"view" | "changes" | "submit">();
  expectTypeOf<keyof Accounts["Service"]>().toEqualTypeOf<"site" | "authorize">();

  // @ts-expect-error a site is no plain text: only the schema makes one
  const plainSite: OutsideAccount = { site: "github", id: 1 };
  // @ts-expect-error a link's human is a HumanId, not a key
  const keyHuman: Link = { account, human: key, linkedBy: key };

  return [plainSite, keyHuman];
};

it("Y9 type: behind answers an Option of a HumanId and accounts a ReadonlyArray of OutsideAccount, neither an Effect; a link, an account and a linked hold exactly their fields; no value of Authorizing or OutsideAccount has a token; Membership's calls are exactly view, changes and submit, and Accounts' are site and authorize", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(linkTypes).toBeFunction();
});
