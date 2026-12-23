// The edges of a provider call: a refusal that its caller tries to catch, a client that keeps waiting, a wait that is over, and a script that
// the host cannot read. ProviderCalls and ProviderDeadline hold the rules that these laws take to their ends.
import { expect, it } from "@effect/vitest";
import { EntryId, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Context, Effect, Result, Schema } from "effect";

import { blank, room, served, Watch } from "./Bindings.test-support.ts";
import { version } from "./Pack.test-support.ts";
import {
  answered,
  away,
  cross,
  deadlines,
  each,
  every,
  fragile,
  limit,
  reopen,
  saved,
  type Scene,
  scene,
  stop,
  times,
  until,
  ways,
  whose,
} from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** What a program may write around its request. */
const wraps = {
  retryWhile: (one: Effect.Effect<number>) =>
    Program.retryWhile(
      () => one,
      (n): n is never => n < 0,
    ),
  catch: (one: Effect.Effect<number>) => Effect.catch(one, () => Effect.succeed(-1)),
  "catch every cause": (one: Effect.Effect<number>) =>
    Effect.catchCause(one, () => Effect.succeed(-1)),
};

// B23. Plants: make the refusal an ordinary failure again; or let a pending answer be asked for again without a sender's access.
it.effect.prop(
  "B23 property: a sender who may not use the job's room or the provider's is refused once, whatever the program writes around its request: nothing is saved or answered, and the next sender is answered",
  draws,
  (draw) =>
    each(
      cross(
        cross(["job", "provider"] as const, ["call", "quick", "deferred", "timer"] as const),
        Object.keys(wraps) as ReadonlyArray<keyof typeof wraps>,
      ),
      ([[room, way], wrap]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ room, way, wrap });
          const s = yield* scene(draw, way, {
            far: room === "provider",
            asks: { way, around: wraps[wrap] },
          });
          s.before(() => (room === "job" ? s.f.revoke : s.lose));
          yield* s.ask();
          yield* until(every + 1000);
          expect({ calls: s.f.calls, rows: yield* saved(s.f), answers: s.f.answers }, why).toEqual({
            calls: [],
            rows: [],
            answers: [],
          });
          yield* s.ask(2, "owner");
          expect(yield* answered(s.f, 1), why).toBe("called");
          yield* still;
          expect({ calls: s.f.calls.map((call) => call.n), answers: s.f.answers }, why).toEqual({
            calls: [2],
            answers: way === "deferred" ? [] : [1],
          });
        }),
    ),
  times,
);

// B23, a request whose answer was not ready. Plant: check nothing before the next try.
it.effect.prop(
  "B23 property: a sender who loses access between two tries of one request makes no second one, and the next sender is answered",
  draws,
  (draw) =>
    each(["call", "quick", "deferred", "timer"] as const, (way) =>
      Effect.gen(function* () {
        const s: Scene = yield* scene(draw, way, {
          asks: {
            way,
            around: (one) =>
              Program.retryWhile(
                () => one,
                (n): n is never => n === 1,
              ),
          },
          onCall: ({ n }) => (n === 1 ? s.outside(s.f.revoke) : Effect.void),
        });
        yield* s.ask();
        yield* until(every + 1000);
        expect(
          s.f.calls.map((call) => call.n),
          way,
        ).toEqual([1]);
        yield* s.ask(2, "owner");
        expect(yield* answered(s.f, 2), way).toBe("called");
        yield* still;
        expect(
          s.f.calls.map((call) => call.n),
          way,
        ).toEqual([1, 2]);
      }),
    ),
  times,
);

// B24. Plants: give a provider that is held a limit of the call's own; or save no deadline for the job.
it.effect.prop(
  "B24 property: a provider that is held during a call is a miss of its job: the call ends at the one deadline the job has, or saves it, whether its client fails or keeps waiting",
  draws,
  (draw) =>
    each(
      cross(cross(["fails", "waits"] as const, [undefined, 20_000] as const), ways),
      ([[client, before], way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ client, before, way });
          let first = true;
          const s: Scene = yield* scene(draw, way, {
            ...fragile([]),
            onCall: () =>
              Effect.suspend(() => {
                if (!first) return Effect.void;
                first = false;
                return Effect.andThen(
                  Effect.orDie(s.outside(s.die)),
                  client === "fails" ? away : Effect.never,
                );
              }),
          });
          if (before !== undefined)
            s.before(() =>
              s.f.runner.append("os/binding-deadlines", EntryId.make(s.job().to.id), {
                type: "deadline",
                body: { deadline: before },
              }),
            );
          yield* s.ask();
          expect(yield* answered(s.f, 1), why).toBe("called");
          // The first look that finds the provider held is a recheck after the call left.
          const over = before ?? every + limit;
          yield* until(over - 1, [over - 1]);
          expect({ asked: s.f.asked, limits: yield* deadlines(s.f) }, why).toEqual({
            asked: [],
            limits: [over],
          });
          yield* until(over + every);
          expect(yield* s.reasons, why).toEqual(["BindingExpired"]);
          expect(yield* deadlines(s.f), why).toEqual([over]);
          expect(s.f.calls, why).toHaveLength(1);
        }),
    ),
  times,
);

