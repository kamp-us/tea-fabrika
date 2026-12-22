/**
 * A project: its humans, its keys, its invites, its agents, keyed and summoned, and its humans' links to accounts on other sites, built only from signed
 * changes.
 *
 * **Details**
 *
 * The constructor is private and takes a token only this module holds, so every project came from `Project.created` and `apply`, and every key from a change
 * that let it in, even for a caller past the types. A project, its lists, every key, its origin and its state, every human and its joins, every invite, what
 * it brings and its state, every agent, and every link and its account are frozen. The calls are plain and answer a `Result` or an `Option`, and `apply` never changes the project it is
 * called on. `apply` takes a kept change: the time it was kept at decides whether an invite is still good, so `apply` never reads a clock and a replay decides
 * the same, and it holds the sender the gateway stamped, so a replay checks a `rotated` as the first try did. The signatures are checked with noble's strict
 * verify, which is synchronous.
 */
import { Array as Arr, Equal, HashMap, Option, Result, Schema } from "effect";

import type { OutsideAccount } from "./Accounts.ts";
import * as Change from "./Change.ts";
import { ChangeRefused, type Reason } from "./Errors.ts";
import {
  type AgentId,
  type AgentName,
  type HumanId,
  KeyId,
  PasskeyId,
  type ProjectId,
  publicKey,
  Revision,
  type Site,
} from "./Ids.ts";
import { text as acceptText } from "./internal/accept.ts";
import { verifiesOnce } from "./internal/proven.ts";
import type { Kept } from "./Kept.ts";
import {
  type Agent,
  type Human,
  type Invite,
  InviteState,
  Join,
  type Key,
  type Link,
  Origin,
  State,
} from "./Key.ts";
import { Sender } from "./Sender.ts";
import type { Signed } from "./Signed.ts";

const encoder = new TextEncoder();

/** How long an invite may be accepted after it was kept: one day, in milliseconds (decision 1786). */
const DAY = 86_400_000;

const refuse = (reason: Reason): Result.Result<never, ChangeRefused> =>
  Result.fail(new ChangeRefused({ reason }));

const CLIENT_KINDS: ReadonlyArray<Key["kind"]> = [
  "window",
  "agent",
  "hands",
  "computer",
  "command",
];

type SigningKey = Exclude<Key, { kind: "passkey" }>;

const signs = (signed: Signed): boolean =>
  verifiesOnce(signed.signature, encoder.encode(signed.body), publicKey(signed.key));

/** The token the constructor takes: not exported, so no caller past the types can make a project. */
const TOKEN: unique symbol = Symbol("@kalfa/identity/Project");

/** A key, frozen with its origin and its state. */
const frozen = (key: Key): Key =>
  Object.freeze({ ...key, origin: Object.freeze(key.origin), state: Object.freeze(key.state) });

/** A human, frozen with its joins and each join. */
const frozenHuman = (human: Human): Human =>
  Object.isFrozen(human)
    ? human
    : Object.freeze({
        ...human,
        joins: Object.freeze(Arr.map(human.joins, (join) => Object.freeze(join))),
      });

/** An invite, frozen with what it brings, its state and the sheet its state names. */
const frozenInvite = (invite: Invite): Invite => {
  if (Object.isFrozen(invite)) {
    return invite;
  }

  const state = InviteState.guards.open(invite.state)
    ? invite.state
    : { ...invite.state, sheet: Object.freeze(invite.state.sheet) };

  return Object.freeze({
    ...invite,
    brings: Object.freeze(invite.brings),
    state: Object.freeze(state),
  });
};

/** An Option frozen when it is some. A none is Effect's one shared value, not the project's, so it is left as it is. */
const frozenOption = <A>(option: Option.Option<A>): Option.Option<A> =>
  Option.isSome(option) ? Object.freeze(option) : option;

/** An agent, frozen with its key and the key that signed its `left`, so no caller can point an agent at another key. */
const frozenAgent = (agent: Agent): Agent => {
  if (Object.isFrozen(agent)) {
    return agent;
  }

  return agent._tag === "keyed"
    ? Object.freeze({ ...agent, key: frozenOption(agent.key) })
    : Object.freeze({ ...agent, leftBy: frozenOption(agent.leftBy) });
};

