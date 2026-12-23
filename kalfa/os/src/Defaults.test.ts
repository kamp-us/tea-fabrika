// A script asks the project for an argument its start left out, once (ticket 3831). Each expected value comes from the law's own list of
// activations and starts, never from the code.
import { expect, it } from "@effect/vitest";
import { child, EntryId, EntryName, type Transaction, Unreachable } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Option, Redacted, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { endedAs } from "./Bindings.test-support.ts";
import {
  A,
  answer,
  B,
  type Bed,
  on,
  operation,
  recheck,
  registration,
  second,
  sources,
  wake,
  wire,
} from "./Defaults.test-support.ts";
import { Script } from "./index.ts";
import { read } from "./Send.test-support.ts";
import { until } from "./StartActs.test-support.ts";
import { draws } from "./Tree.test-support.ts";
import { projectWriter } from "./Writers.ts";

type Job = Effect.Success<ReturnType<Bed["launch"]>> & {
  /** Who held `@config` when the job first asked, if not the bed's first one. */
  readonly holder?: Bed["service"];
};
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };
const bit = Arbitrary.schema(Schema.Boolean);
const upTo = (maximum: number, minimum = 0) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const away = Effect.fail(new Unreachable({ cause: Redacted.make("away") }));
const denied = "Cannot get the default for --age. Supply --age or ask for access.";
const unheard = "The project has no accepted answer from /etc/config. Supply --age.";
const elsewhere = "The default for --age is on another computer. Supply --age.";
const conflict =
  "The saved default for --age belongs to another request. Start again and supply --age.";
const empty = "The project has no accepted settings yet. Supply --age.";
const unfit = "The project's accepted settings do not fit this script's version. Supply --age.";

/** The row a job's read saves, from what the law accepted and who asked. */
const row = (
  f: Bed,
  { to, holder = f.service }: Pick<Job, "to" | "holder">,
  seconds: number,
  activation: string,
  { source = "project file", by = f.guest }: { source?: string; by?: Bed["guest"] } = {},
) => ({
  request: {
    from: to,
    send: child(EntryName.make("default-age"), EntryId.make(to.id)),
    sender: expect.objectContaining({ identity: { _tag: "stamped", senders: [by] } }),
    arg: "age",
    to: holder,
    program: registration,
    version: A,
    operation,
  },
  answer: wire(seconds),
  source,
  activation,
});
/** The job started its step once, with this age, and there is this one row. */
const started = Effect.fnUntraced(function* (f: Bed, job: Job, seconds: number, rows: unknown[]) {
  expect(yield* f.settled(job.to)).toBe("started");
  expect(yield* f.ages(job.to.id)).toEqual([wire(seconds)]);
  expect(yield* f.pins).toEqual(rows);
});
/** The job ended before any step started, and said why. */
const refused = Effect.fnUntraced(function* (f: Bed, job: Job, why?: string) {
  expect(yield* f.settled(job.to)).toBe("ended");
  expect(yield* endedAs(f, job.to, "DefaultRefused")).toBe(true);
  expect(yield* f.ages(job.to.id)).toEqual([]);
  if (why !== undefined) expect(f.told).toEqual([why]);
});
/** A job that waits for `@config` before its first step, so a recheck timer asks for its default. */
const waiting = Effect.fnUntraced(function* (f: Bed) {
  yield* f.stop(f.service.name);
  const job = yield* f.launch(f.borrowed);
  yield* f.blocked(job.to);
  return { ...job, holder: yield* f.config() };
});
/** Let the wait look `count` more times. */
const look = Effect.fnUntraced(function* (f: Bed, job: Job, from: number, count = 1) {
  for (let at = from + 1; at <= from + count; at++) {
    yield* TestClock.adjust(recheck);
    yield* f.handled(job.to, at);
  }
  return from + count;
});

// D3. Plant: read the default although the start gave a value, and `given` is red; fall back to the default on a wrong value, and `wrong` is red.
it.effect.prop(
  "D3 property: a start that leaves an argument out reads its default once, one that gives it reads nothing, and a wrong one starts nothing",
  { ...draws, seconds: upTo(900, 1), own: upTo(900, 1) },
  ({ seconds, own, ...draw }) => {
    const asked = { count: 0 };
    const change = (tx: Transaction): Transaction => ({
      ...tx,
      get: (stream, id) => {
        if (stream === "os/defaults") asked.count++;
        return tx.get(stream, id);
      },
    });
    return on(draw, { change }, (f) =>
      Effect.gen(function* () {
        yield* f.activate("one", [answer(seconds)]);
        const given = yield* f.launch(f.borrowed, undefined, {
          name: "given",
          saved: { age: wire(own) },
        });
        yield* started(f, given, own, []);
        const wrong = yield* f.launch(f.borrowed, undefined, {
          name: "wrong",
          saved: { age: own + "sec" },
        });
        expect(yield* f.settled(wrong.to)).toBe("ended");
        expect(yield* f.ages(wrong.to.id)).toEqual([]);
        expect(asked.count).toBe(0);
        expect(yield* f.pins).toEqual([]);
        const omitted = yield* f.launch(f.borrowed);
        yield* started(f, omitted, seconds, [row(f, omitted, seconds, "one")]);
        expect(asked.count).toBe(1);
        // Later inputs reach the step, and nothing asks again.
        yield* omitted.submit({ _tag: "go", data: { n: 7 } });
        yield* f.saved(omitted.to, 2);
        expect(asked.count).toBe(1);
        expect(f.told).toEqual([]);
      }),
    );
  },
  depth,
);

