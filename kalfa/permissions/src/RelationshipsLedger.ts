/**
 * The relationship store on a Ledger stream, its admission and synchronous replay.
 * Replay trusts the admission's decision and checks each kept change against the supplied model.
 */
import {
  BadRow,
  child,
  EntryId,
  EntryName,
  Failure,
  type LedgerAdmission,
  RemoteLedger,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import {
  Context,
  Effect,
  Layer,
  Option,
  Predicate,
  Random,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";

import { Denied, NotFirst, PermissionsRefused, PermissionsUnavailable } from "./Errors.ts";
import { checkedChange, checkedFirst } from "./internal/change.ts";
import { type Declared, recall } from "./internal/declare.ts";
import { accepted, holds, type Kept, Relationships, validate } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";
import { isReference, type Reference, typeOf } from "./Reference.ts";
import { type Relationship, RelationshipStore } from "./Store.ts";

/** All kept relationships live on this stream. @category constants */
export const STREAM = "permissions/relationships";

/** An entry's type and body. Sender stamps belong in the Ledger's metadata. @category models */
export const Change = Schema.Struct({
  type: Schema.Literals(["First", "Write", "Delete"]),
  body: Schema.Struct({
    object: Schema.String,
    relation: Schema.String,
    subject: Schema.String,
  }),
});

export type Change = typeof Change.Type;

const decode = Schema.decodeUnknownResult(Change, { onExcessProperty: "error" });
const isFailure = Schema.is(Failure);
const badRow = (cause: unknown) => new BadRow({ cause: Redacted.make(cause) });

const declarations = (model: { readonly name: string }) => {
  const declared = recall(model);
  if (declared === undefined) throw new Error("Expected a model made by Model.make");
  return declared;
};

const checked = (
  name: string,
  declared: Declared,
  types: string[],
  { type, body }: Pick<LedgerAdmission.Incoming, "type" | "body">,
) => {
  const change = decode({ type, body });
  if (Result.isFailure(change)) return Result.fail(badRow(change.failure));
  return Result.try({
    try: () => {
      const { type, body } = change.success;
      const rule = validate(name, declared, body, types, STREAM);
      if (
        rule.change === undefined ||
        (type === "First" && rule.holds !== "one") ||
        (type === "Delete" && rule.holds !== "many")
      ) {
        throw new Error(`Cannot apply ${type} to ${body.object}.${body.relation}`);
      }
      return { kept: accepted(type, body, rule.holds), permission: rule.change };
    },
    catch: badRow,
  });
};

/** Fold one saved row at a time when a caller needs the intermediate decisions. @category reads */
export const replay = <T extends Types>(model: Model<T>) => {
  const declared = declarations(model);
  const types = [...declared.keys()];
  return {
    empty: Relationships.fold([]),
    step: (previous: Relationships, entry: Pick<LedgerAdmission.Incoming, "type" | "body">) => {
      const change = checked(model.name, declared, types, entry);
      return Result.isFailure(change)
        ? Result.fail(new PermissionsUnavailable({ reason: change.failure }))
        : Result.succeed(Relationships.fold([change.success.kept], previous));
    },
  };
};

/**
 * Read from the start through this step's own appends. A bad change fails the entire read.
 * Provider storage faults may fail the enclosing Ledger operation itself.
 *
 * @category reads
 */
export const readIn = <T extends Types>(
  model: Model<T>,
  tx: Transaction,
): Result.Result<Relationships, PermissionsUnavailable> => {
  const declared = declarations(model);
  const types = [...declared.keys()];
  let failure: Failure | undefined;
  // Fold once across pages. Stop at the first failure and discard the partial index.
  const changes = function* (): Iterable<Kept> {
    let after = Option.some(Revision.make(0));
    while (Option.isSome(after)) {
      const cursor = after.value;
      const page = Result.try(() => tx.read(STREAM, cursor));
      if (Result.isFailure(page)) {
        if (!isFailure(page.failure)) throw page.failure;
        failure = page.failure;
        return;
      }
      for (const entry of page.success.entries) {
        const change = checked(model.name, declared, types, entry);
        if (Result.isFailure(change)) {
          failure = change.failure;
          return;
        }
        yield change.success.kept;
      }
      after = page.success.next;
    }
  };
  const kept = Relationships.fold(changes());
  return failure === undefined
    ? Result.succeed(kept)
    : Result.fail(new PermissionsUnavailable({ reason: failure }));
};

/** Include this rule in the Ledger's admission list. @category services */
export class Admission extends Context.Service<Admission, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/permissions/ledger/Admission",
) {}

type Identify<T extends Types> = (entry: LedgerAdmission.Incoming) =>
  | {
      readonly subject: Reference<keyof T & string>;
      readonly contextual: ReadonlyArray<Relationship<T>>;
    }
  | undefined;

// Ledger carries an admission's answer as text. Only this rule's answers use this protocol.
const occupied = "Occupied";
const missing = "MissingSubject";
const invalid = "InvalidChange";
const broken = "BadRow";
const denial = Schema.fromJsonString(Denied);
const encodeDenied = Schema.encodeSync(denial);
const decodeDenied = Schema.decodeUnknownOption(denial);

/** Check the caller against the transaction's current relationships for each new change. @category layers */
export const admission = <T extends Types>(
  model: Model<T>,
  identify: Identify<T>,
): Layer.Layer<Admission> => {
  const declared = declarations(model);
  const types = [...declared.keys()];
  return Layer.succeed(Admission, {
    admit: (entry, tx) => {
      if (entry.stream !== STREAM) return Result.void;
      const change = checked(model.name, declared, types, entry);
      if (Result.isFailure(change)) return Result.fail(invalid);
      const read = readIn(model, tx);
      if (Result.isFailure(read)) return Result.fail(broken);
      const { permission, kept } = change.success;
      const { object, relation } = kept.fact;
      if (entry.type === "First") {
        return read.success.index.get(object)?.has(relation) ? Result.fail(occupied) : Result.void;
      }
      const caller = identify(entry);
      if (!caller || !Predicate.isString(caller.subject) || !isReference(caller.subject, types))
        return Result.fail(missing);
      const { subject, contextual } = caller;
      const allowed = Result.try(() => {
        if (!Array.isArray(contextual)) return false;
        const context = Relationships.make(model.name, declared, contextual, "contextual");
        return holds(declared, read.success, subject, typeOf(object), permission, object, context);
      });
      return Result.isSuccess(allowed) && allowed.success
        ? Result.void
        : Result.fail(encodeDenied(new Denied({ subject, permission, object })));
    },
  });
};

const pair = Schema.encodeSync(Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])));
const encoder = new TextEncoder();
// Keep each Base64Url chunk within EntryName's 209 characters. child bounds the whole id.
const part = 200;
const firstId = ({ object, relation }: Change["body"]) => {
  const text = Base64Url.encode(encoder.encode(pair([object, relation])));
  let id = EntryId.make(text.slice(0, part));
  for (let at = part; at < text.length; at += part)
    id = child(EntryName.make(text.slice(at, at + part)), id);
  return child(EntryName.make("First"), id);
};

