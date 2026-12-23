// DE1 to DE22: whose fault a death is. The program's own fault ends it, on record. The host's own trouble saves no end, and the step runs again at
// the next open. They run on `@kalfa/ledger/memory`.
import { expect, it } from "@effect/vitest";
import {
  AdmissionRefused,
  IdReused,
  RemoteLedger,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import {
  Arbitrary,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program, State, Tool } from "./index.ts";
import type { Guard } from "./internal/guard.ts";
import { behind, isHostTrouble } from "./internal/hostWork.ts";
import type { Registry } from "./internal/registry.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "./ledger.ts";
import {
  between,
  nameOf,
  pick,
  policyOf,
  SEED,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { serviceOver } from "./Process.ts";
import { draw, on, place, ready, recover, rows } from "./ProcessLedger.recover.test-support.ts";

const depth = check(5);
type Ledger = RemoteLedger["Service"];

/** The kinds of the saved facts of a name, in order. */
const kinds = (ledger: Ledger, name: typeof Process.Name.Type) =>
  Effect.map(rows(ledger, name), (facts) => facts.map((fact) => fact.type));
const has = (ledger: Ledger, name: typeof Process.Name.Type, type: string) =>
  untilEffect(kinds(ledger, name), (found) => found.includes(type), type);
/** Opens the host, waits for nothing, and closes it again. */
const reopen = (ledger: Ledger, program: Program.Any) =>
  on(ledger, Effect.andThen(recover(program), settle(500)));

// DE1. Plant: take the early return for every death, and no end is saved.
it.effect.prop(
  "DE1 property: a program whose own code dies on an input ends on record with the error's class, and one with a restart policy ends only once its restarts run out",
  { ...draw, restarts: pick([0, 1, 2] as const), stuck: pick([false, true]) },
  ({ drawn, restarts, stuck }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let ran = 0;
      let hold = stuck;
      const body = Program.make("dies").pipe(
        Program.inputs(Schema.Int, () =>
          Effect.suspend(() => {
            if (hold) return Effect.never;
            ran += 1;
            return Effect.die(new TypeError("boom"));
          }),
        ),
      );
      const program =
        restarts === 0 ? body : body.pipe(Program.supervise({ restart: policyOf(restarts) }));
      const { pid } = yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          const first = ready(yield* p.startChild({ name, program }, { id: "start" }));
          yield* p.send(name, 1, { id: "go" });
          if (stuck) yield* settle();
          else yield* has(ledger, name, "exited");
          return first;
        }),
      );
      // A step taken and never confirmed is what an earlier build left of one that died.
      if (stuck) {
        expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
        hold = false;
        yield* reopen(ledger, program);
      }
      expect(ran, "each restart runs it again").toBe(restarts + 1);
      const facts = yield* rows(ledger, name);
      const ends = facts.filter((fact) => fact.type === "exited");
      expect(ends).toHaveLength(restarts + 1);
      for (const end of ends)
        expect(end.body).toMatchObject({ reason: { _tag: "defect", class: "TypeError" } });
      if (!stuck) expect(ends[0]!.body).toMatchObject({ pid });
      if (restarts === 0) expect(facts.at(-1)!.type).toBe("released");
      const before = facts.length;
      yield* reopen(ledger, program);
      expect(ran, "it is not tried again").toBe(restarts + 1);
      expect(yield* kinds(ledger, name)).toHaveLength(before);
    }).pipe(Effect.scoped),
  depth,
);

// DE2. Plant: leave out the init's death, or do not pass it on for a program with a restart policy, and no answer is saved.
it.effect.prop(
  "DE2 property: a program whose init dies saves that it did not start, and its name is free again",
  { ...draw, restarts: pick([0, 1, 2] as const) },
  ({ drawn, restarts }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const born = Program.make("born").pipe(
        Program.init(() => Effect.die(new TypeError("boom"))),
        Program.inputs(Schema.Int, () => Effect.void),
      );
      const program =
        restarts === 0 ? born : born.pipe(Program.supervise({ restart: policyOf(restarts) }));
      const answer = yield* on(
        ledger,
        Effect.flatMap(recover(program), (p) => p.startChild({ name, program }, { id: "start" })),
      );
      expect(answer).toEqual({
        _tag: "not_started",
        reason: { _tag: "defect", class: "TypeError" },
      });
      expect(yield* kinds(ledger, name)).toEqual(["starting", "answered", "released"]);
    }).pipe(Effect.scoped),
  depth,
);

