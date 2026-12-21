/**
 * The ledger entry point, `@kalfa/identity/ledger`: Identity's stamp, direct signing, the membership log and its admission.
 *
 * **Details**
 *
 * `stamp` records the host's senders in `metadata.identity`. A command writing directly calls `signDirect` instead. Neither path reads a sender from the body.
 *
 * A project's changes are kept on `identity/membership`, one entry per change, its revision the change's. An entry's type is the change's tag and its body
 * the kept change (`Kept`: the signed change, the time and the stamp, if any). A metadata slot never supplies `Kept.sentBy`. Its
 * id is `child(<the change's tag>, <the one-use part its kind takes>)`, so a resend is one id and two kept changes never share one. The log reads, appends
 * with the revision `Membership` read, and waits, over the `RemoteLedger`, so it runs in the app, in a command and in an object alike. A Ledger failure
 * comes out as `IdentityUnavailable` holding it; an admission's no is `ChangeRefused` `NotAdmitted`; an entry the Ledger finds too big or bad, and an id
 * met while the head has not moved, are Identity's own bugs and die.
 *
 * The admission runs inside the Ledger's synchronous transaction, on the log as it is without the entry. It holds the project at the stream's head and
 * trusts it only while the stream still holds the entry it last let in, at that revision; otherwise it reads the stream again from the start. It checks every
 * sender against that project, including the old key on a rotation, and verifies a direct signature over the whole entry. An app puts it in its Ledger's list (decision 1881).
 *
 * `signIn` is the sign-in an app gives the Ledger object's class (`@kalfa/ledger/cloudflare`'s `LedgerObject`), so each connection to the Ledger signs in
 * against the membership log on that very Ledger, and a `hands` key opens no log (decisions 1878 and 1882).
 */
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type LedgerAdmission,
  LedgerMiddleware,
  Metadata,
  type NewEntry,
  RemoteLedger,
  Revision as LedgerRevision,
  type Transaction,
} from "@kalfa/ledger";
import { type Array as Arr, Context, Effect, Layer, Option, Result, Schema, Stream } from "effect";

import * as Change from "./Change.ts";
import { ChangeRefused, IdentityUnavailable, type Reason } from "./Errors.ts";
import { ProjectId, publicKey, Revision } from "./Ids.ts";
import { verifies } from "./internal/ed25519.ts";
import { Held } from "./internal/held.ts";
import { draw } from "./internal/words.ts";
import { Json as KeptJson, Kept } from "./Kept.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog, RevisionConflict } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";
import { Sender } from "./Sender.ts";
import * as Sent from "./Sent.ts";
import type { Signed, Signer } from "./Signed.ts";
import * as SignIn from "./SignIn.ts";

// ---- the sender on each entry

/**
 * Everyone behind the send, read in the caller's context before each append or transaction.
 *
 * @category services
 */
export class Senders extends Context.Service<
  Senders,
  Effect.Effect<Arr.NonEmptyReadonlyArray<Sender>>
>()("@kalfa/identity/MembershipLedger.Senders") {}

/**
 * Identity's slot in a wrapped Ledger. A caller's own value is always replaced.
 *
 * @category services
 */
export class Stamp extends LedgerMiddleware.Service<Stamp, { requires: Senders }>()(
  "@kalfa/identity/MembershipLedger.Stamp",
  { slot: "identity" },
) {}

/**
 * Read and encode once. Every append in a synchronous step gets this call's snapshot.
 *
 * @category layers
 */
export const stamp: Layer.Layer<Stamp, never, Senders> = LedgerMiddleware.layer(
  Stamp,
  Effect.gen(function* () {
    const source = yield* Senders;
    const senders = yield* source;
    const slot = Sent.encode({ _tag: "stamped", senders });
    if (Option.isNone(slot)) {
      return yield* Effect.die(new Error("invalid Identity senders"));
    }
    return () => slot;
  }),
);

type Command = typeof Sender.cases.command.Type;