// D4. Plants: make the send id from the step's own delivery, and a loss while the job waits is red; save the row after the reply, and every loss after
// the commit is red.
it.effect.prop(
  "D4 property: wherever the host stops or the reply is lost, a saved default is the one the job runs with, and only an unsaved one is read anew",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301) },
  ({ first, later, ...draw }) =>
    Effect.forEach(
      ["before", "after", "starting", "started", "run"] as const,
      (cut) =>
        Effect.gen(function* () {
          const reached = yield* Deferred.make<void>();
          const over = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
          // The host stops here. The next one opens on what is saved.
          let hold = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(over));
          const step = { name: "" };
          yield* on(
            draw,
            {
              atDefault: (phase) => (phase === cut ? Effect.suspend(() => hold) : Effect.void),
              afterFact: (name, type) =>
                name === step.name && type === cut ? Effect.suspend(() => hold) : Effect.void,
              beforeDispatch: () => (cut === "starting" ? Effect.suspend(() => hold) : Effect.void),
            },
            (f) =>
              Effect.gen(function* () {
                yield* f.activate("one", [answer(first)]);
                const job = yield* f.register(f.borrowed);
                step.name = job.step(0);
                yield* job.submit(cut === "starting" ? { _tag: "go", data: { n: 1 } } : wake);
                if (cut === "run") yield* f.settled(job.to);
                else yield* Deferred.await(reached);
                hold = Effect.void;
                yield* f.activate("two", [answer(later)]);
                yield* cut === "run" ? f.restart : f.up;
                yield* job.submit({ _tag: "go", data: { n: 2 } });
                yield* f.saved(job.to, 2);
                const [seconds, activation] =
                  cut === "before" ? ([later, "two"] as const) : ([first, "one"] as const);
                yield* started(f, job, seconds, [row(f, job, seconds, activation)]);
                // A new job makes a read of its own.
                const next = yield* f.launch(f.borrowed, undefined, { name: "next" });
                expect(yield* f.settled(next.to)).toBe("started");
                expect(yield* f.ages(next.to.id)).toEqual([wire(later)]);
              }),
          );
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  depth,
);

/** A row as another read would have saved it. */
const changed = (body: Schema.Json, key: string, value: Schema.Json) => {
  const { request, ...rest } = body as { readonly request: Record<string, Schema.Json> };
  const [outer, inner] = key.split(".") as [string, string?];
  const field = request[outer];
  return {
    ...rest,
    request: {
      ...request,
      [outer]: inner === undefined ? value : { ...(field as object), [inner]: value },
    },
  } as Schema.Json;
};
const another = "00000000-0000-4000-8000-000000000000";
const changes = [
  { key: "from.name", value: "someone" },
  { key: "from.id", value: another },
  { key: "from.room", value: "elsewhere" },
  { key: "from.computer", value: "elsewhere" },
  { key: "send", value: another },
  { key: "arg", value: "other" },
  { key: "program", value: "/etc/other" },
  { key: "version", value: B },
  { key: "operation", value: "minAge" },
] as const;

// D5. Plants: compare only the value; leave out one field, and its row is red; skip the check of the saved answer's type; let a client append, and the last part is red.
it.effect.prop(
  "D5 property: a job never takes a default saved for another start or another question, though the value would be a good one",
  { ...draws, one: upTo(300, 1), two: upTo(900, 301) },
  ({ one, two, ...draw }) =>
    Effect.gen(function* () {
      /** What the runner finds under its own id. */
      let found: Schema.Json | undefined;
      let hold = Effect.void;
      const change = (tx: Transaction): Transaction => ({
        ...tx,
        get: (stream, id) => {
          const saved = tx.get(stream, id);
          if (stream !== "os/defaults" || found === undefined) return saved;
          const body = found;
          return Option.map(saved, (entry) => ({ ...entry, body }));
        },
      });
      yield* on(
        draw,
        {
          change,
          atDefault: (phase) => (phase === "after" ? Effect.suspend(() => hold) : Effect.void),
        },
        (f) =>
          Effect.gen(function* () {
            const ask = Effect.fnUntraced(function* (name: string) {
              const reached = yield* Deferred.make<void>();
              hold = Effect.andThen(Deferred.succeed(reached, undefined), Effect.never);
              const job = yield* f.launch(f.borrowed, undefined, { name });
              yield* Deferred.await(reached);
              hold = Effect.void;
              return job;
            });
            yield* f.activate("one", [answer(one)]);
            const first = yield* ask("first");
            yield* f.activate("two", [answer(two)]);
            const second = yield* ask("second");
            const [mine, other] = yield* f.pins;
            expect([mine, other]).toEqual([row(f, first, one, "one"), row(f, second, two, "two")]);
            // Each finds the other's row, whichever comes first.
            found = draw.order ? other : mine;
            yield* f.up;
            const swapped = draw.order ? first : second;
            yield* refused(f, swapped);
            yield* f.down;
            for (const { key, value } of changes) {
              found = undefined;
              yield* f.up;
              const job = yield* ask("changed-" + key.replace(".", "-"));
              found = changed((yield* f.pins).at(-1)!, key, value);
              yield* f.up;
              yield* refused(f, job);
            }
            // Its own row, with an answer the argument does not take.
            for (const [i, wrong] of ["soon", null].entries()) {
              found = undefined;
              yield* f.up;
              const job = yield* ask("unfit-" + i);
              found = { ...((yield* f.pins).at(-1) as object), answer: wrong } as Schema.Json;
              yield* f.up;
              yield* refused(f, job);
            }
            expect(new Set(f.told)).toEqual(new Set([conflict]));
            // Who asked first and who answered stay on record. They do not make it another question.
            for (const [key, value] of [
              ["sender", { identity: "someone" }],
              ["to.id", another],
            ] as const) {
              found = undefined;
              yield* f.up;
              const job = yield* ask("kept-" + key.replace(".", "-"));
              found = changed((yield* f.pins).at(-1)!, key, value);
              yield* f.up;
              expect(yield* f.settled(job.to), key).toBe("started");
              expect(yield* f.ages(job.to.id), key).toEqual([wire(two)]);
            }
          }),
      );
    }),
  depth,
);

it.effect.prop(
  "D5 property: only a runner, a project's or a room's, may save a default",
  draws,
  (draw) =>
    on(draw, {}, (f) =>
      Effect.gen(function* () {
        const entry = { type: "default", body: null };
        const key = (name: string) => EntryId.make(name + draw.id);
        expect(
          (yield* Effect.flip(f.client.append("os/defaults", key("client"), entry)))._tag,
        ).toBe("AdmissionRefused");
        const project = yield* projectWriter(f.ledger, f.project, { build: draw.id });
        for (const [name, runner] of [
          ["room", f.runner],
          ["project", project],
        ] as const)
          yield* runner.append("os/defaults", key(name), entry);
        expect(yield* f.pins).toHaveLength(2);
      }),
    ),
  depth,
);

// D5, the refusals before a row. Plants: skip the check of the computer; skip the check of the answer's type.
it.effect.prop(
  "D5 property: a default of another computer and an accepted answer of another type each end the job plainly, with no row",
  { ...draws, seconds: upTo(300, 1) },
  ({ seconds, ...draw }) =>
    Effect.gen(function* () {
      yield* on(draw, { place: Process.Place.make("far") }, (f) =>
        Effect.gen(function* () {
          yield* f.activate("one", [answer(seconds)]);
          yield* refused(f, yield* f.launch(f.borrowed), elsewhere);
          expect(yield* f.pins).toEqual([]);
        }),
      );
      for (const wrong of ["soon", seconds, null])
        yield* on(draw, {}, (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [{ ...answer(seconds), answer: wrong }]);
            yield* refused(f, yield* f.launch(f.borrowed), unfit);
            expect(yield* f.pins).toEqual([]);
          }),
        );
    }),
  depth,
);

