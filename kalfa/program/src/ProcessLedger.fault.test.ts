// DE1 to DE11: whose fault a death is. The program's own fault ends it, on record. The host's own trouble saves no end, and the step runs again at
// the next open. They run on `@kalfa/ledger/memory`.
import { expect, it } from "@effect/vitest";
import { RemoteLedger, StorageFailed, TooBig, Unreachable } from "@kalfa/ledger";
import { Arbitrary, Cause, Effect, Exit, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program, State, Tool } from "./index.ts";
import type { Guard } from "./internal/guard.ts";
import { isHostTrouble } from "./internal/hostWork.ts";
import type { Registry } from "./internal/registry.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { between, nameOf, pick, policyOf, settle, untilEffect } from "./Process.test-support.ts";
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
      expect(Exit.isFailure(exit) && isHostTrouble(exit.cause), call).toBe(true);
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
      if (Exit.isFailure(exit)) expect(isHostTrouble(exit.cause)).toBe(false);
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

// DE9. Plant: take the mark off a deferred request.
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

// DE10. Plant: do not count a refused hand-off as the host's, and each of them ends the program.
for (const at of ["a later try", "the first use"] as const)
  it.effect.prop(
    "DE10 property: a program whose sender is refused at " +
      at +
      " of a tool saves no end, also when it turns the refusal into a death",
    draw,
    ({ drawn }) =>
      Effect.gen(function* () {
        const ledger = yield* memoryLedger();
        const name = nameOf(drawn);
        const refused = at === "a later try" ? { retry: false } : { handoff: false };
        const ask = Tool.make("ask", { parameters: Schema.Void, execute: () => Effect.void });
        const program = Program.make("asks").pipe(
          Program.inputs(Schema.Int, () =>
            at === "a later try"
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
          retry: () => Effect.succeed(refused.retry ?? true),
          handoff: () => Effect.succeed(refused.handoff ?? true),
        };
        const forJob = (owner: Guard["owner"]) => ({ ...guard, owner });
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
        expect(yield* kinds(ledger, name)).toEqual(["starting", "started"]);
      }).pipe(Effect.scoped),
    depth,
  );

// DE11. Plants: save the end whoever is at fault; or forget the program's fault when the host's trouble comes last.
it.effect.prop(
  "DE11 property: a program with a restart policy ends once its restarts run out only if one of its deaths was its own fault; when each was the host's trouble it is saved no end and goes on at a later open",
  {
    ...draw,
    deaths: Arbitrary.array(pick(["own", "host"] as const), { minLength: 1, maxLength: 4 }),
    inInit: pick([false, true]),
  },
  ({ drawn, deaths, inInit }) =>
    Effect.gen(function* () {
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
        Program.supervise({ restart: policyOf(deaths.length - 1) }),
      );
      opens = 1;
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          yield* Effect.exit(p.startChild({ name, program }, { id: "start" }));
          yield* Effect.exit(p.send(name, 1, { id: "go" }));
          yield* settle(1_000);
        }),
      );
      expect(died, "every restart ran").toBe(deaths.length);
      const ended = Effect.map(kinds(ledger, name), (found) =>
        ["ended", "answered", "released"].some((type) => found.includes(type)),
      );
      const own = deaths.includes("own");
      expect(yield* ended).toBe(own);
      opens = 2;
      yield* Effect.exit(reopen(ledger, program));
      expect(yield* ended).toBe(own);
      opens = 3;
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* recover(program);
          if (inInit) yield* Effect.exit(p.send(name, 1, { id: "go" }));
          yield* settle(1_000);
        }),
      );
      expect(took).toBe(own ? 0 : 1);
      expect(yield* ended).toBe(own);
    }).pipe(Effect.scoped),
  check(12),
);