const Covered = Schema.Struct({
  project: ProjectId,
  stream: Schema.NonEmptyString,
  id: EntryId,
  type: Schema.NonEmptyString,
  body: Schema.Json,
  metadata: Metadata,
  sender: Sender.cases.command,
});

const snapshot = Schema.decodeUnknownOption(Schema.fromJsonString(Covered), {
  onExcessProperty: "error",
});
const encoder = new TextEncoder();

/** The snapshot for signing and admission. Read the JSON back in schema order, keeping the Ledger's order inside the body and other slots. */
const directMessage = (
  project: ProjectId,
  stream: string,
  id: EntryId,
  entry: NewEntry,
  sender: Command,
) => {
  const metadata = Object.fromEntries(
    Object.entries(entry.metadata ?? {}).filter(([slot]) => slot !== Stamp.slot),
  );
  const saved = snapshot(
    JSON.stringify({ project, stream, id, type: entry.type, body: entry.body, metadata, sender }),
  );
  return Option.map(saved, (covered) => ({
    ...covered,
    bytes: encoder.encode(`kalfa-identity-direct\n${JSON.stringify(covered)}\n`),
  }));
};

/**
 * Sign a direct entry with the command's own key. Finish all other slots first and append the returned entry without a gateway stamp.
 * A wrong sender, mismatched key or malformed signature is a caller defect. The signer's own error passes through.
 *
 * @category constructors
 */
export const signDirect = Effect.fn("identity.signDirect")(function* <E, R>(
  project: ProjectId,
  command: Command,
  signer: Signer<E, R>,
  stream: string,
  id: EntryId,
  entry: NewEntry,
): Effect.fn.Return<NewEntry, E, R> {
  const saved = directMessage(project, stream, id, entry, command);
  if (Option.isNone(saved) || saved.value.sender.key !== signer.key) {
    return yield* Effect.die(new Error("invalid direct entry or command key"));
  }
  const { type, body, sender, metadata, bytes } = saved.value;
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.project": project,
    "kalfa.identity.key": sender.key,
  });
  const signature = yield* signer.sign(bytes);
  const slot = Sent.encode({ _tag: "direct", sender, signature });
  if (Option.isNone(slot)) {
    return yield* Effect.die(new Error("invalid direct signature"));
  }
  return { type, body, metadata: { ...metadata, [Stamp.slot]: slot.value } };
});

/**
 * The one Ledger stream a project's membership log is kept on. Never changed: a new name starts an empty project.
 *
 * @category constants
 */
export const STREAM = "identity/membership";

/** A change, read from a signed body that `Membership` or the admission has already taken: one that reads as none is a defect. */
const changeOf = (signed: Signed): Change.Change =>
  Result.getOrThrowWith(
    Change.read(signed.body),
    () => new Error("a kept change's body reads as no change"),
  );

/** The one-use part of a change, which its id names. */
const parentOf = (signed: Signed, change: Change.Change): string => {
  switch (change._tag) {
    case "created":
      return change.project;
    case "granted":
    case "revoked":
      return change.key;
    case "invited":
    case "accepted":
      return change.invite;
    case "added":
      return change.sheet;
    case "rotated":
      return change.next;
    case "joined":
      return change.agent.id;
    case "left":
      return change.agent;
    case "linked":
      return `${signed.key}:${change.account.site}:${change.account.id}`;
  }
};

const idOf = (signed: Signed, change: Change.Change): EntryId =>
  child(EntryName.make(change._tag), EntryId.make(parentOf(signed, change)));

/**
 * The entry id of a signed change: `child(<its tag>, <the parent its kind takes>)`. Pure, and the change's alone, never its time or stamp. A body that is no
 * change is a defect: it throws.
 *
 * @category constructors
 */
export const entryId = (signed: Signed): EntryId => idOf(signed, changeOf(signed));

/** A kept change as an entry body: the fields `Kept.Json` writes, as a JSON value. */
const Body = Schema.toCodecJson(Kept);

