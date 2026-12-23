import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import type { Step, Traced } from "@kalfa/fabsh";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Clock,
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { inputs, slots, world } from "./Bindings.test-support.ts";
import {
  BindingSettings,
  BindingWait,
  type Borrowed,
  childName,
  resolve,
  sliceFor,
} from "./Bindings.ts";
import { Script } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { answered, cross, each, every, scene, times, until } from "./ProviderCalls.test-support.ts";
import { read } from "./Send.test-support.ts";
import { still } from "./Still.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { ProgramVersion } from "./version.ts";

const between = (n: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: n }));
const pick = (n: number) => Arbitrary.schema(between(n));
const owner = Process.Id.make(crypto.randomUUID());
const ids = new Map<string, string>();
const to = Schema.decodeUnknownSync(ProcessLedger.Addressed.fields.to);
const entry = (role: string, name: string): Borrowed => ({
  _tag: "process",
  role,
  to: to({
    name,
    id: ids.get(name) ?? ids.set(name, crypto.randomUUID()).get(name),
    room: "public",
    computer: "computer",
  }),
});
/** Only a use's role and whether it is still open matter to a slice. */
const use = (role: string, open: boolean) =>
  ({
    role,
    path: [],
    requirement: { _tag: "actor", role, program: "p", version: "1" },
    choice: open ? { _tag: "outstanding" } : { _tag: "step", at: { start: 0, end: 0 }, step: "s0" },
  }) as unknown as Traced;
const roles = ["r0", "r1", "r2", "r3"];
const steps = ["s0", "s1", "s2"].map((alias, i) => ({
  alias,
  version: String(i).padStart(64, "0"),
}));

// O1. Plant: return the launch's whole `borrowed` from `sliceFor` (today's code passed the parent's list), and both halves are red.
it.prop(
  "O1 property: a nested launch gets exactly its outstanding roles, relabeled, and a sibling entry for a role bound to an earlier step",
  {
    // Per role: 0 left open with an entry, 1 open with none, 2 bound to a step, 3 renamed to the caller's role, 4 chosen inside the child.
    how: Arbitrary.schema(
      Schema.Array(between(4)).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
    ),
    step: pick(2),
  },
  ({ how, step }) => {
    const child = roles.map((role, i) => use(role, how[i] !== 4));
    const bindings: Step["bindings"] = roles.flatMap((role, i) =>
      how[i] === 2
        ? [{ role, actor: steps[step]!.alias }]
        : how[i] === 3
          ? [{ role, actor: "caller" + i }]
          : [],
    );
    const borrowed = [
      ...roles.flatMap((role, i) => (how[i] === 1 ? [] : [entry(role, "own-" + role)])),
      ...roles.map((_, i) => entry("caller" + i, "renamed-" + i)),
      entry("unrelated", "unrelated"),
    ];
    const expected = roles.flatMap((role, i): Borrowed[] => {
      switch (how[i]) {
        case 0:
          return [entry(role, "own-" + role)];
        case 2:
          return [
            {
              _tag: "sibling",
              role,
              name: childName(owner, step),
              version: ProgramVersion.make(steps[step]!.version),
            },
          ];
        case 3:
          return [{ ...entry(role, "renamed-" + i) }];
        default:
          return [];
      }
    });
    expect(sliceFor(child, bindings, { uses: [], steps }, owner, borrowed)).toEqual(expected);
  },
);