/** A step that uses a tool, which has the trouble a law draws until it is `over`. */
const troubled = (trouble: () => Effect.Effect<void>, after: Effect.Effect<void>) => {
  const state = { over: false, took: 0 };
  const reach = Tool.make("reach", {
    parameters: Schema.Void,
    execute: () => Effect.suspend(() => (state.over ? Effect.void : trouble())),
  });
  const program = Program.make("reaches").pipe(
    Program.inputs(Schema.Int, () =>
      reach(undefined).pipe(
        Effect.ensuring(Effect.suspend(() => (state.over ? Effect.void : after))),
        Effect.andThen(Effect.sync(() => void (state.took += 1))),
      ),
    ),
  );
  return { state, program };
};

// DE3. Plant: remove the mark at the tool, and the first open saves an end.
it.effect.prop(
  "DE3 property: trouble of the host inside a step saves no end, also when the program's code dies beside it, and the step goes on at the next open",
  {
    ...draw,
    kind: pick(["any", "size", "storage", "unreachable"] as const),
    beside: pick([false, true]),
  },
  ({ drawn, kind, beside }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const cause = Redacted.make("down");
      const trouble = {
        any: () => new Error("an error of a kind nobody listed"),
        size: () => new TooBig({ bytes: 2, limit: 1 }),
        storage: () => new StorageFailed({ cause }),
        unreachable: () => new Unreachable({ cause }),
      };
      const { state, program } = troubled(
        () => Effect.die(trouble[kind]()),
        beside ? Effect.die(new TypeError("boom")) : Effect.void,
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* p.startChild({ name, program }, { id: "start" });
          yield* p.send(name, 1, { id: "go" });
          yield* settle(500);
        }),
      );
      expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      state.over = true;
      yield* reopen(ledger, program);
      expect(state.took).toBe(1);
      expect(yield* kinds(ledger, name)).not.toContain("exited");
    }).pipe(Effect.scoped),
  depth,
);

// DE4. Plant: keep the tool's answer inside the mark's border only, and look for no storage failure: an end is saved.
it.effect.prop(
  "DE4 property: a storage failure on the save of a tool's answer saves no end",
  draw,
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const { state, program } = troubled(() => Effect.void, Effect.void);
      const broken = RemoteLedger.of({
        ...ledger,
        append: (stream, id, entry, options) =>
          stream.startsWith("journal/") && JSON.stringify(entry.body).includes('"answered"')
            ? Effect.fail(new StorageFailed({ cause: Redacted.make("down") }))
            : ledger.append(stream, id, entry, options),
      });
      yield* on(
        broken,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* p.startChild({ name, program }, { id: "start" });
          yield* p.send(name, 1, { id: "go" });
          yield* settle(500);
        }),
      );
      expect(state.took, "its answer was not kept").toBe(0);
      expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      yield* reopen(ledger, program);
      expect(state.took).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

// DE5. Plant: take `hostWork` off `traced`, and each of them is red.
it.effect("DE5 every call of the process service is behind the host's border", () =>
  Effect.gen(function* () {
    const dies = () => Effect.die(new Error("trouble"));
    const registry = new Proxy({}, { get: () => dies }) as unknown as Registry;
    const service = serviceOver(registry);
    const caller = { name: "caller", pid: "pid" };
    const given = { ...caller, caller };
    const calls = Object.entries(service);
    expect(calls.length).toBeGreaterThan(0);
    for (const [call, run] of calls) {
      const exit = yield* Effect.exit(
        Reflect.apply(run, service, [given, given, given]) as Effect.Effect<unknown>,
      );
      expect(Exit.isFailure(exit) && isHostTrouble(plain, exit.cause), call).toBe(true);
    }
  }),
);

// DE6. Plant: mark a cause with no defect too, and a refusal reads as trouble.
it.effect("DE6 the border changes no answer, no typed error and no interrupt", () =>
  Effect.gen(function* () {
    expect(yield* ProcessLedger.hostWork(Effect.succeed(1))).toBe(1);
    for (const cause of [Cause.fail("refused"), Cause.interrupt(1)]) {
      const exit = yield* Effect.exit(ProcessLedger.hostWork(Effect.failCause(cause)));
      expect(exit).toEqual(Exit.failCause(cause));
      if (Exit.isFailure(exit)) expect(isHostTrouble(plain, exit.cause)).toBe(false);
    }
  }),
);