const encodeBody = Schema.encodeSync(Body);

const decodeBody = Schema.decodeUnknownResult(Body);

/** The one text of a kept change, which the admission compares an entry by. */
const textOf = Schema.encodeSync(KeptJson);

// ---- the log

/** An id met again: a moved head is a lost race; a head that has not moved means two changes the project took share an id, Identity's bug. */
const moved = (
  remote: RemoteLedger["Service"],
  id: EntryId,
  expected: Revision,
  answered: string,
) =>
  Stream.runCount(remote.read(STREAM, LedgerRevision.make(expected))).pipe(
    Effect.catchTag("EmptyTypes", (error) => Effect.die(error)),
    Effect.mapError((failure) => new IdentityUnavailable({ reason: failure })),
    Effect.flatMap((after) =>
      after > 0
        ? Effect.fail(new RevisionConflict({ expected, actual: Revision.make(expected + after) }))
        : Effect.die(
            new Error(
              `the membership stream answered ${answered} for entry ${id} at revision ${expected}, and its head is still at ${expected}`,
            ),
          ),
    ),
  );

const make = Effect.map(Effect.service(RemoteLedger), (remote) =>
  MembershipLog.of({
    read: (after) =>
      Stream.runCollect(remote.read(STREAM, LedgerRevision.make(after))).pipe(
        Effect.catchTag("EmptyTypes", (error) => Effect.die(error)),
        Effect.mapError((failure) => new IdentityUnavailable({ reason: failure })),
        Effect.flatMap((entries) =>
          Effect.forEach(entries, (entry) =>
            Result.match(decodeBody(entry.body), {
              onFailure: (cause) => Effect.fail(IdentityUnavailable.badRow(cause)),
              onSuccess: Effect.succeed,
            }),
          ),
        ),
      ),
    append: (kept, expected) =>
      Effect.suspend(() => {
        const change = changeOf(kept.signed);
        const id = idOf(kept.signed, change);

        return remote
          .append(
            STREAM,
            id,
            { type: change._tag, body: encodeBody(kept) },
            { expectedRevision: LedgerRevision.make(expected) },
          )
          .pipe(
            Effect.flatMap((placed) =>
              placed.revision === expected + 1
                ? Effect.succeed(Revision.make(placed.revision))
                : moved(remote, id, expected, `Placed at ${placed.revision}`),
            ),
            Effect.catchTags({
              RevisionConflict: (conflict) =>
                Effect.fail(
                  new RevisionConflict({ expected, actual: Revision.make(conflict.actual) }),
                ),
              IdReused: () => moved(remote, id, expected, "IdReused"),
              AdmissionRefused: () => Effect.fail(new ChangeRefused({ reason: "NotAdmitted" })),
              TooBig: (big) =>
                Effect.die(
                  new Error(
                    `the membership entry ${id} is ${big.bytes} bytes, past the ledger's limit of ${big.limit}`,
                  ),
                ),
              BadEntry: (bad) =>
                Effect.die(
                  new Error(`the ledger refused the ${bad.part} of membership entry ${id}`),
                ),
              Unreachable: (failure) => Effect.fail(new IdentityUnavailable({ reason: failure })),
              StorageFailed: (failure) => Effect.fail(new IdentityUnavailable({ reason: failure })),
              BadRow: (failure) => Effect.fail(new IdentityUnavailable({ reason: failure })),
            }),
          );
      }),
    wait: (after) =>
      remote.wait(STREAM, LedgerRevision.make(after)).pipe(
        Effect.map((revision) => Revision.make(revision)),
        Effect.mapError((failure) => new IdentityUnavailable({ reason: failure })),
      ),
  }),
);

/**
 * The membership log on `STREAM`, over the `RemoteLedger`.
 *
 * @category layers
 */
export const layer: Layer.Layer<MembershipLog, never, RemoteLedger> = Layer.effect(
  MembershipLog,
  make,
);

