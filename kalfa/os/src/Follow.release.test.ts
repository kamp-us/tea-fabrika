import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect } from "effect";

import { picture, requests } from "./Follow.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { stream } from "./ScriptOrder.test-support.ts";
import { id, lab } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const program = Program.make("worker");

/** One name in one room, its rows saved by hand, and the two reads of a job there. */
const world = Effect.fnUntraced(function* (draw: { id: number; word: number; order: boolean }) {
  const f = yield* lab(draw, [program]);
  const p = commands(
    f.runner,
    { project: f.project, place: f.computer },
    [f.guest],
    [program],
    f.root,
    undefined,
    undefined,
    installation([program], new Map([[program, version(1)]])).executable,
  );
  const ask = (request: typeof Program.FollowRequest.Type) =>
    Effect.map(f.run(p.follow(request)), picture);
  const room = (yield* (yield* f.browser()).open("/public")).read;
  const jobs = Effect.map(f.run(p.inspect({ read: room })), (found) =>
    found.jobs.map((job) => [job.id, job.state]),
  );
  const release = (job: typeof Process.Id.Type) =>
    f.fact({ _tag: "released", process: f.name, id: job });
  /** A start that is saved and not yet answered. */
  const claim = Effect.fnUntraced(function* () {
    const to = { id: id(), name: f.name };
    const life = {
      id: to.id,
      process: f.name,
      journal: f.name + "#" + to.id,
      program: "worker",
      place: f.computer,
    };
    const request = JSON.stringify(["app", to.id]);
    yield* f.fact({
      ...life,
      _tag: "starting",
      version: version(1),
      room: "public",
      shutdown: 5,
      request,
    });
    return {
      ...to,
      begin: Effect.gen(function* () {
        yield* f.runner.append(stream(to), EntryId.make("opened:1"), {
          type: "opened",
          body: { record: { _tag: "opened", count: 1, id: "first" } },
        });
        yield* f.fact({ ...life, _tag: "started", pid: Process.Pid.make(crypto.randomUUID()) });
      }),
      refuse: f.fact({
        _tag: "answered",
        process: f.name,
        request,
        id: to.id,
        answer: { _tag: "not_started", reason: { _tag: "error", class: "denied" } },
      }),
    };
  });
  return { f, ask, jobs, claim, release };
});

for (const [late, begun] of [
  [false, false],
  [false, true],
  [true, false],
  [true, true],
] as const)
  it.effect.prop(
    "J9 a job that has not started is hidden only by its own release: " +
      (late ? "the earlier job is released late, " : "the earlier job is not released, ") +
      (begun ? "the new one has started" : "the new one has not started"),
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, ask, jobs, claim, release } = yield* world(draw);
        const old = yield* f.start("public", "worker", version(1));
        yield* f.fact({ _tag: "taken_over", pid: old.pid });
        const job = yield* claim();
        const early = requests(job, "early");
        const first = yield* ask(early.open);
        expect(first, "opened before the release").toMatchObject({
          _tag: "opened",
          steps: [{ id: job.id, activity: "starting" }],
        });
        if (late) yield* release(old.to.id);
        if (begun) yield* job.begin;
        const activity = begun ? "idle" : "starting";
        const steps = [{ id: job.id, activity }];
        expect(yield* ask(requests(job, "now").open), "opened now").toMatchObject({
          _tag: "opened",
          steps,
        });
        expect(yield* ask(early.next(first.through)), "the open follow's next page").toMatchObject({
          _tag: "updated",
          steps,
        });
        expect(yield* ask(early.open), "the first page again").toEqual(first);
        expect(yield* jobs, "the room's jobs").toEqual([[job.id, activity]]);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "J9 a start that was refused is read until its own release, and then only its saved pages are",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ask, jobs, claim, release } = yield* world(draw);
      const job = yield* claim();
      const steps = [{ id: job.id, activity: "starting" }];
      // Each follow asks for its next page once. A second ask would only replay the saved one.
      const follow = Effect.fnUntraced(function* (key: string) {
        const q = requests(job, key);
        const first = yield* ask(q.open);
        expect(first, "open " + key).toMatchObject({ _tag: "opened", steps });
        return { first, open: ask(q.open), next: ask(q.next(first.through)) };
      });
      const saved = yield* follow("saved");
      const atRelease = yield* follow("released");
      const atLater = yield* follow("later");
      const atStarted = yield* follow("started");
      expect(yield* jobs).toEqual([[job.id, "starting"]]);

      yield* job.refuse;
      yield* follow("refused");
      const page = yield* saved.next;
      expect(page, "refused, not yet released").toMatchObject({ _tag: "updated", steps });
      expect(yield* jobs).toEqual([[job.id, "starting"]]);

      const gone = { reason: "unavailable" };
      const hidden = Effect.fnUntraced(function* (when: string, open: typeof atRelease) {
        const fresh = ask(requests(job, "new-" + when).open);
        expect(yield* Effect.flip(fresh), "a new open, " + when).toMatchObject(gone);
        expect(yield* Effect.flip(open.next), "a next page, " + when).toMatchObject(gone);
      });
      yield* release(job.id);
      yield* hidden("released", atRelease);
      expect(yield* jobs).toEqual([]);
      expect(yield* saved.open, "the saved open").toEqual(saved.first);
      expect(yield* saved.next, "the saved next page").toEqual(page);

      const later = yield* claim();
      yield* hidden("later-starting", atLater);
      expect(yield* ask(requests(later, "its-own").open)).toMatchObject({
        _tag: "opened",
        steps: [{ id: later.id, activity: "starting" }],
      });
      expect(yield* jobs).toEqual([[later.id, "starting"]]);

      yield* later.begin;
      yield* hidden("later-started", atStarted);
      expect(yield* jobs).toEqual([[later.id, "idle"]]);
    }).pipe(Effect.scoped),
  depth,
);
