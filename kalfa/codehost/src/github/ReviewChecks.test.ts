import { isDeepStrictEqual } from "node:util";

import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, Redacted, Result } from "effect";
import { TestClock } from "effect/testing";

import { secretNeedles } from "../AccessGrant.test-support.ts";
import {
  between,
  changeId,
  failureWord,
  forms,
  path,
  shown,
  traced,
  withMost,
} from "../CodeHost.test-support.ts";
import {
  check,
  checksOf,
  plainChecks,
  plainReviews,
  reviewCheckScene,
  reviewsOf,
} from "../ReviewCheck.test-support.ts";
import { asked, NEVER_WAIT, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { GRANT_SECRET, grantOf } from "./Grants.test-support.ts";
import {
  host,
  pages,
  property,
  response,
  REVIEWS,
  reviewRow,
  RUNS,
  runPage,
  runRow,
  STATUS,
  statusAt,
  statusPage,
  tripwire,
} from "./ReviewChecks.test-support.ts";

const worldDraw = { world: reviewCheckScene };
const encodedPath = (repository: string) => repository.split("/").map(encodeURIComponent).join("/");
const ignored = (state: string) => ({ state, user: null, commit_id: null });
const queryOf = (route: GitHub.RouteName, page: number) => ({
  per_page: page === 1 ? 100 : "100",
  ...(route === RUNS ? { filter: "all" } : {}),
  ...(page === 1 ? {} : { page: String(page) }),
});

it.effect.prop(
  "GH-RC1 actual routes and chronological reviewed answers",
  { ...worldDraw, cut: between(1, 3) },
  ({ world, cut }) => {
    const { id, across, beside, approval, request, replaced, forkReview, marker } = world;
    const ordered = [request, approval, replaced, forkReview];
    const rows = ordered.map((row, index) => reviewRow(row, 100 - index));
    const otherRows = [reviewRow(approval, 1)];
    const besideRows = [reviewRow(replaced, 2)];
    const reviewPages = pages(
      REVIEWS,
      [ignored("DISMISSED"), ...rows.slice(0, cut)],
      [ignored("COMMENTED"), ignored("PENDING"), ignored(`other-${marker}`), ...rows.slice(cut)],
    );
    const answer: GitHubTest.Answer = {
      route: REVIEWS,
      reply: (ask) =>
        asked(ask) === across.repository
          ? response(otherRows)(ask)
          : ask.params["pull_number"] === String(beside.number)
            ? response(besideRows)(ask)
            : reviewPages.reply(ask),
    };
    return Effect.gen(function* () {
      for (const [target, expected] of [
        [id, ordered],
        [across, [approval]],
        [beside, [replaced]],
      ] as const) {
        expect(plainReviews((yield* reviewsOf(target)).reviews)).toEqual(plainReviews(expected));
      }
      expect((yield* sent).map(({ route, path, query }) => [route, path, query])).toEqual(
        (
          [
            [id, 1],
            [id, 2],
            [across, 1],
            [beside, 1],
          ] as const
        ).map(([target, page]) => [
          REVIEWS,
          `/repos/${encodedPath(target.repository)}/pulls/${target.number}/reviews`,
          queryOf(REVIEWS, page),
        ]),
      );
    }).pipe(Effect.provide(host([answer], ordered.length)));
  },
  property,
);

it.effect.prop(
  "GH-RC2 no invented account or commit",
  worldDraw,
  ({ world }) =>
    Effect.gen(function* () {
      const { id, approval, request, marker } = world;
      const first = reviewRow(approval, 2);
      const next = reviewRow(request, 1);
      const { user: _user, ...absent } = next;
      const faults = {
        absent,
        nullUser: { ...next, user: null },
        ghost: { ...next, user: { ...next.user, login: "ghost" } },
        textId: { ...next, user: { ...next.user, id: marker } },
        zeroId: { ...next, user: { ...next.user, id: 0 } },
        nonTextLogin: { ...next, user: { ...next.user, login: 1 } },
        badCommit: { ...next, commit_id: marker },
        nullCommit: { ...next, commit_id: null },
        nonTextState: { ...next, state: false },
      };
      expect(Object.keys(faults)).toHaveLength(9);
      for (const [label, bad] of Object.entries(faults)) {
        const error = yield* Effect.flip(reviewsOf(id)).pipe(
          Effect.provide(host([pages(REVIEWS, [first], [bad])], 2)),
        );
        expect(failureWord(error), label).toBe("HostUnreadable");
        if (error._tag === "HostUnreadable" && label !== "ghost")
          expect(Redacted.isRedacted(error.cause), label).toBe(true);
      }
      const fallback = { ...next, user: { ...next.user, login: "ghost-7" } };
      const ignoredFaults = Object.values(faults).map((bad) => ({ ...bad, state: "DISMISSED" }));
      const list = yield* reviewsOf(id).pipe(
        Effect.provide(host([pages(REVIEWS, [first, ...ignoredFaults], [fallback])], 2)),
      );
      expect(plainReviews(list.reviews)).toEqual([
        ...plainReviews([approval]),
        {
          _tag: "AskForChanges",
          reviewer: { id: next.user.id, name: "ghost-7" },
          commit: next.commit_id,
        },
      ]);
    }),
  property,
);

const runStates = [
  ["queued", null, "Pending"],
  ["in_progress", null, "Pending"],
  ["requested", null, "Pending"],
  ["waiting", null, "Pending"],
  ["pending", null, "Pending"],
  ["completed", "action_required", "Pending"],
  ["completed", "success", "Passed"],
  ["completed", "failure", "Failed"],
  ["completed", "timed_out", "Failed"],
  ["completed", "neutral", "None"],
  ["completed", "skipped", "None"],
  ["completed", "cancelled", "None"],
  ["completed", "stale", "None"],
] as const;
const statusStates = [
  ["pending", "Pending"],
  ["success", "Passed"],
  ["failure", "Failed"],
  ["error", "Failed"],
] as const;

it.effect.prop(
  "GH-RC3 exact check ask and translation",
  { ...worldDraw, cut: between(1, 12), statusCut: between(1, 3) },
  ({ world, cut, statusCut }) =>
    Effect.gen(function* () {
      const { repository, other, head, earlier, marker } = world;
      const table = runStates.map(([status, conclusion, state], index) => {
        const name =
          index === 0
            ? `Lint: ${marker}!`
            : index === 1
              ? `lint: ${marker}!`
              : `check ${index}: ${marker}`;
        return { row: runRow(head, name, status, conclusion), expected: check(name, state) };
      });
      const legacy = statusStates.map(([state, expected]) => ({
        row: statusAt(`${state}: ${marker}`, state),
        expected: check(`${state}: ${marker}`, expected),
      }));
      expect(table).toHaveLength(13);
      expect(legacy).toHaveLength(4);
      const rs = table.map(({ row }) => row);
      const ss = legacy.map(({ row }) => row);
      const runAnswer = pages(RUNS, runPage(...rs.slice(0, cut)), runPage(...rs.slice(cut)));
      const statusAnswer = pages(
        STATUS,
        statusPage(head, ...ss.slice(0, statusCut)),
        statusPage(head, ...ss.slice(statusCut)),
      );
      const answers = [runAnswer, statusAnswer].map((answer) => ({
        ...answer,
        reply: (ask: GitHub.Request) =>
          asked(ask) === repository && ask.params["ref"] === head
            ? answer.reply(ask)
            : response(answer.route === RUNS ? runPage() : statusPage(ask.params["ref"] ?? ""))(
                ask,
              ),
      }));
      yield* Effect.gen(function* () {
        const { checks } = yield* checksOf(repository, head);
        expect(plainChecks(checks)).toEqual(
          plainChecks(
            [...table, ...legacy]
              .map(({ expected }) => expected)
              .toSorted((a, b) => (a.name < b.name ? -1 : 1)),
          ),
        );
        expect((yield* checksOf(other, head)).checks).toEqual([]);
        expect((yield* checksOf(repository, earlier)).checks).toEqual([]);
        expect((yield* sent).map(({ route, path, query }) => [route, path, query])).toEqual(
          (
            [
              [repository, head, STATUS, 1],
              [repository, head, STATUS, 2],
              [repository, head, RUNS, 1],
              [repository, head, RUNS, 2],
              [other, head, STATUS, 1],
              [other, head, RUNS, 1],
              [repository, earlier, STATUS, 1],
              [repository, earlier, RUNS, 1],
            ] as const
          ).map(([repository, ref, route, page]) => [
            route,
            `/repos/${encodedPath(repository)}/commits/${ref}/${route === RUNS ? "check-runs" : "status"}`,
            queryOf(route, page),
          ]),
        );
      }).pipe(Effect.provide(host(answers, 17)));
      const good = runRow(head, marker, "completed", "success");
      const legacyGood = statusPage(head, statusAt(marker, "success"));
      const faults = {
        runSha: [
          pages(STATUS, legacyGood),
          pages(RUNS, runPage(good), runPage(good, { ...good, head_sha: earlier })),
        ],
        statusSha: [
          pages(STATUS, legacyGood, statusPage(earlier, statusAt(marker, "success"))),
          pages(RUNS, runPage()),
        ],
        emptyStatusSha: [pages(STATUS, legacyGood, statusPage(earlier)), pages(RUNS, runPage())],
        badStatusTime: [
          pages(STATUS, legacyGood, statusPage(head, statusAt(marker, "success", marker))),
        ],
        badStatusState: [
          pages(STATUS, legacyGood, statusPage(head, statusAt(`bad ${marker}`, marker))),
          pages(RUNS, runPage()),
        ],
        ...Object.fromEntries(
          Object.entries({
            badStart: { started_at: marker },
            badEnd: { completed_at: marker },
            badRunState: { status: marker },
            badConclusion: { conclusion: marker },
            nullConclusion: { conclusion: null },
            queuedWithConclusion: { status: "queued" },
          }).map(([label, change]) => [
            label,
            [
              pages(STATUS, legacyGood),
              pages(RUNS, runPage(good), runPage({ ...good, name: `bad ${marker}`, ...change })),
            ],
          ]),
        ),
      };
      expect(Object.keys(faults)).toHaveLength(11);
      for (const [label, broken] of Object.entries(faults)) {
        const error = yield* Effect.flip(checksOf(repository, head)).pipe(
          Effect.provide(host(broken, 8)),
        );
        expect(failureWord(error), label).toBe("HostUnreadable");
        if (error._tag === "HostUnreadable")
          expect(Redacted.isRedacted(error.cause), label).toBe(
            !label.toLowerCase().includes("sha"),
          );
      }
    }),
  property,
);

const outcome = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(answer) ? failureWord(answer.failure) : "success";

for (const field of ["updated_at", "started_at", "completed_at"] as const) {
  it.effect.prop(
    `GH-RC3 rejects impossible calendar dates in ${field}`,
    {
      ...worldDraw,
      leapCycle: between(0, 24),
      commonYear: between(1, 3),
      shortMonth: between(1, 4),
      second: between(0, 59),
    },
    ({ world: { repository, head, marker }, leapCycle, commonYear, shortMonth, second }) =>
      Effect.gen(function* () {
        const leapYear = 2000 + 4 * leapCycle;
        const dates = [
          ["leap year", `${leapYear}-02`, 29],
          ["ordinary common year", `${leapYear + commonYear}-02`, 28],
          ["common century", "2100-02", 28],
          ["short month", `${leapYear}-${["04", "06", "09", "11"][shortMonth - 1]}`, 30],
        ] as const;
        const goodStatus = statusPage(head, statusAt(marker, "success"));
        const readAt = (at: string) =>
          checksOf(repository, head).pipe(
            Effect.result,
            Effect.provide(
              host(
                field === "updated_at"
                  ? [
                      pages(
                        STATUS,
                        goodStatus,
                        statusPage(head, statusAt(`later ${marker}`, "success", at)),
                      ),
                      pages(RUNS, runPage()),
                    ]
                  : [
                      pages(STATUS, goodStatus),
                      pages(
                        RUNS,
                        runPage(),
                        runPage(
                          field === "started_at"
                            ? runRow(head, `later ${marker}`, "queued", null, null, at)
                            : runRow(head, `later ${marker}`, "completed", "neutral", at),
                        ),
                      ),
                    ],
                3,
              ),
            ),
          );
        const seconds = String(second).padStart(2, "0");
        for (const [label, month, lastDay] of dates) {
          for (const time of [
            `T10:00:${seconds}Z`,
            `T00:01:${seconds}.125+05:30`,
            `T23:59:${seconds}-02:00`,
          ]) {
            const bad = yield* readAt(`${month}-${lastDay + 1}${time}`);
            expect(outcome(bad), label).toBe("HostUnreadable");
            expect(
              Result.isFailure(bad) &&
                bad.failure._tag === "HostUnreadable" &&
                Redacted.isRedacted(bad.failure.cause),
              label,
            ).toBe(true);
            expect(outcome(yield* readAt(`${month}-${lastDay}${time}`)), label).toBe("success");
          }
        }
      }),
    property,
  );
}

it.effect.prop(
  "GH-RC4 newest candidate, not first source",
  { ...worldDraw, second: between(10, 50) },
  ({ world, second }) =>
    Effect.gen(function* () {
      const { repository, head, marker } = world;
      const old = `2024-01-01T10:00:${second}Z`;
      const same = `2024-01-01T08:00:${second}-02:00`;
      const recent = `2024-01-01T08:00:${second + 1}-02:00`;
      const pass = statusAt(marker, "success", old, 200);
      const failure = statusAt(marker, "failure", recent, 100);
      const none = runRow(head, marker, "completed", "neutral", recent, old, 1);
      const pending = runRow(head, marker, "queued", null, null, recent, 1);
      const untimed = { ...pending, started_at: null };
      const earlierPass = runRow(head, marker, "completed", "success", old, null, 300);
      const tiePass = { ...earlierPass, completed_at: same };
      const cases = [
        ["run wins none", [[pass]], [[none], [earlierPass]], "None"],
        ["run wins pending", [[pass]], [[{ ...pending, completed_at: old }]], "Pending"],
        ["status wins", [[failure], [pass]], [[earlierPass]], "Failed"],
        ["own source run history", [], [[none], [earlierPass]], "None"],
        ["own source status history", [[failure], [pass]], [], "Failed"],
        ["untimed sole", [], [[untimed]], "Pending"],
        ["tied same state", [[pass]], [[tiePass]], "Passed"],
        [
          "older disagreement settled",
          [[pass], [{ ...pass, updated_at: recent }]],
          [[{ ...none, completed_at: same }]],
          "Passed",
        ],
        [
          "untimed agrees with latest",
          [[pass], [statusAt(marker, "pending", recent)]],
          [[untimed]],
          "Pending",
        ],
        ["untimed disagrees", [[pass]], [[untimed]], null],
        ["equal instant disagrees", [[pass]], [[{ ...none, completed_at: same }]], null],
        [
          "completed answer not timed by start",
          [[pass]],
          [[{ ...none, completed_at: null, started_at: "2024-01-01T09:00:00Z" }]],
          null,
        ],
      ] as const;
      expect(cases).toHaveLength(12);
      for (const [label, legacy, runs, expected] of cases) {
        const answers = [
          pages(
            STATUS,
            ...(legacy.length
              ? legacy.map((rows) => statusPage(head, ...rows))
              : [statusPage(head)]),
          ),
          pages(RUNS, ...(runs.length ? runs.map((rows) => runPage(...rows)) : [runPage()])),
        ];
        const result = yield* Effect.result(checksOf(repository, head)).pipe(
          Effect.provide(host(answers, 6)),
        );
        if (expected === null) {
          expect(Result.isFailure(result) ? failureWord(result.failure) : "success", label).toBe(
            "HostUnreadable",
          );
          if (Result.isFailure(result) && result.failure._tag === "HostUnreadable")
            expect(result.failure.cause, label).toBeUndefined();
        } else {
          expect(
            Result.isSuccess(result)
              ? plainChecks(result.success.checks)
              : failureWord(result.failure),
            label,
          ).toEqual(plainChecks([check(marker, expected)]));
        }
      }
    }),
  property,
);

it.effect.prop(
  "GH-RC5 exact bound before the fold",
  worldDraw,
  ({ world }) =>
    Effect.gen(function* () {
      const { repository, head, id, most, request, marker } = world;
      const rows = Array.from({ length: most + 1 }, (_, index) => reviewRow(request, index + 1));
      const statuses = Array.from({ length: most }, () => statusAt(marker, "success"));
      for (const count of [most - 1, most, most + 1]) {
        const cut = Math.max(0, count - 1);
        const overflow = count > most;
        const list = pages(
          REVIEWS,
          [ignored("COMMENTED"), ...rows.slice(0, cut)],
          [ignored("DISMISSED"), ...rows.slice(cut, count)],
          ...(overflow ? [tripwire] : []),
        );
        // Individually neither source exceeds the bound. A same-name untimed run would make ordering unreadable if considered before overflow.
        const runs = pages(
          RUNS,
          runPage(),
          runPage(...(overflow ? [runRow(head, marker, "queued", null)] : [])),
          ...(overflow ? [tripwire] : []),
        );
        const status = pages(
          STATUS,
          statusPage(head),
          statusPage(head, ...statuses.slice(0, Math.min(count, most))),
        );
        yield* Effect.gen(function* () {
          const reviews = yield* Effect.result(reviewsOf(id));
          const checks = yield* Effect.result(checksOf(repository, head));
          expect(
            Result.isSuccess(reviews) ? reviews.success.reviews.length : reviews.failure,
          ).toEqual(overflow ? expect.objectContaining({ _tag: "TooMany", most }) : count);
          expect(
            Result.isSuccess(checks) ? plainChecks(checks.success.checks) : checks.failure,
          ).toEqual(
            overflow
              ? expect.objectContaining({ _tag: "TooMany", most })
              : count === 0
                ? []
                : plainChecks([check(marker, "Passed")]),
          );
          expect((yield* sent).map(({ route, query }) => [route, query["page"] ?? "1"])).toEqual(
            [REVIEWS, STATUS, RUNS].flatMap((route) => [
              [route, "1"],
              [route, "2"],
            ]),
          );
        }).pipe(Effect.provide(host([list, status, runs], most)));
      }
      const full = pages(STATUS, statusPage(head, ...statuses));
      const wrongLater = runPage(
        runRow(head, marker, "queued", null),
        runRow(world.earlier, marker, "queued", null),
      );
      const badScope = yield* Effect.flip(checksOf(repository, head)).pipe(
        Effect.provide(host([full, pages(RUNS, wrongLater)], most)),
      );
      expect(failureWord(badScope)).toBe("HostUnreadable");
      const denied = response({ message: "not allowed" }, 403);
      const reviewsAtMost = pages(REVIEWS, rows.slice(0, most), denied);
      const checksAtMost = [full, pages(RUNS, runPage(), denied)];
      const reviewError = yield* Effect.flip(reviewsOf(id)).pipe(
        Effect.provide(host([reviewsAtMost], most)),
      );
      const checkError = yield* Effect.flip(checksOf(repository, head)).pipe(
        Effect.provide(host(checksAtMost, most)),
      );
      expect(failureWord(reviewError)).toBe("HostRefused denied");
      expect(failureWord(checkError)).toBe("HostRefused denied");
      yield* Effect.gen(function* () {
        const overflow = yield* Effect.flip(checksOf(repository, head));
        expect(overflow).toMatchObject({ _tag: "TooMany", most });
        expect((yield* sent).map(({ route }) => route)).toEqual([STATUS]);
      }).pipe(
        Effect.provide(
          host(
            [pages(STATUS, statusPage(head, ...statuses, statusAt(marker, "success")), tripwire)],
            most,
          ),
        ),
      );
    }),
  property,
);

const withFailure = (
  transport: Layer.Layer<GitHub.GitHub>,
  route: GitHub.RouteName,
  page: string,
  error: GitHub.GitHubError,
) =>
  Layer.effect(
    GitHub.GitHub,
    GitHub.GitHub.use((fake) =>
      Effect.succeed(
        GitHub.GitHub.of({
          send: (request) =>
            request.route === route && (request.query["page"] ?? "1") === page
              ? Effect.fail(error)
              : fake.send(request),
          poll: fake.poll,
        }),
      ),
    ),
  ).pipe(Layer.provide(transport));

it.effect.prop(
  "GH-RC6 errors never give a partial or empty answer",
  worldDraw,
  ({ world }) =>
    Effect.gen(function* () {
      const { id, repository, head, request, marker } = world;
      const message = `failure-${marker}`;
      const broken = () => ({
        status: 200,
        headers: { "content-type": "application/json" },
        body: `{${message}`,
      });
      const errors = [
        ["404", response({ message }, 404), "HostRefused missing", "ClientError", 404],
        ["410", response({ message }, 410), "HostRefused missing", "ClientError", 410],
        ["401", response({ message }, 401), "HostRefused login", "ClientError", 401],
        ["403", response({ message }, 403), "HostRefused denied", "ClientError", 403],
        [
          "rate limit",
          response({ message }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "600" }),
          "HostUnavailable",
          "RateLimited",
          undefined,
        ],
        ["503", response({ message }, 503), "HostUnavailable", "ServerError", 503],
        ["broken body", broken, "HostUnreadable", "Undecodable", undefined],
      ] as const;
      expect(errors).toHaveLength(7);
      const good = {
        [REVIEWS]: [reviewRow(request, 1)],
        [STATUS]: statusPage(head, statusAt(marker, "success")),
        [RUNS]: runPage(runRow(head, marker, "completed", "success")),
      };
      const transport = new GitHub.Unavailable({
        cause: new Error(message),
        mayHaveApplied: false,
      });
      const login = (cause: Error) => new GitHub.LoginFailed({ login: "installation", cause });
      for (const route of [REVIEWS, STATUS, RUNS] as const) {
        const read =
          route === REVIEWS
            ? reviewsOf(id).pipe(Effect.asVoid)
            : checksOf(repository, head).pipe(Effect.asVoid);
        const other = route === RUNS ? [pages(STATUS, good[STATUS])] : [];
        const over = (fake: Layer.Layer<GitHub.GitHub>) =>
          CodeHostGitHub.layer(withMost(8)).pipe(Layer.provideMerge(recorded(fake)));
        const verify = (fake: Layer.Layer<GitHub.GitHub>, at: string, label: string) =>
          Effect.gen(function* () {
            const answer = yield* Effect.result(read);
            const calls = yield* sent;
            expect(calls.map((sent) => sent.route)).toEqual([
              ...other.map(({ route }) => route),
              ...(at === "2" ? [route, route] : [route]),
            ]);
            expect(Result.isFailure(answer), label).toBe(true);
            return yield* Result.match(answer, {
              onFailure: (error) =>
                Effect.sync(() => {
                  expect(JSON.stringify(error).includes(message), label).toBe(false);
                  return error;
                }),
              onSuccess: () => Effect.die("Expected the read to fail"),
            });
          }).pipe(Effect.provide(over(fake)));
        for (const at of ["1", "2"]) {
          for (const [label, reply, expected, causeTag, status] of errors) {
            const name = `${route} page ${at} ${label}`;
            const failing = pages(route, ...(at === "2" ? [good[route], reply] : [reply]));
            const error = yield* verify(
              GitHubTest.layer([...other, failing], NEVER_WAIT),
              at,
              name,
            );
            expect(failureWord(error), name).toBe(expected);
            const cause =
              error._tag === "TooMany" || error.cause === undefined
                ? undefined
                : Redacted.value(error.cause);
            if (causeTag === "RateLimited")
              expect(cause, name).toMatchObject({ _tag: "RateLimited" });
            else
              expect(cause, name).toMatchObject({
                _tag: "GitHubError",
                operation: route,
                reason: { _tag: causeTag, ...(status === undefined ? {} : { status }) },
              });
          }
        }
        for (const [reason, expected] of [
          [transport, "HostUnavailable"],
          [login(transport), "HostUnavailable"],
          [login(new GitHub.KeyRefused({ message })), "HostRefused login"],
        ] as const) {
          const failure = new GitHub.GitHubError({ operation: route, reason });
          const fake = GitHubTest.layer(
            [...other, pages(route, good[route], tripwire)],
            NEVER_WAIT,
          );
          const error = yield* verify(withFailure(fake, route, "2", failure), "2", route);
          expect(failureWord(error)).toBe(expected);
          expect(
            error._tag === "TooMany" || error.cause === undefined
              ? undefined
              : Redacted.value(error.cause),
          ).toBe(failure);
        }
        const initialQuery = route === RUNS ? "per_page=100&filter=all" : "per_page=100";
        const links = {
          "malformed Link": "malformed link",
          "looping Link": `<https://api.github.com/ignored?${initialQuery}>; rel="next"`,
        };
        for (const [label, link] of Object.entries(links)) {
          const fake = GitHubTest.layer(
            [...other, pages(route, response(good[route], 200, { link }))],
            NEVER_WAIT,
          );
          const error = yield* verify(fake, "1", `${route}: ${label}`);
          expect(failureWord(error), label).toBe("HostUnreadable");
          expect(error._tag === "HostUnreadable" && Redacted.isRedacted(error.cause), label).toBe(
            true,
          );
        }
      }
    }),
  property,
);

