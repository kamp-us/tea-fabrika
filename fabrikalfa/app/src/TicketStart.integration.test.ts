// TS1 to TS5: a person types a ticket program's line in a room, and it does its work. No law here sends it a message.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { Deferred, Effect, FileSystem, Layer, Schedule } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import type * as Start from "./TicketStart.test-support.ts";

const load = createRequire(import.meta.url);
const { scene }: typeof Start = load("./TicketStart.test-support.ts");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

const FILE = "/packs/fabrika/tickets/file_ticket";
const PICKUP = "/packs/fabrika/work/pickup";
const READ = "/packs/fabrika/tickets/read_ticket";
const line = `file_ticket --title "Help link" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as filing`;
const lab = <A, E>(
  law: (
    f: Effect.Success<ReturnType<typeof scene>>,
  ) => Effect.Effect<A, E, import("effect").Scope.Scope>,
  refusal?: Parameters<typeof scene>[2],
) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* scene(dir + "/project.db", pack, refusal));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive);

it.effect(
  "TS1 scenario: a typed file_ticket files one ticket and shows it, also after a retry and a restart",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const result = { ticket: 1, revision: 1 };
        const answer = {
          events: [{ _tag: "ending", name: "filed", data: result }],
          shown: { answer: { _tag: "filed", ...result } },
        };
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open;
            const first = yield* host.type(FILE, line, "one");
            expect(yield* host.look(FILE, first.target)).toEqual(answer);
            expect(yield* host.type(FILE, line, "one")).toEqual(first);
            return first.target;
          }),
        );
        const host = yield* f.open;
        expect(yield* host.look(FILE, target)).toEqual(answer);
        expect(yield* f.filed).toBe(1);
      }),
    ),
);

it.effect(
  "TS2 scenario: read_ticket as a step of pickup reads the ticket and moves the script on",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        const host = yield* f.open;
        const filing = yield* host.type(FILE, line, "one");
        expect((yield* host.look(FILE, filing.target)).events).toHaveLength(1);
        const { target } = yield* host.type(PICKUP, "pickup --ticket 1 as job", "two");
        expect(yield* host.look(PICKUP, target)).toMatchObject({
          events: [
            { name: "held", data: { brief: { ticket: 1, title: "Help link", status: "triage" } } },
          ],
        });
        expect(yield* f.filed).toBe(1);
      }),
    ),
);

// Plant, for both: wait in the open for the step that runs again. Then the second open never ends.
const reaches = (what: string, check: () => boolean) =>
  Effect.sync(check).pipe(
    Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("5 millis") }),
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("never: " + what)),
    }),
  );
const opens = <A, E, R>(open: Effect.Effect<A, E, R>) =>
  open.pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.die(new Error("the project stays closed")),
    }),
  );

it.effect(
  "TS4 scenario: a ticket that arrived while its answer was lost keeps nothing closed, and is filed once",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        f.outside.answer = Effect.never;
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open;
            const { target } = yield* host.type(FILE, line, "one");
            yield* reaches("the ticket is filed", () => f.outside.filing === 1);
            return target;
          }),
        );
        expect(yield* f.filed).toBe(1);
        const answer = yield* Deferred.make<void>();
        f.outside.answer = Deferred.await(answer);
        const host = yield* opens(f.open);
        yield* reaches("the same request again", () => f.outside.filing === 2);
        // Tracker knows the request by its id, so it gives the answer it saved.
        yield* Deferred.succeed(answer, undefined);
        expect((yield* host.look(FILE, target)).events).toEqual([
          { _tag: "ending", name: "filed", data: { ticket: 1, revision: 1 } },
        ]);
        expect(yield* f.filed).toBe(1);
      }),
    ),
);

it.effect(
  "TS5 scenario: a project opens while nobody can say who gets the work, and its pickup goes on once somebody can",
  () =>
    lab((f) =>
      Effect.gen(function* () {
        f.outside.away = true;
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.open;
            const filing = yield* host.type(FILE, line, "one");
            expect((yield* host.look(FILE, filing.target)).events).toHaveLength(1);
            const { target } = yield* host.type(PICKUP, "pickup --ticket 1 as job", "two");
            yield* reaches("the host is asked", () => f.outside.reserving > 0);
            return target;
          }),
        );
        const asked = f.outside.reserving;
        const host = yield* opens(f.open);
        yield* reaches("the host is asked again", () => f.outside.reserving > asked);
        f.outside.away = false;
        expect((yield* host.look(PICKUP, target)).events).toMatchObject([
          { name: "held", data: { brief: { ticket: 1, title: "Help link" } } },
        ]);
      }),
    ),
);

// Plants: leave the process open after a refused step, and the job says nothing. Put the reason in the event, and the ends differ.
it.effect.each([
  ["denied", "read_ticket was refused: you may not do this here."],
  ["invalid", "read_ticket was refused: the project could not use the values it was given."],
  [
    "unavailable",
    "read_ticket gave up: the project's record could not be reached for 1 second. Start it again later.",
  ],
] as const)(
  "TS3 scenario: a refused read ticket (%s) ends the job and its step, and only its starter reads why",
  ([reason, words]) =>
    lab(
      (f) =>
        Effect.gen(function* () {
          const bare = [{ _tag: "ended", reason: { _tag: "defect", class: "Refused" } }];
          const target = yield* Effect.scoped(
            Effect.gen(function* () {
              const host = yield* f.open;
              const { target } = yield* host.type(PICKUP, "pickup --ticket 1 as job", "one");
              expect((yield* host.look(PICKUP, target)).events).toEqual(bare);
              expect((yield* host.stepOf(READ, target)).events).toEqual(bare);
              return target;
            }),
          );
          // The project host starts again: the end stands, and the starter still reads why, once.
          const host = yield* f.open;
          expect((yield* host.look(PICKUP, target)).events).toEqual(bare);
          const told = yield* host.told;
          expect(told.filter((text) => text.includes("read_ticket"))).toEqual([words]);
          expect(told.join()).not.toContain("was refused.");
          expect(yield* f.filed).toBe(0);
        }),
      reason,
    ),
);
