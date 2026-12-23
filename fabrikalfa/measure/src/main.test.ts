// The command as a person or an agent runs it, on a disk in memory, a stand-in for `gh`, and GitHub's real client over a
// stand-in `fetch`. R4 is the plan's law on ticket 4573, without the page.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Layer,
  Option,
  Path,
  PlatformError,
  Predicate,
  Schema,
  Stdio,
  Terminal,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { ChildProcessSpawner } from "effect/process";
import { TestClock, TestConsole } from "effect/testing";

import { DeliveryAnswer } from "./Delivery.ts";
import { disk } from "./Disk.test-support.ts";
import { program } from "./main.ts";
import { MARK, Merge, world } from "./World.test-support.ts";

const TOKEN = "gho_MARKEDTOKEN0123456789";
const FILE = "/people/one/.kalfa/measure/delivery.json";
const START = Date.parse("2026-12-10T00:00:00Z");
const DAY = 86_400_000;

type Gh = "signed in" | "signed out" | "missing";
const FAULTS = ["refused", "forbidden", "errors", "no network", "limited"] as const;
type Answer = "good" | (typeof FAULTS)[number];

/** One computer: what is on its disk, whether `gh` works, and how GitHub answers. */
const computer = (merges: ReadonlyArray<typeof Merge.Type>, gh: Gh = "signed in") => {
  const at = disk();
  const github = world({ start: START, merges, open: 2, cost: 9, left: 5000 });
  const sent: Array<{ readonly url: string; readonly authorization: string | null }> = [];
  const state: { answer: Answer; mostPoints: string } = { answer: "good", mostPoints: "400" };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = request.body === null ? undefined : await request.text();
    sent.push({ url: request.url, authorization: request.headers.get("authorization") });
    const reply = (json: Schema.Json, status = 200, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(json), {
        status,
        headers: { "content-type": "application/json", ...headers },
      });
    switch (state.answer) {
      case "good":
        return reply(github.http(request.url, body));
      case "refused":
        return reply({ message: `Bad credentials ${TOKEN} ${MARK}` }, 401);
      case "forbidden":
        return reply({ message: `Not for you ${TOKEN} ${MARK}` }, 403);
      case "errors":
        return request.url.endsWith("/graphql")
          ? reply({ data: null, errors: [{ type: MARK, message: `${MARK} ${TOKEN}` }] })
          : reply(github.http(request.url, body));
      case "limited":
        return reply({ message: MARK }, 403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": "1800000000",
        });
      default:
        throw new TypeError(`fetch failed ${TOKEN} ${MARK}`);
    }
  };

  const spawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.ChildProcessSpawner.of({
      ...ChildProcessSpawner.make(() => Effect.die(new Error("only `string` is used"))),
      string: () =>
        gh === "missing"
          ? Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
                pathOrDescriptor: "gh",
              }),
            )
          : Effect.succeed(gh === "signed in" ? `${TOKEN}\n` : ""),
    }),
  );

  const layer = Layer.mergeAll(
    at.layer,
    Path.layer,
    spawner,
    Stdio.layerTest({}),
    Layer.succeed(
      Terminal.Terminal,
      Terminal.make({
        columns: Effect.succeed(80),
        rows: Effect.succeed(24),
        size: Effect.die(new Error("no size")),
        readInput: Effect.die(new Error("no input")),
        readLine: Effect.die(new Error("no input")),
        display: () => Effect.void,
      }),
    ),
    FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))),
  );

  /** Runs the command at a time, with what it alone printed. */
  const run = (clock: number, ...args: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(clock);
      github.state.clock = clock;
      const [logged, errors] = [yield* TestConsole.logLines, yield* TestConsole.errorLines];
      const code = yield* program(args);
      // The console is one for the whole test, so what earlier runs printed is left out.
      const text = (lines: ReadonlyArray<unknown>, before: ReadonlyArray<unknown>) =>
        lines.slice(before.length).map(String).join("\n");
      return {
        code,
        out: text(yield* TestConsole.logLines, logged),
        err: text(yield* TestConsole.errorLines, errors),
      };
    }).pipe(
      Effect.provide([
        layer,
        ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: {
              HOME: "/people/one",
              KALFA_MEASURE_REPOSITORY: "o/r",
              KALFA_MEASURE_MOST_POINTS: state.mostPoints,
            },
          }),
        ),
      ]),
    );

  return { at, sent, state, run };
};

const NOW = START + 2 * DAY;
const merge: typeof Merge.Type = {
  gap: 7200,
  open: 4000,
  lag: 0,
  answer: "merge-ready",
  reason: "manual",
  ticket: true,
  commits: 2,
};
const twelve = Array.from({ length: 23 }, () => merge);

const readAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(DeliveryAnswer));

