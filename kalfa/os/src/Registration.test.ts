// REG1: a computer registers only an id that nothing else on the project has (ticket 4503). A real installed project with its rooms: the ids come
// from the starts the project itself saved.
import { expect, it } from "@effect/vitest";
import { STREAM } from "@kalfa/identity/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Option, Schema } from "effect";

import { projectHost } from "./Gateway.ts";
import { laptop } from "./Project.test-support.ts";
import { decisions, facts, setupOwner } from "./RoomFlow.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

/** What on a project has an id already. */
const TAKEN = [
  "the root",
  "another computer",
  "a running job",
  "an ended job",
  "a step",
  "a room's flow",
] as const;

it.effect.prop(
  "REG1 property: a computer's new id is taken, and the same computer registers again from its saved row; the root's id, another computer's, a running job's, an ended job's, a step's and a room flow's are each refused, and nothing is saved",
  {
    ...draws,
    first: Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: TAKEN.length - 1 })),
    ),
  },
  ({ first, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setupOwner(draw);
      const local = yield* f.memory();
      const host = yield* projectHost(
        f.ledger,
        f.installed.computer,
        f.root,
        f.installed.programs,
        { rooms: local.rooms, options: f.options },
      );
      // A job the project's own app starts, and two that the room's flow starts, one of which ends.
      const robot = yield* local.registry.start(
        {
          name: Process.Name.make("robot"),
          program: f.program,
          room: f.room,
          version: f.release,
          args: { ticket: draw.id },
        },
        { root: f.root, caller: { name: "root", pid: Process.Pid.make(id()) }, id: "robot" },
      );
      if (robot._tag !== "started" || !robot.id) return yield* Effect.die(robot);
      const prompt = yield* local.prompt(f.path);
      expect((yield* prompt.line("from /bin use ci"))._tag).toBe("local");
      expect((yield* prompt.line(f.line(draw.id, "gone")))._tag).toBe("accepted");
      expect((yield* prompt.line(f.line(draw.id + 1, "kept")))._tag).toBe("accepted");
      yield* decisions(f.ledger, 2);
      const gone = (yield* local.rooms.local(f.room, "gone"))!;
      const kept = (yield* local.rooms.local(f.room, "kept"))!;
      expect((yield* local.exec("@gone finish"))._tag).toBe("accepted");
      yield* Effect.repeat(local.registry.whereis(gone.to.name), { until: Option.isNone });
      const flow = (yield* facts(f.ledger))
        .map(({ body }) => body)
        .filter(Schema.is(ProcessLedger.Started))
        .find(({ process }) => ProcessLedger.isShared(Process.Name.make(process)));
      if (!flow?.id) return yield* Effect.die(new Error("the room has no flow"));

      const other = yield* laptop(f.owner);
      const second = yield* other.home.prepare(f.project, f.owner, f.device);
      const registered = yield* host.register(second);
      expect(registered.issuer, "a new id is taken").toBe(second.issuer);

      const taken = {
        "the root": f.root,
        "another computer": second.issuer,
        "a running job": robot.id,
        "an ended job": gone.to.id,
        "a step": kept.to.id,
        "a room's flow": flow.id,
      } satisfies Record<(typeof TAKEN)[number], unknown>;
      const own = yield* laptop(f.owner);
      const prepared = yield* own.home.prepare(f.project, f.owner, f.device);
      const saved = Effect.all([read(f.ledger, "os/computers"), read(f.ledger, STREAM)]).pipe(
        Effect.map((streams) => streams.map((rows) => rows.length)),
      );
      const before = yield* saved;
      for (const n of TAKEN.keys()) {
        const what = TAKEN[(n + first) % TAKEN.length]!;
        const asked = { ...prepared, issuer: Process.Id.make(taken[what]!) };
        const answer = yield* host.register(asked).pipe(
          Effect.match({
            onFailure: ({ reason }) => reason,
            onSuccess: () => "taken" as const,
          }),
        );
        expect(answer, what).toBe("access");
        expect(yield* saved, what + ": nothing is saved").toEqual(before);
      }

      const binding = yield* host.register(prepared);
      expect(binding.issuer).toBe(prepared.issuer);
      expect(yield* host.register(prepared), "again, from the saved row").toEqual(binding);
      expect(yield* host.register(second), "and so does the other").toEqual(registered);
    }).pipe(Effect.scoped),
  depth,
);