it.effect.prop(
  "O1 property: a running job's nested launch holds only the roles its script leaves open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const svc = yield* f.start("svc");
      const spare = yield* f.start("spare");
      const job = yield* f.launch([
        { _tag: "process", role: "changes", to: svc },
        { _tag: "process", role: "spare", to: spare },
      ]);
      for (const slot of [slots.i1, slots.i2]) {
        const name = job.step(slot);
        yield* f.child(name);
        const read = yield* f.ledger.transaction((tx) => ProcessLedger.registration(tx, name));
        const args = Result.getOrThrow(read).holder?.args as { borrowed: unknown };
        expect(args.borrowed).toEqual([{ ...svc, role: "changes" }]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// O2. Plant: in `resolve`, when the sibling has no live holder, fall back to the project name with the role's name, and this is red.
it.effect.prop(
  "O2 property: a sibling entry resolves only the owner's own step with the selected version; an ended sibling waits and never falls back to a project name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const svc = yield* f.start("svc");
      const named = yield* f.start("changes");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const a = yield* f.child(job.step(slots.a));
      const leaf = f.plan.shape.uses.find(
        (u) => u.path[0]?.slot === (draw.order ? slots.p1 : slots.p2),
      )!;
      const version = ProgramVersion.make(f.plan.shape.steps[slots.a]!.version);
      const sibling = (name: typeof Process.Name.Type, at: ProgramVersion = version): Borrowed => ({
        _tag: "sibling",
        role: "changes",
        name,
        version: at,
      });
      const ask = (borrowed: Borrowed, by = job.to.id) =>
        f.ledger.transaction((tx) => resolve(tx, borrowed, leaf, by, () => undefined));
      expect(yield* ask(sibling(job.step(slots.a)))).toEqual({
        _tag: "ready",
        to: { name: job.step(slots.a), id: a.id, room: "public", computer: f.computer },
      });
      const other = ProgramVersion.make("f".repeat(64));
      expect((yield* ask(sibling(job.step(slots.a), other)))._tag).toBe("waiting");
      expect(
        (yield* ask(sibling(job.step(slots.a)), Process.Id.make(crypto.randomUUID())))._tag,
      ).toBe("waiting");
      expect((yield* ask(sibling(named.name)))._tag).toBe("waiting");
      yield* f.registry().terminateChild(job.to.name, { ...f.installed, id: "stop-job" });
      yield* f.released(job.step(slots.a));
      expect(yield* ask(sibling(job.step(slots.a)))).toEqual({ _tag: "waiting", role: "changes" });
    }).pipe(Effect.scoped),
  depth,
);

// O16. Plants: answer `ready` for the saved id without checking its declaration, and the first two are red; drop the room or the
// computer from the replacement check, and that half is red.
it.effect.prop(
  "O16 property: a saved process is ready only when its version is known to serve the use, and a replacement is ready only in the same room and on the same computer",
  { ...draws, serves: Arbitrary.schema(Schema.Boolean) },
  ({ serves, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const need = f.plan.shape.uses.find((u) => u.choice._tag === "outstanding")!;
      const ask = (at: typeof first, declarations = f.declarations) =>
        f.ledger.transaction((tx) =>
          resolve(tx, { _tag: "process", role: "changes", to: at }, need, undefined, declarations),
        );
      const first = yield* f.start("svc", serves);
      const known = yield* ask(first);
      expect(known).toEqual(
        serves ? { _tag: "ready", to: first } : { _tag: "waiting", role: "changes" },
      );
      expect(yield* ask(first, () => undefined)).toEqual({ _tag: "waiting", role: "changes" });
      yield* f.stop(first.name);
      const second = yield* f.start("svc");
      expect(yield* ask(first)).toEqual({ _tag: "ready", to: second });
      const away = { ...first, computer: Process.Place.make("place:other" + draw.id) };
      expect(yield* ask(away)).toEqual({ _tag: "waiting", role: "changes" });
      yield* f.stop(second.name);
      yield* f.start("svc", true, "elsewhere");
      expect(yield* ask(first)).toEqual({ _tag: "waiting", role: "changes" });
    }).pipe(Effect.scoped),
  depth,
);

// O3. Plants: in the fixture's `capabilities`, pick the first use with the service key in the launch, ignoring the slot, and the first half is red;
// skip `host.verify`, and the second half is red.
it.effect.prop(
  "O3 property: two sibling leaves with different bindings reach different providers, and a caller whose read permission is revoked gets no call",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const order = draw.order ? (["p1", "p2"] as const) : (["p2", "p1"] as const);
      for (const [i, leaf] of order.entries())
        yield* job.submit({ _tag: inputs[leaf], data: { n: draw.word + i } });
      const calls = yield* f.called(2);
      for (const [i, leaf] of order.entries()) {
        const provider = yield* f.child(job.step(leaf === "p1" ? slots.a : slots.b));
        expect(calls[i]).toEqual({
          to: job.step(leaf === "p1" ? slots.a : slots.b),
          id: provider.id,
          n: draw.word + i,
        });
      }
      f.access.allowed = false;
      yield* job.submit({ _tag: inputs[order[0]], data: { n: -1 } });
      yield* Effect.raceFirst(f.denied, f.called(3));
      expect(f.calls).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

// O4. Plant: stop the job's `process` entries with its owned steps, and this is red.
it.effect.prop(
  "O4 property: ending a job stops its owned steps, step-bound providers included, in reverse order, and leaves the processes it borrowed running",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const owned = Object.values(slots).map(job.step);
      for (const name of owned) yield* f.child(name);
      yield* f.registry().terminateChild(job.to.name, { ...f.installed, id: "stop-job" });
      yield* f.released(job.to.name);
      const last = yield* Effect.forEach(owned, (name) =>
        Effect.map(
          f.released(name),
          (rows) => rows.findLast((r) => r.type === "released")!.position,
        ),
      );
      // Slot 0 is released last.
      expect(last).toEqual(last.toSorted((x, y) => (x > y ? -1 : x < y ? 1 : 0)));
      expect(Option.map(yield* f.registry().whereis(svc.name), (w) => w.id)).toEqual(
        Option.some(svc.id),
      );
    }).pipe(Effect.scoped),
  depth,
);

