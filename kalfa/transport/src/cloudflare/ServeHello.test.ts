// G17 (the plan's G1 of ticket 2068, renumbered because the laws of `serve` hold G1 to G16): the hello on the served gateway, with a sleep
// between the challenge and the hello. The test app on `serve` sends its challenge from `open` and keeps it in the connection's saved note;
// the object sleeps, which drops the gateway's Layer and every wake's memory and keeps the sockets and their attachments; then the client's
// `connect` reads the challenge and sends the hello, and `frame` reads the note, runs `accept`, checks the proof against the saved challenge
// and answers. It runs on the stand-in (`@kalfa/transport/cloudflare/memory`), so every pull request runs it.
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option } from "effect";
import { Socket } from "effect/socket";
import { Format, Transport } from "../index.ts";
import {
  between,
  checkWhole,
  helloCases,
  helloDraw,
  mustEnd,
  newSeen,
  Refused,
  SEED,
  SignInAnswer,
  VALUE_CLASSES,
} from "../Transport.test-support.ts";
import { serve } from "./index.ts";
import * as MemoryGateway from "./MemoryGateway.ts";

type HelloCase = ReturnType<typeof helloCases>[number];

/** What the test app did, kept outside the object, so a sleep does not drop it: the ids `open` and `frame` were given. */
interface Log {
  readonly opened: Array<string>;
  readonly answered: Array<string>;
}

/**
 * The test app on `serve`. `issue` is where `open` gets a fresh challenge, as a real app makes one at random: it gives each challenge once,
 * so `frame` can learn it only from the note. What a wake keeps in memory lives in the Layer, which a sleep drops.
 */
const helloApp = (each: HelloCase, issue: () => unknown, log: Log) =>
  Layer.unwrap(
    Effect.sync(() =>
      serve({
        note: each.app.challenge,
        open: (connection) =>
          Effect.gen(function* () {
            const challenge = issue();

            log.opened.push(connection.id);
            yield* connection.save(challenge);
            yield* connection.send(yield* Transport.challenge(each.app.challenge)(challenge));
          }),
        frame: (connection, frame) =>
          Effect.gen(function* () {
            const hello = yield* Transport.accept({ versions: each.gateway.versions, hello: each.app.proof })(frame);
            const saved = yield* connection.note;

            log.answered.push(connection.id);

            const reply =
              Option.isSome(saved) && each.app.valid(hello.proof, saved.value)
                ? each.gateway.answer
                : Refused.make({ reason: "no saved challenge matches the proof" });

            yield* connection.send(
              yield* Transport.answer(SignInAnswer)({
                version: hello.version,
                ping: Duration.millis(each.gateway.ping),
                answer: reply,
              }),
            );
          }),
      }),
    ),
  ).pipe(Layer.provide(Format.layerJsonRpc));

/** One hello on a fresh stand-in object: the client connects, the object sleeps `sleeps` times, then the client says hello. */
const servedHello = (each: HelloCase, sleeps: number) =>
  Effect.gen(function* () {
    const log: Log = { opened: [], answered: [] };
    const pending = [each.challenge];
    const object = yield* MemoryGateway.make(helloApp(each, () => pending.shift(), log));
    const client = yield* object.connect();

    for (let slept = 0; slept < sleeps; slept++) {
      yield* object.sleep;
    }

    const made: Array<unknown> = [];

    const connected = yield* mustEnd(
      Transport.connect({
        versions: each.client.versions,
        features: each.client.features,
        challenge: each.app.challenge,
        hello: {
          schema: each.app.proof,
          make: (challenge: unknown) => {
            made.push(challenge);

            return each.app.make(challenge);
          },
        },
        answer: SignInAnswer,
      }).pipe(Effect.provideService(Socket.Socket, client)),
    );

    return { connected, made, log };
  }).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc));

// G17. Plant: keep the challenge in a variable of the wake's memory in place of the note: after the sleep the app answers `refused`, red;
// in `serve`, keep a saved note in the Layer's memory in place of the attachment: after the sleep the note is `None`, red; in `serve`, give
// `open` another id than the one the attachment holds: the ids check is red.
it.effect.prop(
  "G17 property: the challenge lives through a sleep: the test app sends it from open and saves it in the note, the object sleeps, and the client's connect gets the app's answer whole, under the same connection id",
  { draw: helloDraw, sleeps: between(1, 3) },
  ({ draw, sleeps }) =>
    Effect.gen(function* () {
      const cases = helloCases(draw);

      const wanted = [...VALUE_CLASSES, "admitted", "waiting", "refused"];

      expect(
        wanted.filter((name) => !cases.some((each) => each.name.includes(name))),
        "G17: every class is reached",
      ).toEqual([]);

      for (const each of cases) {
        const { connected, made, log } = yield* servedHello(each, sleeps);

        checkWhole(each, { ...connected, made, seen: newSeen() });
        expect(log.opened, `${each.name}: open ran once`).toHaveLength(1);
        expect(log.answered, `${each.name}: the hello was answered once, under the id open was given`).toEqual(
          log.opened,
        );
      }
    }),
  { arbitrary: { seed: SEED, runs: 50 } },
);
