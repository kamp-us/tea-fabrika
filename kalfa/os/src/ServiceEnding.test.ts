import { expect, it } from "@effect/vitest";
import type { JobRequest, PauseRequest } from "@kalfa/kernel";
import { StorageFailed } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Redacted,
  Result,
  Schema,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { command, request } from "./Pause.test-support.ts";
import { read } from "./Send.test-support.ts";
import { build, drive } from "./ServiceBinding.test-support.ts";
import { service } from "./ServiceChange.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { lab, name } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

type Draw = { readonly id: number; readonly word: number; readonly order: boolean };

/** A running service with its owner at a prompt, on a project that can stop and open again at any point. */
const world = Effect.fnUntraced(function* ({ id, order }: Draw) {
  const f = yield* service(id, order);
  const outer = yield* Effect.scope;
  const open = Effect.fnUntraced(function* (...given: Parameters<typeof f.open>) {
    const scope = yield* Scope.fork(outer);
    const project = yield* f.open(...given).pipe(Scope.provide(scope));
    return { project, scope };
  });
  let live = yield* open();
  /** The host waits for a running handler, up to the time a process has to shut down. */
  const close = Effect.gen(function* () {
    const closing = yield* Effect.forkChild(Scope.close(live.scope, Exit.void), {
      startImmediately: true,
    });
    yield* until(
      Effect.andThen(
        TestClock.adjust("1 second"),
        Effect.sync(() => closing.pollUnsafe() !== undefined),
      ),
    );
    yield* Fiber.join(closing);
  });
  const reopen = Effect.fnUntraced(function* (...given: Parameters<typeof f.open>) {
    yield* close;
    live = yield* open(...given);
  });
  const { change, facts } = yield* f.start(live.project);
  const { submit } = yield* f.controller;
  const room = change.registration.split("/")[1]!;
  const to = { name: change.name, id: change.id, room, computer: f.host.computer.place };
  const end = (action: JobRequest["action"], local = "end") => {
    const ask = jobOf(to, action, local);
    return submit(line(ask), "prompt", ask);
  };
  const hold = (action: PauseRequest["_tag"]) => {
    const ask = request(to, action, action);
    return submit(command(ask), "prompt", ask);
  };
  const rows = read(f.ledger, facts);
  const has = (type: string) => Effect.map(rows, (all) => all.some((row) => row.type === type));
  const { place, project } = f.host.computer;
  const outcomes = f.human.find().pipe(
    Effect.provideService(SendDoor, SendDoor.bound(project, place, [f.human.who])),
    Effect.map((sent) => sent.map(({ outcome }) => outcome?._tag)),
  );
  /** The job ended once on this version, and neither its process nor the project adds to that. `ran` is null when either may have run last. */
  const over = Effect.fnUntraced(function* (
    on: string,
    action: JobRequest["action"],
    ran: string | null = on,
  ) {
    yield* until(has("released"));
    const all = yield* rows;
    const types = all.map((row) => row.type);
    expect(types.at(-1)).toBe("released");
    for (const type of ["stopping", "closing", "released"])
      expect(types.filter((t) => t === type)).toHaveLength(1);
    const after = all.slice(types.indexOf("stopping"));
    expect(after.filter((row) => row.type === "started" || row.type === "selected")).toEqual([]);
    const ends = all.flatMap(({ type, body }) =>
      type === "exited" || type === "ended" ? [(body as { pid: string }).pid] : [],
    );
    expect(new Set(ends).size).toBe(ends.length);
    expect(after.filter((row) => row.type === "exited" || row.type === "ended")).toHaveLength(1);
    // What a life writes about its end names the version it ran.
    for (const { metadata } of after)
      if (ran && metadata.build && row(metadata.build).registration === change.registration)
        expect(row(metadata.build).version).toBe(ran);
    const effective = yield* f.ledger.transaction((tx) => {
      const { original, effective } = Result.getOrThrow(
        ProcessLedger.registration(tx, change.name, change.id),
      );
      return effective(original!);
    });
    expect(effective.version).toBe(on);
    expect(yield* read(f.ledger, "os/endings")).toMatchObject([
      { body: { choice: { target: { id: change.id, version: on } } } },
    ]);
    expect(yield* end(action)).toMatchObject({ _tag: "ended" });
    return all;
  });
  return {
    ...f,
    change,
    facts,
    end,
    hold,
    rows,
    has,
    outcomes,
    over,
    reopen,
    close,
    project: () => live.project,
  };
});
const row = Schema.decodeUnknownSync(
  Schema.Struct({ registration: Schema.String, version: Schema.String }),
);