/** Wait until both nested runners started their own step, so neither reads a message the test does not send. */
const settled = (
  f: Effect.Success<ReturnType<typeof world>>,
  job: { readonly step: (slot: number) => typeof Process.Name.Type },
) =>
  Effect.forEach([slots.i1, slots.i2], (slot) =>
    Effect.gen(function* () {
      const inner = yield* f.child(job.step(slot));
      yield* f.child(Script.childName(inner.id!, 0));
      return { name: job.step(slot), id: inner.id! };
    }),
  );

// O5. Plants: on recovery and on every read, rebuild a saved `process` entry's `to` from the name's current holder, and the
// non-serving replacement gets a call; keep the saved id for new calls, and the job blocks where the serving replacement should get it.
it.effect.prop(
  "O5 property: a saved launch keeps its provider's id across a replacement and a restart; a new call goes only to a replacement that serves it",
  { ...draws, idle: Arbitrary.schema(Schema.Boolean) },
  ({ idle, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const leaf = draw.order ? ("i1" as const) : ("i2" as const);
      yield* settled(f, job);
      yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
      expect((yield* f.called(1))[0]).toMatchObject({ to: "svc", id: svc.id });
      yield* f.stop(svc.name);
      /** The next call's recipient, or `blocked` when the job waits for a serving provider first. */
      const next = (total: number) =>
        Effect.raceFirst(
          Effect.map(f.called(total), (calls) => calls[total - 1]),
          Effect.as(f.blocked(job.to), "blocked" as const),
        );
      if (idle) {
        // A replacement that serves nothing holds the name: the job waits, and the call reaches no one.
        const other = yield* f.start("svc", false);
        yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
        expect(yield* next(2), "recipient").toBe("blocked");
        expect(f.calls.map((c) => c.id)).not.toContain(other.id);
        yield* f.stop(other.name);
        const serving = yield* f.start("svc");
        yield* TestClock.adjust(Duration.minutes(4));
        expect((yield* f.called(2))[1], "recipient").toMatchObject({ to: "svc", id: serving.id });
      } else {
        const serving = yield* f.start("svc");
        yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
        expect(yield* next(2), "recipient").toMatchObject({ to: "svc", id: serving.id });
      }
      const current = f.calls[1]!.id;
      yield* f.restart;
      yield* job.submit({ _tag: inputs[leaf], data: { n: 3 } });
      expect(yield* next(3), "recipient").toMatchObject({ to: "svc", id: current });
      const read = yield* f.ledger.transaction((tx) =>
        ProcessLedger.registration(tx, job.step(slots[leaf])),
      );
      const args = Result.getOrThrow(read).holder?.args as { borrowed: unknown };
      expect(args.borrowed).toEqual([{ ...svc, role: "changes" }]);
    }).pipe(Effect.scoped),
  depth,
);