// Repeating an addition, a replacement or an exact removal leaves the same relationships.
// Give each call a fresh id so even a repeat gets a fresh admission check.
const freshId = (type: "Write" | "Delete") =>
  Effect.map(
    Effect.all(
      Array.from({ length: 4 }, () => Random.nextIntBetween(0, 2 ** 32, { halfOpen: true })),
    ),
    (draws) =>
      child(
        EntryName.make(type),
        EntryId.make(draws.map((draw) => draw.toString(16).padStart(8, "0")).join("")),
      ),
  );

const unavailable = (reason: Failure) => new PermissionsUnavailable({ reason });

/** Read the whole stream on each check. The app wires Admission on the Ledger that keeps it. @category layers */
export const layer = <T extends Types>(
  model: Model<T>,
): Layer.Layer<RelationshipStore, never, RemoteLedger> => {
  const declared = declarations(model);
  const types = [...declared.keys()];
  return Layer.effect(
    RelationshipStore,
    Effect.gen(function* () {
      const remote = yield* RemoteLedger;
      const append = <E>(id: EntryId, entry: Change, onRefusal: (reason: string) => E) =>
        remote.append(STREAM, id, entry).pipe(
          Effect.asVoid,
          Effect.catchTags({ BadEntry: Effect.die, RevisionConflict: Effect.die }),
          Effect.mapError((reason) => {
            if (isFailure(reason)) return unavailable(reason);
            if (reason._tag === "AdmissionRefused" && reason.admission === Admission.key) {
              if (reason.reason === broken) return unavailable(badRow(reason));
              if (entry.type !== "First" || reason.reason === occupied)
                return onRefusal(reason.reason);
            }
            if (reason._tag === "IdReused" && entry.type === "First") return onRefusal(occupied);
            return new PermissionsRefused({ reason });
          }),
        );
      return RelationshipStore.of({
        read: Effect.suspend(() =>
          remote.read(STREAM, Revision.make(0)).pipe(
            Stream.mapEffect((entry) =>
              Effect.fromResult(
                Result.map(checked(model.name, declared, types, entry), (change) => change.kept),
              ),
            ),
            Stream.runCollect,
            Effect.catchTag("EmptyTypes", Effect.die),
            Effect.mapError(unavailable),
            Effect.map((changes) => Relationships.fold(changes)),
          ),
        ),
        first: (input) =>
          Effect.suspend(() => {
            const body = checkedFirst(model, declared, input);
            return append(
              firstId(body),
              { type: "First", body },
              () => new NotFirst({ object: body.object, relation: body.relation }),
            );
          }),
        change: (proof, request) =>
          Effect.gen(function* () {
            const { operation: type, fact: body } = checkedChange(model, declared, proof, request);
            const id = yield* freshId(type);
            return yield* append(id, { type, body }, (reason) =>
              Option.getOrElse(
                decodeDenied(reason),
                () =>
                  new Denied({
                    subject: proof.subject,
                    permission: proof.permission,
                    object: body.object,
                  }),
              ),
            );
          }),
      });
    }),
  );
};
