// L1 of ticket 4204 on the real project host: one SQLite file, one recovery.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { type Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Option, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { depth, lab } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const places = Arbitrary.schema(
  Schema.NonEmptyArray(Schema.Literals(["file", "room", "both"])).check(Schema.isMaxLength(3)),
);
const opens = Arbitrary.schema(Schema.Literals([1, 2, 3]));

it.effect.prop(
  "L1 property: one project has one recovery, so each process has one life for each open, and rooms and start file see the same names",
  { ...draws, places, opens },
  ({ places, opens, ...draw }) =>
    Effect.gen(function* () {
      const names = ["ci", "board", "notes"].slice(0, places.length);
      const f = yield* lab(draw, { names });
      const lines = names
        .filter((_, i) => places[i] !== "room")
        .map((name) => "summon " + name + " as " + name);
      const file = yield* fileOf;
      const { sendDoor } = yield* f.bind([f.guest]);
      let ledger: Ledger["Service"];
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.guest],
          programs: [],
          startup: {
            installation: f.installation,
            contracts: new Map(),
            available: () => true,
            authorize: () => true,
            grants: () => true,
            supply: () => undefined,
          },
        },
        (host) => {
          ledger = host.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const ids = new Map<typeof Process.Name.Type, typeof Process.Id.Type>();
      for (let n = 0; n < opens; n++)
        yield* Effect.gen(function* () {
          const p = yield* open;
          expect(p.startup, "the project host joins the start file").toBeDefined();
          const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
          if (n === 0)
            for (const [i, name] of names.entries()) {
              if (places[i] === "file") continue;
              status(yield* prompt.line("from /packs/sample use " + name), "local");
              status(yield* prompt.line(name + " as job" + i, delivery("job" + i)), "accepted");
              const sent = (yield* p.find()).at(-1)!;
              const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
              if (step?.result._tag !== "started") return yield* Effect.die(step);
              ids.set(step.result.to.name, step.result.to.id);
            }
          const reports = yield* p.startup!.deploy(f.file("open" + n, lines));
          expect(reports.map((r) => r.status)).toEqual(
            lines.map(() => (n === 0 ? "started" : "running")),
          );
          for (const { actual } of reports) {
            if (n === 0) ids.set(actual!.name, actual!.id);
            expect(actual!.id).toBe(ids.get(actual!.name));
          }
          for (const [name, id] of ids) {
            expect(Option.getOrThrow(yield* p.whereis(name)).id).toBe(id);
            expect(Option.getOrThrow(yield* p.startup!.registry.whereis(name)).id).toBe(id);
          }
        }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
      expect(ids.size).toBe(places.flatMap((place) => (place === "both" ? [1, 2] : [1])).length);
      yield* Effect.gen(function* () {
        yield* open;
        for (const [name, id] of ids) {
          const rows = yield* read(ledger!, ProcessLedger.streamOf(name));
          const lives = rows.filter((row) => row.type === "started");
          expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
          // The last open is the one that reads.
          expect(lives, name).toHaveLength(opens + 1);
          expect(lives.map((row) => row.body)).toEqual(
            lives.map(() => expect.objectContaining({ id })),
          );
        }
      }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
