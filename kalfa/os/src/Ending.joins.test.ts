import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect } from "effect";
import { TestClock } from "effect/testing";

import { inputs, slots, world } from "./Bindings.test-support.ts";
import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { Script } from "./index.ts";
import { read } from "./Send.test-support.ts";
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
