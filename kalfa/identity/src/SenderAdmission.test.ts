// Every new entry passes through the app's list, including entries in a transaction.
import { expect, it } from "@effect/vitest";
import {
  defaults,
  EntryId,
  Ledger,
  type LedgerAdmission,
  type NewEntry,
  Revision,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";

import { byteForms, showsAny, tokenText } from "./Accounts.test-support.ts";
import { agentScene, fresh, join, leave, signedW } from "./Agents.test-support.ts";
import * as Change from "./Change.ts";
import {
  contextFor,
  createdSigned,
  humanId,
  kept,
  N,
  type Scene,
  sceneTexture,
  signedMove,
  signText,
} from "./History.test-support.ts";
import { Kept } from "./Kept.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { bodyOf, identityLedger, rawAppend, streamOf, tagOf } from "./Ledger.test-support.ts";
import { Admission, admission, entryId, signDirect, STREAM } from "./MembershipLedger.ts";
import { Sender } from "./Sender.ts";
import { admissions } from "./Test.ts";

const options = { arbitrary: { runs: 15, seed: SEED, maxShrinks: 8 }, timeout: 60_000 };
const stream = STREAM + "/notes";
const id = EntryId.make("one");
const note = { type: "note", body: null };
const stamped = (...senders: Array<Sender>) => ({
  identity: {
    _tag: "stamped",
    senders: senders.map((sender) =>
      sender._tag === "hands" ? { ...sender, _tag: "computer" } : sender,
    ),
  },
});

const open = Effect.fnUntraced(function* (
  history: ReadonlyArray<Kept>,
  layer: Layer.Layer<Ledger> = identityLedger(),
) {
  const ledger = Context.get(yield* Layer.build(layer), Ledger);
  for (const value of history) yield* rawAppend(ledger, value);
  return ledger;
});

const entries = (ledger: Ledger["Service"], on = stream) =>
  Stream.runCollect(ledger.read(on, Revision.make(0)));

const refused = (reason: string, admission: string = Admission.key) => ({
  _tag: "AdmissionRefused",
  admission,
  reason,
});

/** A refusal leaves the entire stream unchanged, including entries with the id tried here. */
const reject = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  entry: NewEntry,
  reason: string,
  on: string = stream,
  name: EntryId = id,
) {
  const before = yield* entries(ledger, on);
  expect(yield* Effect.flip(ledger.append(on, name, entry))).toMatchObject(refused(reason));
  expect(yield* entries(ledger, on)).toEqual(before);
});

admissions(
  {
    admits: (history, senders) =>
      Effect.gen(function* () {
        const ledger = yield* open(history);
        const answers: Array<boolean> = [];
        const saved: Array<string> = [];
        for (const [n, sender] of senders.entries()) {
          const name = EntryId.make("sender-" + n);
          const result = yield* Effect.result(
            ledger.append(stream, name, { ...note, metadata: stamped(sender) }),
          );
          if (Result.isFailure(result))
            expect(result.failure).toMatchObject(refused("OtherSender"));
          else saved.push(name);
          answers.push(Result.isSuccess(result));
        }
        expect((yield* entries(ledger)).map((entry) => entry.id)).toEqual(saved);
        return answers;
      }).pipe(Effect.scoped, Effect.orDie),
  },
  { runs: 15, timeout: 60_000 },
);

it.effect.prop(
  "A2 every stamped sender matches in full, even between two live senders",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, project, s, signed, at } = agentScene(scene, 0);
      const ledger = yield* open(signed.map((value) => kept(value, at)));
      const byKey = (n: number) => Option.getOrThrow(project.sender(ctx.world(n).key));
      const window = byKey(N.W);
      const keyed = byKey(N.A);
      const summoned = Sender.cases.agent.make({ ...s.here, actsFor: ctx.human });
      const other = Sender.cases.agent.make({ ...s.h2, actsFor: humanId(ctx, 1) });
      if (keyed._tag !== "agent") return expect.fail("a keyed agent");
      const changed: Array<Sender> = [
        { ...window, actsFor: other.actsFor },
        Sender.cases.command.make({ key: ctx.world(N.W).key, actsFor: ctx.human }),
        { ...keyed, id: s.left.id },
        { ...keyed, name: s.left.name },
        Sender.cases.agent.make({ id: keyed.id, name: keyed.name, actsFor: keyed.actsFor }),
        { ...summoned, key: ctx.world(N.A).key },
        { ...summoned, id: s.left.id },
        { ...summoned, name: s.left.name },
        { ...summoned, actsFor: other.actsFor },
        { ...summoned, ...s.left },
        { ...summoned, ...s.keyOut },
        Sender.cases.window.make({ key: ctx.world(N.Q).key, actsFor: ctx.human }),
      ];
      for (const stale of changed) {
        for (const list of [
          [stale, window, other],
          [window, stale, other],
          [window, other, stale],
        ]) {
          yield* reject(ledger, { ...note, metadata: stamped(...list) }, "OtherSender");
        }
      }
      const metadata = stamped(window, other, byKey(N.H), keyed, byKey(N.C), summoned);
      yield* ledger.append(stream, id, { ...note, metadata });
      expect(yield* entries(ledger)).toMatchObject([{ id, metadata }]);
    }).pipe(Effect.scoped),
  options,
);

