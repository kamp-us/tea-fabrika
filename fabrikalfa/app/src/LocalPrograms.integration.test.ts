// AC5 and the rest of T2 of ticket 4192, whole: push, build, queue and merge with the project's real programs in three real processes. A
// test types a person's lines in the project and reads what the hosts then hold. It carries nothing from one host to another.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Read } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import { CommitId } from "@kalfa/git/CommitId";
import { ChangeHosts } from "@kalfa/os";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { BRANCH, LINES, type Mode, Order, Seen } from "./LocalPrograms.process.test-support.ts";
import { reading } from "./SavedRows.test-support.ts";

const whole = Effect.gen(function* () {
  const s = yield* scene;
  const root = s.place.settings;
  const file = (name: string) => root + "/" + name;
  yield* s.child("builds");
  const queue = yield* s.child("queue");
  // Only to read what the hosts hold.
  const { host } = Context.get(yield* s.ready, ChangeHosts);
  const project = (mode: typeof Mode.Type, order: typeof Order.Type = []) =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/LocalPrograms.process.test-support.ts",
        mode,
        root,
        Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
        s.base,
        Schema.encodeSync(Order)(order),
      ],
      { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
  const tell = (name: string) => writeFileSync(file(name), "");
  const textOf = (name: string) =>
    existsSync(file(name)) ? readFileSync(file(name), "utf8") : undefined;
  const wrote = (name: string) =>
    until(
      name,
      Effect.suspend(() => {
        const error = textOf("error");
        return error === undefined ? Effect.succeed(textOf(name)) : Effect.die(error);
      }),
      (text) => text !== undefined,
      // A whole process starts and works before this.
      40,
    ).pipe(Effect.map(String));
  const seen = (mode: typeof Mode.Type) =>
    Effect.map(wrote(mode + ".json"), Schema.decodeUnknownSync(Seen));
  const checks = (commit: string) =>
    Effect.map(host.get(Read.Read.checks(repository, CommitId.make(commit))), ({ checks }) =>
      Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state])),
    );
  return { ...s, queue, project, wrote, seen, checks, go: () => tell("go"), tell };
});

// Plants: install `deliver` without the rows that let it queue; install `review` for a project without a reviewer.
it.live(
  "AC5: a pushed change is built, queued and merged with the project killed after it was queued, and its delivery is told once",
  () =>
    law(
      Effect.gen(function* () {
        const { base, queue, child, project, wrote, seen, checks, go, bare } = yield* whole;
        const asking = yield* project("green");
        const commit = yield* wrote("built");
        yield* until("the checks", checks(commit), ({ tests }) => tests === "Passed");
        // The project is to die between the entry and the merge, so nobody merges yet.
        yield* queue.kill();
        go();
        const asked = yield* seen("green");
        expect(asked.built).toMatchObject({ name: "passed", data: { commit } });
        expect(asked.shown).toMatchObject({ look: { _tag: "queued", commit } });
        const four = [
          ci.Check,
          ci.Observe,
          changerequest.Publish,
          changerequest.Outcome,
          changerequest.Outside,
          deliver.Follow,
          reader.Follow,
        ].map(({ key }) => key);
        expect(asked.ports).toEqual([...four, review.Review.key].toSorted());
        const names = ["changerequest", "ci", "deliver", "work/read_change_request"];
        const programs = names.map((name) => "/packs/fabrika/" + name);
        const reviewed = [...programs, "/packs/fabrika/review"].toSorted();
        expect(asked).toMatchObject({ programs: reviewed, versions: reviewed });
        yield* asking.kill({ killSignal: "SIGKILL" });
        expect(bare("rev-parse", "main")).toBe(base);

        yield* child("queue");
        const merged = yield* until(
          "the merge",
          Effect.sync(() => bare("rev-parse", "main")),
          (head) => head !== base,
        );
        expect(bare("rev-list", "--parents", "-1", "main")).toBe([merged, base, commit].join(" "));
        yield* project("back");
        const told = yield* seen("back");
        // It came back without a reviewer, and the four others are as before.
        expect(told).toMatchObject({ ports: four.toSorted(), programs, versions: programs });
        expect(told.events).toMatchObject([
          { _tag: "event", name: "landed", data: { commit: merged } },
        ]);
        expect(told.events).toHaveLength(1);
        expect(told.shown).toMatchObject({ look: { _tag: "landed", commit: merged } });
        expect(bare("rev-parse", "main")).toBe(merged);
      }),
    ),
);

// Plant: read only the rows this process saved.
it.live(
  "N12 scenario: an edit that was checked before its project was killed is published by the project's next process",
  () =>
    law(
      Effect.gen(function* () {
        const { base, project, wrote, seen, bare } = yield* whole;
        const first = yield* project("checked");
        const { commits } = JSON.parse(yield* wrote("ready"));
        yield* first.kill({ killSignal: "SIGKILL" });
        expect(bare("for-each-ref", "refs/heads/" + BRANCH)).toBe("");
        yield* project("publish");
        const { events } = yield* seen("publish");
        const commit = bare("rev-parse", BRANCH);
        expect(events).toMatchObject([{ _tag: "event", name: "pushed", data: { commit } }]);
        expect(bare("rev-list", base + ".." + BRANCH)).toBe(commit);
        expect(bare("rev-parse", BRANCH + "^{tree}")).toBe(
          bare("rev-parse", commits[0] + "^{tree}"),
        );
      }),
    ),
);