/** What a wait that opened during a call ends in: the answer, the next look at the call, or the request sent again. */
const closes = ["answer", "watch", "send"] as const;

// B25. Plants: leave the wait open at the answer; at the check that finds the provider again; or at the send that follows a failed one.
it.effect.prop(
  "B25 property: a wait during a call is over once the provider is back: a host that stops later, and opens after the old limit, asks again and ends nothing",
  draws,
  (draw) =>
    each(
      cross(cross(closes, ["unopened", "restarting"] as const), ["call", "quick", "init"] as const),
      ([[close, state], way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ close, state, way });
          const point = yield* stop;
          let open = true;
          let nth = 0;
          const leaves: Effect.Effect<unknown, unknown> =
            state === "unopened"
              ? Effect.sync(() => {
                  open = false;
                })
              : Effect.suspend(() => s.outside(s.die));
          const at = (time: number) =>
            Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(time - now));
          const s: Scene = yield* scene(draw, way, {
            ...fragile([every + 1000]),
            supplied: () => open,
            asks: { way, twice: Effect.asVoid(close === "answer" ? point.here : Effect.void) },
            onCall: () =>
              Effect.suspend(() => {
                nth++;
                if (nth > (close === "send" ? 2 : 1)) return Effect.void;
                if (nth === 2) return point.here;
                return Effect.andThen(
                  Effect.orDie(leaves),
                  close === "answer"
                    ? at(every + 2000)
                    : close === "watch"
                      ? Effect.andThen(at(every * 2 + 1000), point.here)
                      : away,
                );
              }),
          });
          yield* s.ask();
          // The check at `every` finds the provider away, and saves a wait.
          yield* until(every + 1000);
          expect((yield* saved(s.f)).at(-1)?.type, why).toBe("waiting");
          open = true;
          // The second send must close the wait itself, before a check of that call can.
          yield* until(close === "send" ? every * 2 + 1000 : every * 3);
          yield* point.reached;
          yield* still;
          expect((yield* saved(s.f)).at(-1)?.type, why).toBe("sent");
          const early = s.f.calls.length;
          expect(early, why).toBe(close === "send" ? 2 : 1);
          yield* s.f.down;
          yield* until(limit * 2);
          yield* s.f.up;
          yield* until(limit * 2 + every);
          expect({ calls: s.f.calls.length - early, reasons: yield* s.reasons }, why).toEqual({
            // A quick tool's answer was kept, so only its second use asks again.
            calls: close === "answer" && way === "quick" ? 1 : 2,
            reasons: [],
          });
          expect(new Set(whose(s)), why).toEqual(new Set(["first"]));
        }),
    ),
  times,
);

// B26. Plant: end a job whose wait still has time.
it.effect.prop(
  "B26 property: a host that stops after the answer and before the wait's end is saved lost the answer too: opened before the limit it asks again, and after it the job says that its wait ended",
  draws,
  (draw) =>
    each(cross([20_000, limit * 2], ["call", "quick", "init"] as const), ([opens, way]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ opens, way });
        const point = yield* stop;
        let open = true;
        let replied = false;
        const s: Scene = yield* scene(draw, way, {
          supplied: () => open,
          // The first thing the step does with its answer.
          reading: () => Effect.suspend(() => (replied ? point.here : Effect.void)),
          onCall: () =>
            Effect.gen(function* () {
              if (replied) return;
              open = false;
              yield* Effect.sleep(every + 2000);
              replied = true;
            }),
        });
        yield* s.ask();
        yield* until(every + 1000);
        open = true;
        yield* until(every + 3000);
        yield* point.reached;
        yield* still;
        expect((yield* saved(s.f)).at(-1)?.type, why).toBe("waiting");
        yield* s.f.down;
        yield* until(opens);
        yield* s.f.up;
        yield* until(opens + every);
        const late = opens > limit;
        expect({ calls: s.f.calls.length, reasons: yield* s.reasons }, why).toEqual({
          calls: late ? 1 : 2,
          reasons: late ? ["BindingExpired"] : [],
        });
      }),
    ),
  times,
);