/** A link, frozen with its own copy of its account, so no change's value is shared with the project. */
const frozenLink = (link: Link): Link =>
  Object.isFrozen(link)
    ? link
    : Object.freeze({ ...link, account: Object.freeze({ ...link.account }) });

/** A list, frozen with each value frozen. A list already frozen came from a project and holds frozen values, so it is kept as the very same list. */
const frozenList = <A>(list: ReadonlyArray<A>, freeze: (each: A) => A): ReadonlyArray<A> =>
  Object.isFrozen(list) ? list : Object.freeze(list.map(freeze));

/** Two accounts are one when the site and the id both are. */
const sameAccount = (one: OutsideAccount, other: OutsideAccount): boolean =>
  one.site === other.site && one.id === other.id;

const isIn = (key: Key): boolean => State.guards.in(key.state);

type Accepted = Extract<Change.KeptChange, { _tag: "accepted" }>;

type Granted = Extract<Change.KeptChange, { _tag: "granted" }>;

type Invited = Extract<Change.KeptChange, { _tag: "invited" }>;

type Added = typeof Change.Added.Type;

type Rotated = typeof Change.Rotated.Type;

type Named = (typeof Change.Joined.Type)["agent"];

/** The state of an invite whose key was accepted or granted: the key, its kind and the sheet it carried. */
type Taken = typeof InviteState.cases.accepted.Type | typeof InviteState.cases.granted.Type;

const isTaken = (state: InviteState): state is Taken => !InviteState.guards.open(state);

/**
 * A project: the humans, the keys, the invites, the agents and the links that signed changes made, in the order they came. A key that is out stays here, and
 * never comes back in, and so does its agent, every invite and every link.
 *
 * @category models
 */
export class Project {
  readonly id: ProjectId;
  readonly humans: ReadonlyArray<Human>;
  readonly keys: ReadonlyArray<Key>;
  /** Every invite, in the order they came, open, accepted or granted. */
  readonly invites: ReadonlyArray<Invite>;
  readonly agents: ReadonlyArray<Agent>;
  /** Every link ever made, here or gone, in the order they came. */
  readonly links: ReadonlyArray<Link>;
  /** How many changes built it: the revision of its newest change in the membership log. `created` gives 1. */
  readonly revision: Revision;
  /** The revision at which each human's keys last changed: a key came in, or one went out. */
  readonly #keysAt: HashMap.HashMap<HumanId, Revision>;

  private constructor(
    token: typeof TOKEN,
    id: ProjectId,
    revision: Revision,
    keysAt: HashMap.HashMap<HumanId, Revision>,
    lists: {
      readonly humans: ReadonlyArray<Human>;
      readonly keys: ReadonlyArray<Key>;
      readonly invites: ReadonlyArray<Invite>;
      readonly agents: ReadonlyArray<Agent>;
      readonly links: ReadonlyArray<Link>;
    },
  ) {
    if (token !== TOKEN) {
      throw new Error("a project is made only by Project.created and apply");
    }

    this.id = id;
    this.revision = revision;
    this.#keysAt = keysAt;
    this.humans = frozenList(lists.humans, frozenHuman);
    this.keys = frozenList(lists.keys, (key) => (Object.isFrozen(key) ? key : frozen(key)));
    this.invites = frozenList(lists.invites, frozenInvite);
    this.agents = frozenList(lists.agents, frozenAgent);
    this.links = frozenList(lists.links, frozenLink);
    Object.freeze(this);
  }

  /** The project a signed `created` starts: its human, the device key of kind `human` and the sheet's key of kind `recovery`. */
  static created(signed: Signed): Result.Result<Project, ChangeRefused> {
    const read = Change.readKept(signed.body);

    if (Result.isFailure(read)) {
      return refuse("NotAChange");
    }

    const change = read.success;

    if (change._tag !== "created") {
      return refuse("NotCreated");
    }

    if (signed.key !== change.device || !signs(signed)) {
      return refuse("BadSignature");
    }

    if (change.device === change.sheet) {
      return refuse("KeyKnown");
    }

    const origin = Origin.cases.created.make({});
    const state = State.cases.in.make({});
    const first = Revision.make(1);

    return Result.succeed(
      new Project(TOKEN, change.project, first, HashMap.make([change.human, first]), {
        humans: [{ id: change.human, joins: [Join.cases.created.make({})] }],
        keys: [
          { id: change.device, kind: "human", human: change.human, origin, state },
          { id: change.sheet, kind: "recovery", human: change.human, origin, state },
        ],
        invites: [],
        agents: [],
        links: [],
      }),
    );
  }

