// Ticket 4387: what the project's desk makes of a summon and of a stop, over a project in memory. The laws that need a project's file are in Agents.integration.test.ts.
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { AgentId, Change, HumanId, Membership, ProjectId, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { TreeRefused } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Context, Effect, Exit, Layer, Option, Schedule, Schema, Stream } from "effect";
import { WebCrypto } from "effect/crypto";

import { asked } from "./Agents.test-support.ts";
import { agentDesk } from "./Agents.ts";
import { key } from "./CI.test-support.ts";

const layer = Layer.mergeAll(
  Membership.layer.pipe(Layer.provide(Identity.layer)),
  JournalLedger.layer(),
  SupervisorMemory.layer,
  Process.layerMemory(),
).pipe(Layer.provideMerge(Memory.layer()), Layer.provideMerge(WebCrypto.layer(crypto)));
const program = Agent.supervise(Schedule.spaced("1 second"));
/** Holds the name an agent asks for. */
const foreign = Program.make("foreign").pipe(Program.init(() => Effect.void));
type Given = Parameters<typeof agentDesk>[1];
type Services = Given["services"] extends Context.Context<infer S> ? S : never;

const world = Effect.gen(function* () {
  const project = ProjectId.make("p1");
  const human = HumanId.make("a");
  const device = yield* key("device");
  const [ledger, members, process] = yield* Effect.all([Ledger, Membership, Process]);
  yield* members.submit(
    yield* Signed.make(
      Change.Created.make({ project, human, device: device.key, sheet: (yield* key("sheet")).key }),
      device,
    ),
  );
  const services = yield* Effect.context<Services>();
  const starts = new Set<unknown>();
  const counted = Process.of({
    ...process,
    startChild: (spec, call) =>
      process.startChild(spec, call).pipe(
        Effect.tap((answer) =>
          Effect.sync(() => {
            if (answer._tag === "started") starts.add(answer.id);
          }),
        ),
      ),
  });
  const root = Process.Pid.make("6f1d8a52-9f0c-4e1b-8a53-1c1f7f2f9a01");
  const home: Given["home"] = {
    caller: { name: "root", pid: root },
    root: Process.Id.make(root),
    room: (agent) => Effect.succeed("room-of-" + agent),
    free: () => true,
  };
  /** The project's desk, with one of its parts swapped for a fault. */
  const desk = (
    over: {
      home?: Partial<Given["home"]>;
      ledger?: Given["ledger"];
      process?: typeof process;
    } = {},
  ) =>
    agentDesk(program, {
      home: { ...home, ...over.home },
      ledger: over.ledger ?? ledger,
      services: Context.add(services, Process, over.process ?? counted),
    });
  const rows = (stream: string) =>
    Effect.map(Stream.runCollect(ledger.read(stream, Revision.make(0))), (all) => [...all]);
  const mine = Effect.map(members.view, (view) =>
    Option.getOrThrow(view)
      .agentsFor(human)
      .map(({ id }) => id),
  );
  return {
    project,
    device,
    ledger,
    members,
    process: counted,
    starts,
    desk,
    rows,
    mine,
    changes: Effect.map(rows(Identity.STREAM), (all) => all.map(({ type }) => type)),
    ask: (id: string, settings: { model: string; effort?: string }) =>
      asked(project, device, { id, name: "scout", ...settings }),
    live: process.whereis(Process.Name.make("a/scout")),
  };
});
const word = Schema.String.check(Schema.isPattern(/^\S{1,40}$/u));
const draws = { model: word, effort: Schema.optionalKey(word) };
const runs = { arbitrary: { runs: 6 } };
/** The step is done, and then its answer is lost. */
const lose = <A, E, R>(done: Effect.Effect<A, E, R>) => Effect.andThen(done, Effect.die("cut"));

