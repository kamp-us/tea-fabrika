// The laws of ticket 4298 for what a saved job needs from outside. A host that is silent or gone never keeps the project closed.
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Exit, Schema, Scope } from "effect";

import { lab, nameOf, needs, statuses } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
const oneOf = <const A extends readonly (string | number | boolean)[]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));
const kinds = ["room", "file", "script"] as const;
type Kind = (typeof kinds)[number];
type Lab = Effect.Success<ReturnType<typeof lab>>;
type Open = Effect.Success<ReturnType<Lab["open"]>>;
type To = { name: typeof Process.Name.Type; id: typeof Process.Id.Type; room: string };

/** Waits for what another fiber does, and fails with words of its own when it never comes. */
const until = Effect.fnUntraced(function* <E, R>(
  what: string,
  check: Effect.Effect<boolean, E, R>,
) {
  for (let n = 0; n < 1_000; n++) {
    if (yield* check) return;
    yield* Effect.sleep(2);
  }
  expect.fail("never: " + what);
});
const make = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw, {
    names: ["ci", "board"],
    needs: [needs[0]],
    supplied: ["ci"],
    script: "check",
  });
  for (const who of [f.them, f.me]) yield* f.grant("packs", "user", who);
  return f;
});
/** One open of the project on this history, which may not wait for any job. */
const opened = Effect.fnUntraced(function* (f: Lab, ledger: Ledger["Service"]) {
  const scope = yield* Scope.fork(yield* Effect.scope);
  const p = yield* f
    .open([f.guest], ledger)
    .pipe(Scope.provide(scope), Effect.timeoutOption("4 seconds"));
  if (p._tag === "None") return expect.fail("the project stays closed");
  return { p: p.value, close: Scope.close(scope, Exit.void) };
});
const lines = ["summon ci as own", "summon board as good"];
/** The job that needs the host: a room's, the start file's, or the step of a script. `top` is the one that somebody started. */
const begin = Effect.fnUntraced(function* (f: Lab, p: Open, ledger: Ledger["Service"], kind: Kind) {
  const said = statuses(yield* p.deploy(f.file("one", lines)));
  const job = (name: string) => said.get(nameOf(name))!.actual! as To;
  const good = job("good");
  if (kind === "file") return { to: job("own"), top: job("own"), good, known: "own" };
  if (kind === "room") {
    const to: To = yield* p.job("ci", "job");
    return { to, top: to, good, known: "job" };
  }
  const top: To = yield* p.job("check", "job");
  let to: To | undefined;
  yield* until(
    "the script starts its step",
    Effect.gen(function* () {
      const rows = yield* f.history(ledger);
      const row = rows.find(
        (r) => r.type === "started" && r.stream.startsWith("processes/flow/" + top.id),
      );
      const start = rows.find((r) => r.stream === row?.stream && r.type === "starting");
      if (start) {
        const { process, id, room } = start.body as never as ProcessLedger.Starting;
        to = { name: process, id, room: room! };
      }
      return !!start;
    }),
  );
  return { to: to!, top, good, known: "job" };
});
const worked = (f: Lab, { id }: To) =>
  f.seen.work.flatMap(({ process, n }) => (process === id ? [n] : []));
const factsOf = (ledger: Ledger["Service"], { name }: To) =>
  Effect.map(read(ledger, ProcessLedger.streamOf(name)), (rows) =>
    rows.map(({ type, body }) => {
      const { reason } = body as { reason?: Schema.Json };
      return reason === undefined ? type : [type, reason];
    }),
  );