const fixture = (scene: Scene) => {
  const ctx = contextFor(scene);
  const signer = ctx.world(N.C);
  const command = Sender.cases.command.make({ key: signer.key, actsFor: ctx.human });
  const created = kept(createdSigned(ctx));
  const grant = kept(signedMove(ctx, { _: "grant", signer: N.D, kind: "command", target: N.C }));
  const revoke = kept(signedMove(ctx, { _: "revoke", signer: N.D, target: N.C }));
  const next = ctx.world(N.Z);
  const change = Change.Rotated.make({ project: ctx.project, key: signer.key, next: next.key });
  const rotate = new Kept({
    signed: signText(Change.text(change), next),
    keptAt: 0,
    sentBy: command,
  });
  return { ctx, signer, command, created, grant, revoke, next, rotate };
};

it.effect.prop(
  "A3 only a complete, unmixed slot supplies a sender",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { created, grant, command } = fixture(scene);
      const ledger = yield* open([created, grant]);
      const body = stamped(command);
      const direct = {
        _tag: "direct",
        sender: command,
        signature: Base64Url.encode(new Uint8Array(64)),
      };
      yield* reject(ledger, { ...note, body }, "NoSender");
      for (const identity of [
        null,
        {},
        { _tag: "unknown", senders: [command] },
        stamped().identity,
        { _tag: "stamped", senders: [command, null] },
        { _tag: "stamped", senders: [{ ...command, extra: true }] },
        { ...body.identity, signature: direct.signature },
        { ...direct, senders: [command] },
        { ...direct, sender: { ...command, _tag: "window" } },
        { ...direct, signature: "!" },
        ...[0, 63, 65].map((n) => ({ ...direct, signature: Base64Url.encode(new Uint8Array(n)) })),
      ]) {
        yield* reject(ledger, { ...note, body, metadata: { identity } }, "NoSender");
      }
      yield* ledger.append(stream, id, { ...note, body, metadata: body });
      expect(yield* entries(ledger)).toMatchObject([{ id }]);
    }).pipe(Effect.scoped),
  options,
);

const signatureOf = (entry: NewEntry) =>
  Schema.decodeUnknownSync(Schema.Struct({ signature: Schema.Uint8ArrayFromBase64Url }))(
    entry.metadata?.["identity"],
  ).signature;

