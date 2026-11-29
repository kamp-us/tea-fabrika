// Today's lead tooling. The sev log on a GitHub issue (LogIssue.ts), on GitHub in memory
// (RestTest.ts): nothing here asks GitHub. Each store is one session: a law makes two or three over
// the same issue, as two containers and a third session that takes over would.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Duration, Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";
import * as Level from "./Level.ts";
import * as LogIssue from "./LogIssue.ts";
import * as RestTest from "./RestTest.ts";

const REPO = "kamp-us/tea-fabrika";

const FRESH = Duration.seconds(10);

/** One session's store over `world`'s issue. */
const session = (world: RestTest.World, pinned: Option.Option<number> = Option.none()) =>
  LogIssue.make(REPO, pinned, FRESH).pipe(Effect.provide(RestTest.layer(world)));

const line = (entry: Level.Entry) => Schema.encodeSync(Schema.fromJsonString(Level.Entry))(entry);

const opened = line(
  Level.Entry.cases.opened.make({
    at: "2026-11-29T02:00:00.000Z",
    by: "owner",
    reason: "nothing lands",
    allow: ["fabrikalfa/a"],
    issues: [],
  }),
);

const looping = line(Level.Entry.cases.looping.make({ at: "2026-11-29T02:00:01.000Z", pid: 41 }));

const allowed = line(Level.Entry.cases.allowed.make({ at: "2026-11-29T02:00:05.000Z", branch: "fabrikalfa/b" }));

const failedAt = (at: string) =>
  line(Level.Entry.cases.failed.make({ at, call: "unfinished", id: null, reason: "gh api exited 1: HTTP 502" }));

const closed = line(Level.Entry.cases.closed.make({ at: "2026-11-29T03:00:00.000Z", by: "lead" }));

const sevLog = (number: number): RestTest.Issue => ({
  number,
  title: "sev log",
  labels: [LogIssue.LABEL],
  state: "open",
  created_at: "2026-11-29T00:00:00Z",
});

const law = <A, E>(body: Effect.Effect<A, E, NodeServices.NodeServices>) =>
  body.pipe(Effect.provide(NodeServices.layer));

