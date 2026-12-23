// The laws of `Local.Reviews`: one review for one request (A3 of the plan on ticket 4193), and the file that keeps it. Two processes on one
// file, and a process killed around its write, are `LocalHost.integration.test.ts`'s R5.
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Arbitrary, Effect, Layer, Option, Result, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { accountId, between, SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { HostAccount } from "../HostAccount.ts";
import * as HostCommit from "../HostCommit.ts";
import { Read } from "../Read.ts";
import * as Review from "../Review.ts";
import { changeScene, changeWorld } from "./Change.test-support.ts";
import * as Local from "./index.ts";
import {
  bot,
  host,
  hostAndWorld,
  localSettings,
  snapshot,
  sql,
  sqlite,
  World,
  world as worldOf,
} from "./LocalHost.test-support.ts";
import { commitOn, openOn } from "./Queue.test-support.ts";

// As many drawn scenes as every other suite of this package: its tests read no depth setting.
const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 120_000 };
const settings = localSettings(withMost(1000));

type Id = ChangeRequest.ChangeRequestId;

/** What one call of `add` asks. */
interface Ask {
  readonly request: string;
  readonly change: Id;
  readonly review: Review.Review;
}

/** An answer as one word: `answered`, or the failure's tag with the reason a `HostRefused` gives. */
const wordOf = (
  answer: Result.Result<unknown, { readonly _tag: string; readonly reason?: unknown }>,
) =>
  Result.match(answer, {
    onSuccess: () => "answered",
    onFailure: ({ _tag, reason }) => (_tag === "HostRefused" ? `${_tag} ${String(reason)}` : _tag),
  });

const add = ({ request, change, review }: Ask) =>
  Effect.map(
    Effect.result(Local.Reviews.use((reviews) => reviews.add(change, review, request))),
    wordOf,
  );

const dismiss = (change: Id, reviewer: HostAccount) =>
  Effect.map(
    Effect.result(Local.Reviews.use((reviews) => reviews.dismiss(change, reviewer.id))),
    wordOf,
  );

const saved = (request: string) => Local.Reviews.use((reviews) => reviews.saved(request));

const reviewsOf = (change: Id) =>
  CodeHost.CodeHost.use((held) => held.get(Read.reviews(change))).pipe(
    Effect.map((list) => list.reviews),
  );

/** All a review says, a renamed account's name and its kind too: two accounts are equal by id alone. */
const plain = (review: Review.Review) => ({
  answer: review._tag,
  commit: review.commit,
  reviewer: { ...review.reviewer },
});

/** How many requests the file keeps, or none when it has no table of them. */
const kept = Effect.map(snapshot, ({ rows }) => rows["review_requests"]?.length);

const STEPS = [
  "add",
  "add",
  "add again",
  "retry",
  "retry",
  "another ask",
  "dismiss",
  "push",
  "end",
  "two at once",
  "ends as the host looks",
] as const;
const OTHER_ASKS = ["change", "answer", "commit", "account", "kind"] as const;
const PAIRS = ["one ask", "another ask under one request", "one answer, two requests"] as const;
const ANSWERS = ["Approve", "AskForChanges"] as const;

const step = Arbitrary.all({
  kind: Arbitrary.schema(Schema.Literals(STEPS)),
  /** Which change, person, answer, commit and earlier ask, each taken as far as there are some. */
  change: between(0, 1),
  who: between(0, 1),
  answer: Arbitrary.schema(Schema.Literals(ANSWERS)),
  at: between(0, 1_000),
  other: Arbitrary.schema(Schema.Literals(OTHER_ASKS)),
  pair: Arbitrary.schema(Schema.Literals(PAIRS)),
  renamed: Arbitrary.schema(Schema.Boolean),
  person: Arbitrary.schema(Schema.Boolean),
});