it.effect.prop(
  "A4 a direct signature covers the whole entry and its command must still be current",
  { scene: sceneTexture, json: Arbitrary.schema(Schema.Json) },
  ({ scene, json }) =>
    Effect.gen(function* () {
      const { ctx, command, signer, next, created, grant, rotate, revoke } = fixture(scene);
      const ledger = yield* open([created, grant]);
      const entry = {
        type: "post",
        body: { nested: [json] },
        metadata: { other: { also: [json] }, extra: ctx.other },
      };
      const signed = yield* signDirect(ctx.project, command, signer, stream, id, entry);
      const wrongHuman = { ...command, actsFor: humanId(ctx, 1) };
      const signature = signatureOf(signed);
      const changed = (sender: Sender, bytes: Uint8Array) => ({
        ...signed,
        metadata: {
          ...entry.metadata,
          identity: { _tag: "direct", sender, signature: Base64Url.encode(bytes) },
        },
      });
      yield* reject(ledger, signed, "BadSignature", stream + "x");
      yield* reject(ledger, signed, "BadSignature", stream, EntryId.make("two"));
      yield* reject(
        ledger,
        yield* signDirect(ctx.other, command, signer, stream, id, entry),
        "BadSignature",
      );
      for (const bent of [
        { ...signed, type: "edit" },
        { ...signed, body: [json] },
        { ...signed, metadata: { ...signed.metadata, extra: ctx.project } },
        changed(wrongHuman, signature),
        changed(
          command,
          signature.map((b) => b ^ 1),
        ),
      ])
        yield* reject(ledger, bent, "BadSignature");
      yield* reject(
        ledger,
        yield* signDirect(ctx.project, wrongHuman, signer, stream, id, entry),
        "OtherSender",
      );

      const revoked = yield* open([created, grant, revoke]);
      yield* reject(revoked, signed, "OtherSender");
      yield* rawAppend(ledger, rotate);
      yield* reject(ledger, signed, "OtherSender");
      yield* reject(ledger, { ...note, metadata: stamped(command) }, "OtherSender");
      const replacement = { ...command, key: next.key };
      const current = yield* signDirect(ctx.project, replacement, next, stream, id, entry);
      yield* ledger.append(stream, id, current);
      yield* ledger.append(stream, EntryId.make("again"), {
        ...note,
        metadata: stamped(replacement),
      });
      expect(yield* entries(ledger)).toMatchObject([{ id, ...current }, { id: "again" }]);
    }).pipe(Effect.scoped),
  options,
);

const membership = (value: Kept) => ({ type: tagOf(value), body: bodyOf(value) });

it.effect.prop(
  "A5 membership validates the change and any slot against the project before it",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, created, grant, command, signer, rotate, next } = fixture(scene);
      const ledger = yield* open([created, grant]);
      const name = entryId(rotate.signed);
      const entry = membership(rotate);
      const metadata = stamped(command);
      const bare = membership(kept(rotate.signed));
      yield* reject(ledger, { ...bare, metadata }, "NoSender", STREAM, name);
      yield* reject(ledger, { ...entry, metadata: { identity: null } }, "NoSender", STREAM, name);
      yield* reject(
        ledger,
        { ...entry, metadata: stamped({ ...command, key: next.key }) },
        "OtherSender",
        STREAM,
        name,
      );
      const direct = yield* signDirect(ctx.project, command, signer, STREAM, name, entry);
      yield* reject(
        ledger,
        { ...direct, metadata: { ...direct.metadata, other: 1 } },
        "BadSignature",
        STREAM,
        name,
      );
      yield* ledger.append(stream, id, { ...note, metadata });
      for (const valid of [direct, { ...entry, metadata }, entry]) {
        const target = valid === direct ? ledger : yield* open([created, grant]);
        yield* target.append(STREAM, name, valid);
        expect(yield* streamOf(target)).toHaveLength(3);
        yield* reject(target, { ...note, metadata }, "OtherSender", stream, EntryId.make("after"));
      }
    }).pipe(Effect.scoped),
  options,
);

class App extends Context.Service<App, LedgerAdmission.LedgerAdmission>()("test/App") {}