// DE7. Plant: leave the size out of what counts as the program's fault, and no end is saved.
for (const shape of ["many small messages", "one large message", "its init"] as const)
  it.effect.prop(
    "DE7 property: a program whose state no longer fits in one entry ends on record and keeps nothing of that step, by " +
      shape,
    { ...draw, size: between(400, 1_500) },
    ({ drawn, size }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger({ limits: { bytes: 30_000 } });
        const name = nameOf(drawn);
        const kept = State.make("kept", { schema: Schema.String, defaultValue: () => "" });
        const body = Program.make("keeps").pipe(
          Program.inputs(Schema.String, (text) => kept.update((all) => all + text)),
        );
        const program =
          shape === "its init"
            ? body.pipe(Program.init(() => kept.set("x".repeat(30_000 + size))))
            : body;
        const messages =
          shape === "one large message"
            ? ["small", "x".repeat(15_000 + size)]
            : Array.from({ length: Math.ceil(20_000 / size) }, () => "x".repeat(size));
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(program);
            const answer = yield* p.startChild({ name, program }, { id: "start" });
            if (shape === "its init") {
              expect(answer).toMatchObject({ _tag: "not_started", reason: { _tag: "defect" } });
              return;
            }
            for (const [n, text] of messages.entries())
              yield* Effect.exit(p.send(name, text, { id: "m" + n }));
            yield* has(ledger, name, "released");
          }),
        );
        const facts = yield* rows(ledger, name);
        expect(facts.map((fact) => fact.type)).toEqual(
          shape === "its init"
            ? ["starting", "answered", "released"]
            : ["starting", "started", "exited", "released"],
        );
        expect(JSON.stringify(facts.at(-2)!.body)).toContain('"defect"');
      }).pipe(Effect.scoped),
    depth,
  );

// DE8. Plant: take the mark off the read of a message, or off the read of the state.
for (const part of ["message", "state"] as const)
  it.effect.prop(
    "DE8 property: a saved step whose " +
      part +
      " a new version cannot read saves no end, and the version that can read it goes on",
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        let hold = true;
        const took: unknown[] = [];
        const versionOf = (message: Schema.Codec<any, any>, state: Schema.Codec<any, any>) => {
          const kept = State.make("kept", { schema: state, defaultValue: (): unknown => 0 });
          return Program.make("versions").pipe(
            Program.inputs(message, function* (value) {
              const before = yield* kept;
              if (value === "second" && hold) return yield* Effect.never;
              took.push(value);
              yield* kept.set(typeof before === "number" ? before + 1 : before);
            }),
          );
        };
        const old = versionOf(Schema.String, Schema.Int);
        const newer =
          part === "message"
            ? versionOf(Schema.Int, Schema.Int)
            : versionOf(Schema.String, Schema.Struct({ count: Schema.Int }));
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(old);
            yield* p.startChild({ name, program: old }, { id: "start" });
            yield* p.send(name, "first", { id: "first" });
            yield* p.send(name, "second", { id: "second" });
            yield* settle();
          }),
        );
        hold = false;
        yield* Effect.exit(reopen(ledger, newer));
        expect(yield* kinds(ledger, name)).not.toContain("exited");
        yield* reopen(ledger, old);
        expect(took).toEqual(["first", "second"]);
      }).pipe(Effect.scoped),
    depth,
  );

// DE9. Plant: take the mark off a deferred request and off the hand-off around it. One of the two alone holds the rule.
it.effect.prop(
  "DE9 property: a request the host cannot hand off saves no end, and is handed off at the next open",
  { ...draw, size: pick([false, true]) },
  ({ drawn, size }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let over = false;
      let handed = 0;
      const ask = Tool.deferred("ask", {
        parameters: Schema.Int,
        success: Schema.Int,
        execute: () =>
          Effect.suspend(() => {
            if (!over)
              return Effect.die(size ? new TooBig({ bytes: 2, limit: 1 }) : new Error("trouble"));
            handed += 1;
            return Effect.void;
          }),
      });
      const program = Program.make("asks").pipe(
        Program.inputs(Schema.Union([Schema.Int, ask.answer]), (value) =>
          typeof value === "number" ? Effect.asVoid(ask(value)) : Effect.void,
        ),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* p.startChild({ name, program }, { id: "start" });
          yield* p.send(name, 1, { id: "go" });
          yield* settle(500);
        }),
      );
      expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      over = true;
      yield* reopen(ledger, program);
      expect(handed).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