  /** The project with one more kept change, or the reason it is refused. */
  apply(kept: Kept): Result.Result<Project, ChangeRefused> {
    const signed = kept.signed;
    const signer = this.keys.find((key) => key.id === signed.key);

    if (signer === undefined) {
      // Only a change that brings its own new key is signed by a key the project does not have: an accept, and a rotate.
      const read = Change.readKept(signed.body);

      if (Result.isFailure(read)) {
        return refuse("UnknownKey");
      }

      switch (read.success._tag) {
        case "accepted":
          return this.#accept(kept, read.success);
        case "rotated":
          return this.#rotate(kept, read.success);
        default:
          return refuse("UnknownKey");
      }
    }

    if (!State.guards.in(signer.state)) {
      return refuse("KeyOut");
    }

    if (signer.kind === "passkey" || !signs(signed)) {
      return refuse("BadSignature");
    }

    const read = Change.readKept(signed.body);

    if (Result.isFailure(read)) {
      return refuse("NotAChange");
    }

    const change = read.success;

    if (change.project !== this.id) {
      return refuse("OtherProject");
    }

    if (change._tag === "created") {
      return refuse("AlreadyCreated");
    }

    // The accepting key and the next key are new: a key of the project never signs the change that brings it.
    if (change._tag === "accepted" || change._tag === "rotated") {
      return refuse("KeyKnown");
    }

    // The signer's kind picks the path: a sheet recovers, a key of kind human brings a new sheet.
    if (change._tag === "added") {
      switch (signer.kind) {
        case "recovery":
          return this.#recover(signer, change);
        case "human":
          return this.#newSheet(signer, change);
        default:
          return refuse("NotHuman");
      }
    }

    if (signer.kind !== "human") {
      return refuse("NotHuman");
    }

    switch (change._tag) {
      case "granted":
        return change.invite === undefined
          ? this.#grant(signer, change)
          : this.#grantInvited(signer, change, change.invite);
      case "revoked":
        return this.#revoke(signer, change.key);
      case "invited":
        return this.#invite(signer, change, kept.keptAt);
      case "joined":
        return this.#join(signer, change.agent);
      case "left":
        return this.#leave(signer, change.agent);
      case "linked":
        return this.#link(signer, change.account);
    }
  }

  /** The key with this id, in or out. */
  key(id: KeyId | PasskeyId): Option.Option<Key> {
    return Option.fromNullishOr(this.keys.find((key) => key.id === id));
  }

  /** The human with this id. */
  human(id: HumanId): Option.Option<Human> {
    return Option.fromNullishOr(this.humans.find((human) => human.id === id));
  }

  /**
   * The sender a key signs in as: none unless the key is in and of a client kind. A window, computer or command key is that case with its human; an agent's key
   * is its agent.
   */
  sender(id: KeyId | PasskeyId): Option.Option<Sender> {
    return this.key(id).pipe(
      Option.filter(isIn),
      Option.flatMap((key) => {
        switch (key.kind) {
          case "window":
          case "computer":
          case "command":
            return Option.some(Sender.cases[key.kind].make({ key: key.id, actsFor: key.human }));
          case "agent":
            return Option.map(this.#agentOf(key.id), (agent) =>
              Sender.cases.agent.make({
                id: agent.id,
                name: agent.name,
                actsFor: agent.human,
                key: key.id,
              }),
            );
          case "human":
          case "hands":
          case "passkey":
          case "recovery":
            return Option.none();
        }
      }),
    );
  }

