// Today's lead tooling. The sev log on a GitHub issue (LogIssue.ts), on GitHub in memory
// (RestTest.ts): nothing here asks GitHub. Each store is one session: a law makes two or three over
// the same issue, as two containers and a third session that takes over would.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Duration, Effect, Option, Order, Schema } from "effect";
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
          expect(yield* third.lines("", false)).toEqual([
            opened,
            looping,
            allowed,
            failedAt("2026-11-29T02:00:21.000Z"),
          ]);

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
            RestTest.comment(1, 7, LogIssue.commandBody(closed, "closed"), "CONTRIBUTOR"),
            RestTest.comment(2, 7, LogIssue.commandBody(closed, "closed"), "NONE"),
            RestTest.comment(3, 7, `\`\`\`jsonl\n${closed}\n\`\`\``, "OWNER"),
          ],
        );

        const lead = yield* session(world);
        yield* lead.append("", opened, "opened");

        expect(yield* (yield* session(world)).lines("", false)).toEqual([opened]);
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
        expect(yield* (yield* session(world)).lines("", false)).toEqual([looping]);

        world.failing.delete("PATCH");
        yield* container.beat("", "2026-11-29T02:00:41.000Z");
        expect(yield* (yield* session(world)).lines("", false)).toEqual([
          looping,
          failedAt("2026-11-29T02:00:21.000Z"),
        ]);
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
        expect(yield* lead.lines("", false)).toEqual([]);

        yield* lead.append("", opened, "opened");
        expect(world.issues).toMatchObject([{ number: 1, labels: [LogIssue.LABEL], state: "open" }]);
        expect(world.labels.has(LogIssue.LABEL)).toBe(true);
        expect(yield* (yield* session(world)).lines("", false)).toEqual([opened]);

        world.issues.push(sevLog(2));
        const refused = yield* Effect.flip((yield* session(world)).lines("", false));
        expect(refused).toMatchObject({ _tag: "LogError" });
        expect(refused.reason).toContain("SEV_LOG_ISSUE");

        // SEV_LOG_ISSUE picks one.
        expect(yield* (yield* session(world, Option.some(1))).lines("", false)).toEqual([opened]);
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

        // Each rolled comment is placed on GitHub's clock by its own first line, so only the set is pinned here.
        const read = yield* (yield* session(world)).lines("", false);
        expect(read).toHaveLength(lines.length + 1);
        expect([...read].sort()).toEqual([looping, ...lines].sort());
      }),
    ),
  );

  it.effect("scenario: a read is kept for its fresh time, so a loop that reads every second asks GitHub less", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        const reads = () => Arr.filter(world.calls, (c) => c.startsWith("GET") && c.includes("/comments")).length;

        yield* container.lines("", false);
        yield* TestClock.adjust(Duration.seconds(5));
        yield* container.lines("", false);
        expect(reads()).toBe(1);

        // Another session's command is seen once the read is old.
        yield* (yield* session(world)).append("", opened, "opened");
        yield* TestClock.adjust(Duration.seconds(5));
        expect(yield* container.lines("", false)).toEqual([opened]);
        expect(reads()).toBe(2);
      }),
    ),
  );
});

describe("newestBeat", () => {
  it("vector: the newest beat of any loop's comment is the one read, whatever the comments' order", () => {
    const read = (id: number, beat: string | null): LogIssue.Read => ({
      id,
      loop: true,
      lines: [],
      beat: Option.fromNullishOr(beat),
      created: null,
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
    expect(LogIssue.readComment(RestTest.comment(4, 7, body, "MEMBER", "2026-11-29T02:00:02Z"))).toEqual(
      Option.some({
        id: 4,
        loop: true,
        lines: [looping, allowed],
        beat: Option.some("2026-11-29T02:00:20.000Z"),
        created: Date.parse("2026-11-29T02:00:02Z"),
      }),
    );
  });
});

describe("the gh call shape", () => {
  it.effect("pinned: the store reads comments a page of 100 at a time, through the REST routes only", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        yield* (yield* session(world)).lines("", false);
        expect(world.calls).toEqual([
          `GET repos/${REPO}/issues?labels=${LogIssue.LABEL}&state=all&per_page=100`,
          `GET repos/${REPO}/issues/7/comments?per_page=100&page=1`,
        ]);
        expect(Arr.some(world.calls, (c) => c.includes("graphql"))).toBe(false);
      }),
    ),
  );
});