// DE10. Plants: run the body outside `refusable` and do not count a refusal as the host's, and the first two end the program (one of the two
// alone holds the rule); take the mark off the check before a later try, and the other two do.
for (const [at, trouble] of [
  ["a later try", "is refused"],
  ["the first use", "is refused"],
  ["a later try", "cannot be checked"],
  ["a later try by `Program.ask`", "cannot be checked"],
] as const)
  it.effect.prop(
    `DE10 property: a program whose sender ${trouble} at ${at} of a tool saves no end, also when it turns that into a death`,
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const broken = Effect.die(new TypeError("no connection"));
        let tries = 0;
        const ask = Tool.make("ask", { parameters: Schema.Void, execute: () => Effect.void });
        const program = Program.make("asks").pipe(
          Program.inputs(Schema.Int, () =>
            at === "a later try by `Program.ask`"
              ? Program.ask(() =>
                  Effect.sync(() => {
                    tries += 1;
                    return { _tag: "unavailable" as const };
                  }),
                )
              : at === "a later try"
                ? Program.retryWhile(
                    () => Effect.succeed("pending" as string),
                    (answer): answer is "pending" => answer === "pending",
                  )
                : Effect.orDie(ask(undefined)),
          ),
        );
        const guard = {
          timer: () => Effect.succeed({}),
          parked: Effect.void,
          input: () => Effect.succeed(true),
          retry: () => (trouble === "is refused" ? Effect.succeed(false) : broken),
          handoff: () => Effect.succeed(at !== "the first use"),
        };
        const forJob = (owner: Guard["owner"]) => ({
          ...guard,
          begin: () => Effect.succeed(true),
          unsaved: () => Effect.succeed("failed" as const),
          owner,
        });
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* ProcessLedger.recover({
              place,
              programs: [program],
              guard: { forJob, claim: () => Effect.void } as never,
            });
            yield* p.startChild({ name, program }, { id: "start" });
            yield* p.send(name, 1, { id: "go" });
            yield* settle(500);
            yield* TestClock.adjust("10 seconds");
            yield* settle(500);
          }),
        );
        if (at === "a later try by `Program.ask`") expect(tries).toBe(1);
        expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      }).pipe(Effect.scoped),
    depth,
  );

/** The same open for a program of an installed version, whose restarts are saved. */
const installed = (program: Program.Any) =>
  ProcessLedger.recover({ place, programs: [program], versions: new Map([[program, "v"]]) });

// DE11. Plants: save the end whoever is at fault; save the end of a held root only when it is at fault itself; forget the program's fault when
// the host's trouble comes last; or start it again in the same open once its restarts ran out.
for (const inInit of [false, true])
  // A root of an installed version saves each restart, and is held once they ran out. Any other counts them for one open.
  for (const root of [false, true]) {
    // Once it was ready, an approval can start a held root again from its saved end. Before that, nothing can.
    const held = root && !inInit;
    it.effect.prop(
      `DE11 property: ${root ? "an installed root" : "a program"} with a restart policy that dies in ${inInit ? "its `init`" : "a step"} until its restarts run out ${held ? "ends, whoever is at fault" : "ends only if one of its deaths was its own fault; when each was the host's trouble it is saved no end and goes on at a later open"}`,
      { ...draw, more: Arbitrary.array(pick(["own", "host"] as const), { maxLength: 3 }) },
      ({ drawn, more }) =>
        Effect.gen(function* () {
          // The host's trouble alone, its own fault alone, and what is drawn after each.
          for (const deaths of [
            ["host"],
            ["own"],
            ["host", ...more],
            ["own", ...more],
          ] as ReadonlyArray<ReadonlyArray<"own" | "host">>) {
            const why = deaths.join(" ");
            const ledger = yield* memoryLedger();
            const name = nameOf(drawn);
            let died = 0;
            let took = 0;
            let opens = 0;
            const reach = Effect.suspend(() => {
              // The first open meets every drawn death, and a second one meets trouble again.
              const next = opens === 1 ? deaths[died] : opens === 2 ? "host" : undefined;
              if (next === undefined) return Effect.void;
              died += 1;
              const death = Effect.die(new TypeError("boom"));
              return next === "own" ? death : ProcessLedger.hostWork(death);
            });
            const program = Program.make("mixed").pipe(
              Program.init(() => (inInit ? reach : Effect.void)),
              Program.inputs(Schema.Int, () =>
                Effect.andThen(
                  inInit ? Effect.void : reach,
                  Effect.sync(() => void (took += 1)),
                ),
              ),
              Program.supervise({
                restart: root
                  ? ProcessLedger.restartAfter(deaths.slice(1).map(() => 0))
                  : policyOf(deaths.length - 1),
              }),
            );
            opens = 1;
            yield* on(
              ledger,
              Effect.gen(function* () {
                const p = yield* root ? installed(program) : recover(program);
                yield* Effect.exit(
                  p.startChild(
                    root ? { name, program, role: "root", version: "v" } : { name, program },
                    { id: "start" },
                  ),
                );
                yield* Effect.exit(p.send(name, 1, { id: "go" }));
                yield* settle(1_000);
              }),
            );
            expect(died, "every restart ran: " + why).toBe(deaths.length);
            const ended = Effect.map(kinds(ledger, name), (found) =>
              ["ended", "answered", "released"].some((type) => found.includes(type)),
            );
            const ends = held || deaths.includes("own");
            expect(yield* ended, why).toBe(ends);
            opens = 2;
            yield* Effect.exit(
              on(ledger, Effect.andThen(root ? installed(program) : recover(program), settle(500))),
            );
            expect(yield* ended, why).toBe(ends);
            const again = died - deaths.length;
            expect(
              again,
              "trouble that stays meets no more lives than the policy gives one open: " + why,
            ).toBeLessThanOrEqual(ends ? 0 : deaths.length);
            expect(again > 0, "it is tried again, unless it ended: " + why).toBe(!ends);
            opens = 3;
            yield* on(
              ledger,
              Effect.gen(function* () {
                const p = yield* root ? installed(program) : recover(program);
                if (inInit) {
                  // The open does not wait for its `init`, so it may start after the open.
                  if (!ends) yield* untilEffect(p.whereis(name), Option.isSome, "it starts");
                  yield* Effect.exit(p.send(name, 1, { id: "go" }));
                }
                yield* settle(1_000);
              }),
            );
            expect(took, why).toBe(ends ? 0 : 1);
            expect(yield* ended, why).toBe(ends);
          }
        }).pipe(Effect.scoped),
      check(3),
    );
  }

