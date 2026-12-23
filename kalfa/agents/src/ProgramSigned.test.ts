import { expect, it } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  Membership,
  ProjectId,
  Signed,
  type Signer,
} from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Exit, Option } from "effect";

import {
  changes,
  first,
  homeOf,
  inputs,
  program,
  root,
  rows,
  runs,
  second,
  services,
  setup,
  view,
} from "./Program.test-support.ts";
import { make, NotSigned, settingsOf, signatures } from "./program.ts";

/** Holds the name an agent asks for. */
const foreign = Program.make("foreign").pipe(Program.init(() => Effect.void));
type Home = Parameters<typeof make>[0]["home"];

/** What a person's computer sends: both changes of one agent, signed there. */
const pair = <E>(project: ProjectId, name: AgentName, agent: AgentId, by: Signer<E, never>) =>
  Effect.all([
    Signed.make(Change.Joined.make({ project, agent: { id: agent, name } }), by),
    Signed.make(Change.Left.make({ project, agent }), by),
  ]);
const using = (given: readonly Signed.Signed[], home: Home = homeOf(root)) =>
  make({ signer: signatures(first.key, given), error: NotSigned, program, home });

it.effect.prop(
  "S1 a signature is given back only for the exact change and the key it was made for",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const project = ProjectId.make("p" + draw.n);
      const name = AgentName.make(draw.name);
      const given = yield* pair(project, name, draw.id, first);
      const signer = signatures(first.key, given);
      expect(yield* pair(project, name, draw.id, signer)).toEqual(given);

      const id = AgentId.make("b" + draw.id);
      const others = [
        Change.Joined.make({ project, agent: { id, name } }),
        Change.Joined.make({ project, agent: { id: draw.id, name: AgentName.make("b" + name) } }),
        Change.Joined.make({
          project: ProjectId.make("b" + project),
          agent: { id: draw.id, name },
        }),
        Change.Left.make({ project, agent: id }),
        Change.Left.make({ project: ProjectId.make("b" + project), agent: draw.id }),
        Change.Revoked.make({ project, key: first.key }),
      ];
      for (const other of others)
        expect(yield* Effect.flip(Signed.make(other, signer))).toBeInstanceOf(NotSigned);
      // Another person's signature for the same change is not this key's.
      const theirs = signatures(first.key, yield* pair(project, name, draw.id, second));
      expect(yield* Effect.flip(pair(project, name, draw.id, theirs))).toBeInstanceOf(NotSigned);
    }),
  runs,
);

it.effect.prop(
  "S1 only what was signed is done: a join alone cannot end the agent, and a changed signature does nothing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, process, address, human } = yield* setup(draw);
      const [joined, left] = yield* pair(request.project, request.name, draw.id, first);
      const flipped = (signed: Signed.Signed) =>
        new Signed.Signed({
          ...signed,
          signature: signed.signature.map((byte, at) => (at === draw.n % 64 ? byte ^ 1 : byte)),
        });
      expect(
        yield* Effect.flip(using([flipped(joined), left]).summon(request, draw.id)),
      ).toMatchObject({ _tag: "ChangeRefused" });
      expect((yield* changes).map((row) => row.type)).toEqual(["created"]);

      expect((yield* using([joined]).summon(request, draw.id))._tag).toBe("started");
      const live = yield* process.whereis(address);
      for (const ending of ["stop", "kill"] as const) {
        expect(yield* Effect.flip(using([joined])[ending](draw.id))).toBeInstanceOf(NotSigned);
        expect(yield* Effect.flip(using([joined, flipped(left)])[ending](draw.id))).toMatchObject({
          _tag: "ChangeRefused",
        });
      }
      expect(Option.isSome(live)).toBe(true);
      expect(yield* process.whereis(address)).toEqual(live);
      expect((yield* view).agentsFor(human)).toMatchObject([{ id: draw.id }]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "S3 S7 after a cut at any step the same two signatures finish one start, or end it and free the name",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["join", "request", "room", "start", "receipt"] as const)
        for (const then of ["again", "stop", "kill"] as const)
          yield* Effect.gen(function* () {
            const { request, process, members, book, address, human } = yield* setup(draw);
            const given = yield* pair(request.project, request.name, draw.id, first);
            const own = using(given);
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
            /** The step is done, and then its answer is lost. */
            const lose = <A, E, R>(done: Effect.Effect<A, E, R>) =>
              Effect.andThen(done, Effect.die("cut"));
            let writes = 0;
            const lost = using(
              given,
              cut === "room" ? homeOf(root, () => Effect.die("cut")) : homeOf(root),
            )
              .summon(request, draw.id)
              .pipe(
                Effect.provideService(Membership, {
                  ...members,
                  submit: (signed) =>
                    cut === "join" ? lose(members.submit(signed)) : members.submit(signed),
                }),
                Effect.provideService(Ledger, {
                  ...book,
                  transaction: (step) =>
                    ++writes === (cut === "request" ? 1 : cut === "receipt" ? 2 : 0)
                      ? lose(book.transaction(step))
                      : book.transaction(step),
                }),
                Effect.provideService(Process, {
                  ...counted,
                  startChild: (spec, call) =>
                    cut === "start"
                      ? lose(counted.startChild(spec, call))
                      : counted.startChild(spec, call),
                }),
              );
            expect(Exit.hasDies(yield* Effect.exit(lost))).toBe(true);

            const again = yield* own
              .summon(request, draw.id)
              .pipe(Effect.provideService(Process, counted));
            expect([...starts]).toEqual([again.id]);
            expect(Option.getOrThrow(yield* process.whereis(address)).id).toBe(again.id);
            expect(yield* rows("agents/requests")).toHaveLength(1);
            expect(yield* rows("agents/summons")).toHaveLength(1);
            if (then === "again") {
              expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined"]);
              return;
            }
            yield* own[then](draw.id);
            expect(yield* process.whereis(address)).toEqual(Option.none());
            expect((yield* view).agentsFor(human)).toEqual([]);
            expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined", "left"]);
            const id = AgentId.make("b" + draw.id);
            const next = using(yield* pair(request.project, request.name, id, first));
            expect((yield* next.summon(request, id))._tag).toBe("started");
          }).pipe(Effect.provide(services));
    }),
  runs,
);