  /** Every agent of this human that is here, keyed and summoned, in the order they came. */
  agentsFor(human: HumanId): ReadonlyArray<Agent> {
    return this.agents.filter((agent) => agent.human === human && this.#present(agent));
  }

  /** The sender of this human's agent of this name that is here, or none. A keyed agent's holds its key, as `sender` gives it; a summoned agent's holds none. */
  agent(human: HumanId, name: AgentName): Option.Option<Sender> {
    return Option.fromNullishOr(this.agentsFor(human).find((agent) => agent.name === name)).pipe(
      Option.map((agent) =>
        Option.match(agent.key, {
          onNone: () =>
            Sender.cases.agent.make({ id: agent.id, name: agent.name, actsFor: agent.human }),
          onSome: (key) =>
            Sender.cases.agent.make({ id: agent.id, name: agent.name, actsFor: agent.human, key }),
        }),
      ),
    );
  }

  /** The human behind an account: the human of the link that is here and names it, or none. Only a human is ever behind an account. */
  behind(account: OutsideAccount): Option.Option<HumanId> {
    return Option.fromNullishOr(
      this.links.find((link) => sameAccount(link.account, account) && this.#linkHere(link)),
    ).pipe(Option.map((link) => link.human));
  }

  /** The accounts this human linked that are here, at most one per site, in the order they came; empty if none. */
  accounts(human: HumanId): ReadonlyArray<OutsideAccount> {
    return this.links
      .filter((link) => link.human === human && this.#linkHere(link))
      .map((link) => link.account);
  }

  /**
   * Whether a `linked` signed by this key, of an account no link here names, on this site, passes every check `apply` makes before it looks at the account:
   * the key is known (`UnknownKey`), in (`KeyOut`), of kind `human` (`NotHuman`), and its human has no link here on this site (`SiteLinked`). Answers the
   * key's human. A flow asks it before it sends the person to the site.
   */
  checkLink(key: KeyId, site: Site): Result.Result<HumanId, ChangeRefused> {
    const signer = this.keys.find((each) => each.id === key);

    if (signer === undefined) {
      return refuse("UnknownKey");
    }

    if (!isIn(signer)) {
      return refuse("KeyOut");
    }

    if (signer.kind !== "human") {
      return refuse("NotHuman");
    }

    return this.#siteLinked(signer.human, site)
      ? refuse("SiteLinked")
      : Result.succeed(signer.human);
  }

  /** Whether this human has a link here on this site: one per site, so a second is `SiteLinked`. */
  #siteLinked(human: HumanId, site: Site): boolean {
    return this.links.some(
      (link) => link.human === human && link.account.site === site && this.#linkHere(link),
    );
  }

  /** Whether a link is here: while the key that signed its `linked` is in, so every way that key goes out takes the link away. */
  #linkHere(link: Link): boolean {
    return Option.exists(this.key(link.linkedBy), isIn);
  }

  /** The agent whose key this is. */
  #agentOf(id: KeyId): Option.Option<Agent> {
    return Option.fromNullishOr(this.agents.find((agent) => Option.contains(agent.key, id)));
  }