describe("the fix round's laws", () => {
  it.effect(
    "scenario: a line whose edit failed before its comment rolled over is sent with the next edit, and no line is lost",
    () =>
      law(
        Effect.gen(function* () {
          const world = RestTest.world([sevLog(7)]);
          const container = yield* session(world);
          yield* container.append("", looping, "looping");

          const at = (i: number) =>
            `2026-11-29T02:${String(Math.floor(i / 60) + 1).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`;

          const sent: Array<string> = [looping];
          let i = 0;

          // Fill the first comment until two more lines would not fit.
          while (
            LogIssue.loopBody([...sent, failedAt(at(i)), failedAt(at(i + 1))], Option.none()).length <= LogIssue.CAP
          ) {
            sent.push(failedAt(at(i)));
            yield* container.append("", failedAt(at(i)), "failed");
            i += 1;
          }

          // One more line fits, but its edit fails; the line after it rolls into a new comment.
          const lost = failedAt(at(i));
          world.failing.add("PATCH");
          yield* container.append("", lost, "failed");
          world.failing.delete("PATCH");
          yield* container.append("", failedAt(at(i + 1)), "failed");

          expect(world.comments).toHaveLength(2);
          const read = yield* (yield* session(world)).lines("", false);
          expect(read).toContain(lost);
          expect(read).toHaveLength(sent.length + 2);
        }),
      ),
  );

  it.effect(
    "scenario: command lines are ordered by GitHub's clock, so a machine whose clock runs behind cannot put its line before the open",
    () =>
      law(
        Effect.gen(function* () {
          const world = RestTest.world([sevLog(7)]);
          yield* (yield* session(world)).append("", opened, "opened");

          // A second session's clock runs ten minutes behind: its allow says 01:50, written after the open.
          const behind = line(
            Level.Entry.cases.allowed.make({ at: "2026-11-29T01:50:05.000Z", branch: "fabrikalfa/b" }),
          );

          yield* (yield* session(world)).append("", behind, "allowed");

          expect(yield* (yield* session(world)).lines("", false)).toEqual([opened, behind]);
        }),
      ),
  );

  it.effect("scenario: a loop's lines are placed on GitHub's clock by how far its machine's clock is from it", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        world.clock = Date.parse("2026-11-29T02:00:00Z");
        // The loop's machine runs an hour behind: its own times say 01:00.
        const container = yield* session(world);

        const ahead = (at: string) =>
          line(
            Level.Entry.cases.failed.make({ at, call: "unfinished", id: null, reason: "gh api exited 1: HTTP 502" }),
          );

        yield* container.append(
          "",
          line(Level.Entry.cases.looping.make({ at: "2026-11-29T01:00:00.000Z", pid: 9 })),
          "looping",
        );
        world.clock = Date.parse("2026-11-29T02:00:30Z");
        yield* (yield* session(world)).append("", allowed, "allowed");
        yield* container.append("", ahead("2026-11-29T01:00:40.000Z"), "failed");

        const read = yield* (yield* session(world)).lines("", false);
        expect(read.indexOf(allowed)).toBeLessThan(read.indexOf(ahead("2026-11-29T01:00:40.000Z")));
      }),
    ),
  );

  it.prop(
    "property: the lines read are the same whatever order GitHub lists the comments in",
    { seed: Schema.Array(Schema.Int).check(Schema.isMinLength(6), Schema.isMaxLength(6)) },
    ({ seed }) => {
      const comments = [
        RestTest.comment(1, 7, LogIssue.commandBody(opened, "opened"), "OWNER", "2026-11-29T02:00:00Z"),
        RestTest.comment(
          2,
          7,
          LogIssue.loopBody([looping, failedAt("2026-11-29T02:00:21.000Z")], Option.none()),
          "MEMBER",
          "2026-11-29T02:00:01Z",
        ),
        RestTest.comment(3, 7, LogIssue.commandBody(allowed, "allowed"), "OWNER", "2026-11-29T02:00:05Z"),
        RestTest.comment(4, 7, LogIssue.commandBody(closed, "closed"), "COLLABORATOR", "2026-11-29T03:00:00Z"),
      ];

      const reads = Arr.getSomes(Arr.map(comments, LogIssue.readComment));

      const shuffled = Arr.map(
        Arr.sort(
          Arr.map(reads, (r, i) => [seed[i] ?? 0, r] as const),
          Order.mapInput(Order.Number, ([k]: readonly [number, LogIssue.Read]) => k),
        ),
        ([, r]) => r,
      );

      expect(LogIssue.ordered(shuffled)).toEqual(LogIssue.ordered(reads));
      expect(LogIssue.ordered(reads)).toEqual([opened, looping, allowed, failedAt("2026-11-29T02:00:21.000Z"), closed]);
    },
  );

  it.prop(
    "property: a loop's comment reads back exactly the lines and the beat it was written with",
    { texts: Schema.Array(Schema.String).check(Schema.isMaxLength(20)), beat: Schema.Boolean },
    ({ texts, beat }) => {
      const lines = Arr.map(texts, (t, i) =>
        JSON.stringify({ at: `2026-11-29T02:00:${String(i).padStart(2, "0")}.000Z`, t }),
      );

      const at = beat ? Option.some("2026-11-29T02:00:20.000Z") : Option.none();
      const read = LogIssue.readComment(RestTest.comment(4, 7, LogIssue.loopBody(lines, at), "MEMBER"));
      expect(Option.map(read, (r) => [r.lines, r.beat])).toEqual(Option.some([lines, at]));
    },
  );

  it.effect("scenario: a session reads back the command it just wrote, with no wait for its kept read to age", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const lead = yield* session(world);
        expect(yield* lead.lines("", false)).toEqual([]);
        yield* lead.append("", opened, "opened");
        expect(yield* lead.lines("", false)).toEqual([opened]);
      }),
    ),
  );

  it.effect(
    "scenario: a read after the first asks only for the comments changed since, and still sees an edited loop comment",
    () =>
      law(
        Effect.gen(function* () {
          const world = RestTest.world([sevLog(7)]);
          const container = yield* session(world);
          const reader = yield* session(world);
          yield* container.append("", looping, "looping");
          expect(yield* reader.lines("", true)).toEqual([looping]);
          yield* container.append("", failedAt("2026-11-29T02:00:21.000Z"), "failed");
          expect(yield* reader.lines("", true)).toEqual([looping, failedAt("2026-11-29T02:00:21.000Z")]);
          expect(Arr.filter(world.calls, (c) => c.includes("/comments?since="))).toHaveLength(1);
        }),
      ),
  );

  it.effect("scenario: a closed sev log issue is refused, never replaced by a new one that would lose its sev", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([{ ...sevLog(7), state: "closed" }]);
        const refused = yield* Effect.flip((yield* session(world)).append("", opened, "opened"));
        expect(refused.reason).toContain("#7 is closed");
        expect(world.issues).toHaveLength(1);
      }),
    ),
  );

  it.effect("scenario: a failed read is not asked again before its fresh time has passed", () =>
    law(
      Effect.gen(function* () {
        const world = RestTest.world([sevLog(7)]);
        const container = yield* session(world);
        world.failing.add("GET");
        yield* Effect.flip(container.lines("", false));
        yield* Effect.flip(container.lines("", false));
        expect(Arr.filter(world.calls, (c) => c.startsWith("GET"))).toHaveLength(1);
        world.failing.delete("GET");
        yield* TestClock.adjust(FRESH);
        expect(yield* container.lines("", false)).toEqual([]);
      }),
    ),
  );
});
