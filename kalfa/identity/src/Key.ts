/**
 * A key of a project: what it acts as, whose it is, how it came in and whether it is still in; a human and how they joined; an invite and where it stands;
 * an agent of a project, keyed or summoned; and a human's link to an account on another site.
 */
import { type Array as Arr, type Option, Schema } from "effect";

import type { OutsideAccount } from "./Accounts.ts";
import { type AgentId, type AgentName, type HumanId, KeyId, PasskeyId } from "./Ids.ts";
import { Base64UrlText } from "./internal/webauthn.ts";

/** Facts attested at registration and kept by the signed grant. */
export const Registration = Schema.Struct({
  credential: Base64UrlText,
  backupEligible: Schema.Boolean,
  backedUp: Schema.Boolean,
}).check(
  Schema.makeFilter((registration) => !registration.backedUp || registration.backupEligible),
);
export type Registration = typeof Registration.Type;

/**
 * What a key acts as.
 *
 * @category models
 */
export const Kind = Schema.Literals([
  "human",
  "window",
  "agent",
  "computer",
  "command",
  "passkey",
  "recovery",
]);

export type Kind = typeof Kind.Type;

/**
 * How a key came into the project: with the project's created change, granted by a key, or let in by an `added` this key signed (a sheet, or a key of kind
 * `human`).
 *
 * @category models
 */
export const Origin = Schema.TaggedUnion({
  created: {},
  granted: { grantedBy: KeyId },
  added: { addedBy: KeyId },
});

export type Origin = typeof Origin.Type;

/**
 * Whether a key is in, out by a revoke (who signed it, and the key it named: the key itself or the key that let this one in), out because its human started
 * over (the key that granted the new device, and the invite it named), out because its human recovered with a sheet, a sheet spent on the device it let in,
 * a sheet a new one replaced (the key that signed, and the new sheet), or a client key its client rotated (the next key, which took its place).
 *
 * @category models
 */
export const State = Schema.TaggedUnion({
  in: {},
  out: { revokedBy: KeyId, revokedKey: Schema.Union([KeyId, PasskeyId]) },
  startedOver: { startedOverBy: KeyId, invite: KeyId },
  recovered: { sheet: KeyId },
  spent: { device: KeyId },
  replaced: { replacedBy: KeyId, sheet: KeyId },
  rotated: { next: KeyId },
});

export type State = typeof State.Type;

/**
 * A key of a project. A key that is out stays in the project forever.
 *
 * @category models
 */
export type Key = {
  readonly human: HumanId;
  readonly origin: Origin;
  readonly state: State;
} & (
  | { readonly id: KeyId; readonly kind: Exclude<Kind, "passkey"> | "hands" }
  | {
      readonly id: PasskeyId;
      readonly kind: "passkey";
      readonly passkey: Registration;
      readonly join: number;
    }
);

/**
 * How a human came in: with the project, or by an invite, with who invited and who granted the key it brought.
 *
 * @category models
 */
export const Join = Schema.TaggedUnion({
  created: {},
  invited: { invite: KeyId, invitedBy: KeyId, grantedBy: KeyId },
});

export type Join = typeof Join.Type;

/**
 * A human of a project and every time they joined, oldest first. A human who started over has one more join.
 *
 * @category models
 */
export interface Human {
  readonly id: HumanId;
  readonly joins: Arr.NonEmptyReadonlyArray<Join>;
}

/**
 * The kinds of key an invite for a key of one's own may bring: never `agent`, `passkey` or `recovery`.
 *
 * @category models
 */
export const OwnKind = Schema.Literals(["human", "window", "computer", "command"]);

export type OwnKind = typeof OwnKind.Type;

/**
 * What an invite brings: a new human, the same human back (they start over), or one more key of the inviter's own.
 *
 * @category models
 */
export const Brings = Schema.TaggedUnion({
  newHuman: {},
  sameHuman: {},
  ownKey: { kind: OwnKind },
});

export type Brings = typeof Brings.Type;

/**
 * Where an invite stands: open, accepted by one key (its kind, and the sheet it carried for a human), or granted, by the key named here.
 *
 * @category models
 */
export const InviteState = Schema.TaggedUnion({
  open: {},
  accepted: {
    key: KeyId,
    kind: Schema.Union([OwnKind, Schema.Literal("hands")]),
    sheet: Schema.Option(KeyId),
  },
  granted: {
    key: KeyId,
    kind: Schema.Union([OwnKind, Schema.Literal("hands")]),
    sheet: Schema.Option(KeyId),
    grantedBy: KeyId,
  },
});

export type InviteState = typeof InviteState.Type;

/**
 * An invite of a project: its id (the invite key's public key), the human it makes, brings back or adds a key to, what it brings, the key that made it, the
 * time its change was kept, and where it stands. It may be accepted until one day after `invitedAt`. An invite stays in the project forever.
 *
 * @category models
 */
export interface Invite {
  readonly id: KeyId;
  readonly human: HumanId;
  readonly brings: Brings | { readonly _tag: "ownKey"; readonly kind: "hands" };
  readonly invitedBy: KeyId;
  /** The `keptAt` of its `invited` change, in milliseconds since 1970. */
  readonly invitedAt: number;
  readonly state: InviteState;
}

/**
 * An agent that dials in on its own with a key of kind `agent`, let in by a grant. It is here while its key is in; a rotate moves it to the next key.
 */
interface Keyed {
  readonly _tag: "keyed";
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  /** Always some: the key it signs in with. */
  readonly key: Option.Option<KeyId>;
}

/**
 * An agent a key of kind `human` summoned with a `joined`. It holds no key. It is here while the key that summoned it is in and no `left` named it.
 */
interface Summoned {
  readonly _tag: "summoned";
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  /** Only none fits: a summoned agent holds no key (decision 1787). */
  readonly key: Option.Option<never>;
  readonly summonedBy: KeyId;
  /** The key that signed its `left`, once one did. */
  readonly leftBy: Option.Option<KeyId>;
}

/**
 * An agent of a project: keyed or summoned, with its id, never used again, its name, the human it acts for, and its key, if it holds one. An agent stays in
 * the project forever, as a key does.
 *
 * @category models
 */
export type Agent = Keyed | Summoned;

/**
 * A human's link to an account on another site, and the key of kind `human` that signed its `linked`. It is here while that key is in, so it goes when the key
 * goes out. A link stays in the project forever, here or gone.
 *
 * @category models
 */
export interface Link {
  readonly account: OutsideAccount;
  readonly human: HumanId;
  readonly linkedBy: KeyId;
}