const Kept = State.make("kept", { schema: Schema.String, defaultValue: () => "" });

/** The same on a host that owns policy, as every project host does. Its open does not wait for a job that cannot go on. */
const guarded = (program: Program.Any) =>
  ProcessLedger.recover({
    place,
    programs: [program],
    versions: new Map([[program, "v"]]),
    guard: {
      forJob: (owner: Guard["owner"]) => ({
        timer: () => Effect.succeed({}),
        parked: Effect.void,
        input: () => Effect.succeed(true),
        retry: () => Effect.succeed(true),
        handoff: () => Effect.succeed(true),
        begin: () => Effect.succeed(true),
        unsaved: () => Effect.succeed("failed" as const),
        owner,
      }),
      claim: () => Effect.void,
    } as never,
  });

// DE22. Plants: keep only a room's flow, and an open ends a service that ran before; or keep every installed root, and one that never ran is
// never refused.
for (const ran of [true, false])
  it.effect.prop(
    `DE22 property: an installed root that ${ran ? "ran before keeps its id and its work when the step that was cut has a state too large to save at an open, and goes on once it fits" : "was stopped in its first start, and whose init throws at the next open, is refused on record"}`,
    { ...draw, restarts: pick([0, 1, 2]) },
    ({ drawn, restarts }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger({ limits: { bytes: 30_000 } });
        const name = nameOf(drawn);
        let now: "cut" | "own" | "fine" = "cut";
        let took = 0;
        const program = Program.make("grows").pipe(
          Program.init(() =>
            Effect.suspend(() => {
              if (ran || now === "fine") return Effect.void;
              return now === "cut" ? Effect.never : Effect.die(new TypeError("boom"));
            }),
          ),
          Program.inputs(Schema.Int, function* () {
            if (now === "cut") return yield* Effect.never;
            yield* Kept.update(() => (now === "own" ? "x".repeat(40_000) : "x"));
            took += 1;
          }),
          Program.supervise({
            restart: ProcessLedger.restartAfter(Array.from({ length: restarts }, () => 0)),
          }),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* guarded(program);
            yield* Effect.forkChild(
              p.startChild({ name, program, role: "root", version: "v" }, { id: "start" }),
            );
            yield* settle(500);
            if (ran) yield* p.send(name, 1, { id: "go" });
            yield* settle(500);
          }),
        );
        const before = yield* kinds(ledger, name);
        expect(before).toEqual(ran ? ["starting", "started"] : ["starting"]);
        now = "own";
        const reopened = Effect.exit(on(ledger, Effect.andThen(guarded(program), settle(1_000))));
        for (const open of ["second", "third"]) {
          expect(Exit.isSuccess(yield* reopened), "the open goes on: " + open).toBe(true);
          const found = yield* kinds(ledger, name);
          expect(found.includes("answered") || found.includes("released"), open).toBe(!ran);
        }
        now = "fine";
        took = 0;
        expect(Exit.isSuccess(yield* reopened)).toBe(true);
        expect(took, "the step that was cut").toBe(ran ? 1 : 0);
      }).pipe(Effect.scoped),
    check(3),
  );

/** A host that knows no error of a save. */
const plain = { tooLarge: () => false, failed: () => false };

/** One open of a host whose step sends itself nothing: it starts `program`, sends one message, and closes. */
const opened = (ledger: Ledger, program: Program.Any, name: typeof Process.Name.Type) =>
  on(
    ledger,
    Effect.gen(function* () {
      const p = yield* recover(program);
      yield* Effect.exit(p.startChild({ name, program }, { id: "start" }));
      yield* Effect.exit(p.send(name, 1, { id: "go" }));
      yield* settle(500);
    }),
  );

