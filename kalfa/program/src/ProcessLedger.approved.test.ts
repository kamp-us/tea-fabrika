/**
 * One more life for a job that is held: out of restarts, with its registration kept. The host saves an approval that names
 * the next pid, and the job goes on under that pid with everything it had.
 */
import { expect, it } from "@effect/vitest";
import { child, EntryId, EntryName, RemoteLedger } from "@kalfa/ledger";
import { Deferred, Effect, Exit, Option, Queue, Schedule, Schema, Scope } from "effect";

import { check } from "./InboxLedger.test-support.ts";
import { Process, Program } from "./index.ts";
import { memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { between, pick, settle, untilEffect } from "./Process.test-support.ts";
import { on, place, ready, rows } from "./ProcessLedger.recover.test-support.ts";

const kinds = {
  service: { name: Process.Name.make("service"), role: "root" },
  flow: { name: Process.Name.make("rooms/a"), role: "flow" },
} as const;
type Kind = keyof typeof kinds;
const helper = Process.Name.make("helper");
const count = (types: readonly string[], type: string) => types.filter((t) => t === type).length;

/** A supervised job that dies on `q` as long as it is told to, and starts a helper on the way. A stand-in host lets everything through. */
const world = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  kind: Kind,
  retries: number,
) {
  const { name, role } = kinds[kind];
  const outer = yield* Effect.scope;
  const ran: string[] = [];
  const helped: string[] = [];
  const hold = yield* Deferred.make<void>();
  /** What `q` does now. */
  const state = { q: "die" as "die" | "hang" | "answer" | "refuse" };
  const listening = Program.make("helper").pipe(
    Program.inputs(Schema.String, (text) => Effect.sync(() => void helped.push(text))),
  );
  const job = Program.supervise(
    Program.make("job", { args: Schema.Int }).pipe(
      Program.inputs(Schema.String, function* (text, { args }) {
        ran.push(text + args);
        if (text === "crash") return yield* Effect.die("crash");
        if (text !== "q") return;
        yield* Process.startChild({ name: helper, program: listening });
        if (state.q === "die") return yield* Effect.die("q");
        if (state.q === "hang") yield* Deferred.await(hold);
        if (state.q === "refuse") return yield* Effect.fail("typed");
      }),
    ),
    {
      // A room's flow has a plain schedule, which every open counts from its beginning.
      restart:
        kind === "flow"
          ? Schedule.recurs(retries)
          : ProcessLedger.restartAfter(Array<number>(retries).fill(0)),
    },
  );
  const held = yield* Queue.unbounded<Effect.Effect<boolean, unknown>>();
  const open = Effect.gen(function* () {
    const scope = yield* Scope.fork(outer);
    const service = yield* ProcessLedger.recover({
      place,
      programs: [job, listening],
      versions: new Map([[job, "v"]]),
      holdOnExhaustion: ProcessLedger.isShared,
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
        exhausted: (_start, revive) => Effect.asVoid(Queue.offer(held, revive)),
      },
    }).pipe(Scope.provide(scope), Effect.provideService(RemoteLedger, ledger));
    return { service, close: Scope.close(scope, Exit.void) };
  });
  const facts = rows(ledger, name);
  const types = Effect.map(facts, (all) => all.map((row) => row.type));
  const reaches = (type: string, total: number) =>
    untilEffect(types, (all) => count(all, type) >= total, `${type} x${total}`);
  const approve = Effect.fnUntraced(function* (failed: string, next: string) {
    const id = (yield* facts)[0]!.body as { readonly id: string };
    yield* ledger.append(
      ProcessLedger.streamOf(name),
      child(EntryName.make("owed"), EntryId.make(failed)),
      {
        type: "owed",
        body: { _tag: "owed", pid: failed, approval: { id: id.id, request: "row" + failed, next } },
      },
    );
  });
  const spec = { name, program: job, role, version: "v", args: retries } as const;
  return { name, ran, helped, state, held, open, facts, types, reaches, approve, spec };
});
const pidsOf = Effect.map((all: readonly { type: string; body: Schema.Json }[]) =>
  all.flatMap(({ type, body }) => (type === "started" ? [(body as { pid: string }).pid] : [])),
);

