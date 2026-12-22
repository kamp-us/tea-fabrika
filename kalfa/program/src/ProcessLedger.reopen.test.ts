/**
 * A step that was cut runs again when its host opens again, and that can take as long as the outside world likes. The open
 * does not wait for it, and to everyone else the job is what it was before: a job with a step at work.
 */
import { expect, it } from "@effect/vitest";
import { BadRow, RemoteLedger } from "@kalfa/ledger";
import { Deferred, Effect, Exit, Fiber, Layer, Option, Redacted, Schedule, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program, State } from "./index.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "./ledger.ts";
import { between, pick, settle, untilEffect } from "./Process.test-support.ts";
import { on, place, ready, rows } from "./ProcessLedger.recover.test-support.ts";

const kinds = {
  service: { name: Process.Name.make("service"), role: "root" },
  flow: { name: Process.Name.make("rooms/a"), role: "flow" },
  plain: { name: Process.Name.make("plain"), role: undefined },
} as const;
type Kind = keyof typeof kinds;

/** One job whose step on `q` waits for the outside world, and beside it a job that has nothing to do with it. */
const world = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  kind: Kind,
  policy: { readonly retries: number; readonly deaths: number; readonly guarded: boolean },
) {
  const { name, role } = kinds[kind];
  const outer = yield* Effect.scope;
  /** Every body that began, and what each one that ended well left. */
  const ran: string[] = [];
  const states: string[] = [];
  const answer = yield* Deferred.make<"answer" | "refuse">();
  const state = { deaths: policy.deaths };
  const text = State.make("text", { schema: Schema.String, defaultValue: () => "" });
  const body = Program.make("job").pipe(
    Program.inputs(Schema.String, function* (input) {
      ran.push(input);
      if (input === "q") {
        const how = yield* Deferred.await(answer);
        if (state.deaths-- > 0) return yield* Effect.die("q");
        if (how === "refuse") return yield* Effect.fail("typed");
      }
      yield* text.update((before) => before + input);
      states.push(yield* text);
    }),
  );
  const job =
    kind === "plain"
      ? body
      : Program.supervise(body, {
          restart:
            kind === "flow"
              ? Schedule.recurs(policy.retries)
              : ProcessLedger.restartAfter(Array<number>(policy.retries).fill(0)),
        });
  const beside = Program.make("beside").pipe(
    Program.inputs(Schema.String, (input) => Effect.sync(() => void ran.push(input))),
  );
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const service = yield* ProcessLedger.recover({
      place,
      programs: [job, beside],
      versions: new Map([[job, "v"]]),
      ...(policy.guarded && {
        guard: {
          forJob: (owner, parked) => ({
            owner,
            parked,
            begin: () => Effect.succeed(true),
            unsaved: () => Effect.succeed("failed"),
            timer: () => Effect.succeed({}),
            input: () => Effect.succeed(true),
            retry: () => Effect.succeed(true),
            handoff: () => Effect.succeed(true),
          }),
          claim: (_job, stream, key, entry, expectedRevision) =>
            ledger.append(stream, key, entry, { expectedRevision }),
        } satisfies ProcessLedger.InstallationGuard,
      }),
    }).pipe(
      Scope.provide(scope),
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, ledger),
    );
    return { service, close: Scope.close(scope, Exit.void) };
  });
  const other = { name: Process.Name.make("beside"), program: beside };
  const spec = { name, program: job, version: "v", shutdown: 20, ...(role && { role }) } as const;
  return { name, ran, states, answer, open, spec, other, facts: rows(ledger, name) };
});
const law = <A, E, R>(use: (ledger: RemoteLedger["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(memoryLedger(), (ledger) => on(ledger, use(ledger)));

/** How the step at work can end: as it answers, dead by the program's own fault, or with a result that the host does not save. */
const faults = ["none", "own", "host"] as const;
const draws = {
  retries: between(0, 2),
  deaths: between(1, 3),
  guarded: pick([false, true]),
  how: pick(["answer", "refuse"] as const),
  /** How often the host stops and opens again while the step is at work. */
  opens: between(1, 2),
  /** The inputs that wait behind the step before a restart, that come after it, and that come once the outside world answered. */
  before: between(0, 2),
  during: between(0, 2),
  after: between(0, 2),
  /** What a person does meanwhile. */
  act: pick(["none", "none", "stop", "stop", "kill"] as const),
  /** Whether the outside world answers before a stop has waited long enough. */
  soon: pick([false, true]),
};
const tagOf = Exit.match({
  onSuccess: (value: unknown) => (Schema.is(Schema.Struct({ _tag: Schema.String }))(value) ? value._tag : "ok"),
  onFailure: () => "failed",
});

// Plants: wait in the open for the step; tell the job as started only after the step; take mail before the step ends.
it.effect.prop(
  "H2 a job whose cut step runs again shows the same trace as without a restart",
  draws,
  (draw) =>
    // Every run takes them all: each ends a job in its own way.
    Effect.forEach(
      (["service", "flow", "plain"] as const).flatMap((kind) =>
        faults.map((fault) => [kind, fault] as const),
      ),
      Effect.fnUntraced(function* ([kind, fault]) {
        const trace = (opens: number) =>
          law(
            Effect.fnUntraced(function* (memory) {
              const trouble = { on: false };
              const ledger: typeof memory = {
                ...memory,
                append: (stream, key, entry, options) =>
                  Effect.suspend(() => {
                    if (!trouble.on || !stream.startsWith("journal/" + kinds[kind].name))
                      return memory.append(stream, key, entry, options);
                    return Effect.fail(new BadRow({ cause: Redacted.make("bad") }));
                  }),
              };
              const f = yield* world(ledger, kind, {
                ...draw,
                deaths: fault === "own" ? draw.deaths : 0,
              });
              let host = yield* f.open;
              const { id } = ready(yield* host.service.start(f.spec, { id: "start" }));
              ready(yield* host.service.start(f.other, { id: "other" }));
              yield* host.service.send(f.name, "q", { id: "q" });
              const began = (times: number) =>
                untilEffect(Effect.sync(() => f.ran.length), (n) => n === times, "the step begins");
              yield* began(1);
              for (let n = 0; n < draw.before; n++)
                yield* host.service.send(f.name, "before" + n, { id: "before" + n });
              for (let n = 0; n < opens; n++) {
                yield* host.close;
                const next = yield* Effect.forkChild(f.open);
                yield* began(2);
                yield* settle();
                expect(next.pollUnsafe(), "the open ends while the step is at work").toBeDefined();
                host = yield* Fiber.join(next);
                f.ran.shift();
              }
              const { service } = host;
              const seen: unknown[] = [];
              const say = (what: string, value: unknown) => seen.push([what, value]);
              const send = Effect.fnUntraced(function* (input: string) {
                say(input, tagOf(yield* Effect.exit(service.send(f.name, input, { id: input }))));
              });
              const look = Effect.fnUntraced(function* (when: string) {
                yield* settle();
                const live = yield* service.whereis(f.name);
                say(when, [Option.isSome(live) && live.value.id === id, [...f.ran], [...f.states]]);
              });
              yield* look("at work");
              yield* service.send(f.other.name, "beside", { id: "beside" });
              for (let n = 0; n < draw.during; n++) yield* send("during" + n);
              yield* look("mail waits");
              const release = Effect.suspend(() => {
                trouble.on = fault === "host";
                return Deferred.succeed(f.answer, draw.how);
              });
              if (draw.act !== "none") {
                const target = { name: f.name, id };
                const signal = draw.act === "kill" ? { signal: "kill" as const } : {};
                const end = yield* Effect.forkChild(
                  service.terminateChild(target, { id: "end", ...signal }).pipe(Effect.exit),
                );
                yield* settle();
                if (draw.soon) yield* release;
                yield* settle();
                yield* TestClock.adjust(20);
                say("end", tagOf(yield* Fiber.join(end)));
              }
              yield* release;
              yield* look("answered");
              trouble.on = false;
              yield* TestClock.adjust("1 minute");
              for (let n = 0; n < draw.after; n++) yield* send("after" + n);
              yield* look("at the end");
              say("same start", tagOf(yield* Effect.exit(service.start(f.spec, { id: "start" }))));
              const facts = (yield* f.facts).map(({ type, body }) => {
                const { reason } = body as { reason?: Schema.Json };
                return reason === undefined ? type : [type, reason];
              });
              // Each open tells the job as ready once more. That is the restart itself.
              expect(facts.splice(1, opens)).toEqual(Array(opens).fill("started"));
              return { seen, facts };
            }),
          );
        const plain = yield* trace(0);
        expect(yield* trace(draw.opens), kind + ", fault: " + fault).toEqual(plain);
      }),
      { discard: true },
    ),
  check(16),
);
