import { expect, it } from "@effect/vitest";
import * as Identity from "@kalfa/identity/program";
import { Journal, Program } from "@kalfa/program";
import { Arbitrary, Effect, Exit, Option, Predicate, Result, Schema, Stream } from "effect";
import { Base64Url } from "effect/encoding";

import { AgentId, AgentName, HumanId, readOrigin, type KeyId, type Sender } from "./index.ts";
import { between, bytes, idText, pairs, SEED, watched } from "./Keys.test-support.ts";

const options = { arbitrary: { runs: 50, seed: SEED } };
const draw = { first: pairs, word: idText(1, 60) };
const command = (key: KeyId, word: string) =>
  ({ _tag: "command", key, actsFor: HumanId.make("c" + word) }) as const;

const stamped = (...senders: ReadonlyArray<Schema.Json>) => ({ _tag: "stamped", senders });
const read = (metadata: Program.Metadata) =>
  Identity.sender.pipe(
    Effect.provideService(Program.Step, { id: Program.DeliveryId.make("msg"), metadata }),
  );

const refused = Effect.fnUntraced(function* (metadata: Program.Metadata) {
  const result = yield* Effect.result(read(metadata));
  expect(Result.isFailure(result)).toBe(true);
  if (Result.isFailure(result)) {
    expect(result.failure).toBeInstanceOf(Identity.NoSender);
    expect({ ...result.failure }).toStrictEqual({ _tag: "NoSender" });
  }
});

const Ask = Schema.TaggedStruct("ask", { identity: Schema.Json });

it.effect.prop(
  "S1 each step reads all its senders in order with their own humans",
  {
    ...draw,
    second: pairs,
    author: pairs,
    middle: Arbitrary.array(between(0, 4), { maxLength: 8 }),
  },
  ({ first, second, author, word, middle }) =>
    Effect.gen(function* () {
      const actsFor = HumanId.make(word);
      const window = { _tag: "window", key: first.key, actsFor } as const;
      const hands = { _tag: "hands", key: second.key, actsFor } as const;
      const agent = {
        _tag: "agent",
        id: AgentId.make(word),
        name: AgentName.make(word),
        actsFor: HumanId.make("a" + word),
      } as const;
      const keyed = { ...agent, id: AgentId.make("k" + word), key: second.key };
      const connection = command(author.key, word);
      const clients = [window, hands, agent, keyed, connection];
      const saved = (senders: ReadonlyArray<Sender>) =>
        stamped(
          ...senders.map((sender) =>
            sender._tag === "hands" ? { ...sender, _tag: "computer" } : sender,
          ),
        );
      const other = stamped(command(first.key, "b" + word));
      for (const sender of clients) {
        expect(yield* read({ other, identity: saved([sender]) })).toStrictEqual([sender]);
      }

      const event = [
        window,
        hands,
        agent,
        window,
        ...middle.map((n) => clients[n] ?? window),
        keyed,
        connection,
      ];
      const answers: Array<ReadonlyArray<Sender> | Identity.NoSender> = [];
      const program = Program.make("asks").pipe(
        Program.inputs(Ask, function* () {
          const answer = yield* Identity.sender.pipe(Effect.catchTag("NoSender", Effect.succeed));
          answers.push(answer);
        }),
      );
      const body = Ask.make({ identity: other });
      yield* Stream.make(
        Program.deliver(body, { metadata: { other, identity: saved(event) } }),
        Program.deliver(Ask.make({ identity: saved(event) }), {
          metadata: { other, identity: saved([window, agent]) },
        }),
        body,
      ).pipe(program(), Stream.runDrain, Effect.provide(Journal.layerMemory));
      expect(answers).toStrictEqual([event, [window, agent], new Identity.NoSender({})]);
    }),
  options,
);

it.effect.prop(
  "S2 a missing or invalid stamp fails whole with an empty NoSender",
  draw,
  ({ first, word }) =>
    Effect.gen(function* () {
      const sender = command(first.key, word);
      const other = stamped(sender);
      yield* refused({});
      yield* refused({ other });
      for (const identity of [
        null,
        { ...other, _tag: "unknown" },
        stamped(),
        stamped(sender, { _tag: "agent", name: word, actsFor: word }),
        stamped(sender, { ...sender, extra: word }),
        { ...other, sender },
        stamped({ ...sender, _tag: "hands" }),
      ])
        yield* refused({ other, identity });
    }),
  options,
);

it.effect.prop(
  "S3 only a stamped command counts as a step sender",
  { ...draw, signature: bytes(64) },
  ({ first, word, signature }) =>
    Effect.gen(function* () {
      const sender = command(first.key, word);
      const direct = { _tag: "direct", sender, signature: Base64Url.encode(signature) };
      expect(readOrigin(direct)).toEqual(Option.some("direct"));
      yield* refused({ identity: direct });
      yield* refused({ identity: { ...direct, signature: "" } });
      expect(yield* read({ identity: stamped(sender) })).toStrictEqual([sender]);
    }),
  options,
);

it.effect.prop(
  "S4 every read finishes one span without data or logs",
  { ...draw, signature: bytes(64) },
  ({ first, word, signature }) =>
    Effect.gen(function* () {
      const sender = command(first.key, word);
      const direct = { _tag: "direct", sender, signature: Base64Url.encode(signature) };
      for (const [identity, success] of [
        [stamped(sender), true],
        [direct, false],
        [stamped(sender, word), false],
      ] as const) {
        const { spans, logs, exit } = yield* watched(read({ identity, other: word }));
        expect(Exit.isSuccess(exit)).toBe(success);
        expect(spans.map((span) => span.name)).toEqual(["identity.sender"]);
        for (const span of spans) {
          expect(span.status._tag).toBe("Ended");
          expect([...span.attributes.keys()]).toEqual([]);
          expect(Predicate.hasProperty(span, "events") ? span.events : []).toEqual([]);
        }
        expect(logs).toEqual([]);
      }
    }),
  options,
);