const law = <A, E, R>(use: (ledger: RemoteLedger["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(memoryLedger(), (ledger) => on(ledger, use(ledger)));

const draws = {
  kind: pick(["service", "flow"] as const),
  retries: between(0, 2),
  /** Whether the host stops between the approval and the life. */
  reopens: pick([false, true]),
  answer: pick(["answer", "refuse"] as const),
};

// Plants: start the life through `registry.start`; take the inbox's head before the step that was cut; drop the children on the way.
it.effect.prop(
  "M8 a held job goes on under the approved pid: the cut request first, then its mail, with its id, arguments, journal and children",
  draws,
  ({ kind, retries, reopens, answer }) =>
    law(
      Effect.fnUntraced(function* (ledger) {
        const f = yield* world(ledger, kind, retries);
        let host = yield* f.open;
        const first = ready(yield* host.service.start(f.spec, { id: "start" }));
        yield* host.service.send(f.name, "before", { id: "before" });
        yield* host.service.send(f.name, "q", { id: "q" });
        yield* host.service.send(f.name, "after", { id: "after" });
        yield* f.reaches("ended", 1);
        const child = Option.getOrThrow(yield* host.service.whereis(helper));
        const late = yield* Effect.exit(host.service.send(f.name, "late", { id: "late" }));
        expect(Exit.isFailure(late), "a held job takes no mail").toBe(true);
        yield* host.service.send(helper, "meanwhile", { id: "meanwhile" });
        yield* untilEffect(
          Effect.sync(() => f.helped),
          (all) => all.length === 1,
          "helper works",
        );
        let revive = yield* Queue.take(f.held);
        expect(yield* revive, "with no approval there is nothing to give").toBe(false);
        const lives = yield* pidsOf(f.facts);
        expect(f.ran).toEqual(["before" + retries, ...Array(retries + 1).fill("q" + retries)]);
        f.state.q = answer;
        yield* f.approve(lives.at(-1)!, "approved");
        if (reopens) {
          yield* host.close;
          host = yield* f.open;
        } else {
          expect(yield* revive).toBe(true);
          expect(yield* revive, "one approval is one life").toBe(false);
        }
        yield* f.reaches("started", lives.length + 1);
        yield* untilEffect(
          Effect.sync(() => f.ran),
          (all) => all.includes("after" + retries),
          "mail",
        );
        yield* settle();
        expect(f.ran.slice(retries + 2)).toEqual(["q" + retries, "after" + retries]);
        expect(yield* pidsOf(f.facts)).toEqual([...lives, "approved"]);
        const live = Option.getOrThrow(yield* host.service.whereis(f.name));
        expect(live).toMatchObject({ id: first.id, pid: "approved" });
        const started = (yield* f.facts).findLast((row) => row.type === "started")!;
        expect(started.body).toMatchObject({ id: first.id, journal: f.name + "#" + first.id });
        const same = Option.getOrThrow(yield* host.service.whereis(helper));
        expect(same.id, "the child is the same process").toBe(child.id);
        if (!reopens) expect(same.pid, "and never stopped").toBe(child.pid);
        expect(
          count(
            (yield* rows(ledger, helper)).map((row) => row.type),
            "starting",
          ),
        ).toBe(1);
        // It still belongs to the job: when that ends, so does the child of a flow.
        yield* host.service.terminateChild({ name: f.name, id: first.id }, { id: "stop" });
        expect(count(yield* f.types, "released")).toBe(1);
        if (kind === "flow") expect((yield* rows(ledger, helper)).at(-1)?.type).toBe("released");
      }),
    ),
  check(24),
);

// Plants: count the restarts from zero when the approved life begins; forget at a reopen that the life was an approved one.
it.effect.prop(
  "M9 an approved life has no restart left until the cut request is done, and then has all of them again",
  { retries: draws.retries, reopens: draws.reopens, answer: draws.answer },
  ({ retries, reopens, answer }) =>
    // Every run takes them all, since a cut flow with restarts left is the only one that can forget.
    Effect.forEach(
      [
        ["service", "no"],
        ["service", "at work"],
        ["service", "dead"],
        ["flow", "no"],
        ["flow", "at work"],
        ["flow", "dead"],
      ] as const,
      ([kind, cut]) =>
        law(
          Effect.fnUntraced(function* (memory) {
            const lost = { on: false, met: 0 };
            /** Never answers the write that says the approved life died, for as long as it is told to. */
            const ledger: typeof memory = {
              ...memory,
              append: (stream, id, entry, options) =>
                Effect.suspend(() => {
                  const { pid } = entry.body as { readonly pid?: string };
                  if (!lost.on || entry.type !== "exited" || pid !== "second")
                    return memory.append(stream, id, entry, options);
                  lost.met++;
                  return Effect.never;
                }),
            };
            const f = yield* world(ledger, kind, retries);
            let host = yield* f.open;
            ready(yield* host.service.start(f.spec, { id: "start" }));
            yield* host.service.send(f.name, "q", { id: "q" });
            yield* f.reaches("ended", 1);
            const give = Effect.fnUntraced(function* (next: string) {
              const revive = yield* Queue.take(f.held);
              yield* f.approve((yield* pidsOf(f.facts)).at(-1)!, next);
              if (!reopens) return expect(yield* revive).toBe(true);
              yield* host.close;
              host = yield* f.open;
            });
            if (cut === "dead") {
              // The host stops once that life has died, with its death not saved.
              lost.on = true;
              yield* give("second");
              yield* untilEffect(
                Effect.sync(() => lost.met),
                (n) => n > 0,
                "dies",
              );
              yield* host.close;
              lost.on = false;
              host = yield* f.open;
            } else if (cut === "at work") {
              // The host stops while the approved life is still at work on the request.
              f.state.q = "hang";
              const before = f.ran.length;
              yield* give("second");
              yield* untilEffect(
                Effect.sync(() => f.ran.length),
                (n) => n > before,
                "hangs",
              );
              yield* host.close;
              f.state.q = "die";
              host = yield* f.open;
            } else yield* give("second");
            yield* f.reaches("ended", 2);
            yield* settle();
            // One `owed` is the approval's own.
            expect(count(yield* f.types, "owed"), "no restart of its own").toBe(retries + 1);
            f.state.q = answer;
            yield* give("third");
            yield* f.reaches("started", (yield* pidsOf(f.facts)).length);
            yield* untilEffect(host.service.whereis(f.name), Option.isSome, "lives");
            expect(Option.getOrThrow(yield* host.service.whereis(f.name)).pid).toBe("third");
            yield* host.service.send(f.name, "crash", { id: "crash" });
            yield* f.reaches("ended", 3);
            yield* settle();
            expect(count(yield* f.types, "owed"), "the whole policy again").toBe(2 * retries + 2);
          }),
        ),
      { discard: true },
    ),
  check(12),
);
