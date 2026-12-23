import { expect, it } from "@effect/vitest";
import { AgentId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Effect, Exit, Option, Schema } from "effect";

import {
  changes,
  first,
  homeOf,
  inputs,
  program,
  root as caller,
  rows,
  runs,
  services,
  setup,
  view,
} from "./Program.test-support.ts";
import { make } from "./program.ts";

type Call = readonly [what: string, ...facts: unknown[]];

it.effect.prop(
  "A1 an agent has its room before it starts, and every start and end is the project's own, also after a cut",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const ending of ["stop", "kill"] as const)
        yield* Effect.gen(function* () {
          const { request, process, members, address, human } = yield* setup(draw);
          const log: Call[] = [];
          const home = homeOf(caller, (agent) =>
            Effect.gen(function* () {
              // Only an agent that has joined is asked about, and nothing about its person or name is said.
              const project = Option.getOrThrow(yield* Effect.orDie(members.view));
              expect(project.agentsFor(human)).toMatchObject([{ id: agent }]);
              log.push(["room", agent]);
              return "room-of-" + agent;
            }),
          );
          const own = make({ signer: first, error: Schema.Never, program, home });
          let cut = true;
          const watched = Process.of({
            ...process,
            startChild: (spec, call) =>
              Effect.suspend(() => {
                log.push(["start", spec.room, call.caller, call.root]);
                if (cut) return Effect.die("cut before the start");
                return process.startChild(spec, call);
              }),
            terminateChild: (target, call) =>
              Effect.suspend(() => {
                log.push([ending, call.caller, call.root]);
                return process.terminateChild(target, call);
              }),
          });
          const summon = own.summon(request, draw.id).pipe(Effect.provideService(Process, watched));
          const asked = [
            ["room", draw.id],
            ["start", "room-of-" + draw.id, caller, home.root],
          ];
          expect(Exit.isFailure(yield* Effect.exit(summon))).toBe(true);
          expect(log.splice(0)).toEqual(asked);
          cut = false;
          expect((yield* summon)._tag).toBe("started");
          expect(log.splice(0)).toEqual(asked);
          expect((yield* summon)._tag).toBe("already_started");
          expect(log.splice(0)).toEqual([]);
          yield* own[ending](draw.id).pipe(Effect.provideService(Process, watched));
          expect(log).toEqual([[ending, caller, home.root]]);
          expect(yield* process.whereis(address)).toEqual(Option.none());
        }).pipe(Effect.provide(services));
    }),
  runs,
);

it.effect.prop(
  "A2 with no room the agent never starts: a refusal lets it leave, and an outage keeps it for the next try",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const { request, human, address, process } = yield* setup(draw);
        const own = make({
          signer: first,
          error: Schema.Never,
          program,
          home: homeOf(caller, () => Effect.fail({ reason: "denied" })),
        });
        const refused = own.summon(request, draw.id);
        expect(yield* Effect.flip(refused)).toMatchObject({ reason: "not_started" });
        expect((yield* view).agentsFor(human)).toEqual([]);
        expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined", "left"]);
        expect(yield* rows("agents/summons")).toEqual([]);
        expect(yield* process.whereis(address)).toEqual(Option.none());
      }).pipe(Effect.provide(services));
      yield* Effect.gen(function* () {
        const { request, human, address, process } = yield* setup(draw);
        let out = true;
        const own = make({
          signer: first,
          error: Schema.Never,
          program,
          home: homeOf(caller, () =>
            Effect.suspend(() =>
              out ? Effect.fail({ reason: "unavailable" }) : Effect.succeed("r"),
            ),
          ),
        });
        const summon = own.summon(request, AgentId.make(draw.id));
        expect(Exit.hasDies(yield* Effect.exit(summon))).toBe(true);
        expect((yield* view).agentsFor(human)).toMatchObject([{ id: draw.id }]);
        expect(yield* process.whereis(address)).toEqual(Option.none());
        out = false;
        expect((yield* summon)._tag).toBe("started");
        expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined"]);
      }).pipe(Effect.provide(services));
    }),
  runs,
);
