// RV1 to RV4: the webhook receiver. Each request goes in and out as a web request and response, on made-up deliveries signed with a made-up
// secret, and the listeners write down what they hear, so nothing here starts a server or reaches GitHub.
import { expect, it } from "@effect/vitest";
import { RepositoryPath } from "@kalfa/codehost";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, ByteSize, Deferred, Duration, Effect, Fiber, Redacted } from "effect";
import { TestClock } from "effect/testing";

import {
  answer,
  between,
  bytesOf,
  caseTwin,
  delivered,
  headersOf,
  logged,
  macLayer,
  options,
  pick,
  post,
  recording,
  scene,
  type Scene,
  SECRET,
  SEED,
  sentOf,
  sign,
} from "./Webhook.test-support.ts";
import * as Webhook from "./Webhook.ts";

const run = { arbitrary: { runs: runsFor({ fast: 50, full: 300 }), seed: SEED }, timeout: 60_000 };
const path = RepositoryPath.RepositoryPath.make;

type Heard = Array<{ readonly by: string; readonly heard: Webhook.Heard }>;

/** One listener for the scene's repository, in the scene's own spelling. */
const listening = ({ repository }: Scene, heard: Heard) =>
  options(new Map([[path(repository), recording(heard, repository)]]));

const flip = (byte: number | undefined, bit: number) => (byte ?? 0) ^ (1 << bit);