// DE12. Plant: take the mark off the uses of a tool, quick or deferred.
for (const change of ["tool", "answer", "deferred"] as const)
  it.effect.prop(
    "DE12 property: a saved step the host refuses to run again, by a changed " +
      change +
      ", saves no end, and the version that made it goes on",
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        let hold = true;
        let took = 0;
        const versionOf = (tool: string, success: Schema.Codec<any, any>) => {
          const quick = Tool.make(tool, {
            parameters: Schema.Void,
            success,
            execute: () => Effect.succeed("kept"),
          });
          const later = Tool.deferred(tool, {
            parameters: Schema.Void,
            success,
            execute: () => Effect.void,
          });
          const rest = Effect.suspend(() =>
            hold ? Effect.never : Effect.sync(() => void (took += 1)),
          );
          return change === "deferred"
            ? Program.make("changes").pipe(
                Program.inputs(Schema.Union([Schema.Int, later.answer]), (message) =>
                  typeof message === "number"
                    ? Effect.andThen(later(undefined), rest)
                    : Effect.void,
                ),
              )
            : Program.make("changes").pipe(
                Program.inputs(Schema.Int, () => Effect.andThen(quick(undefined), rest)),
              );
        };
        const old = versionOf("a", Schema.String);
        const newer =
          change === "answer" ? versionOf("a", Schema.Int) : versionOf("b", Schema.String);
        yield* opened(ledger, old, name);
        hold = false;
        yield* Effect.exit(reopen(ledger, newer));
        expect(yield* kinds(ledger, name)).not.toContain("released");
        yield* reopen(ledger, old);
        expect(took).toBe(1);
      }).pipe(Effect.scoped),
    depth,
  );

// DE13. Plant: take the mark off the save of a tool's answer.
it.effect.prop(
  "DE13 property: a tool's answer the Ledger does not keep saves no end, whatever the reason, unless it is too large to keep",
  { ...draw, why: pick(["refused", "reused", "plain", "size"] as const) },
  ({ drawn, why }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      const { program } = troubled(() => Effect.void, Effect.void);
      const answers = {
        refused: Effect.fail(new AdmissionRefused({ admission: "law", reason: "no" })),
        reused: Effect.fail(new IdReused({})),
        plain: Effect.die(new Error("the connection broke")),
        size: Effect.fail(new TooBig({ bytes: 2, limit: 1 })),
      };
      const broken = RemoteLedger.of({
        ...ledger,
        append: (stream, id, entry, options) =>
          stream.startsWith("journal/") && JSON.stringify(entry.body).includes('"answered"')
            ? answers[why]
            : ledger.append(stream, id, entry, options),
      });
      yield* opened(broken, program, name);
      expect(yield* kinds(ledger, name)).toEqual(
        why === "size" ? ["starting", "started", "exited", "released"] : ["starting", "started"],
      );
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12, seed: SEED } },
);

type Call = {
  readonly contract: unknown;
  readonly call: (input: number) => Effect.Effect<void>;
};
class Desk extends Program.Service<
  Desk,
  Call & { readonly held: Call; readonly label: string; readonly own: () => string }
>()("law/Desk") {}

// DE14. Plants: give the program its providers as they are; or wrap no provider that another one holds.
it.effect.prop(
  "DE14 property: a provider the program calls by itself, with no tool, is behind the border on every host, also when the program catches its death and dies of it again",
  { ...draw, again: pick([false, true]), inInit: pick([false, true]), nested: pick([false, true]) },
  ({ drawn, again, inInit, nested }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let over = false;
      let took = 0;
      const ask = Effect.gen(function* () {
        const desk = yield* Desk;
        const call = (nested ? desk.held : desk).call(1);
        yield* again ? Effect.catchDefect(call, (defect) => Effect.die(defect)) : call;
        took += 1;
      });
      const program = Program.make("asks").pipe(
        Program.init(() => (inInit ? ask : Effect.void)),
        Program.inputs(Schema.Int, () => (inInit ? Effect.void : ask)),
      );
      const one: Call = {
        contract: {},
        call: () => (over ? Effect.void : Effect.die(new Error("trouble"))),
      };
      const desk = Desk.of({ ...one, held: one, label: "", own: () => "" });
      yield* opened(ledger, program, name).pipe(Effect.provideService(Desk, desk));
      for (const type of ["exited", "answered", "released"])
        expect(yield* kinds(ledger, name)).not.toContain(type);
      over = true;
      yield* reopen(ledger, program).pipe(Effect.provideService(Desk, desk));
      expect(took).toBe(1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 8, seed: SEED } },
);

// DE19. Plants: keep only the contract and the call; or give each step a new wrapper.
it.effect("DE19 a provider keeps its other fields behind the border, frozen or a class too", () =>
  Effect.gen(function* () {
    const contract = {};
    const inner = { contract: {}, call: () => Effect.void };
    class Kept {
      readonly contract = contract;
      readonly held = inner;
      readonly label = "desk";
      readonly call = () => Effect.void;
      own() {
        return this.label;
      }
    }
    for (const desk of [Object.freeze(new Kept()), new Kept()]) {
      const given = behind(Context.make(Desk, desk));
      const found = Context.get(given, Desk);
      expect(found).not.toBe(desk);
      expect([found.contract, found.held.contract, found.label, found.own()]).toEqual([
        contract,
        inner.contract,
        "desk",
        "desk",
      ]);
      expect(found.contract).toBe(contract);
      expect(found.held.contract).toBe(inner.contract);
      expect(Context.get(behind(Context.make(Desk, desk)), Desk)).toBe(found);
      expect(Context.get(behind(given), Desk)).toBe(found);
      yield* found.call(1);
    }
  }),
);