describe("R4, no text of a stranger, no name and no token leaves the read", () => {
  // Every way to fail is visited, with a file from before and without one.
  const cases = FAULTS.flatMap((fault) => [true, false].map((had) => ({ fault, had })));

  for (const { fault, had } of cases) {
    it.effect.prop(
      `neither in the file, nor in the answer, nor in an error: ${fault}, ${had ? "with" : "without"} a file`,
      {
        merges: Schema.Array(Merge).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
      },
      ({ merges }) =>
        Effect.gen(function* () {
          const mine = computer(merges);
          const seen: Array<string> = [];
          const args = ["delivery", "--json", "--refresh", "--window", "7d"];
          if (had) {
            const good = yield* mine.run(NOW, ...args);
            expect(good.code).toBe(0);
            expect(readAnswer(good.out).open.count).toBe(2);
            seen.push(good.out, good.err);
          }
          mine.state.answer = fault;
          const bad = yield* mine.run(NOW + 3_600_000, ...args);
          seen.push(bad.out, bad.err, ...mine.at.files.values());

          // The failure is told in one line, and in the answer when there is one.
          expect(bad.err).toContain("GitHub");
          expect(bad.code).toBe(had ? 0 : 1);
          if (had) {
            expect(readAnswer(bad.out).read.lastTry.failed).not.toBeNull();
          }
          // The token did go to GitHub, so this law could have seen it.
          expect(mine.sent.every(({ authorization }) => authorization === `Bearer ${TOKEN}`)).toBe(
            true,
          );
          for (const text of seen) {
            expect(text).not.toContain("MARKED");
          }
        }),
      { arbitrary: { runs: runsFor({ fast: 4, full: 40 }) } },
    );
  }
});