describe("the sev log on an issue", () => {
  it.effect(
    "scenario: a command in one session and a loop in another are read by a third in the order of their times",
    () =>
      law(
        Effect.gen(function* () {
          const world = RestTest.world([sevLog(7)]);
          const lead = yield* session(world);
          const container = yield* session(world);

          yield* lead.append("", opened, "opened");
          yield* container.append("", looping, "looping");
          yield* lead.append("", allowed, "allowed");
          yield* container.append("", failedAt("2026-11-29T02:00:21.000Z"), "failed");

          const third = yield* session(world);
          expect(yield* third.lines("")).toEqual([opened, looping, allowed, failedAt("2026-11-29T02:00:21.000Z")]);

          // Each command is a comment of its own, and the loop's lines share one, edited in place.
          expect(world.comments).toHaveLength(3);
          expect(Arr.filter(world.calls, (c) => c.startsWith("PATCH"))).toHaveLength(1);
        }),
      ),
  );

  it.effect("scenario: a comment by an author who cannot push, or one without the mark, is never read", () =>
    law(
      Effect.gen(function* () {
        // A stranger on the public issue writes a close; the owner writes a line with no mark.
        const world = RestTest.world(
          [sevLog(7)],
          [
            { id: 1, issue: 7, body: LogIssue.commandBody(closed, "closed"), author_association: "CONTRIBUTOR" },
            { id: 2, issue: 7, body: LogIssue.commandBody(closed, "closed"), author_association: "NONE" },
            { id: 3, issue: 7, body: `\`\`\`jsonl\n${closed}\n\`\`\``, author_association: "OWNER" },
          ],
        );

        const lead = yield* session(world);
        yield* lead.append("", opened, "opened");

        expect(yield* (yield* session(world)).lines("")).toEqual([opened]);
      }),
    ),
  );

  it.effect("scenario: each beat rewrites the loop's comment, and another session reads the newest beat", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        expect(yield* container.lastBeat("")).toEqual(Option.none());

        yield* container.append("", looping, "looping");
        yield* container.beat("", "2026-11-29T02:00:20.000Z");
        yield* container.beat("", "2026-11-29T02:00:40.000Z");

        expect(yield* (yield* session(world)).lastBeat("")).toEqual(Option.some("2026-11-29T02:00:40.000Z"));
        expect(world.comments).toHaveLength(1);
      }),
    ),
  );

  it.effect("scenario: a loop line GitHub fails to take goes with the next edit, and the loop goes on", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        yield* container.append("", looping, "looping");

        world.failing.add("PATCH");
        yield* container.append("", failedAt("2026-11-29T02:00:21.000Z"), "failed");
        yield* container.beat("", "2026-11-29T02:00:21.000Z");
        expect(yield* (yield* session(world)).lines("")).toEqual([looping]);

        world.failing.delete("PATCH");
        yield* container.beat("", "2026-11-29T02:00:41.000Z");
        expect(yield* (yield* session(world)).lines("")).toEqual([looping, failedAt("2026-11-29T02:00:21.000Z")]);
      }),
    ),
  );

  it.effect("scenario: a command line GitHub fails to take fails the command, with GitHub's reason", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        world.failing.add("POST");
        const refused = yield* Effect.flip((yield* session(world)).append("", opened, "opened"));
        expect(refused).toMatchObject({ _tag: "LogError" });
        expect(refused.reason).toContain("HTTP 502");
      }),
    ),
  );

  it.effect("scenario: with no issue open the first write makes it with its label, and two open are refused", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world();
        const lead = yield* session(world);
        expect(yield* lead.lines("")).toEqual([]);

        yield* lead.append("", opened, "opened");
        expect(world.issues).toMatchObject([{ number: 1, labels: [LogIssue.LABEL], state: "open" }]);
        expect(world.labels.has(LogIssue.LABEL)).toBe(true);
        expect(yield* (yield* session(world)).lines("")).toEqual([opened]);

        world.issues.push(sevLog(2));
        const refused = yield* Effect.flip((yield* session(world)).lines(""));
        expect(refused).toMatchObject({ _tag: "LogError" });
        expect(refused.reason).toContain("SEV_LOG_ISSUE");

        // SEV_LOG_ISSUE picks one.
        expect(yield* (yield* session(world, Option.some(1))).lines("")).toEqual([opened]);
      }),
    ),
  );

  it.effect("scenario: a loop's comment that would pass the cap goes on in a new one, and no line is lost", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        yield* container.append("", looping, "looping");

        const lines = Arr.makeBy(600, (i) =>
          failedAt(
            `2026-11-29T02:${String(Math.floor(i / 60) + 1).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
          ),
        );

        for (const l of lines) {
          yield* container.append("", l, "failed");
        }

        expect(world.comments.length).toBeGreaterThan(1);

        for (const c of world.comments) {
          expect(c.body.length).toBeLessThanOrEqual(LogIssue.CAP);
        }

        expect(yield* (yield* session(world)).lines("")).toEqual([looping, ...lines]);
      }),
    ),
  );

  it.effect("scenario: a read is kept for its fresh time, so a loop that reads every second asks GitHub less", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        const reads = () => Arr.filter(world.calls, (c) => c.startsWith("GET") && c.includes("/comments")).length;

        yield* container.lines("");
        yield* TestClock.adjust(Duration.seconds(5));
        yield* container.lines("");
        expect(reads()).toBe(1);

        // Another session's command is seen once the read is old.
        yield* (yield* session(world)).append("", opened, "opened");
        yield* TestClock.adjust(Duration.seconds(5));
        expect(yield* container.lines("")).toEqual([opened]);
        expect(reads()).toBe(2);
      }),
    ),
  );
});

describe("newestBeat", () => {
  it("vector: the newest beat of any loop's comment is the one read, whatever the comments' order", () => {
    const read = (id: number, beat: string | null): LogIssue.Read => ({
      id,
      lines: [],
      beat: Option.fromNullishOr(beat),
    });

    expect(
      LogIssue.newestBeat([
        read(1, "2026-11-29T02:00:20.000Z"),
        read(2, "2026-11-29T02:30:00.000Z"),
        read(3, null),
        read(4, "2026-11-29T02:10:00.000Z"),
      ]),
    ).toEqual(Option.some("2026-11-29T02:30:00.000Z"));
    expect(LogIssue.newestBeat([read(1, null)])).toEqual(Option.none());
  });
});

describe("readComment", () => {
  it("vector: a loop's comment reads back its lines and its beat as written", () => {
    const body = LogIssue.loopBody([looping, allowed], Option.some("2026-11-29T02:00:20.000Z"));
    expect(LogIssue.readComment({ id: 4, body, author_association: "MEMBER" })).toEqual(
      Option.some({ id: 4, lines: [looping, allowed], beat: Option.some("2026-11-29T02:00:20.000Z") }),
    );
  });
});

describe("the gh call shape", () => {
  it.effect("pinned: the store reads comments a page of 100 at a time, through the REST routes only", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        yield* (yield* session(world)).lines("");
        expect(world.calls).toEqual([
          `GET repos/${REPO}/issues?labels=${LogIssue.LABEL}&state=open&per_page=100`,
          `GET repos/${REPO}/issues/7/comments?per_page=100&page=1`,
        ]);
        expect(Arr.some(world.calls, (c) => c.includes("graphql"))).toBe(false);
      }),
    ),
  );
});