/** The cases the law must reach. Each is counted by what the model says as a step begins, never by what the host answers. */
const CASES = [
  ...["none", "the same", "the other answer", "the same at another commit", "taken back"].map(
    (newest) => `new request, their newest answer: ${newest}`,
  ),
  "new request, the same from an account whose kind the host did not know",
  "new request on an ended change",
  "new request at a commit the change does not hold",
  "retry while its review stands",
  "retry after another answer of theirs",
  "retry after it was taken back",
  "retry after a push",
  "retry on an ended change",
  "retry by a renamed account",
  ...OTHER_ASKS.map((other) => `another ask under a saved request: ${other}`),
  "another ask under a saved request, on an ended change",
  ...PAIRS.map((pair) => `two at once: ${pair}`),
  "ends as the host looks",
  "dismiss",
  "dismiss nothing",
  "dismiss on an ended change",
];
const seen = new Map<string, number>();
const count = (name: string) => {
  expect(CASES, "a planned case").toContain(name);
  seen.set(name, (seen.get(name) ?? 0) + 1);
};

describe("local host: one review for one request", () => {
  // R1 (A3). Plant: insert at every add, as the host did; know an ask by its account alone; drop the request's row on `dismiss`; ask
  // whether the change is live before the saved request; look at the saved request, or at whether the change is live, only before the write.
  it.effect.prop(
    "R1 (A3) whatever adds, retries, other requests, dismissals, pushes and ends come in whatever order, one or two at once, a change's reviews are what each saved request asked for the first time: a retry succeeds and adds nothing also after a dismissal, a push or the end; another ask under a saved request is refused; an account's same answer again saves its request alone; a new request on an ended change is ChangeRequestEnded, also when it ends as the host looks; a refused ask saves nothing; and each saved request reads what it asked",
    {
      scene: changeScene,
      steps: Arbitrary.array(step, { minLength: 32, maxLength: 48 }),
    },
    ({ scene, steps }) =>
      Effect.gen(function* () {
        const world = changeWorld(scene);
        const held = yield* World;

        yield* Effect.gen(function* () {
          const opened = yield* Effect.forEach([world.source, world.second], (source, index) =>
            Effect.gen(function* () {
              const commit = yield* commitOn(
                world,
                new HostCommit.NewBranch({ branch: source, parent: world.base }),
                world.edit(index, "new file"),
              );
              const { id } = yield* openOn(world, source);

              return { id, source, live: true, sets: [commit], given: new Array<Review.Review>() };
            }),
          );
          // The model: every request the host must have saved, by name, with the patch sets there were then.
          const asks = new Map<string, Ask & { readonly sets: number }>();
          const takenBack = new Map<string, Review.Review>();
          let n = 0;

          const person = (who: number, { renamed = false, kind = true } = {}) =>
            new HostAccount({
              id: accountId(world.reviewer.id + who),
              name: renamed ? "a new name" : world.reviewer.name,
              ...(kind ? { kind: "person" as const } : {}),
            });
          const answer = (tag: (typeof ANSWERS)[number], reviewer: HostAccount, commit: CommitId) =>
            tag === "Approve"
              ? new Review.Approve({ reviewer, commit })
              : new Review.AskForChanges({ reviewer, commit });
          const flipped = (tag: (typeof ANSWERS)[number]) =>
            tag === "Approve" ? "AskForChanges" : "Approve";
          /** What makes two answers one: everything but the reviewer's name, which is only shown. */
          const keyOf = ({ _tag, commit, reviewer }: Review.Review) =>
            [_tag, commit, reviewer.id, reviewer.kind].join();
          const changeOf = (id: Id) => {
            const found = opened.find((each) => each.id.number === id.number);

            return found ?? expect.fail("the model holds the change");
          };
          const newestOf = (id: Id, reviewer: HostAccount) =>
            changeOf(id).given.findLast((each) => each.reviewer.id === reviewer.id);

          /** What the contract says of one ask as the model stands, and the model after it. */
          const expected = (ask: Ask): string => {
            const first = asks.get(ask.request);
            const change = changeOf(ask.change);

            if (first !== undefined) {
              return first.change.number === ask.change.number &&
                keyOf(first.review) === keyOf(ask.review)
                ? "answered"
                : "HostRefused denied";
            }

            if (!change.live) {
              return "ChangeRequestEnded";
            }

            if (!change.sets.includes(ask.review.commit)) {
              return "HostRefused missing";
            }

            const newest = newestOf(ask.change, ask.review.reviewer);
            asks.set(ask.request, { ...ask, sets: change.sets.length });

            if (newest === undefined || keyOf(newest) !== keyOf(ask.review)) {
              change.given.push(ask.review);
            }

            return "answered";
          };

          const countNew = ({ change: id, review }: Ask) => {
            const change = changeOf(id);
            const newest = newestOf(id, review.reviewer);

            if (!change.live) {
              count("new request on an ended change");
            } else if (!change.sets.includes(review.commit)) {
              count("new request at a commit the change does not hold");
            } else if (newest === undefined) {
              count(
                `new request, their newest answer: ${takenBack.has(`${id.number} ${review.reviewer.id}`) ? "taken back" : "none"}`,
              );
            } else if (newest.commit !== review.commit && newest._tag === review._tag) {
              count("new request, their newest answer: the same at another commit");
            } else if (newest._tag !== review._tag) {
              count("new request, their newest answer: the other answer");
            } else if (newest.reviewer.kind === undefined && review.reviewer.kind === "person") {
              count("new request, the same from an account whose kind the host did not know");
            } else if (keyOf(newest) === keyOf(review)) {
              count("new request, their newest answer: the same");
            }
          };

          const countRetry = ({ change: id, review, sets }: Ask & { readonly sets: number }) => {
            const change = changeOf(id);
            const newest = newestOf(id, review.reviewer);
            count(
              newest === undefined
                ? "retry after it was taken back"
                : keyOf(newest) === keyOf(review)
                  ? "retry while its review stands"
                  : "retry after another answer of theirs",
            );

            if (change.sets.length > sets) {
              count("retry after a push");
            }

            if (!change.live) {
              count("retry on an ended change");
            }
          };

          const end = (id: Id, at: number) => {
            const change = changeOf(id);
            change.live = false;

            return at % 2 === 0
              ? sql(
                  "UPDATE changes SET row = json_set(row, '$._tag', 'Closed') WHERE number = ?",
                  id.number,
                )
              : sql(
                  "UPDATE changes SET row = json_set(row, '$._tag', 'Merged', '$.mergedAs', ?) WHERE number = ?",
                  world.stray,
                  id.number,
                );
          };

          for (const [index, drawn] of steps.entries()) {
            const label = `${index + 1}, ${drawn.kind}`;
            const change = opened[drawn.change] ?? expect.fail("two changes");
            const { id } = change;
            const reviewer = person(drawn.who, { renamed: drawn.renamed });
            const pick = <A>(from: ReadonlyArray<A>) => from[drawn.at % from.length];
            const fresh = (review: Review.Review): Ask => ({
              request: `ask ${++n}`,
              change: id,
              review,
            });
            const drawnReview = answer(
              drawn.answer,
              person(drawn.who, { renamed: drawn.renamed, kind: drawn.person }),
              pick([...change.sets, ...change.sets, world.stray]) ?? world.stray,
            );
            const earlier = pick([...asks.values()]);

            switch (drawn.kind) {
              case "add": {
                const ask = fresh(drawnReview);
                countNew(ask);
                expect(yield* add(ask), label).toBe(expected(ask));
                break;
              }
              case "add again": {
                // Their newest answer once more, or the one they took back, the account renamed or its kind known since.
                const newest =
                  newestOf(id, reviewer) ?? takenBack.get(`${id.number} ${reviewer.id}`);

                if (newest !== undefined) {
                  const ask = fresh(answer(newest._tag, reviewer, newest.commit));
                  countNew(ask);
                  expect(yield* add(ask), label).toBe(expected(ask));
                }

                break;
              }
              case "retry": {
                if (earlier !== undefined) {
                  const { reviewer: by, _tag, commit } = earlier.review;
                  countRetry(earlier);

                  if (drawn.renamed) {
                    count("retry by a renamed account");
                  }

                  const again = {
                    ...earlier,
                    review: answer(
                      _tag,
                      drawn.renamed ? new HostAccount({ ...by, name: "yet another name" }) : by,
                      commit,
                    ),
                  };
                  expect(yield* add(again), label).toBe("answered");
                }

                break;
              }
              case "another ask": {
                if (earlier !== undefined) {
                  const { reviewer: by, _tag, commit } = earlier.review;
                  const others = {
                    change: {
                      change: (
                        opened.find((each) => each.id.number !== earlier.change.number) ?? change
                      ).id,
                      review: earlier.review,
                    },
                    answer: { review: answer(flipped(_tag), by, commit) },
                    commit: {
                      review: answer(
                        _tag,
                        by,
                        pick(
                          [...changeOf(earlier.change).sets, world.stray].filter(
                            (each) => each !== commit,
                          ),
                        ) ?? world.stray,
                      ),
                    },
                    account: {
                      review: answer(
                        _tag,
                        new HostAccount({ ...by, id: accountId(by.id + 10) }),
                        commit,
                      ),
                    },
                    kind: {
                      review: answer(
                        _tag,
                        new HostAccount({
                          id: by.id,
                          name: by.name,
                          kind: by.kind === "person" ? "bot" : "person",
                        }),
                        commit,
                      ),
                    },
                  };
                  count(`another ask under a saved request: ${drawn.other}`);

                  if (!changeOf(earlier.change).live) {
                    count("another ask under a saved request, on an ended change");
                  }

                  expect(yield* add({ ...earlier, ...others[drawn.other] }), label).toBe(
                    "HostRefused denied",
                  );
                }

                break;
              }
              case "dismiss": {
                const theirs = change.given.filter((each) => each.reviewer.id === reviewer.id);
                count(
                  !change.live
                    ? "dismiss on an ended change"
                    : theirs.length === 0
                      ? "dismiss nothing"
                      : "dismiss",
                );
                expect(yield* dismiss(id, reviewer), label).toBe(
                  !change.live
                    ? "ChangeRequestEnded"
                    : theirs.length === 0
                      ? "HostRefused missing"
                      : "answered",
                );

                if (change.live && theirs.length > 0) {
                  change.given = change.given.filter((each) => each.reviewer.id !== reviewer.id);
                  takenBack.set(
                    `${id.number} ${reviewer.id}`,
                    theirs.at(-1) ?? expect.fail("one is there"),
                  );
                }

                break;
              }
              case "push": {
                if (change.live) {
                  change.sets.push(
                    yield* commitOn(
                      world,
                      new HostCommit.OnBranch({
                        branch: change.source,
                        parent: change.sets.at(-1) ?? world.base,
                      }),
                      world.edit(100 + index, "new file"),
                    ),
                  );
                }

                break;
              }
              case "end": {
                // The first half of a run keeps both changes live, so the other steps have some to work on.
                if (change.live && index * 2 >= steps.length) {
                  yield* end(id, drawn.at);
                }

                break;
              }
              case "two at once": {
                if (change.live) {
                  const one = fresh(
                    answer(drawn.answer, reviewer, pick(change.sets) ?? world.stray),
                  );
                  const two =
                    drawn.pair === "one ask"
                      ? one
                      : drawn.pair === "one answer, two requests"
                        ? fresh(one.review)
                        : {
                            ...one,
                            review: answer(flipped(drawn.answer), reviewer, one.review.commit),
                          };
                  count(`two at once: ${drawn.pair}`);
                  // Every Git call lets the other go on, so both have looked before either writes.
                  yield* held.hook({ turns: true });
                  const [first, second] = yield* Effect.all([add(one), add(two)], {
                    concurrency: "unbounded",
                  });
                  yield* held.hook({ turns: false });
                  // Either may be first: the model takes the one that was answered.
                  const words =
                    first === "answered"
                      ? [expected(one), expected(two)]
                      : [expected(two), expected(one)].toReversed();
                  expect([first, second], label).toEqual(words);
                  expect(words, `${label}: at least one is answered`).toContain("answered");
                }

                break;
              }
              case "ends as the host looks": {
                if (change.live && index * 2 >= steps.length) {
                  const ask = fresh(answer(drawn.answer, reviewer, change.sets[0] ?? world.stray));
                  count("ends as the host looks");
                  const ending = Effect.provideService(
                    Effect.suspend(() => end(id, drawn.at)),
                    World,
                    held,
                  );
                  yield* held.calls;
                  yield* held.hook({
                    cut: Option.some({ at: 1 + (drawn.at % 2), run: Effect.asVoid(ending) }),
                  });
                  expect(yield* add(ask), label).toBe("ChangeRequestEnded");
                  expect(change.live, `${label}: it did end then`).toBe(false);
                }

                break;
              }
            }

            for (const each of opened) {
              expect(
                (yield* reviewsOf(each.id)).map(plain),
                `${label}: the reviews of change ${each.id.number}`,
              ).toEqual(each.given.map(plain));
            }

            for (const [request, { change, review }] of asks) {
              const found = Option.getOrThrow(yield* saved(request));
              expect(found.change, `${label}: the change ${request} saved`).toEqual(change);
              expect(plain(found.review), `${label}: the review ${request} saved`).toEqual(
                plain(review),
              );
            }

            expect(yield* saved("ask never made"), `${label}: an unknown request`).toEqual(
              Option.none(),
            );
            // Every ask that was refused is one the host must not know: only the model's are kept.
            expect(yield* kept, `${label}: the requests kept`).toBe(asks.size);
          }

          // A late retry of every saved ask, on a host opened again: all succeed and nothing is written.
          const before = yield* snapshot;
          yield* Effect.forEach(asks.values(), (ask) =>
            Effect.map(add(ask), (word) => {
              expect(word, `a late retry of ${ask.request}`).toBe("answered");
            }),
          ).pipe(Effect.provide(host(settings)));
          expect(yield* snapshot, "a late retry writes nothing").toEqual(before);
        }).pipe(Effect.provide(host(settings)));
      }).pipe(Effect.provide(worldOf(changeWorld(scene).seed))),
    run,
  );

  it("R1 (A3) scenario: the runs reached every planned case", () => {
    expect(CASES.filter((name) => !seen.has(name))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------------------

/** The host's tables, by the version of the host that brought them. */
const FIRST = ["changes", "checks", "reviews"];
const QUEUE = ["queue_entries", "ref_rules"];
const REQUESTS = ["review_requests"];
const TABLES = [...FIRST, ...QUEUE, ...REQUESTS];

const openWord = (db: DatabaseSync) =>
  Effect.scoped(
    Effect.result(
      Layer.build(
        Local.layer({ database: sqlite(db), repositories: new Map(), writer: bot, settings }),
      ),
    ),
  ).pipe(Effect.map(wordOf));

const tablesOf = (db: DatabaseSync) =>
  db
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name <> 'notes' ORDER BY name",
    )
    .all()
    .map((each) => each["name"]);

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const fixed = changeWorld({
  parts: ["here", "there"],
  branch: "fixed",
  nested: false,
  title: "Fixed",
  description: "",
  draft: false,
  edits: ["new file"],
  noise: [],
  hexes: ["0".repeat(39), "1".repeat(39), "2".repeat(39)],
  reviewer: 2_000,
  moves: [],
});

/** An open change with one approval, saved under `ask-1`. */
const approved = Effect.gen(function* () {
  const commit = yield* commitOn(
    fixed,
    new HostCommit.NewBranch({ branch: fixed.source, parent: fixed.base }),
    fixed.edit(1, "new file"),
  );
  const { id } = yield* openOn(fixed, fixed.source);
  const ask: Ask = {
    request: "ask-1",
    change: id,
    review: new Review.Approve({ reviewer: fixed.reviewer, commit }),
  };
  expect(yield* add(ask)).toBe("answered");

  return ask;
});

describe("local host: the file that keeps a review's request", () => {
  // R2. Plant: ask only that the first three are there; add the last table to a file without the queue's two.
  it.effect(
    "R2 format: of every mix of the host's six tables a used file opens with the three it began with, with the queue's two beside them, or with all six, and then holds all six; any other mix is unreadable and gains no table",
    () =>
      Effect.gen(function* () {
        const made = yield* memory;
        expect(yield* openWord(made), "an untouched file").toBe("answered");
        expect(tablesOf(made), "the host's six tables").toEqual(TABLES.toSorted());
        const statements = made
          .prepare(
            "SELECT tbl_name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type DESC",
          )
          .all();
        const good = [FIRST, [...FIRST, ...QUEUE], TABLES].map((each) => each.toSorted().join());

        for (let mix = 0; mix < 2 ** TABLES.length; mix += 1) {
          const names = TABLES.filter((_, bit) => Math.floor(mix / 2 ** bit) % 2 === 1).toSorted();
          yield* Effect.scoped(
            Effect.gen(function* () {
              const db = yield* memory;
              // An app's own table, so that the file is a used one in every mix.
              db.exec("CREATE TABLE notes(text TEXT)");

              for (const { tbl_name, sql: text } of statements) {
                if (names.includes(String(tbl_name))) {
                  db.exec(String(text));
                }
              }

              const opens = good.includes(names.join());
              expect(yield* openWord(db), `with ${names.join()}`).toBe(
                opens ? "answered" : "HostUnreadable",
              );
              expect(tablesOf(db), `with ${names.join()}, after`).toEqual(
                opens ? TABLES.toSorted() : names,
              );
            }),
          );
        }
      }).pipe(Effect.scoped),
  );

  // R3. Plant: keep the request in the review's own row; add a column to `reviews`.
  it.effect(
    "R3 format: a file goes back and forth between this host and the one before it: the older one finds its five tables and a review row it can read, and adds a review as it did; this one opens a file without the new table, keeps its reviews, and holds them to one review for one request from then on",
    () =>
      Effect.gen(function* () {
        const { db } = yield* World;
        const ask = yield* approved.pipe(Effect.provide(host(settings)));
        const { change, review } = ask;
        const text = (reviewer: number) =>
          JSON.stringify({
            id: { repository: change.repository, number: change.number },
            review: {
              _tag: "Approve",
              reviewer: { id: reviewer, name: fixed.reviewer.name },
              commit: review.commit,
            },
          });

        // The host before this one, as it opened a used file: it asked for its own five by name and refused any count but these.
        const five = [...FIRST, ...QUEUE];
        const found = db
          .prepare(
            `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN (${five.map(() => "?").join()})`,
          )
          .all(...five)
          .map((each) => each["name"]);
        expect(found.toSorted(), "the older host opens it: all five are there").toEqual(
          five.toSorted(),
        );
        expect(
          db.prepare("SELECT row FROM reviews").all(),
          "a review's row is the text the older host wrote, with no field it would refuse",
        ).toEqual([{ row: text(fixed.reviewer.id) }]);
        db.prepare("INSERT INTO reviews(repository, number, row) VALUES(?, ?, ?)").run(
          change.repository,
          change.number,
          text(fixed.reviewer.id + 1),
        );

        const both = [fixed.reviewer.id, fixed.reviewer.id + 1];
        const reviewers = Effect.map(reviewsOf(change), (all) =>
          all.map((each) => each.reviewer.id),
        );
        yield* Effect.gen(function* () {
          expect(yield* reviewers, "this host reads both").toEqual(both);
          expect(yield* add(ask), "a retry").toBe("answered");
          expect(yield* reviewers).toEqual(both);
        }).pipe(Effect.provide(host(settings)));

        // A file from before this change.
        db.exec("DROP TABLE IF EXISTS review_requests");
        yield* Effect.gen(function* () {
          expect(yield* reviewers, "its reviews are kept").toEqual(both);
          expect(yield* saved(ask.request), "and no request was").toEqual(Option.none());
          expect(yield* add(ask), "the same answer is there already").toBe("answered");
          expect(yield* reviewers, "so none is added").toEqual(both);
          expect(yield* dismiss(change, fixed.reviewer)).toBe("answered");
          expect(yield* add(ask), "a late retry").toBe("answered");
          expect(yield* reviewers, "brings nothing back").toEqual([fixed.reviewer.id + 1]);
        }).pipe(Effect.provide(host(settings)));
      }).pipe(Effect.provide(worldOf(fixed.seed))),
  );

  // R4. Plant: read a row that does not decode as none; skip the check of a row against its request.
  it.effect(
    "R4 scenario: a saved request whose row is broken, holds more than it should or is another request's is unreadable, never absent, and an add under it is refused and writes nothing",
    () =>
      Effect.forEach(
        [
          ["a broken row", "UPDATE review_requests SET row = '{'", "ask-1"],
          [
            "a row with an extra field",
            "UPDATE review_requests SET row = json_set(row, '$.extra', 1)",
            "ask-1",
          ],
          ["a row of another request", "UPDATE review_requests SET request = 'ask-2'", "ask-2"],
        ] as const,
        ([name, fault, request]) =>
          Effect.gen(function* () {
            const ask = yield* approved;
            expect(Option.isSome(yield* saved("ask-1")), "saved").toBe(true);
            yield* sql(fault);
            const before = yield* snapshot;
            expect(wordOf(yield* Effect.result(saved(request))), name).toBe("HostUnreadable");
            expect(yield* add({ ...ask, request }), `${name}: an add`).toBe("HostRefused denied");
            expect(yield* snapshot, `${name}: nothing written`).toEqual(before);
          }).pipe(Effect.provide(hostAndWorld(fixed.seed, settings))),
        { discard: true },
      ),
  );
});
