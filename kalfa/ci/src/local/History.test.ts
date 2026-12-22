// What another process reads of a build host's file: every state each build was told in, by position, and the commands the host runs (ticket 4192).
// The expected rows come from the moves the test makes, never from the store.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Context, Effect, Exit, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import type { JobName } from "../Build.ts";
import {
  asBuildId,
  between,
  buildText,
  commitsFrom,
  HEX,
  ID_CHARS,
  pick,
  text,
  toJob,
} from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import type { HostError } from "../Errors.ts";
import { Start } from "../Slots.ts";
import * as Local from "./index.ts";
import { client, connect, exited, platform, poll, signal } from "./LocalBuildHost.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 10, full: 100 }) } };
const tick = TestClock.adjust(poll);
const NAMES = ["constructor", "check", "LiNt", "test.3", "7"];
const FILE = "file:history?mode=memory&cache=shared";

const failed = <A>(call: Effect.Effect<A, HostError>) =>
  Effect.map(Effect.exit(call), (exit) => Option.getOrUndefined(Exit.findErrorOption(exit))?._tag);

it("T3 type: the history of a build host is two reads, and nothing that starts, cancels or writes a build", () => {
  expectTypeOf<keyof Local.History>().toEqualTypeOf<"after" | "commands">();
});

const moves = Arbitrary.array(
  Arbitrary.all({
    at: between(0, 2),
    jobs: Arbitrary.array(pick(NAMES), { minLength: 1, maxLength: 4 }),
    ending: pick(["ended", "red", "canceled", "lost", "waiting"]),
  }),
  { minLength: 1, maxLength: 6 },
);

// Plants: order by the build's id; give the state without its request; read from the position itself; read the builds' newest rows instead of the changes.
it.effect.prop(
  "H1 every state a build was told in is read once, in order, with its commit and jobs, from any position and after a reopen",
  { id: text(ID_CHARS, 1, 30), pool: text(HEX, 40, 100), moves, from: between(0, 12) },
  ({ id, pool, moves: drawn, from }) =>
    Effect.gen(function* () {
      const commits = commitsFrom(pool, 3);
      const db = yield* connect(FILE);
      const { after } = yield* Local.history({ database: yield* connect(FILE) });
      const host = Context.get(yield* Layer.build(client(db, new Set(commits))), BuildHost);

      expect(yield* after(0), "no build yet").toEqual([]);

      const expected: Array<{ request: object; state: object }> = [];

      for (const [index, move] of drawn.entries()) {
        const jobs = [...new Set(move.jobs)].map(toJob);
        // Later builds have ids that sort first.
        const build = asBuildId(buildText(`${id}.${9 - index}`));
        const commit = Arr.getUnsafe(commits, move.at);

        if (!Arr.isReadonlyArrayNonEmpty(jobs)) {
          return yield* Effect.die("a build has a job");
        }

        const request = { build, commit, jobs };
        yield* host.start(build, commit, jobs);
        expected.push({ request, state: { _tag: "HostRunning", build } });

        if (move.ending === "waiting") {
          // Taken by a host that died before its first job, so no later host runs it and nothing more is told.
          db.run("UPDATE builds SET claimed=1 WHERE id=?", [build]);
          continue;
        }

        if (move.ending === "canceled") {
          const work = new Start({ build, commit, jobs });
          yield* host.cancel(Option.getOrThrow(yield* host.lookup?.(work) ?? Effect.succeedNone));
          expected.push({ request, state: { _tag: "HostCanceled", build } });
          continue;
        }

        const server = yield* platform({
          job: (job) => ({
            status: Effect.succeed(
              move.ending === "lost"
                ? signal
                : exited(move.ending === "red" && job === jobs[0] ? 3 : 0),
            ),
          }),
        }).serve(db, jobs);
        yield* tick;
        yield* Fiber.interrupt(server);

        if (move.ending !== "lost") {
          expected.push({
            request,
            state: {
              _tag: "HostEnded",
              build,
              jobs: Object.fromEntries(
                jobs.map((job) => [
                  job,
                  move.ending === "red" && job === jobs[0] ? "failed" : "passed",
                ]),
              ),
            },
          });
        }
      }

      const all = yield* after(0);
      expect(all).toMatchObject(expected);
      expect(all).toHaveLength(expected.length);

      const positions = all.map((row) => row.position);
      expect(
        positions.every((each, index) => each > (positions[index - 1] ?? 0)),
        "each position is above the one before",
      ).toBe(true);

      const cut = Math.min(from, all.length);
      const reopened = yield* Local.history({ database: yield* connect(FILE) });
      expect(yield* reopened.after(positions[cut - 1] ?? 0), "from a position").toEqual(
        all.slice(cut),
      );
      expect(yield* after(positions.at(-1) ?? 0), "from the last").toEqual([]);
    }),
  check,
);