// D15, the line of a job. Plant: say of a program with no answer at all that its version does not fit.
it.effect.prop(
  "D15 property: a job whose program has no accepted answer at all says which program, and one whose version has none says so",
  { ...draws, seconds: upTo(300, 1) },
  ({ seconds, ...draw }) =>
    Effect.forEach(
      [
        [[], unheard],
        [[{ ...answer(seconds), program: "/etc/other" }], unheard],
        [[{ ...answer(seconds), operation: second }], unfit],
      ] as const,
      ([answers, why]) =>
        on(draw, {}, (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", answers);
            yield* refused(f, yield* f.launch(f.borrowed), why);
            expect(yield* f.pins).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  depth,
);

// D5, two arguments. Plants: read only the first; save each row as it is found.
it.effect.prop(
  "D5 property: a job that leaves two arguments out saves two rows, or none when either has no answer",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301) },
  ({ first, later, ...draw }) =>
    Effect.gen(function* () {
      const least = { ...answer(later), operation: second };
      yield* on(draw, { root: "two" }, (f) =>
        Effect.gen(function* () {
          yield* f.activate("one", draw.order ? [answer(first), least] : [least, answer(first)]);
          const job = yield* f.launch(f.borrowed);
          for (const slot of [0, 1]) expect(yield* f.settled(job.to, slot)).toBe("started");
          expect(yield* f.ages(job.to.id, 0)).toEqual([wire(first)]);
          expect(yield* f.ages(job.to.id, 1)).toEqual([wire(later)]);
          const age = row(f, job, first, "one");
          const send = child(EntryName.make("default-least"), EntryId.make(job.to.id));
          const other = row(f, job, later, "one");
          expect(yield* f.pins).toEqual([
            age,
            { ...other, request: { ...other.request, send, arg: "least", operation: second } },
          ]);
        }),
      );
      for (const [only, arg] of [
        [answer(first), "least"],
        [least, "age"],
      ] as const)
        yield* on(draw, { root: "two" }, (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [only]);
            yield* refused(f, yield* f.launch(f.borrowed), unfit.replace("--age", "--" + arg));
            expect(yield* f.pins).toEqual([]);
          }),
        );
    }),
  depth,
);