it.effect.prop(
  "A6 a step sees its own grant, revoke or leave and a rollback restores the committed project",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { ctx, created, grant, command, revoke } = fixture(scene);
      const agent = fresh(ctx, "agent");
      const joined = kept(signedW(ctx, join(N.D, agent.id, agent.name)));
      const left = kept(signedW(ctx, leave(N.D, agent.id)));
      const summoned = Sender.cases.agent.make({ ...agent, actsFor: ctx.human });
      for (const cold of [true, false]) {
        let active = Context.get(yield* Layer.build(admission), Admission);
        const restartable = Layer.succeed(Admission, {
          admit: (entry, tx, prefix) => active.admit(entry, tx, prefix),
        });
        const later = Layer.succeed(App, {
          admit: (entry) => (entry.type === "undo" ? Result.fail("undone") : Result.void),
        });
        const layer = MemoryLedger.layer(defaults, [Admission, App]).pipe(
          Layer.provide(Layer.merge(restartable, later)),
        );
        const ledger = yield* open([created, joined], layer);
        const startCold = Effect.gen(function* () {
          if (cold) active = Context.get(yield* Layer.build(admission), Admission);
        });
        const write = { ...note, metadata: stamped(command) };
        yield* startCold;
        expect(
          yield* Effect.flip(
            ledger.transaction((tx) => {
              Result.getOrThrow(tx.append(STREAM, entryId(grant.signed), membership(grant)));
              Result.getOrThrow(tx.append(stream, id, { ...write, type: "undo" }));
            }),
          ),
        ).toMatchObject(refused("undone", App.key));
        expect(yield* streamOf(ledger)).toHaveLength(2);
        yield* reject(ledger, write, "OtherSender");

        const append = (change: Kept, sender: Sender) =>
          ledger.transaction((tx) => {
            Result.getOrThrow(tx.append(STREAM, entryId(change.signed), membership(change)));
            return Result.getOrThrow(
              tx.append(stream, entryId(change.signed), { ...note, metadata: stamped(sender) }),
            );
          });
        yield* startCold;
        yield* append(grant, command);
        expect(yield* entries(ledger)).toHaveLength(1);
        yield* startCold;
        yield* ledger.append(stream, id, write);
        expect(yield* entries(ledger)).toHaveLength(2);
        for (const [change, sender] of [
          [revoke, command],
          [left, summoned],
        ] as const) {
          yield* startCold;
          expect(yield* Effect.flip(append(change, sender))).toMatchObject(refused("OtherSender"));
          expect(yield* streamOf(ledger)).toHaveLength(3);
          yield* ledger.append(stream, entryId(change.signed), {
            ...note,
            metadata: stamped(sender),
          });
        }
      }
    }).pipe(Effect.scoped),
  options,
);

it.effect.prop(
  "A7 the app decides presence and only the enclosing Ledger span names a refusal",
  { scene: sceneTexture, marker: tokenText },
  ({ scene, marker }) =>
    Effect.gen(function* () {
      const { ctx, signer, command, created, grant } = fixture(scene);
      const body = "body-" + marker;
      const other = "other-" + marker;
      const reason = "proof-" + marker;
      const entry = yield* signDirect(ctx.project, command, signer, stream, id, {
        type: "act",
        body,
        metadata: { other },
      });
      const check = Layer.succeed(App, {
        admit: (entry) =>
          entry.type === "act" && entry.metadata["proof"] === undefined
            ? Result.fail(reason)
            : Result.void,
      });
      const app = MemoryLedger.layer(defaults, [Admission, App]).pipe(
        Layer.provide(Layer.merge(admission, check)),
      );
      for (const operation of ["append", "transaction"]) {
        for (const mode of ["changed", "presence", "allowed"]) {
          const ledger = yield* open([created, grant], mode === "allowed" ? identityLedger() : app);
          const value = mode === "changed" ? { ...entry, body: null } : entry;
          const { exit, spans, logs } = yield* watched(
            operation === "append"
              ? ledger.append(stream, id, value)
              : ledger.transaction((tx) => Result.getOrThrow(tx.append(stream, id, value))),
          );
          const refusal =
            mode === "changed"
              ? refused("BadSignature")
              : mode === "presence"
                ? refused(reason, App.key)
                : undefined;
          expect(Exit.isSuccess(exit)).toBe(refusal === undefined);
          if (Exit.isFailure(exit) && refusal !== undefined)
            expect(Result.getOrThrow(Cause.findError(exit.cause))).toMatchObject(refusal);
          expect(yield* entries(ledger)).toHaveLength(refusal === undefined ? 1 : 0);
          expect(spans.map((span) => span.name)).toEqual(["ledger." + operation]);
          const span = spans[0];
          expect(span?.attributes.get("error.type")).toBe(refusal?._tag);
          expect(span?.attributes.get("kalfa.ledger.admission")).toBe(refusal?.admission);
          expect(span?.status._tag === "Ended" && Exit.isSuccess(span.status.exit)).toBe(
            refusal === undefined,
          );
          expect(
            showsAny(
              [
                ...logs,
                ...spans.flatMap((span) => [
                  JSON.stringify([...span.attributes]),
                  JSON.stringify(Predicate.hasProperty(span, "events") ? span.events : []),
                  span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
                    ? Cause.pretty(span.status.exit.cause)
                    : "",
                ]),
              ],
              [body, other, reason, "BadSignature", ...byteForms(signatureOf(entry))],
            ),
          ).toEqual([]);
        }
      }
    }).pipe(Effect.scoped),
  options,
);