const lists = Arbitrary.array(
  Arbitrary.array(pick(NAMES), { minLength: 1, maxLength: 4 }).pipe(
    Arbitrary.map((names) => [...new Set(names)]),
  ),
  { minLength: 1, maxLength: 3 },
);
const runs = (jobs: ReadonlyArray<JobName>) =>
  Option.some(new Map(jobs.map((job) => [job, [job, "one argument"]])));

// Plants: save the commands of the first start for good; save them as the host stops.
it.effect.prop(
  "H2 a reader sees the commands the build host said when it last started, and none before it ever did",
  { lists },
  ({ lists: drawn }) =>
    Effect.gen(function* () {
      const db = yield* connect(FILE);
      const { commands } = yield* Local.history({ database: yield* connect(FILE) });
      yield* Layer.build(client(db, new Set()));
      expect(yield* commands, "a project that opened the file is no build host").toEqual(
        Option.none(),
      );

      for (const names of drawn) {
        const jobs = names.map(toJob);
        const server = yield* platform({ job: () => undefined }).serve(db, jobs);
        yield* tick;
        expect(yield* commands, "while it runs").toEqual(runs(jobs));
        yield* Fiber.interrupt(server);
        expect(yield* commands, "after it stopped").toEqual(runs(jobs));
      }
    }),
  check,
);

// The two tables as main made them before this ticket, so a file from then is what the law opens.
const OLD = [
  "CREATE TABLE builds(id TEXT PRIMARY KEY, evidence TEXT NOT NULL, changed INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, canceling INTEGER NOT NULL DEFAULT 0) STRICT",
  "CREATE TABLE changes(position INTEGER PRIMARY KEY, id TEXT NOT NULL, evidence TEXT NOT NULL) STRICT",
  "CREATE INDEX changes_by_build ON changes(id)",
];

// Plants: require the new table; make the tables anew in an old file; read a broken row as none.
it.effect.prop(
  "H3 format: a file from before the commands opens with its builds, a broken row fails, and a file that lost a first table does not open",
  {
    id: text(ID_CHARS, 1, 30),
    pool: text(HEX, 40, 100),
    broken: pick(["", "[]", '{"lint":[]}', '{"li nt":["x"]}', '{"lint":"x"}']),
    lost: pick(["builds", "changes"]),
  },
  ({ id, pool, broken, lost }) =>
    Effect.gen(function* () {
      const db = yield* connect(FILE);
      for (const statement of OLD) db.run(statement, []);
      const build = asBuildId(buildText(id));
      const commit = Arr.getUnsafe(commitsFrom(pool, 1), 0);
      const evidence = JSON.stringify({
        request: { build, commit, jobs: ["check"] },
        actual: commit,
        outcomes: { check: { _tag: "Exited", code: 0 } },
        state: {
          _tag: "HostEnded",
          build,
          at: "2026-12-22T00:00:00.000Z",
          jobs: { check: "passed" },
        },
      });
      db.run("INSERT INTO builds VALUES(?,?,?,1,0)", [build, evidence, 1]);
      db.run("INSERT INTO changes VALUES(?,?,?)", [4, build, evidence]);

      const { after, commands } = yield* Local.history({ database: yield* connect(FILE) });
      expect(yield* after(0)).toMatchObject([
        { position: 4, request: { build, commit, jobs: ["check"] }, state: { _tag: "HostEnded" } },
      ]);
      expect(yield* commands).toEqual(Option.none());

      const server = yield* platform({ job: () => undefined }).serve(db, [toJob("check")]);
      yield* tick;
      yield* Fiber.interrupt(server);
      expect(yield* commands).toEqual(runs([toJob("check")]));
      expect(yield* after(0), "its builds stay").toHaveLength(1);

      db.run("UPDATE host SET commands=?", [broken]);
      expect(yield* failed(commands), "a broken row is never none").toBe("HostError");

      db.run("UPDATE changes SET evidence='{}'", []);
      expect(yield* failed(after(0)), "nor is a broken change left out").toBe("HostError");

      db.run(`DROP TABLE ${lost}`, []);
      expect(yield* failed(Local.history({ database: yield* connect(FILE) }))).toBe("HostError");
    }),
  check,
);