// DE15. Plant: do not ask the policy before the first ready life of a reopened start.
it.effect.prop(
  "DE15 property: a program whose init was cut by a stop asks its restart policy as a fresh one does when that init then dies",
  { ...draw, deaths: pick([1, 2, 3] as const) },
  ({ drawn, deaths }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let hold = true;
      let died = 0;
      const program = Program.make("cut").pipe(
        Program.init(() =>
          Effect.suspend(() => {
            if (hold) return Effect.never;
            if (died === deaths) return Effect.void;
            died += 1;
            return Effect.die(new TypeError("boom"));
          }),
        ),
        Program.inputs(Schema.Int, () => Effect.void),
        Program.supervise({ restart: policyOf(2) }),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* Effect.forkChild(p.startChild({ name, program }, { id: "start" }));
          yield* settle(500);
        }),
      );
      expect(yield* kinds(ledger, name)).toEqual(["starting"]);
      hold = false;
      yield* Effect.exit(reopen(ledger, program));
      const found = yield* kinds(ledger, name);
      if (deaths <= 2) {
        expect(found).toContain("started");
        expect(found).not.toContain("released");
      } else expect(found.slice(-2)).toEqual(["answered", "released"]);
    }).pipe(Effect.scoped),
  depth,
);

// DE16. Plant: keep the last death after the policy was asked, and the first host ends what the second one runs.
it.effect.prop(
  "DE16 property: a host that fails while a restart waits saves no end, so a host that took the program over keeps it",
  draw,
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let ran = 0;
      const program = Program.make("waits").pipe(
        Program.inputs(Schema.Int, () =>
          Effect.suspend(() => {
            ran += 1;
            return ran === 1 ? Effect.die(new TypeError("boom")) : Effect.void;
          }),
        ),
        Program.supervise({ restart: ProcessLedger.restartAfter([1_000]) }),
      );
      let late = false;
      const slow = RemoteLedger.of({
        ...ledger,
        read: (stream, after, options) =>
          late
            ? Stream.fromEffect(Effect.sleep("5 seconds")).pipe(
                Stream.drain,
                Stream.concat(ledger.read(stream, after, options)),
              )
            : ledger.read(stream, after, options),
      });
      const first = yield* Scope.make();
      const services = Layer.merge(JournalLedger.layer(), SupervisorLedger.layer);
      yield* Effect.gen(function* () {
        const p = yield* installed(program);
        yield* p.startChild({ name, program, role: "root", version: "v" }, { id: "start" });
        yield* p.send(name, 1, { id: "go" });
        yield* has(ledger, name, "exited");
      }).pipe(
        Effect.provide(services),
        Effect.provideService(RemoteLedger, slow),
        Scope.provide(first),
      );
      late = true;
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* installed(program);
          for (let i = 0; i < 20; i += 1) {
            yield* TestClock.adjust("1 second");
            yield* settle(50);
          }
          const found = yield* kinds(ledger, name);
          expect(found).not.toContain("released");
          expect(found).not.toContain("ended");
          yield* p.send(name, 2, { id: "next" });
          yield* until(() => ran >= 3, "it goes on");
        }),
      );
      yield* Scope.close(first, Exit.void);
    }).pipe(Effect.scoped),
  depth,
);

// DE17. Plants: do not look for a storage failure inside a death; count a step that only stopped itself; or count a parameter that cannot be
// saved as the host's.
for (const [how, ends] of [
  ["turns a storage failure it was told of into a death", false],
  ["only stops itself", false],
  ["gives a tool a parameter that cannot be saved", true],
] as const)
  it.effect.prop(
    `DE17 property: a program that ${how} is saved ${ends ? "its" : "no"} end`,
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const tool = Tool.make("narrow", { parameters: Schema.Int, execute: () => Effect.void });
        const step = {
          "turns a storage failure it was told of into a death": Effect.orDie(
            Effect.fail(new StorageFailed({ cause: Redacted.make("down") })),
          ),
          "only stops itself": Effect.interrupt,
          "gives a tool a parameter that cannot be saved": Effect.suspend(() => tool(0.5)),
        }[how];
        const program = Program.make("steps").pipe(Program.inputs(Schema.Int, () => step));
        yield* opened(ledger, program, name);
        expect(yield* kinds(ledger, name)).toEqual(
          ends ? ["starting", "started", "exited", "released"] : ["starting", "started"],
        );
      }).pipe(Effect.scoped),
    depth,
  );

