/**
 * What a project answers with when it does not take a change, what sign-in answers with when it admits no sender, what Membership answers with when its
 * log could not answer, and what an authorize on another site answers with when it gives no account.
 *
 * **Details**
 *
 * A refusal goes to whoever sent the change, so it says nothing the sender did not already know: no body, no signature, no key text.
 * `IdentityUnavailable` holds one of the Ledger's own three failures as its `reason`, which is also its `cause`, so a caller catches it with
 * `Effect.catchReason("IdentityUnavailable", "BadRow", ...)` and tells the one a retry cannot help from the two it can. This file is the one place the core
 * imports the Ledger, and it takes only those three classes (decision 0091).
 */
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Redacted, Schema } from "effect";

import { KeyId, Site } from "./Ids.ts";

/**
 * The thirty-seven reasons a change is refused: the project's thirty-six, and `NotAdmitted`, an admission of a log on the Ledger said no.
 *
 * @category models
 */
export const Reason = Schema.Literals([
  "NotAChange",
  "NotCreated",
  "AlreadyCreated",
  "OtherProject",
  "UnknownKey",
  "KeyOut",
  "AgentLeft",
  "BadSignature",
  "NotHuman",
  "KeyKnown",
  "NotIn",
  "SelfRevoke",
  "SheetNotRevoked",
  "AgentKnown",
  "NameTaken",
  "UnknownInvite",
  "UnknownAgent",
  "NotSummoned",
  "InviteExpired",
  "InviteTaken",
  "NotAccepted",
  "WrongKind",
  "NoSheet",
  "SheetCarried",
  "OtherHuman",
  "HumanKnown",
  "AccountKnown",
  "SiteLinked",
  "UnknownHuman",
  "NoDevice",
  "DeviceCarried",
  "SeenAhead",
  "KeysChanged",
  "NoSender",
  "OtherSender",
  "PasskeyRequired",
  "NotAdmitted",
]);

export type Reason = typeof Reason.Type;

/** A failed passkey proof. The refusal carries no assertion, reason or credential. */
export class PresenceRefused extends Schema.TaggedError<
  PresenceRefused,
  { readonly brand: unique symbol }
>()("PresenceRefused", {}) {}

/**
 * A change the project does not take, and why.
 *
 * @category refusals
 */
export class ChangeRefused extends Schema.TaggedError<
  ChangeRefused,
  { readonly brand: unique symbol }
>()("ChangeRefused", { reason: Reason }) {}

/**
 * Typed words that are no sheet: not 12 words, a word not on the list, or a checksum that fails. It holds which check failed, and no word.
 *
 * @category refusals
 */
export class WordsRefused extends Schema.TaggedError<
  WordsRefused,
  { readonly brand: unique symbol }
>()("WordsRefused", {
  reason: Schema.Literals(["count", "unknown", "checksum"]),
}) {}

/**
 * The membership log could not answer: the reason is one of the Ledger's own failures, which is also the error's cause.
 *
 * @category failures
 */
export class IdentityUnavailable extends Schema.TaggedError<
  IdentityUnavailable,
  { readonly brand: unique symbol }
>()("IdentityUnavailable", { reason: Schema.Union([Unreachable, StorageFailed, BadRow]) }) {
  override readonly cause = this.reason;

  override get message(): string {
    return `identity could not be read: ${this.reason._tag}`;
  }

  /** A kept change that cannot be read back as part of the project: a retry never helps. Its cause is hidden. */
  static badRow(cause: unknown): IdentityUnavailable {
    return new IdentityUnavailable({ reason: new BadRow({ cause: Redacted.make(cause) }) });
  }
}

/**
 * A sign-in refused: one answer for every reason, a signature that does not check, a key that is out or a key that never signs in, so it never tells who is in.
 *
 * @category refusals
 */
export class SignInRefused extends Schema.TaggedError<
  SignInRefused,
  { readonly brand: unique symbol }
>()("SignInRefused", {}) {
  override get message(): string {
    return "sign-in refused";
  }
}

/**
 * A key that proved it holds its private key at sign-in, and that the project never had, in or out. The gateway keeps its connection waiting.
 *
 * @category refusals
 */
export class UnknownKey extends Schema.TaggedError<UnknownKey, { readonly brand: unique symbol }>()(
  "UnknownKey",
  {
    key: KeyId,
  },
) {}

/**
 * An authorize that gave no account: the person said no on the site (`denied`), or the code ran out first (`expired`). It is final: run it again. It holds the
 * site and the reason, and no code, address or token.
 *
 * @category refusals
 */
export class NotAuthorized extends Schema.TaggedError<
  NotAuthorized,
  { readonly brand: unique symbol }
>()("NotAuthorized", {
  site: Site,
  reason: Schema.Literals(["denied", "expired"]),
}) {}

/**
 * The site could not answer an authorize: it could not be reached, or it said to slow down. A retry may help. It holds the site and the reason, and no code,
 * address or token.
 *
 * @category failures
 */
export class AccountsUnavailable extends Schema.TaggedError<
  AccountsUnavailable,
  { readonly brand: unique symbol }
>()("AccountsUnavailable", {
  site: Site,
  reason: Schema.Literals(["unreachable", "rateLimited"]),
}) {}

/**
 * The site said no to our app itself, not to the person: no retry helps until whoever runs the app fixes it. `switchedOff`: device flow is off in the app's
 * settings on the site. `unknownApp`: the site does not know the client id we run with. `unexpected`: the site answered in a way this kalfa does not read.
 * It holds the site and the reason, and no code, address, token or client id.
 *
 * @category refusals
 */
export class AppRefused extends Schema.TaggedError<AppRefused, { readonly brand: unique symbol }>()(
  "AppRefused",
  {
    site: Site,
    reason: Schema.Literals(["switchedOff", "unknownApp", "unexpected"]),
  },
) {}

/**
 * The device could not sign: it holds no key of kind `human` under its name (`missing`), or its key store did not sign (`failed`). It holds no key, no bytes
 * and no cause text.
 *
 * @category failures
 */
export class DeviceUnavailable extends Schema.TaggedError<
  DeviceUnavailable,
  { readonly brand: unique symbol }
>()("DeviceUnavailable", {
  reason: Schema.Literals(["missing", "failed"]),
}) {}
