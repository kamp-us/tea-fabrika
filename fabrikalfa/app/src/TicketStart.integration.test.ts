// TS1 and TS2: a person types a ticket program's line in a room, and it does its work. No law here sends it a message.
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer } from "effect";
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
const line = `file_ticket --title "Help link" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as filing`;
const lab = <A, E>(
  law: (
    f: Effect.Success<ReturnType<typeof scene>>,
  ) => Effect.Effect<A, E, import("effect").Scope.Scope>,
) =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    return yield* law(yield* scene(dir + "/project.db", pack));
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
