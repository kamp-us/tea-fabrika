import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, HumanId, Change, Membership, Signed } from "@kalfa/identity";
import {
  BadRow,
  child,
  type Entry,
  EntryId,
  EntryName,
  Ledger,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Exit, Option, Redacted, Schema, Stream, Tracer } from "effect";

import { memory, service } from "./Ledger.test-support.ts";
import { handshake, options, peer } from "./Peer.test-support.ts";
import {
  calls,
  changes,
  first,
  homeOf,
  inputs,
  membership,
  program,
  root,
  rows,
  runs,
  second,
  services,
  setup,
  view,
} from "./Program.test-support.ts";
import { checkWork, make, whereis, Work } from "./program.ts";

it.effect.prop(
  "A addresses select the agent program for exactly one human",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { human, other, request, addOther, summon, process } = yield* setup(draw);
      for (const address of [
        "",
        "@",
        draw.name,
        "@/" + draw.name,
        "@a/b/c",
        "@a/",
        "@A",
        "@a:b",
        "@a.b/v",
        "@_foo",
        "@a/" + draw.name + "/",
      ]) {
        expect(yield* whereis(human, address)).toEqual(Option.none());
      }
      for (const name of ["A", "_bad", "-bad"])
        expect(
          yield* Effect.flip(summon({ ...request, name: AgentName.make(name) }, draw.id)),
        ).toMatchObject({ reason: "invalid" });
      expect(yield* changes).toHaveLength(1);
      yield* addOther;
      const one = yield* summon(request, draw.id);
      const two = yield* calls(second).summon(
        request,
        AgentId.make(draw.id === "other" ? "next" : "other"),
      );
      for (const [owner, answer] of [
        [human, one],
        [other, two],
      ] as const) {
        for (const [asker, address] of [
          [owner, "@" + draw.name],
          [human, "@" + owner + "/" + draw.name],
          [other, "@" + owner + "/" + draw.name],
        ] as const) {
          expect(Option.getOrThrow(yield* whereis(asker, address))).toMatchObject({
            program: "agent",
            id: answer.id,
            pid: answer.pid,
          });
        }
      }
      const wrong = Process.Name.make(human + "/other-" + draw.name);
      yield* process.startChild({ name: wrong, program: Program.make("another") }, { id: "other" });
      expect(yield* whereis(human, "@other-" + draw.name)).toEqual(Option.none());
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "B the signed join and public choices precede readiness",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { human, request, address, summon, process } = yield* setup(draw);
      const agent = AgentId.make(draw.id.padEnd(255, "a"));
      const args = { ...request, agent, human };
      const starts: unknown[] = [];
      const answer = yield* summon(request, agent).pipe(
        Effect.provideService(Process, {
          ...process,
          startChild: (spec, call) =>
            Effect.gen(function* () {
              expect((yield* view).agentsFor(human)).toMatchObject([
                { id: agent, name: request.name, summonedBy: first.key },
              ]);
              expect((yield* rows("agents/requests")).map((row) => row.body)).toEqual([args]);
              starts.push(JSON.parse(JSON.stringify(spec.args)));
              return yield* process.startChild(spec, call);
            }),
        }),
      );
      expect(starts).toEqual([args]);
      expect(answer).toMatchObject({ _tag: "started", agent, name: address });
      expect(Option.getOrThrow(yield* process.whereis(address))).toMatchObject({
        program: "agent",
        pid: answer.pid,
        id: answer.id,
      });
      expect((yield* changes).at(-1)).toMatchObject({
        id: child(EntryName.make("joined"), EntryId.make(agent)),
        type: "joined",
      });
      expect((yield* rows("agents/summons")).map((row) => row.body)).toEqual([
        { agent, name: address, id: answer.id, pid: answer.pid },
      ]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "C a guard, signer or Identity failure prevents every start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, book, members, summon, process } = yield* setup(draw);
      let starts = 0;
      const guarded = <A, E, R>(action: Effect.Effect<A, E, R>) =>
        Effect.andThen(Effect.fail("denied"), action);
      yield* Effect.gen(function* () {
        expect(yield* Effect.flip(summon(request, draw.id).pipe(guarded))).toBe("denied");
        expect(yield* Effect.flip(calls(second).summon(request, draw.id))).toMatchObject({
          reason: "UnknownKey",
        });
        const failed = make({
          program,
          signer: { key: first.key, sign: () => Effect.fail("refused") },
          error: Schema.String,
          home: homeOf(root),
        });
        expect(yield* Effect.flip(failed.summon(request, draw.id))).toBe("refused");
        const cause = Redacted.make(draw.text);
        for (const reason of [
          new BadRow({ cause }),
          new Unreachable({ cause }),
          new StorageFailed({ cause }),
        ]) {
          for (const failure of [
            { read: () => Stream.fail(reason) },
            { append: () => Effect.fail(reason) },
          ]) {
            const broken = yield* membership({ ...book, ...failure });
            const error = yield* Effect.flip(
              summon(request, draw.id).pipe(Effect.provideService(Membership, broken)),
            );
            expect(error._tag).toBe("IdentityUnavailable");
            if (error._tag === "IdentityUnavailable") {
              expect(error.reason).toBe(reason);
              expect(error.cause).toBe(reason);
            }
          }
        }
        expect(yield* changes).toHaveLength(1);
        const agent = {
          id: AgentId.make(draw.id === "taken" ? "another" : "taken"),
          name: request.name,
        };
        yield* members.submit(
          yield* Signed.make(Change.Joined.make({ project: request.project, agent }), first),
        );
        expect(yield* Effect.flip(summon(request, draw.id))).toMatchObject({ reason: "NameTaken" });
      }).pipe(
        Effect.provideService(Process, {
          ...process,
          startChild: () =>
            Effect.sync(() => {
              starts++;
              return { _tag: "already_present" } as const;
            }),
        }),
      );
      expect(starts).toBe(0);
      expect(yield* rows("agents/requests")).toHaveLength(0);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "D exact concurrent repeats share one receipt and reject altered facts",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, book, summon, kill } = yield* setup(draw);
      const start = summon(request, draw.id);
      const pair = yield* Effect.all([start, start], { concurrency: "unbounded" });
      expect(pair.map((a) => a._tag).sort()).toEqual(["already_started", "started"]);
      const again = { ...pair[0], _tag: "already_started" };
      expect(pair[1]).toMatchObject({ ...again, _tag: pair[1]._tag });
      expect(yield* start).toEqual(again);
      for (const changed of [
        { name: AgentName.make("b" + request.name) },
        { harness: "other" },
        { model: { ...request.model, typed: null } },
        { model: { ...request.model, resolved: null } },
        { effort: { ...request.effort, typed: "typed" } },
        { effort: { ...request.effort, resolved: "resolved" } },
      ])
        yield* Effect.flip(summon({ ...request, ...changed }, draw.id));
      expect(yield* changes).toHaveLength(2);
      for (const target of ["agents/requests", "agents/summons"]) {
        expect(yield* rows(target)).toHaveLength(1);
        const changesToRow: Array<(row: Entry) => Entry> = [
          (row) => ({ ...row, stream: "wrong" }),
          (row) => ({ ...row, type: "wrong" }),
          (row) => ({ ...row, id: EntryId.make(draw.id === "wrong" ? "other" : "wrong") }),
          (row) => ({ ...row, body: null }),
          (row) => ({
            ...row,
            body: { ...Object(row.body), agent: draw.id === "wrong" ? "other" : "wrong" },
          }),
          (row) => ({ ...row, body: { ...Object(row.body), name: "other/name" } }),
          (row) => ({ ...row, body: { ...Object(row.body), private: true } }),
        ];
        if (target === "agents/summons") {
          for (const field of ["id", "pid"])
            changesToRow.push((row) => ({
              ...row,
              body: { ...Object(row.body), [field]: "invalid/" },
            }));
        }
        for (const alter of changesToRow) {
          const broken = Ledger.of({
            ...book,
            transaction: (step) =>
              book.transaction((tx) =>
                step({
                  ...tx,
                  get: (stream, id) =>
                    Option.map(tx.get(stream, id), (row) => (stream === target ? alter(row) : row)),
                }),
              ),
          });
          expect(
            yield* Effect.flip(start.pipe(Effect.provideService(Ledger, broken))),
          ).toMatchObject({ _tag: "AgentsUnavailable" });
          yield* Effect.flip(kill(draw.id).pipe(Effect.provideService(Ledger, broken)));
        }
      }
      expect(yield* changes).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  runs,
);