// ---- the admission

/** Why the admission refuses a membership entry, beside the project's own reasons. */
const Refusal = Schema.Literals(["NotKept", "WrongType", "WrongId", "StreamBroken"]);

type Refusal = typeof Refusal.Type;

/** What the admission holds: the project at a revision, and the entry it was last let in at, if any. */
interface Memo {
  readonly held: Held;
  readonly last: Option.Option<{ readonly id: EntryId; readonly text: string }>;
}

const EMPTY: Memo = { held: Held.empty, last: Option.none() };

/** Whether the stream still holds the memo's last entry, at the memo's revision, with the same text. */
const trusted = (memo: Memo, tx: Transaction): boolean =>
  Option.match(memo.last, {
    onNone: () => memo.held.revision === 0,
    onSome: (last) =>
      Option.match(tx.get(STREAM, last.id), {
        onNone: () => false,
        onSome: (entry) =>
          entry.revision === LedgerRevision.make(memo.held.revision) &&
          Result.match(decodeBody(entry.body), {
            onFailure: () => false,
            onSuccess: (kept) => textOf(kept) === last.text,
          }),
      }),
  });

/** The memo moved on by each kept entry after it, oldest first: none if a row is no kept change or the project refuses it. */
const catchUp = (memo: Memo, entries: ReadonlyArray<Entry>): Option.Option<Memo> => {
  let caught = memo;

  for (const entry of entries) {
    const kept = Result.getSuccess(decodeBody(entry.body));
    const next = Option.flatMap(kept, (each) => Result.getSuccess(caught.held.take(each)));

    if (Option.isNone(next) || Option.isNone(kept)) {
      return Option.none();
    }

    caught = { held: next.value, last: Option.some({ id: entry.id, text: textOf(kept.value) }) };
  }

  return Option.some(caught);
};

/** The memo moved on by every kept entry after it, read a page at a time from its revision: none once a page holds a row it cannot take. */
const caughtUp = (base: Memo, tx: Transaction): Option.Option<Memo> => {
  let caught = Option.some(base);
  let from = Option.some(LedgerRevision.make(base.held.revision));

  while (Option.isSome(caught) && Option.isSome(from)) {
    const page = tx.read(STREAM, from.value);

    caught = catchUp(caught.value, page.entries);
    from = page.next;
  }

  return caught;
};

/** The same sender a key would get at sign-in, or a summoned agent still here under that name. */
const current = (project: Project, sender: Sender): boolean => {
  if (sender.key !== undefined) {
    return Option.contains(project.sender(sender.key), sender);
  }

  return (
    sender._tag === "agent" && Option.contains(project.agent(sender.actsFor, sender.name), sender)
  );
};

/** A signed membership change stands alone. If it carries a slot, the slot must pass too. */
const checkSenders = (entry: LedgerAdmission.Incoming, held: Held): Result.Result<void, Reason> => {
  const slot = entry.metadata[Stamp.slot];
  if (entry.stream === STREAM && slot === undefined) {
    return Result.void;
  }

  const sent = Sent.decode(slot);
  if (Option.isNone(sent)) {
    return Result.fail("NoSender");
  }

  if (Option.isNone(held.project)) {
    return Result.fail("NotCreated");
  }

  const project = held.project.value;
  if (sent.value._tag === "stamped") {
    return sent.value.senders.every((sender) => current(project, sender))
      ? Result.void
      : Result.fail("OtherSender");
  }

  const { sender, signature } = sent.value;
  const message = directMessage(project.id, entry.stream, entry.id, entry, sender);
  if (Option.isNone(message) || !verifies(signature, message.value.bytes, publicKey(sender.key))) {
    return Result.fail("BadSignature");
  }

  return current(project, sender) ? Result.void : Result.fail("OtherSender");
};

/**
 * Identity's admission: one entry in the app's list (decision 1881). It checks every sender and each membership change.
 *
 * @category services
 */
