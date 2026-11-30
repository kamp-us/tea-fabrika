/**
 * A project: its humans and its keys, built only from signed changes.
 *
 * **Details**
 *
 * The constructor is private and takes a token only this module holds, so every project came from `Project.created` and `apply`, and every key from a change
 * that let it in, even for a caller past the types. A project, its lists, every key, its origin and its state are frozen. Both calls are plain and answer a
 * `Result`, and `apply` never changes the project it is called on. The signature is checked with noble's strict verify, which is synchronous.
 */
import { Option, Result } from "effect";
import * as Change from "./Change.ts";
import { ChangeRefused, type Reason } from "./Errors.ts";
import { type HumanId, type KeyId, type ProjectId, publicKey, Revision } from "./Ids.ts";
import { verifies } from "./internal/ed25519.ts";
import { type Human, type Key, type Kind, Origin, State } from "./Key.ts";
import type { Signed } from "./Signed.ts";

const encoder = new TextEncoder();

const refuse = (reason: Reason): Result.Result<never, ChangeRefused> => Result.fail(new ChangeRefused({ reason }));

const CLIENT_KINDS: ReadonlyArray<Kind> = ["window", "agent", "hands", "command"];

const signs = (signed: Signed): boolean =>
  verifies(signed.signature, encoder.encode(signed.body), publicKey(signed.key));

/** The token the constructor takes: not exported, so no caller past the types can make a project. */
const TOKEN: unique symbol = Symbol("@kalfa/identity/Project");

/** A key, frozen with its origin and its state. */
const frozen = (key: Key): Key =>
  Object.freeze({ ...key, origin: Object.freeze(key.origin), state: Object.freeze(key.state) });

/**
 * A project: the humans and the keys that signed changes made, in the order they came. A key that is out stays here, and never comes back in.
 *
 * @category models
 */
export class Project {
  readonly id: ProjectId;
  readonly humans: ReadonlyArray<Human>;
  readonly keys: ReadonlyArray<Key>;
  /** How many changes built it: the revision of its newest change in the membership log. `created` gives 1. */
  readonly revision: Revision;

  private constructor(
    token: typeof TOKEN,
    id: ProjectId,
    revision: Revision,
    humans: ReadonlyArray<Human>,
    keys: ReadonlyArray<Key>,
  ) {
    if (token !== TOKEN) {
      throw new Error("a project is made only by Project.created and apply");
    }

    this.id = id;
    this.revision = revision;
    this.humans = Object.freeze(humans.map((human) => (Object.isFrozen(human) ? human : Object.freeze({ ...human }))));
    this.keys = Object.freeze(keys.map((key) => (Object.isFrozen(key) ? key : frozen(key))));
    Object.freeze(this);
  }

  /** The project a signed `created` starts: its human, the device key of kind `human` and the sheet's key of kind `recovery`. */
  static created(signed: Signed): Result.Result<Project, ChangeRefused> {
    const read = Change.read(signed.body);

    if (Result.isFailure(read)) {
      return refuse("NotAChange");
    }

    const change = read.success;

    if (!Change.Change.guards.created(change)) {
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

    return Result.succeed(
      new Project(
        TOKEN,
        change.project,
        Revision.make(1),
        [{ id: change.human, origin }],
        [
          { id: change.device, kind: "human", human: change.human, origin, state },
          { id: change.sheet, kind: "recovery", human: change.human, origin, state },
        ],
      ),
    );
  }

  /** The project with one more signed change, or the reason it is refused. */
  apply(signed: Signed): Result.Result<Project, ChangeRefused> {
    const signer = this.keys.find((key) => key.id === signed.key);

    if (signer === undefined) {
      return refuse("UnknownKey");
    }

    if (!State.guards.in(signer.state)) {
      return refuse("KeyOut");
    }

    if (!signs(signed)) {
      return refuse("BadSignature");
    }

    const read = Change.read(signed.body);

    if (Result.isFailure(read)) {
      return refuse("NotAChange");
    }

    const change = read.success;

    if (change.project !== this.id) {
      return refuse("OtherProject");
    }

    if (Change.Change.guards.created(change)) {
      return refuse("AlreadyCreated");
    }

    if (signer.kind !== "human") {
      return refuse("NotHuman");
    }

    return Change.Change.guards.granted(change) ? this.#grant(signer, change) : this.#revoke(signer, change.key);
  }

  /** The key with this id, in or out. */
  key(id: KeyId): Option.Option<Key> {
    return Option.fromNullishOr(this.keys.find((key) => key.id === id));
  }

  #next(): Revision {
    return Revision.make(this.revision + 1);
  }

  #grant(signer: Key, change: { readonly key: KeyId; readonly kind: Kind }): Result.Result<Project, ChangeRefused> {
    if (this.keys.some((key) => key.id === change.key)) {
      return refuse("KeyKnown");
    }

    const key: Key = {
      id: change.key,
      kind: change.kind,
      human: signer.human satisfies HumanId,
      origin: Origin.cases.granted.make({ grantedBy: signer.id }),
      state: State.cases.in.make({}),
    };

    return Result.succeed(new Project(TOKEN, this.id, this.#next(), this.humans, [...this.keys, key]));
  }

  #revoke(signer: Key, named: KeyId): Result.Result<Project, ChangeRefused> {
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

    const out = State.cases.out.make({ revokedBy: signer.id, revokedKey: named });

    const goes = (key: Key): boolean =>
      key.id === named ||
      (State.guards.in(key.state) &&
        CLIENT_KINDS.includes(key.kind) &&
        Origin.guards.granted(key.origin) &&
        key.origin.grantedBy === named);

    return Result.succeed(
      new Project(
        TOKEN,
        this.id,
        this.#next(),
        this.humans,
        this.keys.map((key) => (goes(key) ? { ...key, state: out } : key)),
      ),
    );
  }
}