it.effect.prop(
  "S3 S7 after a cut at any step the same line makes one agent that runs, and one stop ends it and frees the name",
  draws,
  (settings) =>
    Effect.gen(function* () {
      for (const cut of ["join", "request", "room", "start", "receipt"] as const)
        for (const then of ["again", "stop", "kill"] as const)
          yield* Effect.gen(function* () {
            const at = yield* world;
            const { given, ask } = yield* at.ask("one", settings);
            let writes = 0;
            const lost = at
              .desk({
                ...(cut === "room" ? { home: { room: () => Effect.die("cut") } } : {}),
                ledger: {
                  ...at.ledger,
                  transaction: (step) =>
                    ++writes === (cut === "request" ? 1 : cut === "receipt" ? 2 : 0)
                      ? lose(at.ledger.transaction(step))
                      : at.ledger.transaction(step),
                },
                process: Process.of({
                  ...at.process,
                  startChild: (spec, call) =>
                    cut === "start"
                      ? lose(at.process.startChild(spec, call))
                      : at.process.startChild(spec, call),
                }),
              })
              .summon(
                Membership.of({
                  ...at.members,
                  submit: (signed) =>
                    cut === "join" ? lose(at.members.submit(signed)) : at.members.submit(signed),
                }),
                given,
                ask,
              );
            expect(Exit.hasDies(yield* Effect.exit(lost))).toBe(true);
            expect(yield* at.mine).toEqual([ask.id]);

            const desk = at.desk();
            if (then === "again") {
              for (const _ of [1, 2])
                expect(yield* desk.summon(at.members, given, ask)).toBe("runs");
              expect(yield* desk.saved(ask.id)).toEqual({ harness: ask.harness, ...settings });
              expect([...at.starts]).toEqual([Option.getOrThrow(yield* at.live).id]);
              expect(yield* at.rows("agents/summons")).toHaveLength(1);
              expect(yield* at.changes).toEqual(["created", "joined"]);
              return;
            }
            expect(yield* desk.end(at.members, given, ask, then)).toBe("ended");
            expect(yield* at.live).toEqual(Option.none());
            expect(yield* at.mine).toEqual([]);
            expect(yield* at.changes).toEqual(["created", "joined", "left"]);
            expect(at.starts.size).toBeLessThanOrEqual(1);
            const next = yield* at.ask("two", settings);
            expect(yield* desk.summon(at.members, next.given, next.ask)).toBe("runs");
          }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  runs,
);

it.effect.prop(
  "S4 of two summons for one name at once one makes the agent, and the other hears `runs` only for the same agent and settings",
  { ...draws, other: word },
  ({ other, ...settings }) =>
    Effect.gen(function* () {
      const at = yield* world;
      const desk = at.desk();
      const asks = yield* Effect.all([at.ask("one", settings), at.ask("two", settings)]);
      const answers = yield* Effect.forEach(
        asks,
        ({ given, ask }) => desk.summon(at.members, given, ask),
        { concurrency: 2 },
      );
      expect([...answers].sort()).toEqual(["changed", "runs"]);
      const [id] = yield* at.mine;
      const winner = asks.find(({ ask }) => ask.id === id)!;
      expect(yield* at.changes).toEqual(["created", "joined"]);
      expect(at.starts.size).toBe(1);
      // What the second computer does next: the same agent, asked for with its own settings.
      expect(yield* desk.summon(at.members, winner.given, winner.ask)).toBe("runs");
      const model = settings.model + other;
      expect(yield* desk.summon(at.members, winner.given, { ...winner.ask, model })).toBe(
        "settings",
      );
      expect(yield* desk.saved(winner.ask.id)).toEqual({ harness: "claude_code", ...settings });
      expect(at.starts.size).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  runs,
);

it.effect.prop(
  "S7 a summon that is refused after its join has left again and leaves the name free",
  draws,
  (settings) =>
    Effect.gen(function* () {
      for (const fault of ["room", "start", "occupied"] as const)
        yield* Effect.gen(function* () {
          const at = yield* world;
          const { given, ask } = yield* at.ask("one", settings);
          const name = Process.Name.make("a/scout");
          if (fault === "occupied")
            yield* at.process.startChild({ name, program: foreign }, { id: "other" });
          const desk = at.desk({
            ...(fault === "room"
              ? { home: { room: () => Effect.fail(new TreeRefused({ reason: "denied" })) } }
              : {}),
            ...(fault === "start"
              ? {
                  process: Process.of({
                    ...at.process,
                    startChild: () =>
                      Effect.succeed({
                        _tag: "not_started",
                        reason: { _tag: "error", class: "Refused" },
                      }),
                  }),
                }
              : {}),
          });
          expect(yield* desk.summon(at.members, given, ask)).toBe(
            fault === "occupied" ? "occupied" : "notStarted",
          );
          expect(yield* at.mine).toEqual([]);
          expect(yield* at.changes).toEqual(["created", "joined", "left"]);
          // The same agent is gone for good, so its computer has to look again.
          expect(yield* desk.summon(at.members, given, ask)).toBe("changed");
          if (fault === "occupied") yield* at.process.terminateChild(name, { id: "release" });
          const next = yield* at.ask("two", settings);
          expect(yield* at.desk().summon(at.members, next.given, next.ask)).toBe("runs");
        }).pipe(Effect.scoped, Effect.provide(layer));
    }),
  runs,
);

it.effect.prop(
  "S1 a desk without the person's signature for the `left` ends nothing",
  draws,
  (settings) =>
    Effect.gen(function* () {
      const at = yield* world;
      const { given, ask } = yield* at.ask("one", settings);
      const desk = at.desk();
      const forged = { ...given, left: given.joined };
      expect(yield* desk.summon(at.members, forged, ask)).toBe("runs");
      for (const how of ["stop", "kill"] as const)
        expect(yield* desk.end(at.members, forged, ask, how)).toBe("refused");
      expect(yield* at.mine).toEqual([AgentId.make("one")]);
      expect(Option.isSome(yield* at.live)).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  runs,
);