// D4, the launch checked again. Plant: go on when that check refuses.
it.effect.prop(
  "D4 property: when the script's sources are refused after the read, no step starts, and the saved value waits for a sender who may read them",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301) },
  ({ first, later, ...draw }) =>
    Effect.forEach(
      ["denied", "ended"] as const,
      (cause) =>
        Effect.gen(function* () {
          let reason: typeof cause | undefined;
          yield* on(
            draw,
            {
              refuses: () => reason,
              atDefault: (phase) =>
                Effect.sync(() => {
                  if (phase === "after") reason = cause;
                }),
            },
            (f) =>
              Effect.gen(function* () {
                yield* f.activate("one", [answer(first)]);
                const job = yield* f.launch(f.borrowed);
                yield* f.saved(job.to, 1);
                expect(yield* f.ages(job.to.id)).toEqual([]);
                const saved = [row(f, job, first, "one")];
                expect(yield* f.pins).toEqual(saved);
                if (cause === "ended") {
                  expect(yield* f.settled(job.to)).toBe("ended");
                  return;
                }
                reason = undefined;
                yield* f.activate("two", [answer(later)]);
                yield* job.submit({ _tag: "go", data: { n: 1 } });
                yield* started(f, job, first, saved);
              }),
          );
        }),
      { discard: true },
    ),
  depth,
);

// D6. Plants: look for the row before the check, and what a sender without access is told differs; check the timer's own sender, and access that came back is
// never seen.
it.effect.prop(
  "D6 property: a sender without access gets no value and no sign of a saved one, and gets the first value once access is back in time",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301), saved: bit, looks: upTo(1) },
  ({ first, later, saved, looks, ...draw }) =>
    Effect.gen(function* () {
      let lost = false;
      const seen: string[] = [];
      const change = (tx: Transaction): Transaction => ({
        ...tx,
        get: (stream, id) => {
          if (lost && stream === "os/defaults") seen.push(stream);
          return tx.get(stream, id);
        },
      });
      let reply: Effect.Effect<void, Unreachable> = saved ? away : Effect.void;
      yield* on(
        draw,
        {
          change,
          atDefault: (phase) => (phase === "after" ? Effect.suspend(() => reply) : Effect.void),
        },
        (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [answer(first)]);
            const job = yield* waiting(f);
            let at = 0;
            if (saved) at = yield* look(f, job, at);
            reply = Effect.void;
            yield* f.lose;
            lost = true;
            const before = yield* f.pins;
            expect(before).toHaveLength(saved ? 1 : 0);
            yield* f.activate("two", [answer(later)]);
            at = yield* look(f, job, at, 1 + (saved ? 0 : looks));
            expect(yield* f.ages(job.to.id)).toEqual([]);
            expect(yield* f.pins).toEqual(before);
            expect(seen).toEqual([]);
            lost = false;
            yield* f.regain;
            yield* TestClock.adjust(recheck);
            const [seconds, activation] = saved ? [first, "one"] : [later, "two"];
            yield* started(f, job, Number(seconds), [
              row(f, job, Number(seconds), String(activation)),
            ]);
          }),
      );
    }),
  depth,
);