// B27. Plant: let a refusal of a hand-off that is sent again end its process.
it.effect.prop(
  "B27 property: a hand-off an earlier build saved, sent again for a sender who may not use the provider's room now, is refused alone: no call, no wait, and the same leaf takes the next input",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let earlier: Scene["provider"] | undefined;
      const s = yield* scene(draw, "deferred", { far: true, earlier: () => earlier });
      earlier = s.provider;
      yield* s.f.restart;
      yield* s.ask();
      expect(yield* answered(s.f, 1)).toBe("called");
      yield* still;
      expect(yield* saved(s.f)).toEqual([]);
      yield* s.lose;
      earlier = undefined;
      expect(yield* reopen(s.f)).toBe("open");
      yield* until(every + 1000);
      expect({ calls: s.f.calls.length, rows: yield* saved(s.f) }).toEqual({ calls: 1, rows: [] });
      yield* s.ask(2, "owner");
      expect(yield* answered(s.f, 2)).toBe("called");
      expect(s.f.calls.map((call) => call.n)).toEqual([1, 2]);
      const ended = (yield* s.f.rows(s.leaf())).filter((row) => row.type === "released");
      expect(ended).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// B28, for ticket 3999. Plant: leave the deadlines out of the runner's streams.
it.effect.prop(
  "B28 property: a deadline that a member of the project writes early for a real job is refused, and the job's wait ends at the limit of its own",
  draws,
  (draw) =>
    each(cross(["step", "runner"] as const, ["guest", "owner"] as const), ([who, by]) =>
      Effect.gen(function* () {
        const why = JSON.stringify({ who, by });
        const s = yield* scene(draw, "call");
        const { client } = by === "guest" ? s.f : yield* s.f.install([s.f.host]);
        const early = client.append("os/binding-deadlines", EntryId.make(s.job().to.id), {
          type: "deadline",
          body: { deadline: 1000 },
        });
        expect((yield* Effect.flip(early))._tag, why).toBe("AdmissionRefused");
        if (who === "step") s.before(() => s.leave);
        else yield* s.leave;
        yield* s.ask();
        yield* until(limit - 1);
        expect({ reasons: yield* s.reasons, limits: yield* deadlines(s.f) }, why).toEqual({
          reasons: [],
          limits: [limit],
        });
        yield* until(limit);
        expect(yield* s.reasons, why).toEqual(["BindingExpired"]);
      }),
    ),
  times,
);

/** What the host finds of the script above a step, and what the job ends with. */
const unread = {
  shape: ["BindingRefused"],
  launch: ["BindingRefused"],
  "no use": ["BindingRefused"],
  runner: [],
} as const;

// B29. Plants, one for each row: ask the host's own service for a shape or a launch that cannot be read, for a need that the script has no use
// for, or for a step whose runner is gone; ask whether that step may work first, and it dies; and know a script by its flow role alone, and one from the start file is none.
it.effect.prop(
  "B29 property: a step whose script the host cannot read, or that has no use for its need, never reaches the host's own service: the job ends with BindingRefused, or is over when its runner is gone, for a script a room started and one from the start file",
  draws,
  (draw) =>
    each(
      cross(
        cross(Object.keys(unread) as ReadonlyArray<keyof typeof unread>, ["flow", "root"] as const),
        ways,
      ),
      ([[what, role], way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ what, role, way });
          const own: number[] = [];
          let broken = false;
          const change = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));
          const seeing = (id: string, tx: Transaction): Transaction => {
            // Only the leaf finds its script like this. Its runner reads its own registration as it is.
            if (!broken || id === s.job().to.id) return tx;
            const runner = ProcessLedger.streamOf(s.job().to.name);
            return {
              ...tx,
              read: (stream, after, options) => {
                const page = tx.read(stream, after, options);
                if (stream !== runner) return page;
                const entries = page.entries.map((entry) => {
                  const body = change(entry.body);
                  const text = JSON.stringify(body);
                  if (what === "runner")
                    return {
                      ...entry,
                      body: JSON.parse(text.replaceAll(s.job().to.id, "another")),
                    };
                  if (!("args" in body)) return entry;
                  return {
                    ...entry,
                    body: { ...body, role, ...(what === "launch" && { args: {} }) },
                  };
                });
                return { ...page, entries };
              },
            };
          };
          const s: Scene = yield* scene(draw, way, {
            own,
            seeing,
            shaped: () => !broken || (what === "no use" ? "no use" : what !== "shape"),
          });
          s.before(() =>
            Effect.sync(() => {
              broken = true;
            }),
          );
          yield* s.ask();
          yield* until(every + 1000);
          expect({ own, calls: s.f.calls, reasons: yield* s.reasons }, why).toEqual({
            own: [],
            calls: [],
            reasons: unread[what],
          });
          // It waits for its own end, which a runner that is gone cannot bring. It did not die of the look.
          expect([...s.f.over], why).toEqual(what === "runner" ? [s.leaf()] : []);
        }),
    ),
  times,
);