/** What the service has to do when the first of the two is asked. */
const states = {
  "nothing to do": { switches: true, held: false, message: false },
  "a message running": { switches: false, held: false, message: true },
  "a pause and nothing waiting": { switches: true, held: true, message: false },
  "a pause and a message waiting": { switches: false, held: true, message: true },
} as const;

// Plants: compare the job a question names, or the one a saved ending names, with the version it first started with.
for (const [state, { switches, held, message }] of Object.entries(states))
  for (const action of actions)
    for (const first of ["the switch", action] as const)
      it.effect.prop(
        `U9 property: ${first} asked first, then ${first === action ? "the switch" : action}, of a service with ${state}: it ends once, on one version, also when the project stops at any point`,
        draws,
        (draw) =>
          Effect.forEach(
            [undefined, 0, 1, 2],
            (cut) =>
              Effect.gen(function* () {
                const w = yield* world(draw);
                const entered = yield* Deferred.make<void>();
                const release = yield* Deferred.make<void>();
                w.hooks.before = Deferred.succeed(entered, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                );
                const running = message && !held;
                if (held) expect((yield* w.hold("pause"))._tag).toBe("accepted");
                if (message) yield* w.addressed(w.change.id, draw.word, "work");
                if (running) yield* Deferred.await(entered);
                // The paused message has to reach the service before the switch is asked.
                if (message && held) yield* quiet;
                // A project opens once the message it was at has run again, so nothing holds that run back.
                const cutAt = Effect.fnUntraced(function* (at: number) {
                  if (cut !== at) return;
                  yield* w.close;
                  w.hooks.before = Effect.void;
                  yield* w.reopen();
                });
                yield* cutAt(0);
                const selected = first === "the switch" && (switches || (running && cut === 0));
                let asked: Fiber.Fiber<string, unknown> | undefined;
                const change = Effect.gen(function* () {
                  asked = yield* Effect.forkChild(
                    Effect.map(w.project().changeService(w.change), ({ _tag }) => _tag),
                    { startImmediately: true },
                  );
                  if (first !== "the switch" || selected) return yield* Fiber.join(asked);
                  yield* quiet;
                  expect(asked.pollUnsafe()).toBeUndefined();
                  return undefined;
                });
                const end = Effect.map(w.end(action), ({ _tag }) => _tag);
                const answers = [];
                answers.push(yield* first === "the switch" ? change : end);
                yield* cutAt(1);
                answers.push(yield* first === "the switch" ? end : change);
                yield* cutAt(2);
                const finishes = action === "stop" && draw.word % 2 === 0;
                if (finishes) yield* Deferred.succeed(release, undefined);
                else yield* TestClock.adjust("1 minute");
                const result = selected ? "selected" : "refused";
                const on = selected ? w.change.to : w.change.from;
                const rows = yield* w.over(on, action);
                expect(answers).toEqual(
                  first === "the switch"
                    ? [selected ? "selected" : undefined, "ending"]
                    : ["ending", "refused"],
                );
                if (asked && !(cut !== undefined && cut > 0 && !selected && first === "the switch"))
                  expect(yield* Fiber.join(asked)).toBe(result);
                expect((yield* w.project().changeService(w.change))._tag).toBe(result);
                expect(rows.filter((r) => r.type === "selected")).toHaveLength(selected ? 1 : 0);
                expect(w.events.some((e) => Array.isArray(e) && e[0] === "b")).toBe(false);
                const outcomes = yield* w.outcomes;
                const [outcome] = outcomes;
                expect(outcomes).toHaveLength(message ? 1 : 0);
                const ran = cut === 0 || (cut === 1 && first === "the switch");
                if (message && held) expect(outcome).toBe("untouched");
                else if (message)
                  expect(outcome).toBe(
                    ran || (finishes && cut === undefined) ? "answered" : "interrupted",
                  );
                yield* w.reopen();
                yield* quiet;
                expect(yield* w.rows).toEqual(rows);
                expect(yield* w.outcomes).toEqual(outcomes);
                expect(yield* w.project().registry.whereis(w.change.name)).toEqual(Option.none());
              }).pipe(Effect.scoped),
            { discard: true },
          ),
        depth,
      );

