// Direct entries use the command's own signer and the JSON order the Ledger keeps.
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
import { Arbitrary, Context, Effect, Exit, Layer, Option, Result, Schema, Stream } from "effect";
import { Base64Url } from "effect/encoding";

import { byteForms, secretForms, showsAny, spanText, tokenText } from "./Accounts.test-support.ts";
import { HumanId, ProjectId, readOrigin, type Signer } from "./index.ts";
import { between, idText, pairs, Refused, SEED, utf8, watched } from "./Keys.test-support.ts";
import { Senders, Stamp, signDirect, stamp } from "./MembershipLedger.ts";

const options = { arbitrary: { runs: 50, seed: SEED } };
const draw = { pair: pairs, word: idText(1, 60) };
const start = Revision.make(0);

it.effect.prop(
  "ST5 signs the saved project, stream, id, type, body, other slots and command",
  {
    ...draw,
    json: Arbitrary.schema(Schema.Json).pipe(
      Arbitrary.map((value) =>
        Schema.decodeSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(value)),
      ),
    ),
    stream: idText(1, 32),
    name: idText(1, 32),
    kind: idText(1, 32),
  },
  ({ pair, word, json, stream, name, kind }) =>
    Effect.gen(function* () {
      const project = ProjectId.make(word);
      const id = EntryId.make(name);
      const type = kind;
      const body = { unicode: "🍵\n" + word, items: [json] };
      const command = { actsFor: HumanId.make(word), key: pair.key, _tag: "command" } as const;
      const metadata = { z: { nested: [json] }, a: word };
      const entry = {
        type,
        body,
        metadata: { identity: { _tag: "stamped", senders: [command] }, ...metadata },
      };
      const signed = yield* signDirect(project, command, pair, stream, id, entry);
      const remote = yield* RemoteLedger;
      yield* remote.append(stream, id, signed);
      const saved = Option.getOrThrow(yield* Stream.runHead(remote.read(stream, start)));
      const sender = { _tag: "command", key: pair.key, actsFor: command.actsFor };
      const covered = {
        project,
        stream: saved.stream,
        id: saved.id,
        type: saved.type,
        body: saved.body,
        metadata: { z: saved.metadata["z"], a: saved.metadata["a"] },
        sender,
      };
      const signature = Base64Url.encode(
        pair.signBytes(utf8("kalfa-identity-direct\n" + JSON.stringify(covered) + "\n")),
      );
      const identity = { _tag: "direct", sender, signature };
      expect(saved.metadata).toStrictEqual({ ...metadata, identity });
      expect(readOrigin(saved.metadata["identity"])).toEqual(Option.some("direct"));
      expect(signed).toStrictEqual({ type, body, metadata: { ...metadata, identity } });
      expect(
        yield* signDirect(project, command, pair, stream, id, { type, body, metadata }),
      ).toEqual(signed);
      const original = { project, command, stream, id, entry };
      for (const change of [
        { project: ProjectId.make("p" + word) },
        { stream: "s" + stream },
        { id: EntryId.make("i" + name) },
        { entry: { ...entry, type: "t" + type } },
        { entry: { ...entry, body: [body] } },
        { entry: { ...entry, metadata: { ...metadata, a: "a" + word } } },
        { command: { ...command, actsFor: HumanId.make("h" + word) } },
      ]) {
        const next = { ...original, ...change };
        const changed = yield* signDirect(
          next.project,
          next.command,
          pair,
          next.stream,
          next.id,
          next.entry,
        );
        expect(changed.metadata?.["identity"]).toMatchObject({
          _tag: "direct",
          signature: expect.any(String),
        });
        expect(changed.metadata?.["identity"]).not.toMatchObject({ signature });
      }
      const mutable = { items: [word] };
      const during = { ...command };
      const mutating = {
        key: pair.key,
        sign: (message: Uint8Array) => {
          mutable.items.push(word);
          during.actsFor = HumanId.make("h" + word);
          return pair.sign(message);
        },
      };
      const snapshot = yield* signDirect(project, during, mutating, stream, id, {
        type,
        body: mutable,
        metadata: { other: mutable },
      });
      expect(snapshot).toStrictEqual(
        yield* signDirect(project, command, pair, stream, id, {
          type,
          body: { items: [word] },
          metadata: { other: { items: [word] } },
        }),
      );
      const bare = yield* signDirect(project, command, pair, stream, id, { type, body });
      expect(bare).toStrictEqual(
        yield* signDirect(project, command, pair, stream, id, {
          type,
          body,
          metadata: { identity },
        }),
      );
    }).pipe(Effect.provide(Memory.layer())),
  options,
);

class Store extends Context.Service<Store, Refused>()("test/Store") {}