describe("C1, the command", () => {
  it.effect(
    "pinned: --json alone asks GitHub nothing, and says what to run when there is no file",
    () =>
      Effect.gen(function* () {
        const mine = computer(twelve);
        const empty = yield* mine.run(NOW, "delivery", "--json");

        expect(empty).toMatchObject({ code: 1, out: "" });
        expect(empty.err).toContain("pnpm measure delivery --json --refresh");
        expect(mine.sent).toEqual([]);

        const read = yield* mine.run(NOW, "delivery", "--json", "--refresh");
        const asked = mine.sent.length;
        const again = yield* mine.run(NOW + DAY, "delivery", "--json");

        expect(asked).toBeGreaterThan(0);
        expect(mine.sent).toHaveLength(asked);
        // A day later, "24 hours" still ends when GitHub was read.
        expect(again).toEqual({ ...read, err: again.err });
        expect(readAnswer(again.out).merged.pullRequests).toHaveLength(12);
        expect([...mine.at.files.keys()]).toEqual([FILE]);
      }),
  );

  it.effect("pinned: the window goes through one parser, and a bad one names the good forms", () =>
    Effect.gen(function* () {
      const mine = computer(twelve);
      yield* mine.run(NOW, "delivery", "--json", "--refresh", "--window", "7d");
      const some = yield* mine.run(
        NOW,
        "delivery",
        "--json",
        "--from",
        "2026-12-10T02:00:00Z",
        "--to",
        "2026-12-10T06:00:00Z",
      );
      expect(readAnswer(some.out).merged.pullRequests?.map(({ number }) => number)).toEqual([1, 2]);

      const bad = yield* mine.run(NOW, "delivery", "--json", "--window", "3w");
      expect(bad).toMatchObject({ code: 1, out: "" });
      expect(bad.err).toContain("--window 7d");

      const typo = yield* mine.run(NOW, "delivery", "--json", "--windw", "7d");
      expect(typo).toMatchObject({ code: 1, out: "" });
      expect(typo.err).toContain("--windw");
    }),
  );

  it.effect(
    "pinned: without --json it says in one line that the page is not there, and what to run",
    () =>
      Effect.gen(function* () {
        const mine = computer(twelve);
        const page = yield* mine.run(NOW, "delivery", "--refresh");

        expect(page).toMatchObject({ code: 1, out: "" });
        expect(page.err).toContain("page");
        expect(page.err).toContain("pnpm measure delivery --json");
        expect(page.err.trim().split("\n")).toHaveLength(1);
        expect(mine.sent).toEqual([]);
      }),
  );

  it.effect("pinned: gh missing or signed out is one line that says to run `gh auth login`", () =>
    Effect.gen(function* () {
      for (const gh of ["missing", "signed out"] as const) {
        const mine = computer(twelve, gh);
        const { code, out, err } = yield* mine.run(NOW, "delivery", "--json", "--refresh");

        expect({ code, out }).toEqual({ code: 1, out: "" });
        expect(err).toContain("gh auth login");
        expect(err.trim().split("\n")).toHaveLength(1);
        expect(mine.sent).toEqual([]);
        expect(mine.at.files.size).toBe(0);
      }
    }),
  );

  it.effect("pinned: a second --refresh within the gap answers from the file and says so", () =>
    Effect.gen(function* () {
      const mine = computer(twelve);
      const first = yield* mine.run(NOW, "delivery", "--json", "--refresh");
      const asked = mine.sent.length;
      const second = yield* mine.run(NOW + 60_000, "delivery", "--json", "--refresh");

      expect(mine.sent).toHaveLength(asked);
      expect(second.out).toBe(first.out);
      expect(second.err).toContain("measure.shortest-gap");
    }),
  );

  it.effect("pinned: it advises --refresh only when that would read more", () =>
    Effect.gen(function* () {
      const mine = computer(twelve);
      const ask = (clock: number, ...args: ReadonlyArray<string>) =>
        mine.run(clock, "delivery", "--json", ...args);
      yield* ask(NOW, "--refresh");

      // The file holds a day, and GitHub has the rest.
      const older = yield* ask(NOW, "--window", "7d");
      expect(older.err).toContain("not the whole window");
      expect(older.err).toContain("Add --refresh");
      const newer = yield* ask(NOW + DAY, "--from", "2026-12-11", "--to", "2026-12-13");
      expect(newer.err).toContain("Add --refresh");

      // Right after a read, asking for one is no help.
      const future = yield* ask(
        NOW + DAY,
        "--refresh",
        "--from",
        "2026-12-12",
        "--to",
        "2027-01-01",
      );
      expect(future.err).toContain("not the whole window");
      expect(future.err).not.toContain("--refresh");
      const again = yield* ask(NOW + DAY + 60_000, "--from", "2026-12-12", "--to", "2027-01-01");
      expect(again.err).not.toContain("--refresh");
      mine.state.answer = "no network";
      const failed = yield* ask(
        NOW + 2 * DAY,
        "--refresh",
        "--from",
        "2026-12-12",
        "--to",
        "2026-12-14",
      );
      expect(failed.err).toContain("not the whole window");
      expect(failed.err).not.toContain("--refresh");
      mine.state.answer = "good";

      // Before the days that are kept there is nothing to read, whatever is asked.
      yield* ask(NOW + 2 * DAY, "--refresh", "--from", "2026-11-01", "--to", "2026-12-14");
      const gone = yield* ask(NOW + 2 * DAY, "--from", "2026-11-01", "--to", "2026-12-12");
      expect(gone.err).toContain("not the whole window");
      expect(gone.err).toContain("measure.keep");
      expect(gone.err).not.toContain("--refresh");
    }),
  );

  it.effect("pinned: an answer from an old read says how old it is, and what is missing", () =>
    Effect.gen(function* () {
      const mine = computer(twelve);
      const ask = (clock: number, ...args: ReadonlyArray<string>) =>
        mine.run(clock, "delivery", "--json", ...args);
      const old = "2026-12-12T00:00:00.000Z";
      const fresh = yield* ask(NOW, "--refresh");
      expect(fresh.err).not.toContain("This answer is from");

      // A read that fails, and later the answer from the file alone: both are of the old read, and end 0.
      mine.state.answer = "no network";
      const failed = yield* ask(NOW + 3 * DAY, "--refresh");
      const later = yield* ask(NOW + 3 * DAY + 7_200_000);
      for (const [{ code, out, err }, age] of [
        [failed, "3d old"],
        [later, "3d 2h old"],
      ] as const) {
        expect(code).toBe(0);
        expect(readAnswer(out).window.covered).toBe(true);
        expect(err).toContain(old);
        expect(err).toContain(age);
        expect(err).toContain("missing");
      }

      // A read that spends its points in the middle of the gap says it too, and the one that ends it does not.
      mine.state.answer = "good";
      mine.state.mostPoints = "9";
      const short = yield* ask(NOW + 4 * DAY, "--refresh");
      expect(short.code).toBe(0);
      expect(short.err).toContain("4d old");
      mine.state.mostPoints = "400";
      const closed = yield* ask(NOW + 5 * DAY, "--refresh");
      expect(closed.err).not.toContain("This answer is from");
      expect((yield* ask(NOW + 5 * DAY + 60_000)).err).not.toContain("This answer is from");

      // A read that failed on an older day has the newest ones, so its answer is not old.
      mine.state.mostPoints = "27";
      const wide = yield* ask(
        NOW + 6 * DAY,
        "--refresh",
        "--from",
        "2026-12-04",
        "--to",
        "2026-12-18",
      );
      expect(wide.err).toContain("not read to the end");
      expect(readAnswer(wide.out).read.at).toEqual(DateTime.makeUnsafe(NOW + 6 * DAY));
      expect(wide.err).not.toContain("This answer is from");
    }),
  );

  it.effect("pinned: one answer is the only thing on standard output", () =>
    Effect.gen(function* () {
      const mine = computer(twelve);
      const { out } = yield* mine.run(NOW, "delivery", "--json", "--refresh");
      const parsed: unknown = JSON.parse(out);

      expect(Predicate.isObject(parsed)).toBe(true);
      expect(Option.isSome(Schema.decodeUnknownOption(DeliveryAnswer)(parsed))).toBe(true);
    }),
  );
});