  /**
   * Whether an agent is still here. A keyed agent is here while its key is in; a summoned one while no `left` named it and the key that summoned it is in, so
   * every way that key goes out makes it leave.
   */
  #present(agent: Agent): boolean {
    switch (agent._tag) {
      case "keyed":
        return Option.exists(agent.key, (id) => Option.exists(this.key(id), isIn));
      case "summoned":
        return Option.isNone(agent.leftBy) && Option.exists(this.key(agent.summonedBy), isIn);
    }
  }

  /** Why an agent of this id and name cannot come in for this human, if it cannot: its id was ever an agent's, or its name is a present agent's of the human. */
  #unfit(human: HumanId, named: Named): Reason | undefined {
    if (this.agents.some((agent) => agent.id === named.id)) {
      return "AgentKnown";
    }

    return this.agents.some(
      (agent) => agent.human === human && agent.name === named.name && this.#present(agent),
    )
      ? "NameTaken"
      : undefined;
  }

  /**
   * Whether a public key was ever used in this project: as a key, in or out, as an invite, or as a key or sheet that accepted an invite. One public key has one
   * use.
   */
  #used(id: KeyId): boolean {
    return (
      this.keys.some((key) => key.id === id) ||
      this.invites.some(
        (invite) =>
          invite.id === id ||
          (isTaken(invite.state) &&
            (invite.state.key === id || Option.contains(invite.state.sheet, id))),
      )
    );
  }

  #next(): Revision {
    return Revision.make(this.revision + 1);
  }

  /**
   * This project at the next revision, with the lists given in place of its own. Each human whose keys moved is stamped with that revision: a key that is new,
   * or that is not the same frozen object it was, moved. Every path that changes a key counts here, with no code of its own.
   */
  #with(lists: {
    readonly humans?: ReadonlyArray<Human>;
    readonly keys?: ReadonlyArray<Key>;
    readonly invites?: ReadonlyArray<Invite>;
    readonly agents?: ReadonlyArray<Agent>;
    readonly links?: ReadonlyArray<Link>;
  }): Result.Result<Project, never> {
    const next = this.#next();
    const keysAt = (lists.keys ?? []).reduce(
      (stamped, key, index) =>
        this.keys[index] === key ? stamped : HashMap.set(stamped, key.human, next),
      this.#keysAt,
    );

    return Result.succeed(
      new Project(TOKEN, this.id, next, keysAt, {
        humans: lists.humans ?? this.humans,
        keys: lists.keys ?? this.keys,
        invites: lists.invites ?? this.invites,
        agents: lists.agents ?? this.agents,
        links: lists.links ?? this.links,
      }),
    );
  }

  /** The invites, with one given a new state. */
  #invitesWith(invite: Invite, state: InviteState): ReadonlyArray<Invite> {
    return this.invites.map((each) => (each.id === invite.id ? { ...each, state } : each));
  }

  /**
   * The accept path: a new key answers an invite. The two signatures come first and the invite's state after, so nobody without the link learns whether an
   * invite exists, is taken or is out of time. Nothing is let in: the invite is accepted, and waits for a grant.
   */
  #accept(kept: Kept, change: Accepted): Result.Result<Project, ChangeRefused> {
    const signed = kept.signed;

    if (signed.key !== change.key || !signs(signed)) {
      return refuse("BadSignature");
    }

    if (change.project !== this.id) {
      return refuse("OtherProject");
    }

    if (
      !verifiesOnce(
        change.inviteSignature,
        encoder.encode(acceptText(change.project, change.invite, change.key)),
        publicKey(change.invite),
      )
    ) {
      return refuse("BadSignature");
    }

    const invite = this.invites.find((each) => each.id === change.invite);

    if (invite === undefined) {
      return refuse("UnknownInvite");
    }

    if (kept.keptAt > invite.invitedAt + DAY) {
      return refuse("InviteExpired");
    }

    if (!InviteState.guards.open(invite.state)) {
      return refuse("InviteTaken");
    }

    const misfit = this.#misfit(invite, change);

    if (misfit !== undefined) {
      return refuse(misfit);
    }

    if (
      this.#used(change.key) ||
      (change.sheet !== undefined && (change.sheet === change.key || this.#used(change.sheet)))
    ) {
      return refuse("KeyKnown");
    }

    const state = InviteState.cases.accepted.make({
      key: change.key,
      kind: change.kind,
      sheet: Option.fromUndefinedOr(change.sheet),
    });

    return this.#with({ invites: this.#invitesWith(invite, state) });
  }

  /**
   * The rotate path: a client replaces its own key. The next key's signature comes first, then the stamp, which must be the very sender the replaced key gets
   * now, so only a key that is in and of a client kind rotates. The next key takes the replaced key's kind, human and origin and goes last; the replaced key
   * is rotated to it; an agent whose key it was keeps its place, id and name, with the next key.
   */
  #rotate(kept: Kept, change: Rotated): Result.Result<Project, ChangeRefused> {
    const signed = kept.signed;

    if (signed.key !== change.next || !signs(signed)) {
      return refuse("BadSignature");
    }

    if (change.project !== this.id) {
      return refuse("OtherProject");
    }

    const stamp = kept.sentBy;

    if (stamp === undefined) {
      return refuse("NoSender");
    }

    const old = this.keys.find((key) => key.id === change.key);

    if (
      old === undefined ||
      old.kind === "passkey" ||
      !(old.kind === "hands"
        ? isIn(old) && stamp._tag === "hands" && old.id === stamp.key && old.human === stamp.actsFor
        : Option.exists(this.sender(old.id), (now) => Equal.equals(now, stamp)))
    ) {
      return refuse("OtherSender");
    }

    if (this.#used(change.next)) {
      return refuse("KeyKnown");
    }

    const rotated = State.cases.rotated.make({ next: change.next });
    const next: Key = { ...old, id: change.next, state: State.cases.in.make({}) };
    const keys = this.keys.map((key) => (key.id === old.id ? { ...key, state: rotated } : key));
    const agents = this.agents.map((agent) =>
      agent._tag === "keyed" && Option.contains(agent.key, old.id)
        ? { ...agent, key: Option.some(change.next) }
        : agent,
    );

    return this.#with({ keys: [...keys, next], agents });
  }

  /**
   * Why an accept's kind and sheet do not fit what the invite brings, if they do not: a human comes with a device of kind `human` and a sheet; one's own key,
   * with the invite's kind and no sheet.
   */
  #misfit(invite: Invite, change: Accepted): Reason | undefined {
    if (invite.brings._tag === "ownKey") {
      if (change.kind !== invite.brings.kind) {
        return "WrongKind";
      }

      return change.sheet === undefined ? undefined : "SheetCarried";
    }

    if (change.kind !== "human") {
      return "WrongKind";
    }

    return change.sheet === undefined ? "NoSheet" : undefined;
  }

  /** A key of a human makes an invite: open, by the signer, at the time it was kept. */
  #invite(
    signer: SigningKey,
    change: Invited,
    keptAt: number,
  ): Result.Result<Project, ChangeRefused> {
    if (this.#used(change.invite)) {
      return refuse("KeyKnown");
    }

    const known = Option.isSome(this.human(change.human));

    switch (change.brings._tag) {
      case "newHuman":
        if (known) {
          return refuse("HumanKnown");
        }
        break;
      case "sameHuman":
        if (!known) {
          return refuse("UnknownHuman");
        }
        break;
      case "ownKey":
        if (change.human !== signer.human) {
          return refuse("OtherHuman");
        }
        break;
    }

    const invite: Invite = {
      id: change.invite,
      human: change.human,
      brings: change.brings,
      invitedBy: signer.id,
      invitedAt: keptAt,
      state: InviteState.cases.open.make({}),
    };

    return this.#with({ invites: [...this.invites, invite] });
  }

  // Only an invite as the same human adds a join. Revocation and sheet recovery
  // leave the first grant in this join's history.
  #joinNumber(human: HumanId): number {
    return Option.getOrThrow(this.human(human)).joins.length;
  }

  #heldPasskey(human: HumanId): boolean {
    const join = this.#joinNumber(human);
    return this.keys.some(
      (key) => key.kind === "passkey" && key.human === human && key.join === join,
    );
  }

  #grant(signer: SigningKey, change: Granted): Result.Result<Project, ChangeRefused> {
    if (change.kind === "passkey") {
      const { key: id, passkey } = change;
      if (!Schema.is(PasskeyId)(id) || passkey === undefined) return refuse("NotAChange");
      if (
        this.keys.some(
          (key) =>
            key.kind === "passkey" &&
            (key.id === id || key.passkey.credential === passkey.credential),
        )
      )
        return refuse("KeyKnown");
      if (this.#heldPasskey(signer.human)) return refuse("PasskeyRequired");
      const key: Key = {
        id,
        kind: "passkey",
        human: signer.human,
        origin: Origin.cases.granted.make({ grantedBy: signer.id }),
        state: State.cases.in.make({}),
        passkey: Object.freeze({ ...passkey }),
        join: this.#joinNumber(signer.human),
      };
      return this.#with({ keys: [...this.keys, key] });
    }
    if (!Schema.is(KeyId)(change.key)) return refuse("NotAChange");
    if (this.#used(change.key)) {
      return refuse("KeyKnown");
    }

    const human: HumanId = signer.human;
    const named = change.agent;
    // An agent's id is never used again, keyed or summoned, here or gone; its name is unique among its human's agents that are still here.
    const unfit = named === undefined ? undefined : this.#unfit(human, named);

    if (unfit !== undefined) {
      return refuse(unfit);
    }

    const key: Key = {
      id: change.key,
      kind: change.kind,
      human,
      origin: Origin.cases.granted.make({ grantedBy: signer.id }),
      state: State.cases.in.make({}),
    };

    const agents =
      named === undefined
        ? this.agents
        : [
            ...this.agents,
            {
              _tag: "keyed",
              id: named.id,
              name: named.name,
              human,
              key: Option.some(change.key),
            } as const,
          ];

    return this.#with({ keys: [...this.keys, key], agents });
  }

  /**
   * A grant of the key that accepted an invite. A new human joins with the key and its sheet; the same human starts over, every key of theirs that is in going
   * out; one's own key comes in alone.
   */
  #grantInvited(
    signer: SigningKey,
    change: Granted,
    id: KeyId,
  ): Result.Result<Project, ChangeRefused> {
    const invite = this.invites.find((each) => each.id === id);

    if (invite === undefined) {
      return refuse("UnknownInvite");
    }

    const taken = invite.state;

    if (!isTaken(taken) || taken.key !== change.key) {
      return refuse("NotAccepted");
    }

    if (this.keys.some((key) => key.id === change.key)) {
      return refuse("KeyKnown");
    }

    if (change.kind !== taken.kind) {
      return refuse("WrongKind");
    }

    const brings = invite.brings;

    if (brings._tag === "newHuman" && Option.isSome(this.human(invite.human))) {
      return refuse("HumanKnown");
    }

    if (brings._tag === "ownKey" && signer.human !== invite.human) {
      return refuse("OtherHuman");
    }

    const origin = Origin.cases.granted.make({ grantedBy: signer.id });
    const state = State.cases.in.make({});
    const key: Key = { id: taken.key, kind: taken.kind, human: invite.human, origin, state };
    const invites = this.#invitesWith(
      invite,
      InviteState.cases.granted.make({
        key: taken.key,
        kind: taken.kind,
        sheet: taken.sheet,
        grantedBy: signer.id,
      }),
    );

    if (brings._tag === "ownKey") {
      return this.#with({ keys: [...this.keys, key], invites });
    }

    const sheets: ReadonlyArray<Key> = Option.match(taken.sheet, {
      onNone: () => [],
      onSome: (sheet) => [{ id: sheet, kind: "recovery", human: invite.human, origin, state }],
    });
    const join = Join.cases.invited.make({
      invite: invite.id,
      invitedBy: invite.invitedBy,
      grantedBy: signer.id,
    });

    if (brings._tag === "newHuman") {
      return this.#with({
        humans: [...this.humans, { id: invite.human, joins: [join] }],
        keys: [...this.keys, key, ...sheets],
        invites,
      });
    }

    // The same human starts over: every key of theirs that is in, of every kind, the sheet included, goes out; a key already out keeps its first state.
    const startedOver = State.cases.startedOver.make({
      startedOverBy: signer.id,
      invite: invite.id,
    });
    const keys = this.keys.map((each) =>
      each.human === invite.human && isIn(each) ? { ...each, state: startedOver } : each,
    );
    const humans = this.humans.map((human) =>
      human.id === invite.human ? { ...human, joins: Arr.append(human.joins, join) } : human,
    );

    return this.#with({ humans, keys: [...keys, key, ...sheets], invites });
  }

  /**
   * Why an `added` is refused by its `seen`, if it is: a revision past the head, which no device read, or a change to the signer's human's keys after it. A
   * change at exactly `seen` was read.
   */
  #stale(signer: SigningKey, seen: Revision): Reason | undefined {
    if (seen > this.revision) {
      return "SeenAhead";
    }

    const changed = Option.getOrElse(HashMap.get(this.#keysAt, signer.human), () =>
      Revision.make(0),
    );

    return changed > seen ? "KeysChanged" : undefined;
  }

  /**
   * A recovery: the human's live sheet lets one new device in and brings the next sheet. Every other key of that human that is in goes out, recovered by the
   * sheet; the sheet is spent on the device. The human's joins do not change.
   */
  #recover(signer: SigningKey, change: Added): Result.Result<Project, ChangeRefused> {
    const device = change.device;

    if (device === undefined) {
      return refuse("NoDevice");
    }

    const stale = this.#stale(signer, change.seen);

    if (stale !== undefined) {
      return refuse(stale);
    }

    if (device === change.sheet || this.#used(device) || this.#used(change.sheet)) {
      return refuse("KeyKnown");
    }

    const recovered = State.cases.recovered.make({ sheet: signer.id });
    const spent = State.cases.spent.make({ device });
    const keys = this.keys.map((key) => {
      if (key.id === signer.id) {
        return { ...key, state: spent };
      }

      return key.human === signer.human && isIn(key) ? { ...key, state: recovered } : key;
    });

    return this.#with({
      keys: [...keys, ...this.#brought(signer, [device, "human"], [change.sheet, "recovery"])],
    });
  }

  /** A key of kind `human` brings a new sheet: the human's live sheet is replaced by it. A device comes in by a grant or an invite, never here. */
  #newSheet(signer: SigningKey, change: Added): Result.Result<Project, ChangeRefused> {
    if (change.device !== undefined) {
      return refuse("DeviceCarried");
    }

    const stale = this.#stale(signer, change.seen);

    if (stale !== undefined) {
      return refuse(stale);
    }

    if (this.#used(change.sheet)) {
      return refuse("KeyKnown");
    }

    if (this.#heldPasskey(signer.human)) return refuse("PasskeyRequired");

    const replaced = State.cases.replaced.make({ replacedBy: signer.id, sheet: change.sheet });
    const keys = this.keys.map((key) =>
      key.human === signer.human && key.kind === "recovery" && isIn(key)
        ? { ...key, state: replaced }
        : key,
    );

    return this.#with({ keys: [...keys, ...this.#brought(signer, [change.sheet, "recovery"])] });
  }

  /** The keys an `added` lets in, each of the signer's human, in, added by the signer. */
  #brought(
    signer: SigningKey,
    ...keys: ReadonlyArray<readonly [KeyId, "human" | "recovery"]>
  ): ReadonlyArray<Key> {
    const origin = Origin.cases.added.make({ addedBy: signer.id });
    const state = State.cases.in.make({});

    return keys.map(([id, kind]) => ({ id, kind, human: signer.human, origin, state }));
  }

  /** A key of kind `human` summons an agent for its human. No key moves, so no human's keys are stamped. */
  #join(signer: SigningKey, named: Named): Result.Result<Project, ChangeRefused> {
    const unfit = this.#unfit(signer.human, named);

    if (unfit !== undefined) {
      return refuse(unfit);
    }

    const agent: Agent = {
      _tag: "summoned",
      id: named.id,
      name: named.name,
      human: signer.human,
      key: Option.none(),
      summonedBy: signer.id,
      leftBy: Option.none(),
    };

    return this.#with({ agents: [...this.agents, agent] });
  }

  /**
   * A key of kind `human` of a summoned agent's own human makes it leave: any such key that is in, not only the one that summoned it. A keyed agent goes out
   * when its key is revoked, never here.
   */
  #leave(signer: SigningKey, id: AgentId): Result.Result<Project, ChangeRefused> {
    const agent = this.agents.find((each) => each.id === id);

    if (agent === undefined) {
      return refuse("UnknownAgent");
    }

    if (agent._tag !== "summoned") {
      return refuse("NotSummoned");
    }

    if (agent.human !== signer.human) {
      return refuse("OtherHuman");
    }

    if (!this.#present(agent)) {
      return refuse("AgentLeft");
    }

    const left: Agent = { ...agent, leftBy: Option.some(signer.id) };

    return this.#with({ agents: this.agents.map((each) => (each === agent ? left : each)) });
  }

  /**
   * A key of kind `human` links an account to its own human: the account is in no link here, of any human, else `AccountKnown`; the human has no link here on
   * its site, else `SiteLinked`. No key moves, so no human's keys are stamped.
   */
  #link(signer: SigningKey, account: OutsideAccount): Result.Result<Project, ChangeRefused> {
    const here = this.links.filter((link) => this.#linkHere(link));

    if (here.some((link) => sameAccount(link.account, account))) {
      return refuse("AccountKnown");
    }

    if (this.#siteLinked(signer.human, account.site)) {
      return refuse("SiteLinked");
    }

    return this.#with({
      links: [...this.links, { account, human: signer.human, linkedBy: signer.id }],
    });
  }

  #revoke(signer: SigningKey, named: KeyId | PasskeyId): Result.Result<Project, ChangeRefused> {
    const target = this.keys.find((key) => key.id === named);

    if (target === undefined || !State.guards.in(target.state)) {
      return refuse("NotIn");
    }

    if (target.id === signer.id) {
      return refuse("SelfRevoke");
    }

    if (target.kind === "recovery") {
      return refuse("SheetNotRevoked");
    }

    if (target.kind === "passkey" && target.human !== signer.human) return refuse("OtherHuman");

    const out = State.cases.out.make({ revokedBy: signer.id, revokedKey: named });

    const goes = (key: Key): boolean =>
      key.id === named ||
      (State.guards.in(key.state) &&
        CLIENT_KINDS.includes(key.kind) &&
        Origin.guards.granted(key.origin) &&
        key.origin.grantedBy === named);

    return this.#with({ keys: this.keys.map((key) => (goes(key) ? { ...key, state: out } : key)) });
  }
}