// Short, because a host also looks at every runner each ten seconds, and the clock moves to three times the deadline.
const wait = Duration.seconds(30);
const deadline = Duration.toMillis(wait);
/** Longer than the time to the last look, so a wait looks once, just before the deadline. */
const recheck = Duration.millis(deadline - 1);
/** Whether a runner's journal saved its end with `BindingExpired`. */
const ended = (
  f: Effect.Success<ReturnType<typeof world>>,
  to: { readonly name: string; readonly id: string },
) =>
  Effect.map(read(f.ledger, "journal/" + to.name + "#" + to.id), (rows) =>
    JSON.stringify(rows).includes('"class":"BindingExpired"'),
  );

const saved = (f: Effect.Success<ReturnType<typeof world>>) =>
  Effect.map(read(f.ledger, "os/binding-deadlines"), (rows) => rows.map((r) => r.body));

// O6. Plants: end only at `now > deadline` (instead of `>=`), and the at-deadline case is red; recompute the deadline at every block, and
// the second-block case is red.
it.effect.prop(
  "O6 property: a job waits for a serving replacement until its one deadline: seen at deadline - 1ms it resumes once, at the deadline or after it ends with BindingExpired, and a restart never moves the deadline",
  { ...draws, restart: Arbitrary.schema(Schema.Boolean) },
  ({ restart, ...draw }) =>
    // Every offset and kind of replacement in every run: each is its own case, and only one of them resumes.
    Effect.forEach(
      [0, 1, 2].flatMap((offset) => [true, false].map((serves) => ({ offset, serves }))),
      ({ offset, serves }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const f = yield* world(draw, { wait, recheck });
            const at = (yield* Clock.currentTimeMillis) + deadline;
            const svc = yield* f.start("svc");
            const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
            const leaf = draw.order ? ("i1" as const) : ("i2" as const);
            yield* settled(f, job);
            yield* f.stop(svc.name);
            yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
            expect(yield* f.blocked(job.to)).toBe(at);
            if (restart) yield* f.restart;
            // offset 0: seen at deadline - 1ms; 1: started at deadline - 1ms, first seen at the deadline; 2: started after the deadline.
            if (offset === 0) yield* f.start("svc", serves);
            yield* TestClock.adjust(deadline - 1);
            yield* f.handled(job.to, 1);
            if (offset === 1) yield* f.start("svc", serves);
            yield* TestClock.adjust(1);
            // The deadline's own timer is handled at the deadline, before the clock moves on.
            yield* f.handled(job.to, 2);
            if (offset === 2) yield* f.start("svc", serves);
            yield* TestClock.adjust(deadline * 3);
            if (offset === 0 && serves) {
              yield* f.called(1);
              yield* job.submit({ _tag: inputs[leaf], data: { n: 2 } });
              expect((yield* f.called(2)).map((c) => c.n)).toEqual([1, 2]);
              expect(yield* ended(f, job.to)).toBe(false);
            } else {
              yield* Effect.raceFirst(f.released(job.to.name), f.called(1));
              expect(f.calls).toEqual([]);
              expect(yield* ended(f, job.to)).toBe(true);
            }
            expect(yield* saved(f)).toEqual([{ deadline: at }]);
          }),
        ),
    ),
  // Each run already tries all six cases.
  { arbitrary: { runs: runsFor({ fast: 3, full: 3 }) }, timeout: 240_000 },
);

