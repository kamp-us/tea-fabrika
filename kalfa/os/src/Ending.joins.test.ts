import { expect, it } from "@effect/vitest";
import { Process, Program, Tool } from "@kalfa/program";
import { Deferred, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { inputs, slots, world } from "./Bindings.test-support.ts";
import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { Script } from "./index.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { rig } from "./SendExport.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
const far = "elsewhere";

// Plants: call a refusal beside a take broken history, and the sender's results are unavailable. Count a message that was set aside as
// waiting, and the question lists it. Write no refusal once a stop is saved, and the sender hears "interrupted" after a stop.
for (const action of actions)
  it.effect.prop(
    `F24 a script sets a message aside before ${action} is saved, or while it is: the job still ends, and the sender hears once what became of it`,
    draws,
    (draw) =>
      Effect.forEach(
        ["before", "while"] as const,
        (when) =>
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            const go = yield* Deferred.make<void>();
            let hold = Effect.void;
            const f: World = yield* world(draw, {
              wait: Duration.seconds(30),
              recheck: Duration.seconds(8),
              owned: true,
              guarded: true,
              // Only the owner may use the service of the job.
              verify: (metadata, at) =>
                at === far ? JSON.stringify(metadata).includes(JSON.stringify(f.owner)) : undefined,
              afterVerify: () => Effect.suspend(() => hold),
            });
            const svc = yield* f.start("svc", true, far);
            const job = yield* f.register([{ _tag: "process", role: "changes", to: svc }]);
            yield* job.submit({ _tag: "@wake" }, "owner");
            for (const slot of [slots.i1, slots.i2]) {
              const nested = yield* f.child(job.step(slot));
              yield* f.child(Script.childName(nested.id!, 0));
            }
            yield* f.quiet(job.to);

            if (when === "while")
              hold = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
            yield* job.submit({ _tag: inputs.p1, data: { n: 2 } }, "guest");
            const refusals = read(f.ledger, "os/refusals");
            if (when === "while") yield* Deferred.await(reached);
            else yield* f.observe("os/refusals", refusals, (rows) => rows.length > 0);
            const ask = jobOf(job.to, action, "end");
            expect((yield* f.act(ask))._tag).toBe("ending");
            const [ending] = yield* read(f.ledger, "os/endings");
            const { choice } = ending!.body as { choice: { waiting: { requester: unknown }[] } };
            expect(JSON.stringify(choice.waiting.map((item) => item.requester))).not.toContain(
              when === "before" ? JSON.stringify(f.guest.actsFor) : "nobody",
            );
            hold = Effect.void;
            // A kill cuts the step off here, before it can write that down. A stop lets the step finish.
            const lost = when === "while" && action === "kill";
            if (!lost) yield* Deferred.succeed(go, undefined);
            yield* Effect.raceFirst(
              f.released(job.to.name),
              Effect.forever(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow)),
            );

            expect(yield* refusals).toHaveLength(lost ? 0 : 1);
            expect(yield* f.outcomes).toEqual([lost ? "interrupted" : "refused"]);
            yield* f.restart;
            expect(yield* f.outcomes).toEqual([lost ? "interrupted" : "refused"]);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    depth,
  );

// Plant: read the row of a stop as a pause, and the next pause or resume fails.
for (const action of actions)
  it.effect.prop(
    `F25 ${action} ends a paused job with no resume: the input that waited is never taken, a resume is refused, and nothing comes back when the host opens again`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const { send } = yield* f.sender([f.guest]);
        const to = yield* f.begin();
        yield* f.settled(to, "done", yield* send(to, "done"));
        yield* f.operator.control(to, "pause");
        yield* send(to, "waiting");
        const facts = read(f.ledger, "processes/" + to.name);
        const lives = Effect.map(facts, (rows) => rows.filter((row) => row.type === "started"));
        const before = yield* lives;
        yield* f.end(to, action);
        const { results } = yield* f.reader();
        expect(yield* results).toEqual(["answered", "untouched"]);
        for (const _ of [1, 2]) {
          expect((yield* f.operator.control(to, "resume"))._tag).toBe("refused");
          yield* f.reopen;
          yield* Effect.repeat(Effect.yieldNow, { times: 200 });
        }
        expect((yield* facts).at(-1)?.type).toBe("released");
        expect(yield* lives).toEqual(before);
        expect(yield* results).toEqual(["answered", "untouched"]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: count every timer as new work or as outside work, and a flow that only looks can never be ended with a slow yes. Hide each tool a
// timer's step uses, or that step itself, and a yes to an old question ends a job that did more since.
it.effect.prop(
  "F29 a flow that wakes by its own timer keeps one question while it only looks, also paused, and asks again once such a step did more",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const does of ["looks", "is paused", "asks", "mails", "sends", "starts"] as const) {
        const action = draw.order ? "stop" : "kill";
        let now = "looks";
        let woke = 0;
        const other = nameOf("other");
        const mail = Tool.make("mail", {
          parameters: Schema.Int,
          success: Schema.Int,
          execute: Effect.succeed,
        });
        const quiet = Program.make("quiet").pipe(Program.inputs(Schema.Int, () => Effect.void));
        const flow = Program.make("watcher").pipe(
          Program.init(() => Effect.asVoid(Process.startTimer("10 seconds"))),
          Program.inputs(Schema.Union([Schema.Int, Process.Timeout, Process.Down]), function* () {
            woke++;
            const turn = now;
            if (turn === "asks") {
              yield* Process.whereis(other);
              yield* Process.demonitor(yield* Process.monitor(other));
              yield* Effect.ignore(Process.terminateChild(nameOf("nobody")));
            }
            if (turn === "mails") yield* mail(1);
            if (turn === "sends") yield* Process.send(other, 1);
            if (turn === "starts")
              yield* Process.startChild({ name: nameOf("leaf"), program: quiet, room: "public" });
            yield* Process.startTimer("10 seconds");
            // Only a step that ran to its end is over.
            now = "looks";
          }),
        );
        const f = yield* lab(draw, [flow, quiet]);
        const registry = yield* f.open;
        yield* f.start(registry, other, quiet);
        const to = yield* f.start(registry, nameOf("flow"), flow);
        const wait = Effect.fnUntraced(function* () {
          for (let round = 0; round < 6; round++) {
            yield* TestClock.adjust("10 seconds");
            yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          }
        });
        yield* wait();
        if (does === "is paused") yield* f.control(to, "pause");
        const ask = Effect.fnUntraced(function* () {
          const input = jobOf(to, action, id(), { _tag: "ask" });
          const asked = yield* f.submit(line(input), "prompt", input);
          if (asked._tag !== "confirmationRequired" || !asked.question)
            return yield* Effect.die("no question");
          return asked.question;
        });
        const answer = Effect.fnUntraced(function* (question: string) {
          const input = jobOf(to, action, id(), { _tag: "answer", question });
          return yield* f.submit(line(input), "prompt", input);
        });
        const first = yield* ask();
        expect(first.details, does).not.toContain("Admitted work may continue.");
        const before = woke;
        const idle = does === "looks" || does === "is paused" || does === "asks";
        if (does !== "is paused") now = does;
        yield* wait();
        if (does === "is paused") expect(woke).toBe(before);
        else expect(woke, does).toBeGreaterThan(before);
        expect(now).toBe("looks");
        const reply = yield* answer(first.id);
        if (idle) {
          expect(reply._tag, does).toBe("ending");
          continue;
        }
        expect(reply, does).toMatchObject({
          _tag: "confirmationRequired",
          question: {
            details: expect.arrayContaining([
              does === "starts" ? "Step " + nameOf("leaf") : "Admitted work may continue.",
            ]),
          },
        });
        const next = yield* ask();
        expect(next.details.length, does).toBe(first.details.length + 1);
        yield* wait();
        expect((yield* answer(next.id))._tag, does).toBe("ending");
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: count the clock that a waiting script reads as outside work, and a script that waits for a service can never be ended with a slow yes.
it.effect.prop(
  "F30 a script that waits for a service keeps one question while it waits, and asks again once the service took its input",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const back of [false, true]) {
        const f = yield* world(draw, {
          wait: Duration.minutes(15),
          recheck: Duration.seconds(5),
          guarded: true,
        });
        const service = yield* f.start("svc");
        const job = yield* f.launch([{ _tag: "process", role: "changes", to: service }]);
        for (const slot of [slots.i1, slots.i2]) {
          const nested = yield* f.child(job.step(slot));
          yield* f.child(Script.childName(nested.id!, 0));
        }
        yield* f.quiet(job.to);
        yield* f.stop(service.name);
        yield* job.submit({ _tag: inputs.i1, data: { n: 1 } });
        yield* f.blocked(job.to, 1);
        const wait = Effect.fnUntraced(function* () {
          for (let round = 0; round < 4; round++) {
            yield* TestClock.adjust("5 seconds");
            yield* f.quiet(job.to);
          }
        });
        yield* wait();
        const action = draw.order ? "stop" : "kill";
        const asked = yield* f.act(jobOf(job.to, action, "ask", { _tag: "ask" }));
        if (asked._tag !== "confirmationRequired" || !asked.question)
          return yield* Effect.die("no question");
        expect(asked.question.details).not.toContain("Admitted work may continue.");
        const looks = f.steps(job.to);
        const before = yield* looks;
        if (back) yield* f.start("svc");
        yield* wait();
        expect(yield* looks).toBeGreaterThan(before);
        if (back) yield* f.called(1);
        const yes = { _tag: "answer", question: asked.question.id } as const;
        const reply = yield* f.act(jobOf(job.to, action, "yes", yes));
        expect(reply._tag).toBe(back ? "confirmationRequired" : "ending");
      }
    }).pipe(Effect.scoped),
  depth,
);