const lost = new StorageFailed({ cause: Redacted.make("lost") });

it.effect.prop(
  "E only a definite launch refusal releases the new join",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, process, address, human, summon, book, members } = yield* setup(draw);
      const held = yield* process.startChild(
        { name: address, program: Program.make("another") },
        { id: "another" },
      );
      if (held._tag !== "started") return expect.fail("occupant never started");
      expect(yield* Effect.flip(summon(request, draw.id))).toMatchObject({ reason: "occupied" });
      expect((yield* view).agentsFor(human)).toHaveLength(0);
      expect(Option.getOrThrow(yield* process.whereis(address))).toMatchObject({ pid: held.pid });
      yield* process.terminateChild(address, { id: "release" });
      yield* Effect.flip(summon(request, draw.id));
      const fresh = AgentId.make(draw.id === "next" ? "new" : "next");
      const refused = yield* Effect.flip(
        summon(request, fresh).pipe(
          Effect.provideService(Process, {
            ...process,
            startChild: (spec) =>
              process.startChild(
                {
                  name: spec.name,
                  program: Program.make("bad").pipe(
                    Program.init(function* () {
                      return yield* Effect.fail("bad");
                    }),
                  ),
                },
                { id: "failed" },
              ),
          }),
        ),
      );
      expect(refused).toMatchObject({ reason: "not_started" });
      expect((yield* view).agentsFor(human)).toHaveLength(0);
      const agent = AgentId.make(draw.id === "pending" ? "late" : "pending");
      const start = summon(request, agent);
      const noAnswer = yield* membership({
        ...book,
        append: (...args) => book.append(...args).pipe(Effect.andThen(Effect.fail(lost))),
      });
      expect(
        yield* Effect.flip(start.pipe(Effect.provideService(Membership, noAnswer))),
      ).toMatchObject({ _tag: "IdentityUnavailable" });
      expect(Option.getOrThrow(yield* members.view).agentsFor(human)).toHaveLength(1);
      const requests: string[] = [];
      for (const outcome of [
        { _tag: "already_present" },
        { _tag: "started", pid: Process.Pid.make("no-id") },
      ] as const) {
        expect(
          yield* Effect.flip(
            start.pipe(
              Effect.provideService(Process, {
                ...process,
                startChild: (_, call) => {
                  requests.push(call.id);
                  return Effect.succeed(outcome);
                },
              }),
            ),
          ),
        ).toMatchObject({ reason: "unconfirmed" });
        expect((yield* view).agentsFor(human)).toHaveLength(1);
      }
      expect(
        Exit.isFailure(
          yield* Effect.exit(
            start.pipe(
              Effect.provideService(Process, {
                ...process,
                startChild: (spec, call) => {
                  requests.push(call.id);
                  return process
                    .startChild(spec, call)
                    .pipe(Effect.andThen(Effect.die("lost reply")));
                },
              }),
            ),
          ),
        ),
      ).toBe(true);
      const live = Option.getOrThrow(yield* process.whereis(address));
      const recovered = yield* start.pipe(
        Effect.provideService(Process, {
          ...process,
          startChild: (spec, call) => {
            requests.push(call.id);
            return process.startChild(spec, call);
          },
        }),
      );
      expect(new Set(requests).size).toBe(1);
      expect(recovered).toMatchObject({ id: live.id, pid: live.pid });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "H the step key survives a cut before or after the tool answer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["none", "request", "receipt", "answer"]) {
        yield* Effect.gen(function* () {
          const { request, book, process, summonInStep } = yield* setup(draw);
          const trigger = Schema.TaggedStruct("start", {});
          const items: unknown[] = [];
          const host = Program.make("host").pipe(
            Program.inputs(trigger, function* () {
              for (const name of [request.name, AgentName.make("b" + draw.name)]) {
                items.push(yield* summonInStep({ ...request, name }));
              }
              if (cut === "answer" && items.length === 2) yield* Effect.die("after answer");
            }),
          );
          const delivery = Program.DeliveryId.make(
            cut === "none" || cut === "answer" ? "line" + draw.n : draw.id.padEnd(255, "a"),
          );
          const send = host()(
            Stream.make(Program.deliver(trigger.make({}), { id: delivery })),
          ).pipe(Stream.runDrain);
          let writes = 0;
          const crash = Ledger.of({
            ...book,
            transaction: (step) =>
              book
                .transaction((tx) =>
                  step({
                    ...tx,
                    append: (...args) => {
                      writes++;
                      return tx.append(...args);
                    },
                  }),
                )
                .pipe(
                  Effect.tap(() =>
                    writes === (cut === "request" ? 1 : 2)
                      ? Effect.die("after write")
                      : Effect.void,
                  ),
                ),
          });
          if (cut !== "none") {
            const exit = yield* Effect.exit(
              send.pipe(Effect.provideService(Ledger, cut === "answer" ? book : crash)),
            );
            expect(Exit.isFailure(exit)).toBe(true);
          }
          if (cut === "none") yield* send;
          else yield* host()(Stream.empty).pipe(Stream.runDrain);
          if (cut === "answer") expect(items.slice(2)).toEqual(items.slice(0, 2));
          for (const [i, name] of [request.name, "b" + request.name].entries()) {
            const agent = child(EntryName.make("tool-" + (i + 1)), EntryId.make(delivery));
            const live = Option.getOrThrow(
              yield* process.whereis(Process.Name.make(draw.human + "/" + name)),
            );
            expect(items.at(i - 2)).toMatchObject({ agent, id: live.id, pid: live.pid });
          }
          expect(yield* changes).toHaveLength(3);
          expect(yield* rows("agents/summons")).toHaveLength(2);
          const journal = JSON.stringify(yield* rows("journal/host"));
          expect(journal).not.toContain('"by":');
          expect(journal).not.toContain("ed25519:");
          expect(journal).toContain("agents.program.summon");
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);

it.effect.prop(
  "I private history checks all five parts again and keeps private work off shared records",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { human, request, summon, book } = yield* setup(draw);
      const marker = "private-" + draw.n + "|" + draw.text;
      const work = {
        starter: human,
        agent: draw.id,
        room: marker,
        role: "role|" + marker,
        job: "job|" + marker,
      };
      let current = work;
      for (const missing of Object.keys(work)) {
        expect(
          Schema.is(Work)(
            Object.fromEntries(Object.entries(work).filter(([key]) => key !== missing)),
          ),
        ).toBe(false);
      }
      const check = checkWork(() => Effect.sync(() => current));
      const p = peer(draw.n, handshake(draw.n));
      const privateBook = yield* memory();
      const history = yield* service(privateBook, p.row, check);
      const session = yield* history.open(options(draw.n));
      expect(yield* history.session(session.id)).toEqual(session);
      for (const change of [
        { starter: HumanId.make("b" + human) },
        { agent: AgentId.make(draw.id === "other" ? "different" : "other") },
        { room: marker + "|room" },
        { role: "other" },
        { job: "other" },
        { role: "other", job: "other" },
      ]) {
        current = { ...work, ...change };
        expect((yield* Effect.flip(history.session(session.id)))._tag).toBe("NoSession");
      }
      current = work;
      const start = yield* summon(request, draw.id);
      for (const secret of [{ folder: marker }, { model: { ...request.model, private: marker } }]) {
        const invalid = { ...request, ...secret };
        expect(yield* Effect.flip(summon(invalid, draw.id))).toMatchObject({ reason: "invalid" });
      }
      const publicRows = yield* Effect.forEach(
        [
          "identity/membership",
          "agents/requests",
          "agents/summons",
          "journal/" + start.name + "#" + start.id,
        ],
        rows,
      );
      expect(JSON.stringify(publicRows)).not.toContain(marker);
      expect(JSON.stringify(publicRows)).not.toContain('"by":');
      expect(book).not.toBe(privateBook);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "J caller spans cover successes and refusals without private inputs",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { request, human, summon, stop, kill } = yield* setup(draw);
      const spans: Tracer.NativeSpan[] = [];
      const marker = "private-" + draw.n;
      yield* Effect.gen(function* () {
        const invalid = { ...request, folder: marker };
        yield* Effect.flip(summon(invalid, draw.id));
        yield* Effect.flip(stop(draw.id));
        yield* Effect.flip(kill(draw.id));
        yield* summon(request, draw.id);
        yield* whereis(human, "@" + draw.name);
        yield* Effect.flip(calls().summonInStep(invalid));
        yield* stop(draw.id);
        yield* kill(draw.id);
      }).pipe(
        Effect.withSpan("caller"),
        Effect.provideService(
          Tracer.Tracer,
          Tracer.make({
            span: (opts) => {
              const span = new Tracer.NativeSpan(opts);
              spans.push(span);
              return span;
            },
          }),
        ),
      );
      for (const call of ["summon", "stop", "kill", "whereis"]) {
        const found = spans.filter((s) => s.name === "agents.program." + call);
        expect(found.map((s) => s.status._tag === "Ended" && s.status.exit._tag)).toEqual(
          call === "whereis" ? ["Success"] : ["Failure", "Success"],
        );
        for (const span of found) {
          expect(Option.getOrThrow(span.parent).spanId).toBe(spans[0]?.spanId);
          expect(span.attributes.size).toBe(0);
        }
      }
      expect(spans.filter((span) => span.name === "agents.program.summonInStep")).toHaveLength(1);
      expect(inspect(spans, { depth: null })).not.toContain(marker);
    }).pipe(Effect.provide(services)),
  runs,
);