// D6, a race. The check before the read said yes, and the access ends before the read's own transaction. Plants: do not check inside the read; look for the row or for
// answers before the check, and `saved` or `none` is red.
it.effect.prop(
  "D6 property: access that ends between the job's look at its service and the read still gives no value, whether one is saved, only accepted or neither, and says the same",
  { ...draws },
  (draw) =>
    Effect.forEach(
      ["none", "accepted", "saved"] as const,
      (history) =>
        Effect.gen(function* () {
          const saved = history === "saved";
          const reached = yield* Deferred.make<void>();
          let hold = saved
            ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
            : Effect.void;
          let cut: Effect.Effect<void> | undefined;
          let place = "";
          yield* on(
            draw,
            {
              atDefault: (phase) => (phase === "after" ? Effect.suspend(() => hold) : Effect.void),
              // The last check before the read is the one of `@config`'s own room.
              afterVerify: (room) => (room === place ? (cut ?? Effect.void) : Effect.void),
            },
            (f) =>
              Effect.gen(function* () {
                place = f.room;
                if (history !== "none") yield* f.activate("one", [answer(30)]);
                const job = yield* f.register(f.borrowed);
                if (saved) {
                  yield* job.submit(wake);
                  yield* Deferred.await(reached);
                  hold = Effect.void;
                }
                const before = yield* f.pins;
                cut = f.lose;
                yield* saved ? f.up : job.submit(wake);
                yield* f.saved(job.to, 1);
                expect(yield* f.ages(job.to.id)).toEqual([]);
                expect(yield* f.pins).toEqual(before);
                expect(f.told).toEqual([denied]);
              }),
          );
        }),
      { discard: true },
    ),
  depth,
);

// D6, another sender. Plants: compare the sender, and the second one is refused for good; check the saved sender in place of the current one, and the job never
// starts.
it.effect.prop(
  "D6 property: when the first sender's read is saved and they lose access, the next sender who may use the room starts the job once with that value, and the row still names the first",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301) },
  ({ first, later, ...draw }) =>
    Effect.gen(function* () {
      const reached = yield* Deferred.make<void>();
      let hold: Effect.Effect<void> = Effect.andThen(
        Deferred.succeed(reached, undefined),
        Effect.never,
      );
      yield* on(
        draw,
        { atDefault: (phase) => (phase === "after" ? Effect.suspend(() => hold) : Effect.void) },
        (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [answer(first)]);
            const job = yield* f.launch(f.borrowed);
            yield* Deferred.await(reached);
            hold = Effect.void;
            yield* f.lose;
            yield* f.activate("two", [answer(later)]);
            yield* f.up;
            yield* f.saved(job.to, 1);
            // Someone else without access gets nothing.
            yield* job.submit({ _tag: "go", data: { n: 1 } }, "guest");
            yield* f.saved(job.to, 2);
            expect(yield* f.ages(job.to.id)).toEqual([]);
            yield* job.submit({ _tag: "go", data: { n: 2 } }, "owner");
            yield* started(f, job, first, [row(f, job, first, "one")]);
            yield* f.saved(job.to, 3);
            expect(yield* f.ages(job.to.id)).toEqual([wire(first)]);
          }),
      );
    }),
  depth,
);

// D7. Plant: choose by the answer's content, not by its row, and a restored value names the wrong activation.
it.effect.prop(
  "D7 property: the latest activation answers, with its own source and id, also when it restores what an earlier one said",
  {
    ...draws,
    order: bit,
    history: Arbitrary.array(
      Arbitrary.schema(
        Schema.Struct({
          seconds: Schema.Literals([30, 300]),
          source: Schema.Literals(sources),
        }),
      ),
      { minLength: 1, maxLength: 5 },
    ),
  },
  ({ history, ...draw }) =>
    on(draw, {}, (f) =>
      Effect.gen(function* () {
        const all = [...history, history[0]!];
        for (const [i, { seconds, source }] of all.entries())
          yield* f.activate("a" + i, [answer(seconds, source)]);
        const { seconds, source } = all.at(-1)!;
        const job = yield* f.launch(f.borrowed);
        yield* started(f, job, seconds, [row(f, job, seconds, "a" + (all.length - 1), { source })]);
      }),
    ),
  depth,
);

// D9. Plants: keep waiting for the role once its default is read, and a stopped or replaced `@config` blocks the job; read again on each input.
it.effect.prop(
  "D9 property: once its default is read, a job goes on without `@config`: stopped, replaced or with another default, before and after a restart",
  {
    ...draws,
    events: Arbitrary.array(
      Arbitrary.schema(Schema.Literals(["stop", "replace", "activate", "input", "reopen", "lose"])),
      { minLength: 2, maxLength: 6 },
    ),
  },
  ({ events, ...draw }) => {
    let asked = 0;
    const change = (tx: Transaction): Transaction => ({
      ...tx,
      get: (stream, id) => {
        if (stream === "os/defaults") asked++;
        return tx.get(stream, id);
      },
    });
    return on(draw, { change }, (f) =>
      Effect.gen(function* () {
        yield* f.activate("one", [answer(30)]);
        const job = yield* f.launch(f.borrowed);
        yield* started(f, job, 30, [row(f, job, 30, "one")]);
        asked = 0;
        let live = true;
        let sent = 0;
        const tell = Effect.gen(function* () {
          yield* job.submit({ _tag: "go", data: { n: ++sent } });
          yield* f.saved(job.to, 1 + sent);
        });
        // Each order ends with the service gone and one more input.
        for (const [i, event] of [...events, "stop", "input", "reopen", "input"].entries()) {
          if (event === "stop" || event === "replace") {
            if (live) yield* f.stop(f.service.name);
            live = event === "replace";
            if (live) yield* f.config(B);
          } else if (event === "activate") yield* f.activate("n" + i, [answer(300 + i)]);
          else if (event === "reopen") yield* f.restart;
          else if (event === "lose") yield* f.lose;
          else yield* tell;
        }
        expect(yield* f.settled(job.to)).toBe("started");
        const reached = yield* Effect.raceFirst(
          Effect.gen(function* () {
            while (f.heard.length < sent)
              yield* Effect.promise(() => new Promise<void>((done) => setImmediate(done)));
            return "heard";
          }),
          Effect.as(
            Effect.promise(() => new Promise<void>((done) => setTimeout(done, 10_000))),
            "stuck",
          ),
        );
        expect(reached).toBe("heard");
        expect(f.heard).toEqual(Array.from({ length: sent }, (_, n) => n + 1));
        expect(asked).toBe(0);
        yield* started(f, job, 30, [row(f, job, 30, "one")]);
      }),
    );
  },
  depth,
);

