// The gateway or computer supplies the senders. Only the saved slot can tell a reader which path an entry took.
import { expect, it } from "@effect/vitest";
import {
  EntryId,
  Ledger,
  LedgerMiddleware,
  RemoteLedger,
  Revision,
  type NewEntry,
} from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import {
  Arbitrary,
  type Array as Arr,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";

import { AgentId, AgentName, HumanId, KeyId, readOrigin, type Sender } from "./index.ts";
import { bytes, idText, pairs, SEED } from "./Keys.test-support.ts";
import { Senders, Stamp, stamp } from "./MembershipLedger.ts";

const options = { arbitrary: { runs: 50, seed: SEED } };
const start = Revision.make(0);
const id = (n: number) => EntryId.make(String(n));
const draw = { first: pairs, second: pairs, author: pairs, word: idText(1, 60) };
const wrapped = (source: Senders["Service"]) =>
  LedgerMiddleware.wrap(Stamp).pipe(
    Layer.provide(Memory.layer()),
    Layer.provide(stamp),
    Layer.provide(Layer.succeed(Senders, source)),
  );

it.effect.prop(
  "ST1 keeps every sender in order with its own human",
  draw,
  ({ first, second, author, word }) =>
    Effect.gen(function* () {
      const actsFor = HumanId.make(word);
      const window = { _tag: "window", key: first.key, actsFor } as const;
      const computer = { _tag: "hands", key: second.key, actsFor } as const;
      const command = {
        _tag: "command",
        key: author.key,
        actsFor: HumanId.make("c" + word),
      } as const;
      const agent = {
        _tag: "agent",
        id: AgentId.make(word),
        name: AgentName.make(word),
        actsFor: HumanId.make("b" + word),
      } as const;
      const keyed = { ...agent, id: AgentId.make("a" + word), key: second.key };
      const lists: Array<Arr.NonEmptyReadonlyArray<Sender>> = [
        [window],
        [computer],
        [command],
        [agent],
        [keyed],
        [window, computer, agent, window, keyed, command],
        [window, agent, command],
        [window, keyed, command],
        [window, agent],
        [window, keyed],
      ];
      const ledger = Context.get(yield* Layer.build(wrapped(Effect.succeed([window]))), Ledger);
      for (const [n, list] of lists.entries()) {
        yield* ledger
          .append(word, id(n), { type: word, body: null })
          .pipe(Effect.provideService(Senders, Effect.succeed(list)));
      }
      const entries = yield* Stream.runCollect(ledger.read(word, start));
      expect(entries.map((entry) => entry.metadata)).toStrictEqual(
        lists.map((list) => ({
          identity: {
            _tag: "stamped",
            senders: list.map((sender) =>
              sender._tag === "hands" ? { ...sender, _tag: "computer" } : sender,
            ),
          },
        })),
      );
      for (const entry of entries)
        expect(readOrigin(entry.metadata["identity"])).toEqual(Option.some("stamped"));
    }).pipe(Effect.scoped),
  options,
);

class Other extends LedgerMiddleware.Service<Other>()("test/Other", { slot: "other" }) {}

it.effect.prop(
  "ST2 only replaces Identity's slot on local and remote appends",
  {
    ...draw,
    json: Arbitrary.schema(Schema.Json).pipe(
      Arbitrary.map((value) =>
        Schema.decodeSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(value)),
      ),
    ),
    signature: bytes(64),
  },
  ({ first, second, word, json, signature }) =>
    Effect.gen(function* () {
      const command = { _tag: "command", key: first.key, actsFor: HumanId.make(word) } as const;
      const sender = { ...command, key: second.key, actsFor: HumanId.make("x" + word) };
      const direct = { _tag: "direct", sender, signature: Base64Url.encode(signature) };
      const stamped = { _tag: "stamped", senders: [sender] };
      const body = { identity: direct, senders: [sender], json };
      const extra = { nested: [json] };
      const layers = Layer.merge(
        stamp,
        LedgerMiddleware.layer(
          Other,
          Effect.succeed(() => Option.some(extra)),
        ),
      ).pipe(Layer.provide(Layer.succeed(Senders, Effect.succeed([command]))));
      const wrappers: ReadonlyArray<
        Layer.Layer<RemoteLedger, never, Ledger | RemoteLedger | Stamp | Other>
      > = [LedgerMiddleware.wrap(Other, Stamp), LedgerMiddleware.wrapRemote(Other, Stamp)];
      for (const wrapper of wrappers) {
        const remote = Context.get(
          yield* Layer.build(wrapper.pipe(Layer.provide(Memory.layer()), Layer.provide(layers))),
          RemoteLedger,
        );
        const entries: NewEntry[] = [
          { type: word, body },
          ...[direct, stamped].map((identity) => ({
            type: word,
            body,
            metadata: { kept: extra, identity },
          })),
        ];
        for (const [n, entry] of entries.entries()) yield* remote.append(word, id(n), entry);
        const saved = yield* Stream.runCollect(remote.read(word, start));
        expect(saved.map(({ type, body, metadata }) => ({ type, body, metadata }))).toStrictEqual(
          entries.map((entry) => ({
            ...entry,
            metadata: {
              ...entry.metadata,
              other: extra,
              identity: { _tag: "stamped", senders: [command] },
            },
          })),
        );
      }
    }).pipe(Effect.scoped),
  options,
);