// RV1. Plants: call `hear` before `verify`; answer 204 for `NoSignature`.
it.effect.prop(
  "RV1 a delivery with no signature or a wrong one answers 401 with nothing in it and reaches no listener, and the same delivery rightly signed is heard",
  {
    world: scene,
    malformed: pick(["", "sha256=", "sha1=00", "sha256=zz", `sha256=${"0".repeat(63)}`]),
    at: between(0, 10_000),
    bit: between(0, 7),
  },
  ({ world, malformed, at, bit }) =>
    Effect.gen(function* () {
      const heard: Heard = [];
      const receiver = Webhook.receive(listening(world, heard));

      for (const [index, { event, body }] of sentOf(world, world.repository).entries()) {
        const bytes = bytesOf(body);
        const changed = bytes.map((byte, i) => (i === at % bytes.length ? flip(byte, bit) : byte));
        const good = yield* sign(bytes);
        const other = yield* sign(bytesOf({ ...body, moved: true }));
        const { "x-hub-signature-256": _, ...unsigned } = headersOf(event, world.id, good);
        const forged: ReadonlyArray<readonly [string, Request]> = [
          ["absent", post(unsigned, bytes)],
          ["malformed", post(headersOf(event, world.id, malformed), bytes)],
          ["wrong key", post(headersOf(event, world.id, yield* sign(bytes, `${SECRET}x`)), bytes)],
          ["changed bytes", post(headersOf(event, world.id, good), changed)],
          ["moved from another body", post(headersOf(event, world.id, other), bytes)],
        ];
        for (const [how, request] of forged) {
          const reply = yield* answer(receiver, request);
          expect([reply.status, reply.body], `${event}: ${how}`).toEqual([401, ""]);
          expect(heard.length, `${event}: ${how} reaches no listener`).toBe(index);
        }

        const reply = yield* answer(receiver, post(headersOf(event, world.id, good), bytes));
        expect(reply.status, `${event}: rightly signed`).toBe(202);
        expect(heard.length, `${event}: rightly signed is heard`).toBe(index + 1);
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);

// RV2. Plant: fork `hear` and reply at once.
it.effect.prop(
  "RV2 202 comes only after the listener saved the delivery: there is no reply while it saves, and a save that fails, a secret that cannot be read or a wait that runs out is 503",
  { world: scene, seconds: between(1, 9), into: between(1, 999) },
  ({ world, seconds, into }) =>
    Effect.gen(function* () {
      const wait = Duration.seconds(seconds);
      const late = Duration.millis(seconds * into);
      const [{ event, body }] = sentOf(world, world.repository);
      const notSaved = Effect.fail(new Webhook.NotSaved());

      for (const { how, held, ends, status } of [
        { how: "saved now", held: false, ends: Effect.void, status: 202 },
        { how: "saved late", held: true, ends: Effect.void, status: 202 },
        { how: "failed now", held: false, ends: notSaved, status: 503 },
        { how: "failed late", held: true, ends: notSaved, status: 503 },
        { how: "never ends", held: true, ends: undefined, status: 503 },
      ]) {
        for (const slow of ["listener", "secret"] as const) {
          const started = yield* Deferred.make<void>();
          const gate = yield* Deferred.make<void>();
          const saved: Array<string> = [];
          const slowly = Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined);
            if (held) yield* Deferred.await(gate);
            yield* ends ?? Effect.never;
          });
          const save = (heard: Webhook.Heard) => Effect.sync(() => void saved.push(heard.id));
          const listeners = new Map([
            [
              path(world.repository),
              {
                hear: (heard: Webhook.Heard) =>
                  slow === "listener" ? Effect.andThen(slowly, save(heard)) : save(heard),
              },
            ],
          ]);
          const secret = Effect.succeed(Redacted.make(SECRET));
          const receiver = Webhook.receive({
            ...options(listeners),
            wait,
            secret: slow === "secret" ? Effect.andThen(slowly, secret) : secret,
          });
          const label = `${slow} ${how}`;
          const replying = yield* Effect.forkChild(
            answer(receiver, yield* delivered(event, world.id, body)),
            { startImmediately: true },
          );
          // A receiver that replies before it asked anything is told by the lines below, not waited for.
          yield* Effect.raceFirst(Deferred.await(started), Fiber.await(replying));
          if (held) {
            yield* TestClock.adjust(late);
            expect(replying.pollUnsafe(), `${label}: no reply while it waits`).toBe(undefined);
            if (ends === undefined) yield* TestClock.adjust(Duration.subtract(wait, late));
            else yield* Deferred.succeed(gate, undefined);
          }
          const reply = yield* Fiber.join(replying);
          expect([reply.status, reply.body], label).toEqual([status, ""]);
          expect(saved.length, `${label}: 202 is the only reply to a saved one`).toBe(
            status === 202 ? 1 : 0,
          );
        }
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);

// RV3. Plants: compare paths exactly; hand every delivery to the first listener.
it.effect.prop(
  "RV3 a delivery reaches its own repository's listener and no other, by any letter case, as the listener's own path, with its id, its payload and the exact bytes signed; a repository with no listener is 204; and two listeners whose paths differ only by case are refused",
  { world: scene, beside: scene, turned: between(0, 0x3fffffff), first: pick([true, false]) },
  ({ world, beside, turned, first }) =>
    Effect.gen(function* () {
      const own = world.repository;
      const [owner = "", name = ""] = own.split("/");
      // Another repository of the same owner, one of another owner with the same name, and one drawn: none is `own` by any letter case.
      const others = [`${owner}/${name}x`, `x${owner}/${name}`, `y${beside.repository}`];
      const [heardOther = "", ...unheard] = others;
      const heard: Heard = [];
      const rows = [own, heardOther].map((each) => [path(each), recording(heard, each)] as const);
      const listeners = new Map(first ? rows : rows.toReversed());
      const receiver = Webhook.receive(options(listeners));
      const some = [...own]
        .map((each, i) => ((turned >> (i % 30)) & 1 ? caseTwin(each) : each))
        .join("");
      const cases: ReadonlyArray<readonly [spelled: string, by: string | undefined]> = [
        [own, own],
        [caseTwin(own), own],
        [some, own],
        [heardOther, heardOther],
        [caseTwin(heardOther), heardOther],
        ...unheard.map((each) => [each, undefined] as const),
      ];

      for (const [spelled, by] of cases) {
        for (const { event, body, payload } of sentOf(world, spelled)) {
          heard.length = 0;
          const reply = yield* answer(receiver, yield* delivered(event, world.id, body));
          const label = `${event} of ${spelled}`;
          expect([reply.status, reply.body], label).toEqual([by === undefined ? 204 : 202, ""]);
          expect(
            heard.map((each) => ({
              ...each,
              heard: { ...each.heard, body: [...each.heard.body] },
            })),
            label,
          ).toEqual(
            by === undefined
              ? []
              : [
                  {
                    by,
                    heard: {
                      id: `github:${world.id}`,
                      repository: by,
                      delivery: { id: world.id, _tag: event, payload },
                      body: [...bytesOf(body)],
                    },
                  },
                ],
          );
        }
      }

      const twins = new Map([own, caseTwin(own)].map((each) => [path(each), recording([], each)]));
      expect(() => Webhook.receive(options(twins)), "two listeners of one repository").toThrow();
    }).pipe(Effect.provide(macLayer)),
  run,
);

// RV4. Plants: answer 500 for `BadPayload`; log the whole refusal.
it.effect.prop(
  "RV4 each other refusal gives its own status, reaches no listener, and no reply or log line of any answer holds the body, the delivery id or the secret",
  {
    world: scene,
    drawn: Arbitrary.all({
      method: pick(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"]),
      unusable: pick([" ", "/", "#", "é", ","]),
      over: between(1, 500),
    }),
  },
  ({ world, drawn: { method, unusable, over } }) =>
    Effect.gen(function* () {
      const { repository, id, marker } = world;
      const [first] = sentOf(world, repository);
      const good = { event: first.event, id, body: first.body };
      const { pull_request: _, ...missing } = first.body;
      const signed = (change: Partial<{ event: string; id: string; body: unknown }>) => {
        const { event, id, body } = { ...good, ...change };
        return delivered(event, id, body);
      };
      const bytes = bytesOf(good.body);
      const exact = ByteSize.bytes(bytes.length);
      const headers = headersOf(good.event, id, yield* sign(bytes));
      const { "x-github-delivery": __, ...nameless } = headers;
      // `github:` and 248 characters are the 255 a delivery id may have.
      const longest = id.padEnd(248, "x");
      // Node asks for `duplex` with a streamed body, and the DOM's types do not know it: a named value passes both.
      const streamed = {
        method: "POST",
        headers,
        body: new ReadableStream({
          start: (controller) => {
            controller.enqueue(bytes.slice(0, 5));
            controller.error(new Error(marker));
          },
        }),
        duplex: "half",
      };
      const cutOff = new Request("https://receiver.invalid/webhook", streamed);
      const heard: Heard = [];
      const listeners = new Map([[path(repository), recording(heard, repository)]]);
      const usual = options(listeners);
      const notSaved = {
        ...usual,
        listeners: new Map([
          [path(repository), { hear: () => Effect.fail(new Webhook.NotSaved()) }],
        ]),
      };
      const cases: ReadonlyArray<{
        readonly how: string;
        readonly request: Request;
        readonly status: number;
        readonly with?: typeof usual;
      }> = [
        { how: "accepted", request: post(headers, bytes), status: 202 },
        { how: "longest id", request: yield* signed({ id: longest }), status: 202 },
        {
          how: "body of exactly the most bytes",
          request: post(headers, bytes),
          status: 202,
          with: { ...usual, bytes: exact },
        },
        {
          how: `method ${method}`,
          request: new Request("https://receiver.invalid/webhook", { method, headers }),
          status: 405,
        },
        {
          how: "oversized body",
          request: yield* signed({ body: { ...good.body, past: "x".repeat(over) } }),
          status: 413,
          with: { ...usual, bytes: exact },
        },
        { how: "cut-off body", request: cutOff, status: 400 },
        {
          how: "bad signature",
          request: post({ ...headers, "x-hub-signature-256": `sha256=${"0".repeat(64)}` }, bytes),
          status: 401,
        },
        { how: "invalid JSON", request: yield* signed({ body: `{"${marker}` }), status: 400 },
        { how: "a missing key", request: yield* signed({ body: missing }), status: 400 },
        { how: "no id", request: post(nameless, bytes), status: 400 },
        {
          how: "an id with a character no id has",
          request: yield* signed({ id: `${id}${unusable}x` }),
          status: 400,
        },
        { how: "an id too long", request: yield* signed({ id: `${longest}x` }), status: 400 },
        {
          how: "ping",
          request: yield* signed({ event: "ping", body: { zen: marker } }),
          status: 204,
        },
        {
          how: "an organization's ruleset",
          request: yield* signed({
            event: "repository_ruleset",
            body: { action: "edited", organization: { login: marker } },
          }),
          status: 204,
        },
        { how: "not saved", request: post(headers, bytes), status: 503, with: notSaved },
      ];

      for (const { how, request, status, with: chosen = usual } of cases) {
        heard.length = 0;
        const { value: reply, lines } = yield* logged(answer(Webhook.receive(chosen), request));
        expect([reply.status, reply.body], how).toEqual([status, ""]);
        expect(reply.headers["allow"], `${how}: allow`).toBe(status === 405 ? "POST" : undefined);
        expect(heard.length, `${how}: heard`).toBe(status === 202 ? 1 : 0);
        const shown = [...lines, JSON.stringify(reply.headers)].join("\n");
        for (const secret of [id, marker, SECRET]) {
          expect(shown.includes(secret), `${how}: shows ${secret}`).toBe(false);
        }
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);