// Plant: let a switch write what it chose without reading the job again.
for (const action of actions)
  it.effect.prop(
    `U9 property: ${action} saved after any step of a switch leaves one answer: the switch is saved before it, or refused`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const answers = yield* Effect.forEach([1, 2, 3], (step) =>
          Effect.gen(function* () {
            const w = yield* world(draw);
            const reached = yield* Deferred.make<void>();
            const ended = yield* Deferred.make<void>();
            let left = step;
            w.state.ack = Effect.suspend(() =>
              --left === 0
                ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(ended))
                : Effect.void,
            );
            const asked = yield* Effect.forkChild(w.project().changeService(w.change), {
              startImmediately: true,
            });
            yield* Deferred.await(reached);
            expect((yield* w.end(action))._tag).toBe("ending");
            yield* quiet;
            yield* Deferred.succeed(ended, undefined);
            yield* TestClock.adjust("1 minute");
            const { _tag } = yield* Fiber.join(asked);
            const chose = _tag === "selected";
            const rows = yield* w.over(
              chose ? w.change.to : w.change.from,
              action,
              chose ? null : w.change.from,
            );
            expect(rows.filter((r) => r.type === "selected")).toHaveLength(chose ? 1 : 0);
            expect((yield* w.project().changeService(w.change))._tag).toBe(_tag);
            yield* w.reopen();
            yield* quiet;
            expect(yield* w.rows).toEqual(rows);
            return _tag;
          }).pipe(Effect.scoped),
        );
        // It asks who runs, reads what is saved, then writes what it chose.
        expect(answers).toEqual(["refused", "refused", "selected"]);
      }),
    depth,
  );