export class Admission extends Context.Service<Admission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/identity/MembershipLedger.Admission",
) {}

/**
 * The admission's layer: one cached project per build.
 *
 * @category layers
 */
export const admission: Layer.Layer<Admission> = Layer.sync(Admission, () => {
  let memo = EMPTY;

  const admit: LedgerAdmission.Admit = (entry, tx) => {
    const caught = caughtUp(trusted(memo, tx) ? memo : EMPTY, tx);

    if (Option.isNone(caught)) {
      memo = EMPTY;

      return Result.fail<Refusal>("StreamBroken");
    }

    memo = caught.value;
    if (entry.stream !== STREAM) {
      return checkSenders(entry, memo.held);
    }

    const kept = Result.getSuccess(decodeBody(entry.body));

    if (Option.isNone(kept)) {
      return Result.fail<Refusal>("NotKept");
    }

    const next = memo.held.take(kept.value);

    if (Result.isFailure(next)) {
      return Result.fail(next.failure.reason);
    }

    const change = changeOf(kept.value.signed);

    if (entry.type !== change._tag) {
      return Result.fail<Refusal>("WrongType");
    }

    if (entry.id !== idOf(kept.value.signed, change)) {
      return Result.fail<Refusal>("WrongId");
    }

    const checked = checkSenders(entry, memo.held);
    if (Result.isFailure(checked)) {
      return checked;
    }

    memo = { held: next.success, last: Option.some({ id: entry.id, text: textOf(kept.value) }) };

    return Result.void;
  };

  return Admission.of({ admit });
});

// ---- the Ledger's sign-in

/**
 * What a client reads after its hello on the Ledger object's connection: its sender, or one refusal that names no reason.
 *
 * @category sign-in
 */
export const LedgerAnswer = Schema.Union([
  Schema.TaggedStruct("SignedIn", { sender: Sender }),
  Schema.TaggedStruct("Refused", {}),
]);

export type LedgerAnswer = typeof LedgerAnswer.Type;

/** What the check answers the Ledger's class: in, with the sender, or refused. The Ledger's own `Signed` has this shape, and Identity imports none of it. */
type LedgerSigned =
  | { readonly _tag: "SignedIn"; readonly answer: LedgerAnswer }
  | { readonly _tag: "Refused"; readonly answer: LedgerAnswer };

const REFUSED: LedgerSigned = { _tag: "Refused", answer: { _tag: "Refused" } };

/**
 * The Ledger object's sign-in for a project (decision 1878), the value an app passes as `LedgerObject(settings, { ..., signIn })`: a fresh challenge of 32
 * random bytes for each connection, and `SignIn.check` against the membership log on the Ledger the object runs beside. A `hands` sender is refused, so it
 * opens no log at all (decisions 1878 and 1882); so are an unknown key, a key that is out, a bad signature and a project not created yet, each with the same
 * refusal that names no reason. A membership log that cannot be read dies, so the gateway ends the connection as a failed handler.
 *
 * @category sign-in
 */
export const signIn = {
  challenge: SignIn.Challenge,
  proof: SignIn.Proof,
  answer: LedgerAnswer,
  issue: Effect.sync(() => SignIn.fromBytes(draw(32))),
  check: (
    proof: SignIn.Proof,
    challenge: SignIn.Challenge,
  ): Effect.Effect<LedgerSigned, never, RemoteLedger> =>
    Effect.gen(function* (): Effect.fn.Return<LedgerSigned, never, MembershipLog> {
      const membership = yield* Membership.make;
      const project = yield* Effect.orDie(membership.view);

      if (Option.isNone(project)) {
        return REFUSED;
      }

      const sender = SignIn.check(project.value, proof, challenge);

      return Result.isFailure(sender) || sender.success._tag === "hands"
        ? REFUSED
        : { _tag: "SignedIn", answer: { _tag: "SignedIn", sender: sender.success } };
    }).pipe(Effect.provide(layer)),
};