// The join with 4324. Plants: look at the roles that only defaults use, and each look finds news in a stopped `@config`; or save the state after a
// second wake-up without what the job took.
it.effect.prop(
  "D9 a waiting job that took its default is told nothing of `@config`: once it stopped, no look adds a row",
  draws,
  (draw) =>
    on(draw, {}, (f) =>
      Effect.gen(function* () {
        yield* f.activate("one", [answer(30)]);
        const job = yield* f.launch(f.borrowed);
        yield* started(f, job, 30, [row(f, job, 30, "one")]);
        yield* f.stop(f.service.name);
        const rows = Effect.gen(function* () {
          const all: Record<string, number> = {};
          for (const name of yield* Stream.runCollect(f.ledger.streams("")))
            all[name] = (yield* read(f.ledger, name)).length;
          return all;
        });
        // The host signs in real time, so each round leaves it some.
        const rounds = Effect.repeat(
          Effect.andThen(
            TestClock.adjust("10 seconds"),
            Effect.promise(() => new Promise<void>((done) => setTimeout(done, 20))),
          ),
          { times: 9 },
        );
        yield* rounds;
        const before = yield* rows;
        yield* rounds;
        expect(yield* rows).toEqual(before);
        yield* job.submit(wake);
        yield* f.saved(job.to, 2);
        yield* job.submit({ _tag: "go", data: { n: 1 } });
        yield* f.saved(job.to, 3);
        // Every state the job saved still has what it took.
        const journal = yield* read(f.ledger, "journal/" + job.to.name + "#" + job.to.id);
        const kept = journal.flatMap(({ body }) => {
          const { record } = body as {
            record?: { msg?: { value?: { writes?: { script?: { defaults?: unknown } } } } };
          };
          const state = record?.msg?.value?.writes?.script;
          return state ? [state.defaults] : [];
        });
        expect(kept.length).toBeGreaterThanOrEqual(3);
        for (const defaults of kept)
          expect(defaults).toMatchObject([{ arg: "age", answer: answer(30).answer }]);
        yield* started(f, job, 30, [row(f, job, 30, "one")]);
      }),
    ),
  depth,
);

/** The scripts a caller started, as its steps. */
const nested = Effect.fnUntraced(function* (f: Bed, job: Job, slot = 0) {
  const name = Script.childName(job.to.id, slot);
  const { id } = yield* f.child(name);
  return { to: { name, id: id!, room: job.to.room, computer: job.to.computer } };
});

// D11. Plants: make the send id from the parent's id; share one row between siblings; read in the child although the parent passed a value.
it.effect.prop(
  "D11 property: a called script asks under its own id, one that was given a value asks nothing, and a caller's own default is read once and passed on",
  { ...draws, seconds: upTo(300, 1) },
  ({ seconds, ...draw }) =>
    Effect.forEach(
      ["given", "passes"] as const,
      (root) =>
        on(draw, { root }, (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [answer(seconds)]);
            const job = yield* f.launch(f.borrowed);
            expect(yield* f.settled(job.to)).toBe("started");
            const inner = yield* nested(f, job);
            expect(yield* f.settled(inner.to)).toBe("started");
            const own = root === "given";
            expect(yield* f.ages(inner.to.id)).toEqual([wire(own ? 45 : seconds)]);
            expect(yield* f.pins).toEqual(own ? [] : [row(f, job, seconds, "one")]);
          }),
        ),
      { discard: true },
    ),
  depth,
);