// Plant: let the switch wait on after the life it was asked of has ended.
it.effect.prop(
  "U9 property: a kill and a pause after a stop change neither the end of the job nor the answer of the switch that waits",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const entered = yield* Deferred.make<void>();
      w.hooks.before = Effect.andThen(Deferred.succeed(entered, undefined), Effect.never);
      yield* w.addressed(w.change.id, draw.word, "work");
      yield* Deferred.await(entered);
      const asked = yield* Effect.forkChild(w.project().changeService(w.change), {
        startImmediately: true,
      });
      expect((yield* w.end("stop"))._tag).toBe("ending");
      expect((yield* w.hold("pause"))._tag).toBe("refused");
      expect((yield* w.end("kill", "again"))._tag).not.toBe("accepted");
      yield* TestClock.adjust("1 minute");
      yield* w.over(w.change.from, "stop");
      expect((yield* Fiber.join(asked))._tag).toBe("refused");
      expect(yield* w.outcomes).toEqual(["interrupted"]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: drop a switch that waits for the paused message, or let it pass that message.
it.effect.prop(
  "U9 property: a switch that waits behind a paused message goes on after a resume, and a stop then ends the version it chose",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const action = draw.order ? "stop" : "kill";
      yield* w.hold("pause");
      yield* w.addressed(w.change.id, draw.word, "work");
      yield* quiet;
      const asked = yield* Effect.forkChild(w.project().changeService(w.change), {
        startImmediately: true,
      });
      yield* quiet;
      expect(asked.pollUnsafe()).toBeUndefined();
      expect((yield* w.hold("resume"))._tag).toBe("accepted");
      expect((yield* Fiber.join(asked))._tag).toBe("selected");
      const took = w.events.filter((e) => Array.isArray(e) && e[4] === "work");
      expect(took).toEqual([["a", draw.word, expect.anything(), draw.id, "work", w.change.id]]);
      expect((yield* w.end(action))._tag).toBe("ending");
      yield* TestClock.adjust("1 minute");
      yield* w.over(w.change.to, action);
      expect(yield* w.outcomes).toEqual(["answered"]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: hand the runner the job as it first started, and a job whose version is not installed never ends.
for (const running of [true, false])
  it.effect.prop(
    `U9 property: a switched service whose version is not installed ends once, on that version, when it is stopped ${running ? "while the project is open" : "while it is closed"}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const action = draw.order ? "stop" : "kill";
        expect((yield* w.project().changeService(w.change))._tag).toBe("selected");
        if (running) yield* w.reopen(w.a, []);
        else yield* w.close;
        expect((yield* w.end(action))._tag).toBe("ending");
        if (!running) yield* w.reopen(w.a, []);
        yield* w.over(w.change.to, action);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: leave a life that ended on a lost answer out of the stop.
it.effect.prop(
  "U9 property: a service whose switch was saved but never confirmed can still be stopped, once, on the version it chose",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const action = draw.order ? "stop" : "kill";
      w.state.change = (tx) => ({
        ...tx,
        append: (stream, k, entry, ...rest) => {
          if (stream === w.facts && entry.type === "selected")
            w.state.ack = Effect.suspend(() => {
              w.state.change = () => {
                throw new Error("unreadable");
              };
              w.state.ack = Effect.void;
              return Effect.die("lost");
            });
          return tx.append(stream, k, entry, ...rest);
        },
      });
      expect((yield* Effect.flip(w.project().changeService(w.change))).reason).toBe("unavailable");
      w.state.change = (tx) => tx;
      expect((yield* w.end(action))._tag).toBe("ending");
      yield* TestClock.adjust("1 minute");
      // The version before the switch was the last to run, and it writes how it ended.
      yield* w.over(w.change.to, action, w.change.from);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: write the start of a life as the version that the project's process began with.
it.effect.prop(
  "U9 property: a life that begins again after a switch is admitted, and its restart recorded, by the version that runs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      expect((yield* w.project().changeService(w.change))._tag).toBe("selected");
      w.hooks.crash = true;
      yield* w.send(draw.word, "crash");
      yield* until(Effect.sync(() => w.events.some((e) => Array.isArray(e) && e[0] === "out")));
      const written = [
        ...(yield* read(w.ledger, "os/lives")).filter(
          ({ body }) => (body as { job: { id: string } }).job.id === w.change.id,
        ),
        ...(yield* read(w.ledger, "supervisor/" + w.change.name)),
      ].map(({ metadata }) => metadata.build);
      expect(written).toEqual(
        [w.change.from, w.change.to, w.change.to].map((version) => ({
          registration: w.change.registration,
          version,
        })),
      );
    }).pipe(Effect.scoped),
  depth,
);

// Plant: start a life after a switch whose journal did not open.
it.effect.prop(
  "U9 property: when the journal does not open for the version a switch chose, the version before it takes no more, and a stop or a reopen settles the message",
  draws,
  (draw) =>
    Effect.forEach(
      [true, false],
      (stopped) =>
        Effect.gen(function* () {
          const w = yield* world(draw);
          let lost = false;
          const journal = "journal/" + w.change.name + "#" + w.change.id;
          yield* w.reopen(w.a, w.revisions, {
            ...w.ledger,
            append: (stream, id, entry, options) =>
              lost && stream === journal && entry.type === "opened"
                ? Effect.fail(new StorageFailed({ cause: Redacted.make("full") }))
                : w.ledger.append(stream, id, entry, options),
          });
          lost = true;
          expect((yield* w.project().changeService(w.change))._tag).toBe("selected");
          yield* w.addressed(w.change.id, draw.word, "work");
          yield* TestClock.adjust("1 minute");
          yield* quiet;
          expect(w.events).toHaveLength(1);
          expect((yield* w.rows).at(-1)?.type).toBe("selected");
          if (stopped) {
            const action = draw.order ? "stop" : "kill";
            expect((yield* w.end(action))._tag).toBe("ending");
            yield* w.over(w.change.to, action, null);
            expect(yield* w.outcomes).toEqual(["untouched"]);
            return;
          }
          yield* w.reopen();
          yield* until(Effect.sync(() => w.events.length === 3));
          expect(w.events[1]).toEqual(["b", draw.word, draw.id, draw.id, "work", w.change.id]);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  depth,
);

const waiting = [
  "from . use config",
  "summon config as board",
  "from /packs/fabrika use sync_tickets",
  "summon sync_tickets with { provider: @board } as mine",
].join("\n");

// Plant: open the project without its saved stops.
for (const action of actions)
  it.effect.prop(
    `U9 property: ${action} ends a job that waits for its service's version, once, and its deadline does nothing later`,
    draws,
    (draw) =>
      Effect.forEach(
        [false, true],
        (closed) =>
          Effect.gen(function* () {
            const f = yield* lab(draw.id, 0, "script", false, {
              builds: [yield* build(2, true)],
            });
            const d = yield* drive(f);
            const job = (yield* d.launch(waiting)).actual!;
            const board = (yield* d.deploy(waiting)).find((r) => r.name === "board")!.actual!;
            yield* d.change(board, 1, 2);
            expect(yield* d.woken(job)).toBe("waits");
            const { submit } = yield* f.controller;
            const { place } = f.host.computer;
            const to = { name: name("mine"), id: job.id, room: job.room, computer: place };
            const ask = jobOf(to, action, "end");
            const end = submit(line(ask), "prompt", ask);
            expect((yield* closed ? d.closedFor(end) : end)._tag).toBe("ending");
            const facts = read(f.ledger, ProcessLedger.streamOf(name("mine")));
            yield* TestClock.adjust("6 seconds");
            yield* until(Effect.map(facts, (all) => all.at(-1)?.type === "released"));
            const all = yield* facts;
            const late = Effect.gen(function* () {
              const [saved] = yield* read(f.ledger, "os/binding-deadlines");
              const { deadline } = saved!.body as { deadline: number };
              yield* TestClock.adjust(
                Math.max(0, deadline - (yield* Clock.currentTimeMillis)) + 1000,
              );
              yield* quiet;
            });
            const journal = read(f.ledger, "journal/mine#" + job.id);
            const before = yield* journal;
            expect(all.filter((r) => r.type === "released")).toHaveLength(1);
            const exits = all.filter((r) => r.type === "exited");
            expect(exits.at(-1)).toMatchObject({
              body: { reason: { _tag: action === "kill" ? "killed" : "shutdown" } },
            });
            expect(yield* read(f.ledger, "os/binding-deadlines")).toHaveLength(1);
            yield* late;
            yield* d.reopen;
            yield* late;
            expect(yield* facts).toEqual(all);
            expect(yield* journal).toEqual(before);
            expect(
              yield* read(f.ledger, ProcessLedger.streamOf(name("flow/" + job.id + "/0"))),
            ).toEqual([]);
            yield* d.change(board, 2, 1);
            expect(yield* facts).toEqual(all);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    depth,
  );