it.effect.prop(
  "O6 property: a second block in another nested runner, after the first recovered, still ends at the job's first deadline",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const [first, second] = draw.order ? (["i1", "i2"] as const) : (["i2", "i1"] as const);
      let pending = true;
      let cut: (name: string) => Effect.Effect<void> = () => Effect.void;
      const f = yield* world(draw, { wait, recheck, beforeDispatch: (name) => cut(name) });
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const runners = yield* settled(f, job);
      yield* f.stop(svc.name);
      yield* job.submit({ _tag: inputs[first], data: { n: 1 } });
      expect(yield* f.blocked(job.to)).toBe(deadline);
      yield* f.start("svc");
      yield* TestClock.adjust(deadline - 1);
      yield* f.called(1);
      // The job's own check passes; the provider goes away before the second nested runner reads its input.
      cut = (name) => {
        if (!pending || name !== job.step(slots[second])) return Effect.void;
        pending = false;
        return Effect.orDie(f.stop(svc.name));
      };
      yield* job.submit({ _tag: inputs[second], data: { n: 2 } });
      const blocked = runners[second === "i1" ? 0 : 1]!;
      expect(yield* f.blocked(blocked)).toBe(deadline);
      yield* f.start("svc");
      yield* TestClock.adjust(1);
      yield* TestClock.adjust(deadline * 3);
      yield* Effect.raceFirst(f.released(blocked.name), f.called(2));
      expect(f.calls).toHaveLength(1);
      expect(yield* ended(f, blocked)).toBe(true);
      // The job hears its step's end on its next message, as it hears any step's end.
      yield* job.submit({ _tag: "@wake" });
      yield* f.released(job.to.name);
      expect(yield* ended(f, job.to)).toBe(true);
      expect(yield* saved(f)).toEqual([{ deadline }]);
    }).pipe(Effect.scoped),
  depth,
);

/** The `scripts.binding-wait` setting as a repo file sets it, or no file when `text` is empty. */
const configured = (text: string) =>
  BindingSettings.layer.pipe(
    Layer.provide(SettingGroup.layer(BindingSettings.group, { repo: "/work", version: "0.0.0" })),
    Layer.provide(Layer.merge(Path.layer, ConfigProvider.layer(ConfigProvider.fromUnknown({})))),
    Layer.provide(
      Layer.succeed(
        FileSystem.FileSystem,
        FileSystem.makeNoop({ readFileString: () => Effect.succeed(text) }),
      ),
    ),
  );

// O8. Plant: provide `BindingWait`'s default from `BindingSettings.layer` instead of the setting's value, and a set value is red.
it.effect.prop(
  "O8 property: the scripts.binding-wait setting sets how far the saved deadline is from the first block, and with no value it is 15 minutes",
  { ...draws, minutes: pick(120) },
  ({ minutes, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const length = minutes === 0 ? 15 : minutes;
      const at = (yield* Clock.currentTimeMillis) + Duration.toMillis(Duration.minutes(length));
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      yield* settled(f, job);
      yield* f.stop(svc.name);
      yield* job.submit({ _tag: inputs[draw.order ? "i1" : "i2"], data: { n: 1 } });
      expect(yield* f.blocked(job.to)).toBe(at);
      expect(yield* saved(f)).toEqual([{ deadline: at }]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        configured(minutes === 0 ? "" : `[scripts]\nbinding-wait = "${minutes} minutes"\n`),
      ),
    ),
  depth,
);

// B15, moved from 3966 as O9. Plant: fail in the call while there is no provider, instead of waiting there, and the leaf sees it.
it.effect.prop(
  "B15 property: a leaf two scripts deep whose provider left after its runner checked waits inside its call and sees no failure, makes no call while only a process that does not serve it holds the name, and reaches the serving replacement once",
  { ...draws, idle: pick(2) },
  ({ idle, ...draw }) =>
    Effect.gen(function* () {
      let cut: (name: string) => Effect.Effect<void> = () => Effect.void;
      const f = yield* world(draw, {
        wait: Duration.minutes(5),
        recheck: Duration.millis(every),
        beforeDispatch: (name) => cut(name),
      });
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const leaf = draw.order ? ("i1" as const) : ("i2" as const);
      const runners = yield* settled(f, job);
      const target = Script.childName(runners[leaf === "i1" ? 0 : 1]!.id, 0);
      // Every check passes; the provider leaves just before the nested runner sends the leaf its input.
      cut = (name) => {
        if (name !== target) return Effect.void;
        cut = () => Effect.void;
        return Effect.orDie(f.stop(svc.name));
      };
      yield* job.submit({ _tag: inputs[leaf], data: { n: 1 } });
      yield* until(every * 2);
      for (let i = 0; i < idle; i++) {
        const other = yield* f.start("svc", false);
        yield* until(every * (i + 3));
        yield* f.stop(other.name);
      }
      expect(f.calls).toEqual([]);
      const serving = yield* f.start("svc");
      yield* until(every * 6);
      const failed = yield* Effect.raceFirst(f.failure, Effect.as(still, "no failure"));
      expect({ failed, calls: f.calls }).toEqual({
        failed: "no failure",
        calls: [{ to: "svc", id: serving.id, n: 1 }],
      });
    }).pipe(Effect.scoped),
  times,
);

// B16. Plants: do not ask what the holder of the name serves; or take a client whose contract is not the leaf's, and it gets the call.
it.effect.prop(
  "B16 property: a process that holds the provider's name and does not serve the leaf, or whose client is for another contract object, gets no call, and one that serves it does",
  draws,
  (draw) =>
    each(
      cross(
        ["not serving", "other contract"] as const,
        ["call", "quick", "deferred", "timer", "init"] as const,
      ),
      ([what, way]) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ what, way });
          let fits = true;
          const s = yield* scene(draw, way, { supplied: () => fits || "other contract" });
          s.before(() =>
            what === "not serving"
              ? Effect.andThen(s.leave, s.come(false))
              : Effect.sync(() => {
                  fits = false;
                }),
          );
          yield* s.ask();
          yield* until(every + 1000);
          expect(s.f.calls, why).toEqual([]);
          fits = true;
          if (what === "not serving") yield* Effect.andThen(s.leave, s.come());
          yield* until(every * 2);
          expect(yield* answered(s.f, 1), why).toBe("called");
          expect(yield* s.reasons, why).toEqual([]);
        }),
    ),
  times,
);