it.effect.prop(
  "ST3 reads once before each call and snapshots the list for the whole step",
  draw,
  ({ first, second, word }) =>
    Effect.gen(function* () {
      const a = { _tag: "window", key: first.key, actsFor: HumanId.make(word) } as const;
      const b = { ...a, key: second.key, actsFor: HumanId.make("b" + word) };
      const before = [a, b];
      const during: [Sender, Sender] = [a, b];
      let reads = 0;
      const source: Senders["Service"] = Effect.sync(() => (++reads === 1 ? during : [b]));
      const ledger = Context.get(yield* Layer.build(wrapped(source)), Ledger);
      expect(reads).toBe(0);
      const entry = { type: word, body: { senders: [b] } };
      const slot = (senders: ReadonlyArray<Sender>) => ({ identity: { _tag: "stamped", senders } });
      yield* ledger.transaction((tx) => {
        expect(reads).toBe(1);
        during.reverse();
        for (const n of [1, 2]) {
          Result.getOrThrow(tx.append(word, id(n), { ...entry, metadata: slot([b]) }));
          expect(Option.getOrThrow(tx.get(word, id(n))).metadata).toStrictEqual(slot(before));
        }
      });
      expect(reads).toBe(1);
      yield* ledger.append(word, id(3), entry);
      yield* ledger
        .append(word, id(4), entry)
        .pipe(Effect.provideService(Senders, Effect.succeed([a])));
      expect(reads).toBe(2);
      yield* ledger.append(word, id(1), entry);
      expect(reads).toBe(3);
      const all = yield* Stream.runCollect(ledger.read(word, start));
      expect(all.map((row) => row.metadata)).toStrictEqual([
        slot(before),
        slot(before),
        slot([b]),
        slot([a]),
      ]);
    }).pipe(Effect.scoped),
  options,
);

it.effect.prop(
  "ST4 reads only complete cases and stops an invalid stamp before the write",
  { ...draw, raw: bytes(64) },
  ({ first, word, raw }) =>
    Effect.gen(function* () {
      const key = first.key;
      const sender = { _tag: "command", key, actsFor: HumanId.make(word) } as const;
      const signature = Base64Url.encode(raw);
      const direct = { _tag: "direct", sender, signature };
      const stamped = { _tag: "stamped", senders: [sender] };
      expect(readOrigin(direct)).toEqual(Option.some("direct"));
      expect(readOrigin(stamped)).toEqual(Option.some("stamped"));
      const wrong = [
        { ...sender, _tag: "window" },
        { ...sender, _tag: "computer" },
        { _tag: "agent", id: word, name: word, actsFor: word },
      ];
      for (const slot of [
        undefined,
        null,
        { _tag: "stamped" },
        { ...stamped, senders: [] },
        { ...stamped, _tag: "unknown" },
        { ...stamped, signature },
        ...[
          { _tag: "command", key },
          { ...sender, key: word },
          { ...sender, _tag: "hands" },
          { _tag: "agent", name: word, actsFor: word },
          { _tag: "agent", id: word, actsFor: word },
        ].map((bad) => ({ ...stamped, senders: [sender, bad] })),
        { sender, signature },
        { _tag: "direct", sender },
        { ...direct, signature: "!" },
        { ...direct, signature: Base64Url.encode(raw.slice(1)) },
        { ...direct, senders: [sender] },
        { ...direct, proof: word },
        { ...direct, sender: { ...sender, extra: word } },
        ...wrong.map((value) => ({ ...direct, sender: value })),
      ])
        expect(readOrigin(slot)).toEqual(Option.none());
      const ledger = Context.get(yield* Layer.build(wrapped(Effect.succeed([sender]))), Ledger);
      // A JavaScript caller can give an empty list despite the service's type.
      const empty: [Sender] = [sender];
      empty.pop();
      const malformed: [Sender, Sender] = [
        sender,
        { ...sender, key: KeyId.make(word, { disableChecks: true }) },
      ];
      for (const list of [empty, malformed]) {
        const attempt = yield* ledger
          .append(word, id(1), { type: word, body: null })
          .pipe(Effect.provideService(Senders, Effect.succeed(list)), Effect.exit);
        expect(Result.getOrThrow(Exit.findDefect(attempt))).toStrictEqual(
          new Error("invalid Identity senders"),
        );
      }
      expect(yield* Stream.runCount(ledger.read(word, start))).toBe(0);
    }).pipe(Effect.scoped),
  options,
);