// B30. Plant: refuse a role with no entry in the start.
it.effect.prop(
  "B30 property: a step whose script names no provider for its role asks the host's own service, however it asks, and the job goes on",
  draws,
  (draw) =>
    each(ways, (way) =>
      Effect.gen(function* () {
        const own: number[] = [];
        const s = yield* scene(draw, way, { own, chosen: false });
        yield* s.ask();
        yield* until(1000);
        // A deferred tool has no later answer, and nothing opened the host again.
        expect({ own, calls: s.f.calls, reasons: yield* s.reasons }, way).toEqual({
          own: [1],
          calls: [],
          reasons: [],
        });
        if (way === "init") return;
        yield* s.ask(2);
        yield* until(2000);
        expect({ own, rows: yield* saved(s.f) }, way).toEqual({ own: [1, 2], rows: [] });
      }),
    ),
  times,
);

/** A program that asks its service for one number when it starts. */
const lone = Program.make("lone", {
  ...blank,
  args: { n: Schema.Int },
  needs: [{ service: Watch, contract: served[0]! }] as const,
});
const loneProgram = Result.getOrThrow(
  Program.bind({
    declaration: lone,
    implementation: Program.implement(lone, {
      init: ({ args }) => Effect.flatMap(Watch, (w) => Effect.asVoid(w.call(args.n))),
      inputs: {},
    }),
  }),
);
const startLone = (n: number) =>
  Process.startChild({
    name: Process.Name.make("kid"),
    program: loneProgram,
    // The first extra program of a world has this version.
    version: version(9),
    room,
    args: { n },
    // The registry that runs the caller has what a start needs, and a declaration cannot say so.
  }).pipe(Effect.asVoid) as Effect.Effect<void>;
/** An ordinary program with an argument of a name that a script's saved start has too. It starts the program above. */
const lister = Program.make("lister", {
  ...blank,
  args: { owned: Schema.Array(Schema.String) },
  inputs: { go: Schema.Int.annotate({ actions: [] }) },
});
const listerProgram = Result.getOrThrow(
  Program.bind({
    declaration: lister,
    implementation: Program.implement(lister, {
      inputs: { go: startLone },
    }),
  }),
);
const alone = { programs: [loneProgram, listerProgram], services: Context.empty() };

// B31. Plants: refuse a process with no script; take any argument named `owned` for a script's; or take a step for a script.
it.effect.prop(
  "B31 property: a process that no script started asks the host's own service: one a person started, one that an ordinary program with an argument named owned started, from the start file or not, and one that a script's step started itself",
  draws,
  (draw) =>
    each(["a person", "a program", "the start file", "a step"] as const, (by) =>
      Effect.gen(function* () {
        const own: number[] = [];
        const s = yield* scene(draw, "call", {
          own,
          extra: alone,
          ...(by === "a step" && {
            asks: { before: () => startLone(3) },
          }),
        });
        if (by === "a person") yield* s.f.start("kid", loneProgram, undefined, undefined, { n: 3 });
        else if (by === "a step") yield* s.ask();
        else {
          const role = by === "the start file" ? "root" : undefined;
          const to = yield* s.f.start("lists", listerProgram, undefined, role, { owned: ["a"] });
          yield* s.f.tell(to, { _tag: "go", data: 3 });
        }
        yield* until(1000);
        expect({ own, calls: whose(s), reasons: yield* s.reasons }, by).toEqual({
          own: [3],
          // The step's own request still goes to the provider its script chose.
          calls: by === "a step" ? ["first"] : [],
          reasons: [],
        });
      }),
    ),
  times,
);