// Plant: give `AskWait` its own default in the layer instead of the setting's value, and a set value is red.
it.effect.prop(
  "O8 property: the scripts.ask-wait setting sets how long a provider is asked, and with no value it is one minute",
  { seconds: pick(600) },
  ({ seconds }) =>
    Effect.gen(function* () {
      expect(Duration.toSeconds(yield* Program.AskWait)).toBe(seconds === 0 ? 60 : seconds);
      expect(Duration.toMinutes(yield* BindingWait)).toBe(15);
    }).pipe(
      Effect.provide(
        configured(seconds === 0 ? "" : `[scripts]\nask-wait = "${seconds} seconds"\n`),
      ),
    ),
  depth,
);

// O34. Plants: read a launch's borrowed list only in the shape this build writes, or only with a role; or save an entry that had no
// role with one, and the job never opens.
it.effect.prop(
  "O34 property: a launch saved before a step could be an entry opens again, and its entry is the process its role chose, with the process's name as the role when it was saved with none",
  draws,
  (draw) =>
    Effect.forEach(
      [true, false],
      (named) =>
        Effect.gen(function* () {
          const f = yield* world(draw);
          const svc = yield* f.start(named && draw.order ? "svc" : "changes");
          const job = yield* f.launchSaved([named ? { ...svc, role: "changes" } : svc]);
          yield* settled(f, job);
          for (const [n, leaf] of (["i1", "i2"] as const).entries()) {
            yield* job.submit({ _tag: inputs[leaf], data: { n } });
            const calls = yield* Effect.raceFirst(f.called(n + 1), f.released(f.job));
            expect(calls, String(named)).toHaveLength(n + 1);
            expect(f.calls.at(-1)).toEqual({ to: svc.name, id: svc.id, n });
            yield* f.restart;
          }
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  depth,
);

// O37. Plant: take the saved process as ready when nothing says what its version serves, and the call goes out.
it.effect.prop(
  "O37 property: a saved process whose version the host does not know is not taken as ready: the job waits and calls once the host knows that it serves",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const recheck = Duration.minutes(1);
      const f = yield* world(draw, { recheck });
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      yield* settled(f, job);
      f.unknown.add(version(7));
      yield* job.submit({ _tag: inputs[draw.order ? "i1" : "i2"], data: { n: 1 } });
      expect(yield* Effect.raceFirst(Effect.as(f.blocked(job.to, 1), "waits"), f.called(1))).toBe(
        "waits",
      );
      expect(f.calls).toEqual([]);
      f.unknown.clear();
      yield* TestClock.adjust(recheck);
      expect(yield* f.called(1)).toEqual([{ to: "svc", id: svc.id, n: 1 }]);
    }).pipe(Effect.scoped),
  depth,
);