it.effect.prop(
  "S7 an agent that cannot start leaves with the signature that came along, and its name is free",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const fault of ["room", "start", "occupied"] as const)
        yield* Effect.gen(function* () {
          const { request, process, address, human } = yield* setup(draw);
          const given = yield* pair(request.project, request.name, draw.id, first);
          const home =
            fault === "room" ? homeOf(root, () => Effect.fail({ reason: "denied" })) : homeOf(root);
          const refused = using(given, home)
            .summon(request, draw.id)
            .pipe(
              Effect.provideService(Process, {
                ...process,
                startChild: (spec, call) =>
                  fault === "start"
                    ? Effect.succeed({
                        _tag: "not_started",
                        reason: { _tag: "error", class: "Refused" },
                      })
                    : process.startChild(spec, call),
              }),
            );
          if (fault === "occupied")
            yield* process.startChild({ name: address, program: foreign }, { id: "other" });
          expect(yield* Effect.flip(refused)).toMatchObject({
            _tag: "SummonRefused",
            reason: fault === "occupied" ? "occupied" : "not_started",
          });
          expect((yield* view).agentsFor(human)).toEqual([]);
          expect((yield* changes).map((row) => row.type)).toEqual(["created", "joined", "left"]);
          if (fault === "occupied") yield* process.terminateChild(address, { id: "release" });
          const id = AgentId.make("b" + draw.id);
          const next = using(yield* pair(request.project, request.name, id, first));
          expect((yield* next.summon(request, id))._tag).toBe("started");
        }).pipe(Effect.provide(services));
    }),
  runs,
);

it.effect.prop(
  "S5 a name that the project keeps for itself is refused before the join, and nothing is saved",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, process, address, human } = yield* setup(draw);
      const given = yield* pair(request.project, request.name, draw.id, first);
      const asked: string[] = [];
      let free = false;
      const own = using(given, {
        ...homeOf(root),
        free: (name) => {
          asked.push(name);
          return free;
        },
      });
      expect(yield* Effect.flip(own.summon(request, draw.id))).toMatchObject({
        _tag: "SummonRefused",
        reason: "reserved",
      });
      expect(asked).toEqual([address]);
      expect((yield* changes).map((row) => row.type)).toEqual(["created"]);
      expect(yield* rows("agents/requests")).toEqual([]);
      expect(yield* process.whereis(address)).toEqual(Option.none());
      expect((yield* view).agentsFor(human)).toEqual([]);
      free = true;
      expect((yield* own.summon(request, draw.id))._tag).toBe("started");
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "S3 the settings of a summon are read back by its id once they are saved, and another id has none",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, human, book } = yield* setup(draw);
      const id = AgentId.make("b" + draw.id);
      const given = yield* pair(request.project, request.name, draw.id, first);
      expect(yield* settingsOf(draw.id)).toBeUndefined();
      // Joined, and cut before anything else was saved.
      yield* using(given)
        .summon(request, draw.id)
        .pipe(
          Effect.provideService(Ledger, { ...book, transaction: () => Effect.die("cut") }),
          Effect.exit,
        );
      expect((yield* view).agentsFor(human)).toMatchObject([{ id: draw.id }]);
      expect(yield* settingsOf(draw.id)).toBeUndefined();

      yield* using(given).summon(request, draw.id);
      const saved = { ...request, human, agent: draw.id };
      expect(yield* settingsOf(draw.id)).toEqual(saved);
      expect(yield* settingsOf(id)).toBeUndefined();
      yield* using(given).stop(draw.id);
      expect(yield* settingsOf(draw.id)).toEqual(saved);
      // Reading saves nothing.
      expect(yield* rows("agents/requests")).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);
