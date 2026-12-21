// TY1, the link flow's types: what `link` needs and fails with, and the fields of what it gives. They are checked by the compiler (`tsc`, and the root
// `typecheck`), not by a test run: each line below is a mistake the plan names, and it must stay a compile error. The helper holds the law's lines, and its
// `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Redacted, Stream } from "effect";

import type { Accounts, OutsideAccount } from "./Accounts.ts";
import type { Device } from "./Device.ts";
import type {
  AccountsUnavailable,
  AppRefused,
  ChangeRefused,
  DeviceUnavailable,
  IdentityUnavailable,
  NotAuthorized,
} from "./Errors.ts";
import type { Revision } from "./Ids.ts";
import type { link, Linking } from "./Linking.ts";
import type { Membership } from "./Membership.ts";

type Show = Extract<Linking, { readonly _tag: "show" }>;

type Linked = Extract<Linking, { readonly _tag: "linked" }>;

// TY1. Plant: add `token: Schema.Redacted(Schema.String)` to `linked` (its keys line fails); have `link` yield `FileSystem.FileSystem` (its needs line
// fails); leave `AppRefused` out of `Accounts`' authorize (the authorize line fails, and `GitHubAccounts.ts` no longer compiles).
const flowTypes = (flow: typeof link) => {
  expectTypeOf<Stream.Services<typeof flow>>().toEqualTypeOf<Accounts | Membership | Device>();
  expectTypeOf<Stream.Error<typeof flow>>().toEqualTypeOf<
    | NotAuthorized
    | AccountsUnavailable
    | AppRefused
    | ChangeRefused
    | IdentityUnavailable
    | DeviceUnavailable
  >();
  expectTypeOf<Stream.Error<Accounts["Service"]["authorize"]>>().toEqualTypeOf<
    NotAuthorized | AccountsUnavailable | AppRefused
  >();
  expectTypeOf<Stream.Success<typeof flow>>().toEqualTypeOf<Linking>();
  expectTypeOf<Linking["_tag"]>().toEqualTypeOf<"show" | "linked">();
  expectTypeOf<keyof Show>().toEqualTypeOf<"_tag" | "code" | "address">();
  expectTypeOf<keyof Linked>().toEqualTypeOf<"_tag" | "account" | "revision">();
  expectTypeOf<Show["code"]>().toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf<Linked["account"]>().toEqualTypeOf<OutsideAccount>();
  expectTypeOf<Linked["revision"]>().toEqualTypeOf<Revision>();
  expectTypeOf<keyof Device["Service"]>().toEqualTypeOf<"key" | "sign">();
};

it("TY1 type: link needs exactly Accounts, Membership and Device, fails with exactly NotAuthorized, AccountsUnavailable, AppRefused, ChangeRefused, IdentityUnavailable and DeviceUnavailable, its site's authorize with exactly NotAuthorized, AccountsUnavailable and AppRefused, and gives Linking, whose show has exactly _tag, code (redacted) and address and whose linked has exactly _tag, account and revision", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(flowTypes).toBeFunction();
});