const lookup = {
  role: "desk",
  path: ["lookup"],
  operation: "look",
  version: "1",
  input: Schema.Int,
  answer: Schema.Void,
  events: {},
} as const;
class Lookup extends Program.Service<Lookup, Program.Provider<typeof lookup>>()("law/Lookup") {}
const looks = Program.make("looks", {
  args: {},
  inputs: { look: Schema.Int.annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [{ service: Lookup, contract: lookup }],
});

// DE18. Plant: check the providers inside the program's own code, and the open without one ends it.
it.effect.prop(
  "DE18 property: a program whose declared provider is missing at an open is saved no end, and goes on at an open where it is there",
  draw,
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const name = nameOf(drawn);
      let hold = true;
      let took = 0;
      const implementation = Program.implement(looks, {
        inputs: {
          look: (n) =>
            Effect.gen(function* () {
              if (hold) return yield* Effect.never;
              yield* (yield* Lookup).call(n);
              took += 1;
            }),
        },
      });
      const program = Result.getOrThrow(Program.bind({ declaration: looks, implementation }));
      const there = Lookup.of({ contract: lookup, call: () => Effect.void });
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* p.startChild({ name, program }, { id: "start" });
          yield* p.send(name, { _tag: "look", data: 1 }, { id: "go" });
          yield* settle(500);
        }),
      ).pipe(Effect.provideService(Lookup, there));
      hold = false;
      yield* Effect.exit(reopen(ledger, program));
      expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      yield* reopen(ledger, program).pipe(Effect.provideService(Lookup, there));
      expect(took).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

// DE20. Plant: do not ask the journal who owns it before an end is saved.
for (const how of ["input", "size", "init"] as const)
  it.effect.prop(
    "DE20 property: a program that another host opened since is not ended by the first host's copy, by " +
      how,
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger({ limits: { bytes: 30_000 } });
        const name = nameOf(drawn);
        const kept = State.make("kept", { schema: Schema.String, defaultValue: () => "" });
        const go = yield* Deferred.make<void>();
        let ran = 0;
        const first = Effect.suspend(() => {
          ran += 1;
          if (ran > 1) return Effect.void;
          return Effect.andThen(
            Deferred.await(go),
            how === "size" ? kept.set("x".repeat(40_000)) : Effect.die(new TypeError("boom")),
          );
        });
        const program = Program.make("two").pipe(
          Program.init(() => (how === "init" ? first : Effect.void)),
          Program.inputs(Schema.Int, () => (how === "init" ? Effect.void : first)),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* recover(program);
            yield* Effect.forkScoped(Effect.exit(p.startChild({ name, program }, { id: "start" })));
            yield* settle(500);
            if (how !== "init") yield* p.send(name, 1, { id: "go" });
            yield* settle(500);
            yield* on(
              ledger,
              Effect.gen(function* () {
                const second = yield* recover(program);
                yield* settle(500);
                expect(ran).toBe(2);
                yield* Deferred.succeed(go, undefined);
                yield* settle(500);
                for (const type of ["exited", "answered", "released"])
                  expect(yield* kinds(ledger, name)).not.toContain(type);
                yield* second.send(name, 2, { id: "next" });
              }),
            );
          }),
        );
      }).pipe(Effect.scoped),
    depth,
  );

// DE21. Plants: save the end of every flow; or of none.
for (const name of ["rooms/a", "flow"])
  it.effect.prop(
    `DE21 property: ${name === "flow" ? "a flow the host does not hold is saved no end" : "a flow the host holds saves its end"} when each of its deaths was the host's trouble`,
    { ...draw, restarts: between(0, 2) },
    ({ restarts }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const flow = Process.Name.make(name);
        let died = 0;
        const program = Program.make("flow").pipe(
          Program.inputs(Schema.Int, () =>
            Effect.suspend(() => {
              died += 1;
              return ProcessLedger.hostWork(Effect.die(new TypeError("boom")));
            }),
          ),
          Program.supervise({ restart: policyOf(restarts) }),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* ProcessLedger.recover({
              place,
              programs: [program],
              holdOnExhaustion: ProcessLedger.isShared,
            });
            yield* p.startChild({ name: flow, program, role: "flow" }, { id: "start" });
            yield* Effect.exit(p.send(flow, 1, { id: "go" }));
            yield* settle(1_000);
          }),
        );
        expect(died).toBe(restarts + 1);
        const found = yield* kinds(ledger, flow);
        expect(found.includes("ended")).toBe(name !== "flow");
        expect(found).not.toContain("released");
      }).pipe(Effect.scoped),
    depth,
  );