it.effect.prop(
  "ST6 rejects mismatches before signing and propagates signer failures before append",
  {
    keys: Arbitrary.all({ pair: pairs, other: pairs }).pipe(
      Arbitrary.filter(({ pair, other }) => pair.key !== other.key),
    ),
    word: draw.word,
    short: between(0, 63),
    long: between(65, 160),
  },
  ({ keys: { pair, other }, word, short, long }) =>
    Effect.gen(function* () {
      const project = ProjectId.make(word);
      const id = EntryId.make(word);
      const command = { _tag: "command", actsFor: HumanId.make(word), key: pair.key } as const;
      const remote = yield* RemoteLedger;
      let calls = 0;
      const append = (sender: typeof command, signer: Signer<Refused, Store>) =>
        signDirect(
          project,
          sender,
          {
            key: signer.key,
            sign: (bytes) => {
              calls++;
              return signer.sign(bytes);
            },
          },
          word,
          id,
          { type: word, body: word },
        ).pipe(
          Effect.flatMap((entry) => remote.append(word, id, entry)),
          Effect.exit,
        );
      const defect = (exit: Exit.Exit<unknown, unknown>) =>
        Result.getOrThrow(Exit.findDefect(exit));
      const invalid = new Error("invalid direct entry or command key");
      expect(defect(yield* append(command, other))).toStrictEqual(invalid);
      // @ts-expect-error a caller past the types can present a window with the matching key
      expect(defect(yield* append({ ...command, _tag: "window" }, pair))).toStrictEqual(invalid);
      expect(calls).toBe(0);
      const refused = new Refused({ reason: "locked" });
      const failure = yield* append(command, {
        key: pair.key,
        sign: () => Effect.flatMap(Effect.service(Store), Effect.fail),
      }).pipe(Effect.provideService(Store, refused));
      expect(Option.getOrThrow(Exit.findErrorOption(failure))).toBe(refused);
      for (const length of [short, long]) {
        const malformed = yield* append(command, {
          key: pair.key,
          sign: () => Effect.succeed(new Uint8Array(length)),
        });
        expect(defect(malformed)).toStrictEqual(new Error("invalid direct signature"));
      }
      expect(calls).toBe(3);
      expect(yield* Stream.runCount(remote.read(word, start))).toBe(0);
      expect(Exit.isSuccess(yield* append(command, pair))).toBe(true);
      expect(calls).toBe(4);
    }).pipe(
      Effect.provide(Memory.layer()),
      Effect.provideService(Store, new Refused({ reason: "offline" })),
    ),
  options,
);

it.effect.prop(
  "ST7 only the signing call adds a span and no trace carries private material",
  { ...draw, body: tokenText, slot: tokenText },
  ({ pair, word, body, slot }) =>
    Effect.gen(function* () {
      const project = ProjectId.make(word);
      const id = EntryId.make(word);
      const command = { _tag: "command", key: pair.key, actsFor: HumanId.make(word) } as const;
      const entry: NewEntry = { type: word, body, metadata: { other: slot } };
      const ledger = yield* Ledger;
      const run = yield* watched(
        Effect.gen(function* () {
          yield* ledger.append(word, id, entry);
          yield* ledger.transaction((tx) => {
            Result.getOrThrow(tx.append(word, EntryId.make("b" + word), entry));
          });
        }),
      );
      expect(Exit.isSuccess(run.exit)).toBe(true);
      expect(run.spans.map((span) => span.name)).toEqual(["ledger.append", "ledger.transaction"]);
      const hidden = [...secretForms(body), ...secretForms(slot), ...byteForms(pair.secret)];
      expect(showsAny([...run.spans.map(spanText), ...run.logs], hidden)).toEqual([]);
      for (const length of [64, 63]) {
        let signature = new Uint8Array(0);
        const signer = {
          ...pair,
          sign: Effect.fn("test.sign")(function* (message: Uint8Array) {
            signature = (yield* pair.sign(message)).slice(0, length);
            return signature;
          }),
        };
        const signed = yield* watched(signDirect(project, command, signer, word, id, entry));
        expect(Exit.isSuccess(signed.exit)).toBe(length === 64);
        expect(signed.spans.map((span) => span.name)).toEqual(["identity.signDirect", "test.sign"]);
        const [parent, child] = signed.spans;
        expect(parent?.attributes.get("kalfa.identity.key")).toBe(pair.key);
        expect(parent?.attributes.get("kalfa.identity.project")).toBe(project);
        expect(child && Option.getOrThrow(child.parent).spanId).toBe(parent?.spanId);
        expect(
          showsAny(
            [...signed.spans.map(spanText), ...signed.logs],
            [...hidden, ...byteForms(signature)],
          ),
        ).toEqual([]);
      }
    }).pipe(
      Effect.provide(
        LedgerMiddleware.wrap(Stamp).pipe(
          Layer.provide(Memory.layer()),
          Layer.provide(stamp),
          Layer.provide(
            Layer.succeed(
              Senders,
              Effect.succeed([{ _tag: "command", key: pair.key, actsFor: HumanId.make(word) }]),
            ),
          ),
        ),
      ),
    ),
  options,
);