// Plants: start the rounds only from a live question; look at nothing whose end is saved already.
for (const [first, mode] of [
  ["the stop", "stop"],
  ["the merge", "stop"],
  ["the stop, whose round had begun", "stop, one round"],
] as const)
  it.live(
    `LW1 scenario: a typed stop of a queued change whose project is killed right after is finished by the project that comes back, with nobody there, when ${first} comes first`,
    () =>
      law(
        Effect.gen(function* () {
          const { base, place, queue, child, project, wrote, seen, checks, go, bare, tell } =
            yield* whole;
          const asking = yield* project(mode);
          const commit = yield* wrote("built");
          yield* until("the checks", checks(commit), ({ tests }) => tests === "Passed");
          yield* queue.kill();
          go();
          yield* wrote("queued");
          const file = yield* Effect.acquireRelease(
            Effect.sync(() => new DatabaseSync(place.changes, { timeout: 5_000 })),
            (db) => Effect.sync(() => db.close()),
          );
          // Nobody can write to the host now, so the round that began cannot take the entry out.
          if (mode !== "stop") file.exec("BEGIN IMMEDIATE");
          tell("stop");
          const asked = yield* seen(mode);
          const its = `1 (${commit.slice(0, 7)})`;
          expect(asked.says).toEqual([
            `Change ${its} is queued.`,
            "Stop tries to take it out. It may still merge.",
          ]);
          const open = ["found", "asked", "answered"];
          expect(asked.rows).toEqual(mode === "stop" ? open : [...open, "leaving"]);
          yield* asking.kill({ killSignal: "SIGKILL" });
          if (mode !== "stop") file.exec("ROLLBACK");
          const states = () =>
            file
              .prepare("SELECT row ->> '$._tag' AS state FROM queue_entries")
              .all()
              .map(({ state }) => state);
          expect(states()).toEqual(["Queued"]);
          const head = Effect.sync(() => bare("rev-parse", "main"));
          const merge = first === "the merge";
          if (merge) yield* child("queue");
          const merged = merge ? yield* until("the merge", head, (at) => at !== base) : base;

          yield* project("ended");
          const told = yield* seen("ended");
          expect(told.says).toEqual([
            merge
              ? `Change ${its} merged first, as ${merged.slice(0, 7)}.`
              : `Change ${its} is out of the queue. It did not merge.`,
          ]);
          expect(told.rows).toEqual(
            merge ? [...open, "leaving", "landed"] : [...open, "leaving", "left"],
          );
          if (!merge) {
            expect(states()).toEqual(["Withdrawn"]);
            yield* child("queue");
            // The queue looks again and again by now.
            yield* Effect.sleep("2 seconds");
          }
          expect(yield* head).toBe(merged);
        }),
      ),
  );

const order = Arbitrary.array(Arbitrary.schema(Schema.Finite), {
  minLength: LINES.length,
  maxLength: LINES.length,
}).pipe(
  Arbitrary.map((keys) =>
    LINES.toSorted((a, b) => keys[LINES.indexOf(a)]! - keys[LINES.indexOf(b)]!),
  ),
);
// Plants: copy the second build of a commit as passed; let both `deliver` and the host pass over a failed check.
it.live.prop(
  "T2 whole: every line the three programs take, in any order after a failed build, leaves its check failed and its commit out of the queue, and a program's own word from a person is refused",
  { order },
  ({ order }) =>
    law(
      Effect.gen(function* () {
        const { base, place, project, wrote, seen, checks, go, bare } = yield* whole;
        yield* project("red", order);
        const commit = yield* wrote("built");
        const red = { lint: "Passed", tests: "Failed" };
        yield* until("the checks", checks(commit), ({ tests }) => tests === "Failed");
        go();
        const asked = yield* seen("red");
        expect(asked.built).toMatchObject({ name: "failed" });
        expect(asked.shown).toMatchObject({
          look: { _tag: "waiting", missing: [{ _tag: "checks", names: ["tests"] }] },
        });
        expect(asked.forged).toBe("refused");
        // The second build of the commit is over, and each program has looked again.
        yield* Effect.sleep("1 second");
        expect(yield* checks(commit)).toEqual(red);
        const file = reading(place.changes);
        expect(file.prepare("SELECT position FROM queue_entries").all()).toEqual([]);
        file.close();
        expect(bare("rev-parse", "main")).toBe(base);
        const pushed = bare("rev-parse", BRANCH);
        expect(bare("rev-parse", pushed + "^")).toBe(commit);
        expect(yield* checks(pushed), "nobody asked for its build").toEqual({});
      }),
    ),
  // The second of these orders has `check`, then `ready`, then `push`: the commit is still the newest when `ready` comes. Each order starts
  // three processes of its own, so together they need more than one test's usual minute.
  { arbitrary: { seed: 4192, runs: runsFor({ fast: 3, full: 5 }) }, timeout: 180_000 },
);