it.effect.prop(
  "D11 property: two called scripts that both leave the argument out ask apart, may get different values, and each keeps its own after a restart",
  { ...draws, first: upTo(300, 1), later: upTo(900, 301) },
  ({ first, later, ...draw }) =>
    Effect.gen(function* () {
      const one = yield* Deferred.make<void>();
      const two = yield* Deferred.make<void>();
      let asks = 0;
      yield* on(
        draw,
        {
          root: "pair",
          // The second read starts once the first is saved and the settings have changed.
          atDefault: (phase) =>
            Effect.suspend(() => {
              if (phase === "after") return Effect.asVoid(Deferred.succeed(one, undefined));
              return ++asks === 1 ? Effect.void : Deferred.await(two);
            }),
        },
        (f) =>
          Effect.gen(function* () {
            yield* f.activate("one", [answer(first, "declared default")]);
            const job = yield* f.launch(f.borrowed);
            yield* Deferred.await(one);
            yield* f.activate("two", [answer(later)]);
            yield* Deferred.succeed(two, undefined);
            for (const slot of [0, 1]) expect(yield* f.settled(job.to, slot)).toBe("started");
            const inner = [yield* nested(f, job, 0), yield* nested(f, job, 1)];
            for (const { to } of inner) expect(yield* f.settled(to)).toBe("started");
            const rows = yield* f.pins;
            const [a, b] = JSON.stringify(rows[0]).includes(inner[0]!.to.id)
              ? inner
              : inner.toReversed();
            expect(rows).toEqual([
              row(f, a!, first, "one", { source: "declared default" }),
              row(f, b!, later, "two"),
            ]);
            yield* f.restart;
            for (const { to } of inner) expect(yield* f.settled(to)).toBe("started");
            expect(yield* f.ages(a!.to.id)).toEqual([wire(first)]);
            expect(yield* f.ages(b!.to.id)).toEqual([wire(later)]);
            expect(yield* f.pins).toHaveLength(2);
          }),
      );
    }),
  depth,
);

// D12. Plant: make the send id from the turn, and the job starts with 5min.
it.effect(
  "D12 scenario: 30sec is saved, its reply is lost, access goes, 5min is accepted, access comes back, and the recheck starts the job once with 30sec",
  () => {
    let reply: Effect.Effect<void, Unreachable> = away;
    return on(
      { id: 12, word: 12, order: true },
      { atDefault: (phase) => (phase === "after" ? Effect.suspend(() => reply) : Effect.void) },
      (f) =>
        Effect.gen(function* () {
          yield* f.activate("thirty", [answer(30)]);
          const job = yield* waiting(f);
          yield* look(f, job, 0);
          const saved = [row(f, job, 30, "thirty")];
          expect(yield* f.pins).toEqual(saved);
          expect(yield* f.ages(job.to.id)).toEqual([]);
          reply = Effect.void;
          yield* f.lose;
          yield* look(f, job, 1);
          expect(yield* f.ages(job.to.id)).toEqual([]);
          yield* f.activate("five", [answer(300)]);
          yield* f.regain;
          yield* TestClock.adjust(recheck);
          yield* started(f, job, 30, saved);
        }),
    );
  },
);

// D13. Plants: fill in five minutes; look back to the record that had answers; look for answers before access.
it.effect.prop(
  "D13 property: with no accepted settings a start that leaves the argument out ends before any step, says so to a sender with access alone, and one that gives it still runs",
  { ...draws, seconds: upTo(300, 1) },
  ({ seconds, ...draw }) =>
    Effect.forEach(
      ["none", "old", "newest without"] as const,
      (history) =>
        on(draw, {}, (f) =>
          Effect.gen(function* () {
            if (history === "newest without") yield* f.activate("with", [answer(seconds)]);
            if (history !== "none") yield* f.activate("without");
            const given = yield* f.launch(f.borrowed, undefined, {
              name: "given",
              saved: { age: wire(seconds) },
            });
            yield* started(f, given, seconds, []);
            yield* f.lose;
            const hidden = yield* f.launch(f.borrowed, undefined, { name: "hidden" });
            yield* f.saved(hidden.to, 1);
            expect(yield* f.ages(hidden.to.id)).toEqual([]);
            expect(f.told).toEqual([denied]);
            yield* f.regain;
            const omitted = yield* f.launch(f.borrowed);
            expect(yield* f.settled(omitted.to)).toBe("ended");
            expect(yield* endedAs(f, omitted.to, "DefaultRefused")).toBe(true);
            expect(yield* f.ages(omitted.to.id)).toEqual([]);
            expect(f.told).toEqual([denied, empty]);
            expect(yield* f.pins).toEqual([]);
          }),
        ),
      { discard: true },
    ),
  depth,
);