// Plants: wait in the open for the step; let the open go on with the job not ready; tell it as ready twice.
it.live.prop(
  "H1, H2, H3 property: the project opens while a host is silent, and its job then shows the same trace as without a restart",
  {
    ...draws,
    act: oneOf(["none", "none", "stop", "kill"]),
    during: oneOf([0, 1, 2]),
  },
  ({ act, during, ...draw }) =>
    Effect.forEach(
      kinds,
      Effect.fnUntraced(function* (kind) {
        const trace = Effect.fnUntraced(function* (restart: boolean) {
          const f = yield* make(draw);
          const ledger = yield* f.cut(f.members);
          let now = yield* opened(f, ledger);
          const { to, top, good, known } = yield* begin(f, now.p, ledger, kind);
          const answer = yield* Deferred.make<void>();
          f.state.hold = Deferred.await(answer);
          const seen: unknown[] = [];
          yield* now.p.work(to, 99);
          const asked = (times: number) =>
            until(
              "the host is asked",
              Effect.sync(() => f.seen.calls.length === times),
            );
          yield* asked(1);
          if (restart) {
            yield* now.close;
            now = yield* opened(f, ledger);
            yield* asked(2);
            expect(worked(f, to), "the same step again").toEqual([99, 99]);
            f.seen.work.shift();
          }
          const { p } = now;
          seen.push(statuses(yield* p.deploy(f.file("look", lines))).get(nameOf("own"))?.status);
          expect((yield* p.work(good, 7))._tag).toBe("accepted");
          yield* until(
            "another job works",
            Effect.sync(() => worked(f, good).length === 1),
          );
          for (let n = 0; n < during; n++) seen.push((yield* p.work(to, n))._tag);
          yield* Effect.sleep(20);
          seen.push(worked(f, to));
          if (act !== "none") seen.push((yield* p.end(top, act, known))._tag);
          // A kill ends a job with its step at work. The step of a killed script is asked to stop first.
          if (act !== "kill" || kind === "script") yield* Deferred.succeed(answer, undefined);
          if (act === "none")
            yield* until(
              "all of it is done",
              Effect.sync(() => worked(f, to).length === during + 1),
            );
          else
            yield* until(
              "the job ends",
              Effect.map(factsOf(ledger, to), (facts) => facts.at(-1) === "released"),
            );
          yield* Effect.sleep(20);
          seen.push(worked(f, to));
          yield* now.close;
          const facts = yield* factsOf(ledger, to);
          // The open tells the job as ready once more. That is the restart itself.
          if (restart) expect(facts.splice(1, 1)).toEqual(["started"]);
          return { seen, facts };
        });
        const plain = yield* trace(false);
        expect(yield* trace(true), kind).toEqual(plain);
      }),
      { discard: true },
    ).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

const line =
  'ci needs "ci", and this project does not supply it. The job waits and goes on once the project does. A stop ends it for good.';
/** A project whose job was at work for the host with this much mail behind it, or was idle, when it closed. The host is gone since. */
const left = Effect.fnUntraced(function* (f: Lab, kind: Kind, busy: boolean, mail = 0) {
  const ledger = yield* f.cut(f.members);
  const now = yield* opened(f, ledger);
  const jobs = yield* begin(f, now.p, ledger, kind);
  if (busy) {
    f.state.hold = Effect.never;
    yield* now.p.work(jobs.to, 99);
    yield* until(
      "the host is asked",
      Effect.sync(() => f.seen.calls.length === 1),
    );
    for (let n = 0; n < mail; n++) expect((yield* now.p.work(jobs.to, n))._tag).toBe("accepted");
  }
  yield* now.close;
  f.state.hold = Effect.void;
  f.state.gone.add("ci");
  return { ...jobs, ledger };
});

// Plants: do not look at hosts; end the job; let the script go on without its step; name the script; look at the start file's own again.
it.live.prop(
  "H5, H7 property: a job whose host is gone waits and says so at every open, everything else runs, and it goes on in order once the host is back",
  { ...draws, busy: oneOf([false, true]), mail: oneOf([0, 1, 2]), opens: oneOf([1, 2]) },
  ({ busy, mail, opens, ...draw }) =>
    Effect.forEach(
      kinds,
      Effect.fnUntraced(function* (kind) {
        const f = yield* make(draw);
        const { to, top, good, ledger } = yield* left(f, kind, busy, mail);
        const before = [yield* factsOf(ledger, to), yield* factsOf(ledger, top)];
        const done = worked(f, to);
        for (let n = 0; n < opens; n++) {
          const { p, close } = yield* opened(f, ledger);
          const said = statuses(yield* p.deploy(f.file("gone" + n, lines)));
          expect(said.get(nameOf("own"))).toMatchObject({ status: "waiting", reason: line });
          expect(said.get(nameOf("good"))).toMatchObject({ status: "running" });
          expect(said.get(nameOf("good"))).not.toHaveProperty("reason");
          // The start report has its own jobs. `serve` tells the others.
          expect(
            Array.from(p.rooms.installed.hostless.values(), ({ start, ...rest }) => [
              start.id,
              rest,
            ]),
          ).toEqual(kind === "file" ? [] : [[top.id, { program: "ci", role: "ci" }]]);
          yield* p.work(good, 10 + n);
          yield* until(
            "another job works",
            Effect.sync(() => worked(f, good).includes(10 + n)),
          );
          // Its sender hears that it is not taken yet, and may say it again.
          expect((yield* p.work(to, 50))._tag).toBe("pending");
          yield* Effect.sleep(20);
          expect([yield* factsOf(ledger, to), yield* factsOf(ledger, top)], kind).toEqual(before);
          expect(worked(f, to), kind).toEqual(done);
          yield* close;
        }
        f.state.gone.clear();
        const { p, close } = yield* opened(f, ledger);
        const all = [...done, ...(busy ? [99, ...Array.from({ length: mail }, (_, n) => n)] : [])];
        yield* until(
          "it goes on",
          Effect.sync(() => worked(f, to).length >= all.length),
        );
        expect((yield* p.work(to, 50))._tag).toBe("accepted");
        yield* until(
          "it takes mail",
          Effect.sync(() => worked(f, to).length > all.length),
        );
        yield* Effect.sleep(20);
        expect(worked(f, to), kind).toEqual([...all, 50]);
        const own = statuses(yield* p.deploy(f.file("back", lines))).get(nameOf("own"));
        expect(own).toMatchObject({ status: "running" });
        expect(own).not.toHaveProperty("reason");
        expect(p.rooms.installed.hostless.size).toBe(0);
        expect(yield* factsOf(ledger, to), "the same start").toEqual([
          "starting",
          "started",
          "started",
        ]);
        yield* close;
      }),
      { discard: true },
    ).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plant: leave a waiting job as it is when a person ends it.
it.live.prop(
  "H6 property: a stop or a kill of a job that waits for its host ends it and its children for good, also when the host comes back",
  {
    ...draws,
    act: oneOf(["stop", "kill"]),
    busy: oneOf([false, true]),
    reopen: oneOf([false, true]),
  },
  ({ act, busy, reopen, ...draw }) =>
    Effect.forEach(
      kinds,
      Effect.fnUntraced(function* (kind) {
        const f = yield* make(draw);
        const { to, top, known, ledger } = yield* left(f, kind, busy);
        let now = yield* opened(f, ledger);
        expect((yield* now.p.end(top, act, known))._tag).toBe("ending");
        // The decision holds, also when the project closes right after it.
        if (reopen) {
          yield* now.close;
          now = yield* opened(f, ledger);
        }
        for (const job of [to, top])
          yield* until(
            kind + " ends",
            Effect.map(factsOf(ledger, job), (facts) => facts.at(-1) === "released"),
          );
        yield* now.close;
        const [facts, done] = [yield* factsOf(ledger, to), worked(f, to)];
        f.state.gone.clear();
        const { p, close } = yield* opened(f, ledger);
        yield* Effect.sleep(20);
        expect(yield* factsOf(ledger, to), kind).toEqual(facts);
        expect(worked(f, to), kind).toEqual(done);
        const own = statuses(yield* p.deploy(f.file("back", lines))).get(nameOf("own"));
        expect(own?.status).toBe(kind === "file" ? "stopped" : "running");
        yield* close;
      }),
      { discard: true },
    ).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plant: let the whole room wait for the host of a line that has not started.
it.live.prop(
  "H8 property: a line that a room accepted and did not start never holds the room when its host is gone, and the next line runs",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* make(draw);
    const whole = yield* f.cut(f.members);
    const first = yield* opened(f, whole);
    const job: To = yield* first.p.job("ci", "job");
    yield* first.close;
    // The line and its acceptance are one write. The room starts nothing before both are there.
    const accepted = (yield* f.history(whole)).find((row) => row.stream === "os/sends")!;
    const ledger = yield* f.cut(whole, accepted.position);
    expect(yield* factsOf(ledger, job)).toEqual([]);
    f.state.gone.add("ci");
    const { p, close } = yield* opened(f, ledger);
    const next: To = yield* p.job("board", "next");
    yield* p.work(next, 1);
    yield* until(
      "the next line runs",
      Effect.sync(() => worked(f, next).length === 1),
    );
    expect(yield* factsOf(ledger, job), "no process for the first").not.toContain("started");
    yield* close;
  }, Effect.scoped),
  { ...depth, timeout: 60_000 },
);