type ReadPage = readonly [route: typeof REVIEWS | typeof STATUS | typeof RUNS, page: number];

it.effect.prop(
  "GH-RC7 keep the exact grant boundary and safe spans",
  worldDraw,
  ({ world }) =>
    Effect.gen(function* () {
      const { id, repository, other, head, request, marker } = world;
      const expiry = DateTime.makeUnsafe(60_000);
      yield* TestClock.setTime(0);
      const read = yield* grantOf(repository, ["read"], expiry);
      const wrongRepo = yield* grantOf(other, ["read"], expiry);
      const wrongAction = yield* grantOf(repository, ["push"], expiry);
      const alias = path(repository.toUpperCase());
      expect(alias).not.toBe(repository);
      const login = `public-test-login-${marker}`;
      const name = `public-test-check-${marker}`;
      const payload = `public-test-payload-${marker}`;
      const failure = `public-test-failure-${marker}`;
      const needles = [
        ...[login, name, payload, failure].flatMap(forms),
        ...secretNeedles(GRANT_SECRET),
      ];
      const review = reviewRow(request, 1);
      const reviewWithMarkers = { ...review, user: { ...review.user, login }, body: payload };
      const full = [
        pages(REVIEWS, [ignored("COMMENTED")], [reviewWithMarkers]),
        pages(STATUS, statusPage(head, statusAt(name, "success")), statusPage(head)),
        pages(
          RUNS,
          runPage(),
          runPage(runRow(head, name, "completed", "success", "2024-01-01T11:00:00Z")),
        ),
      ];
      const refused = [
        pages(REVIEWS, response({ message: failure }, 403)),
        pages(STATUS, response({ message: failure }, 403)),
      ];
      const verify = Effect.fnUntraced(function* (
        environment: ReturnType<typeof CodeHostGitHub.layer>,
        target: typeof repository,
        answers: ReadonlyArray<GitHubTest.Answer>,
        expected: string,
        sentPages: ReadonlyArray<ReadPage>,
        granted: boolean,
      ) {
        yield* Effect.gen(function* () {
          const reviews = yield* traced(Effect.result(reviewsOf(changeId(target, id.number))));
          const checks = yield* traced(Effect.result(checksOf(target, head)));
          const requests = yield* sent;
          const [owner, repo] = target.split("/");
          const expectedRequests = sentPages.map(([route, page]) => ({
            route,
            method: "GET",
            path: `/repos/${encodedPath(target)}/${route === REVIEWS ? `pulls/${id.number}/reviews` : `commits/${head}/${route === STATUS ? "status" : "check-runs"}`}`,
            params:
              route === REVIEWS
                ? { owner, repo, pull_number: String(id.number) }
                : { owner, repo, ref: head },
            query: queryOf(route, page),
          }));
          expect(
            isDeepStrictEqual(
              requests.map(({ auth: _auth, ...rest }) => rest),
              expectedRequests,
            ),
            "exact non-auth requests",
          ).toBe(true);
          expect(
            requests.every(({ auth }) =>
              granted
                ? auth._tag === "Token" &&
                  isDeepStrictEqual(new Set(Reflect.ownKeys(auth)), new Set(["_tag", "token"])) &&
                  Redacted.isRedacted(auth.token) &&
                  Redacted.value(auth.token) === GRANT_SECRET
                : isDeepStrictEqual(auth, GitHub.Auth.Login()),
            ),
            "only the intended auth on each request",
          ).toBe(true);
          for (const [read, capture, revision] of [
            ["reviews", reviews, ["vcs.change.id", String(id.number)]],
            ["checks", checks, ["vcs.ref.head.revision", head]],
          ] as const) {
            const answer =
              expected === "overflow" ? (read === "checks" ? "TooMany" : "success") : expected;
            expect(outcome(capture.answer)).toBe(answer);
            const expectedSpans = [
              {
                name: "codehost.get",
                attributes: {
                  "kalfa.codehost.read": read,
                  "kalfa.codehost.repository": target,
                  [revision[0]]: revision[1],
                  ...(answer === "success" ? { "kalfa.codehost.count": 1 } : {}),
                },
              },
              ...sentPages
                .filter(([route]) => (route === REVIEWS) === (read === "reviews"))
                .flatMap(([route, page]) => {
                  const attributes = {
                    "http.request.method": "GET",
                    "kalfa.github.operation": route,
                  };
                  return [
                    ...(page === 1 ? [{ name: "github.pages", attributes }] : []),
                    {
                      name: "github.call",
                      attributes: {
                        ...attributes,
                        "kalfa.github.page": page,
                        "http.response.status_code": expected === "HostRefused denied" ? 403 : 200,
                      },
                    },
                  ];
                }),
            ];
            const spans = capture.spans.map(({ name, attributes }) => ({
              name,
              attributes: Object.fromEntries(attributes),
            }));
            expect(
              isDeepStrictEqual(spans, expectedSpans),
              `${read}: exact span names and attributes`,
            ).toBe(true);
            expect(
              capture.spans.every(({ events }) => events.length === 0),
              `${read}: no span events`,
            ).toBe(true);
            const wire = capture.spans.flatMap(shown);
            expect(
              needles.some((needle) => wire.some((text) => text.includes(needle))),
              read,
            ).toBe(false);
          }
        }).pipe(
          Effect.provide(
            environment.pipe(Layer.provideMerge(recorded(GitHubTest.layer(answers, NEVER_WAIT)))),
          ),
        );
      });
      const sentPages = [
        [REVIEWS, 1],
        [REVIEWS, 2],
        [STATUS, 1],
        [STATUS, 2],
        [RUNS, 1],
        [RUNS, 2],
      ] as const;
      const local = withMost(2);
      yield* verify(CodeHostGitHub.layer(local), repository, full, "success", sentPages, false);
      yield* verify(
        CodeHostGitHub.granted(read, local),
        repository,
        full,
        "success",
        sentPages,
        true,
      );
      yield* verify(
        CodeHostGitHub.granted(read, withMost(1)),
        repository,
        full,
        "overflow",
        sentPages,
        true,
      );
      yield* verify(
        CodeHostGitHub.layer(local),
        repository,
        refused,
        "HostRefused denied",
        [
          [REVIEWS, 1],
          [STATUS, 1],
        ],
        false,
      );
      yield* verify(
        CodeHostGitHub.granted(wrongRepo, local),
        repository,
        full,
        "HostRefused grant",
        [],
        true,
      );
      yield* verify(
        CodeHostGitHub.granted(wrongAction, local),
        repository,
        full,
        "HostRefused grant",
        [],
        true,
      );
      yield* verify(
        CodeHostGitHub.granted(read, local),
        alias,
        full,
        "HostRefused grant",
        [],
        true,
      );
      yield* TestClock.setTime(DateTime.toEpochMillis(expiry));
      yield* verify(
        CodeHostGitHub.granted(read, local),
        repository,
        full,
        "HostRefused expired",
        [],
        true,
      );
    }),
  property,
);