// D14. Plants: find the answer by program and operation only; keep one answer for each operation; ask for the running service's version; skip the check for
// equal keys.
it.effect.prop(
  "D14 property: a job asks for the version its script was checked with, from the latest activation alone, whatever version runs now",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const x = [answer(10, "start flag")];
      const a = answer(20, "project environment");
      const b = answer(40, "declared default", B);
      const reserve = Effect.fnUntraced(function* (f: Bed) {
        yield* f.activate("x", x);
        const job = yield* f.register(f.borrowed);
        yield* f.stop(f.service.name);
        yield* f.config(B);
        return job;
      });
      let reply: Effect.Effect<void> = Effect.never;
      const reached = yield* Deferred.make<void>();
      yield* on(
        draw,
        {
          atDefault: (phase) =>
            phase === "after"
              ? Effect.suspend(() => Effect.andThen(Deferred.succeed(reached, undefined), reply))
              : Effect.void,
        },
        (f) =>
          Effect.gen(function* () {
            const job = yield* reserve(f);
            yield* f.activate("y", draw.order ? [a, b] : [b, a]);
            yield* job.submit(wake);
            yield* Deferred.await(reached);
            reply = Effect.void;
            yield* f.activate("z", [answer(50), answer(60, "project file", B)]);
            yield* f.up;
            // The answer came from the replacement that runs now. The version asked for stays the script's.
            const saved = row(f, job, 20, "y", { source: "project environment" });
            expect(yield* f.settled(job.to)).toBe("started");
            expect(yield* f.ages(job.to.id)).toEqual([wire(20)]);
            const to = expect.objectContaining({ name: f.service.name, room: f.service.room });
            expect(yield* f.pins).toEqual([{ ...saved, request: { ...saved.request, to } }]);
          }),
      );
      yield* on(draw, {}, (f) =>
        Effect.gen(function* () {
          const job = yield* reserve(f);
          yield* f.activate("y", [b]);
          yield* job.submit(wake);
          yield* refused(f, job, unfit);
          expect(yield* f.pins).toEqual([]);
        }),
      );
      yield* on(draw, {}, (f) =>
        Effect.gen(function* () {
          const job = yield* reserve(f);
          const twice = draw.order ? [a, a] : [a, b, answer(70)];
          const failed = yield* Effect.flip(f.activate("y", twice));
          expect(failed.reason).toBe("invalid");
          const active = (yield* read(f.ledger, "os/startup")).filter(
            (entry) => entry.type === "activated",
          );
          expect(active).toHaveLength(1);
          yield* job.submit(wake);
          expect(yield* f.settled(job.to)).toBe("started");
          expect(yield* f.ages(job.to.id)).toEqual([wire(10)]);
        }),
      );
    }),
  depth,
);

// D14. Plants: wait for the version the script was checked with; ask for the version that runs now.
it.effect.prop(
  "D14 property: when `@config` changes version between messages, a job still asks once, for the version its script was checked with, and never waits for it",
  draws,
  (draw) =>
    on(draw, {}, (f) =>
      Effect.gen(function* () {
        yield* f.activate("x", [answer(10)]);
        const started = yield* f.launch(f.borrowed);
        expect(yield* f.settled(started.to)).toBe("started");
        const job = yield* f.register(f.borrowed, undefined, { name: "later" });
        const late = yield* f.register(f.borrowed, undefined, { name: "late" });
        yield* f.change(A, B);
        const both = [answer(20, "start flag"), answer(40, "project file", B)];
        yield* f.activate("y", draw.order ? both : both.toReversed());
        yield* job.submit(wake);
        expect(yield* f.settled(job.to)).toBe("started");
        expect(yield* f.ages(job.to.id)).toEqual([wire(20)]);
        yield* started.submit({ _tag: "go", data: { n: 3 } });
        yield* until(Effect.sync(() => f.heard.length === 1));
        expect(f.heard).toEqual([3]);
        expect(yield* f.ages(started.to.id)).toEqual([wire(10)]);
        // The project accepts the new version alone. Its answer is not the script's.
        yield* f.activate("z", [answer(60, "project file", B)]);
        yield* late.submit(wake);
        yield* refused(f, late, unfit);
        expect(yield* f.pins).toMatchObject([
          { request: { from: { id: started.to.id }, version: A }, activation: "x" },
          { request: { from: { id: job.to.id }, version: A }, activation: "y" },
        ]);
        expect(yield* read(f.ledger, "os/binding-deadlines")).toEqual([]);
      }),
    ),
  depth,
);

it.effect.prop(
  "D7 property: the same activation asked for again must bring the same answers, or it is a conflict and changes nothing",
  { ...draws, seconds: upTo(300, 1) },
  ({ seconds, ...draw }) =>
    on(draw, {}, (f) =>
      Effect.gen(function* () {
        const first = yield* f.activate("x", [answer(seconds)]);
        expect(yield* f.activate("x", [answer(seconds)])).toEqual(first);
        for (const other of [
          undefined,
          [],
          [answer(seconds + 1)],
          [answer(seconds, "start flag")],
          [answer(seconds, "project file", B)],
        ])
          expect((yield* Effect.flip(f.activate("x", other))).reason).toBe("conflict");
        const rows = yield* read(f.ledger, "os/startup");
        expect(rows.filter((entry) => entry.type === "activated")).toHaveLength(1);
        const spec = f.plan.spec(f.job, "public", { age: "wrong" }, f.borrowed);
        expect(Result.isFailure(spec)).toBe(true);
      }),
    ),
  depth,
);
