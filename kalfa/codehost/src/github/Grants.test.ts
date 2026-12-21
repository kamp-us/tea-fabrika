// N0 to N9, P1 to P5, Q1 to Q3: access grants on GitHub, and Code hosting sent with one. N0 to N7 and N9 run the shared grant laws of `/test` on
// `grants` over the fake GitHub of Grants.test-support.ts; P1 holds the action table, P2 to P5 what a grant reads, sends and hides (P6, the
// revoke, is in Revoke.test.ts); Q1 and Q2
// hold `granted` for reads and comments, and Q3 for a host commit. They run in memory on every pull request, on the test clock, so the
// client's real decoding runs on GitHub's own JSON.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import {
  Arbitrary,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import {
  askOf,
  GRANT_REACHED,
  legacyActions,
  legacyGrantScene,
  type GrantWorld,
  grantWorld,
  reachedGrants,
  secretNeedles,
  StandInProof,
} from "../AccessGrant.test-support.ts";
import * as AccessGrant from "../AccessGrant.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, failureWord, SEED, withMost, type World } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { onChangeRequest, onIssue } from "../Comment.test-support.ts";
import type * as Comment from "../Comment.ts";
import * as Read from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import * as Write from "../Write.ts";
import {
  casesOf,
  ManyPulls,
  OneIssue,
  OnePull,
  onePull,
  PostAComment,
  pullPages,
  recorded,
  sent,
  worlds,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { linkOf } from "./CommentSteps.test-support.ts";
import { gitData, held as heldGitData, seededData } from "./GitData.test-support.ts";
import {
  GIT_DATA_REACHED,
  gitDataScene,
  gitDataWorld,
  reachedGitData,
} from "./GitDataWorld.test-support.ts";
import {
  addedByRows,
  type Broken,
  causeOf,
  GRANT_SECRET,
  grantOf,
  grantSubject,
  grantsOn,
  grantWith,
  installationOf,
  leastOpened,
  permissionsOf,
  reasonOf,
  REVOKE_ROUTE,
  seen,
  SLUG,
  STEP_FAILURES,
  stepFailures,
  STEPS,
  SUBSETS,
  tableNeeds,
  tableOpened,
  TOKEN_ROUTE,
  type TokenJson,
  USER_ROUTE,
  without,
} from "./Grants.test-support.ts";
import { needs, opened } from "./Permissions.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// ---------------------------------------------------------------------------------------------------------
// N0 to N9: the shared grant laws on GitHub
// ---------------------------------------------------------------------------------------------------------

// N0 to N7 and N9, the shared grant laws, on `grants` over the fake GitHub. Plant: leave out `gives` from `grants` (pass the identity: N1 red, an ask of
// `open` is refused as wider); read `gives` off the ask in place of the permissions (N0 red).
CodeHostTest.accessGrants("github grants", grantSubject, {
  runs: 100,
  timeout: 60_000,
  legacyActionsOnly: true,
});

// N7 runs as the suite says. Plant: annotate the account on the grant's span (N7 red).
// N8. Plant: leave the `accessGrants` call out (no N law runs, red).
it("N8 scenario: every shared grant law ran to its end on GitHub", () => {
  // scenario: the tally the suite above wrote; no generated input says which laws ran.
  expect(CodeHostTest.lawsRun("github grants")).toEqual(CodeHostTest.GRANT_LAWS);
});

// ---------------------------------------------------------------------------------------------------------
// P1: the action table
// ---------------------------------------------------------------------------------------------------------

// Plant: drop `statuses` from `postCheck`; map `close` to `issues: write`; let `metadata: read` open `read`; take the lower level on a join; give
// `grants` the identity for `gives` (the service line red).
it.effect(
  "P1 test: for every one of the 512 action sets, the permissions sent are the test's own table joined with the higher level winning, GitHub's least answer opens the set, the test's closure of it, and differs from the set in exactly the three rows the plan names, and what the grants service gives for the set is that closure",
  () =>
    Effect.gen(function* () {
      // test: the set of asks is small enough to walk whole, so every one is listed, not drawn.
      expect(SUBSETS.length, "every set").toBe(512);

      const gives = yield* AccessGrant.AccessGrants.use((grants) =>
        Effect.succeed(grants.gives),
      ).pipe(
        Effect.provide(
          grantsOn(
            {
              installed: [],
              account: { id: 1, name: "a" },
              opens: Option.none(),
              lasts: Duration.hours(1),
            },
            { lasts: "1 hour", wider: false },
          ),
        ),
      );

      for (const actions of SUBSETS) {
        const label = `[${actions.join(", ")}]`;

        expect(needs(actions), `${label}: the permissions sent`).toEqual(tableNeeds(actions));

        const least = opened({ ...needs(actions), metadata: "read" });
        const given = Option.getOrElse(least, (): ReadonlyArray<AccessGrant.Action> => []);

        expect(
          Option.getOrUndefined(least),
          `${label}: the least answer opens the closure`,
        ).toEqual(leastOpened(actions));
        expect(
          actions.filter((action) => !given.includes(action)),
          `${label}: it holds the set`,
        ).toEqual([]);
        expect(
          given.filter((action) => !actions.includes(action)),
          `${label}: it adds exactly the rows`,
        ).toEqual(addedByRows(actions));

        if (actions.length > 0) {
          expect(
            gives(Schema.decodeSync(AccessGrant.Actions)(actions)),
            `${label}: what the service gives`,
          ).toEqual(leastOpened(actions));
        }
      }

      expect(
        Option.getOrUndefined(opened({ metadata: "read" })),
        "metadata alone opens nothing",
      ).toEqual([]);
    }),
);

it.effect.prop(
  "P4: exact pull grants accept only the raw pull write scope and revoke a refused token",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      const actions = ["open", "close"] as const;
      const ask = AccessGrant.ask(world.repository, actions, { proof: StandInProof });
      const options = { exactComment: false, exactPullRequests: true };
      const exact = { pull_requests: "write" };
      const metadata = { ...exact, metadata: "read" };

      for (const permissions of [exact, metadata]) {
        const { answer, now } = yield* grantWith(world, ask, false, {
          options,
          token: (written) => ({ ...written, permissions }),
        });
        expect(Result.getOrUndefined(answer)?.given).toMatchObject({
          repository: world.repository,
          actions,
        });
        expect(now.sent.map(({ route }) => route)).toEqual(STEPS);
        expect(now.sent.find(({ route }) => route === TOKEN_ROUTE)?.body).toEqual({
          repositories: [world.repository.slice(world.repository.indexOf("/") + 1)],
          permissions: exact,
        });
      }

      const partialRead = ["contents", "issues", "checks", "statuses"];
      const extra = partialRead[drawn.add % partialRead.length] ?? "contents";
      const { answer, now } = yield* grantWith(world, ask, false, {
        options,
        token: (written) => ({ ...written, permissions: { ...metadata, [extra]: "read" } }),
      });
      expect(seen(answer)).toBe("HostUnreadable");
      expect(now.sent.map(({ route }) => route)).toEqual([...STEPS.slice(0, 2), REVOKE_ROUTE]);
      expect(now.handed).toHaveLength(1);
      expect(now.revoked.map(Redacted.value)).toEqual(now.handed.map(Redacted.value));
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// P2: each class of token answer
// ---------------------------------------------------------------------------------------------------------

/** What the core's rule makes of an answer that opens `given`, written here: narrower than the ask, then wider than the test's least for it, else a grant. */
const ruled = (
  asked: ReadonlyArray<AccessGrant.Action>,
  given: ReadonlyArray<AccessGrant.Action>,
  wider: boolean,
) =>
  asked.some((action) => !given.includes(action))
    ? "GrantRefused narrower"
    : given.some((action) => !leastOpened(asked).includes(action)) && !wider
      ? "GrantRefused wider"
      : `a grant of [${given.join(", ")}]`;

/** One permission swapped for another level, or left out. */
const withLevel = (
  permissions: Readonly<Record<string, string>>,
  name: string,
  level: string | undefined,
) =>
  Object.fromEntries([
    ...Object.entries(permissions).filter(([key]) => key !== name),
    ...(level === undefined ? [] : [[name, level] as const]),
  ]);

/** The asked path with one letter swapped to the other case: the first letter, which every part starts with. */
const oneSwapped = (path: string): string => {
  const first = path.at(0) ?? "";
  const swapped = first === first.toLowerCase() ? first.toUpperCase() : first.toLowerCase();

  return `${swapped}${path.slice(1)}`;
};

/** The ask of `read` alone, which needs five permissions at `read`: (k2) reaches a raise on it in every world. */
const readAsk = (world: GrantWorld) =>
  AccessGrant.ask(world.repository, ["read"], { proof: StandInProof });

// Plant: treat `metadata: read` as unnamed ((k1) red); compare keys only ((k1) red); drop unknown keys ((k4) red); take any level text
// as `read` ((k5) red); read absent permissions as none ((k6) red); pass the asked path in another case ((k9) red); give `"all"` with no
// list ((k7b) red); pass only the first `full_name` ((k8b) red); pass the asked path for GitHub's ((k8) red); a far `expires` ((k11) red).
it.effect.prop(
  "P2 test: each class of GitHub's token answer, (k1) to (k11), gives what the plan's table says: the actions its permissions open by the core's rule, HostUnreadable for permissions that cannot be read or say more, GrantRefused repositories for another repository or all, HostRefused letter_case for the asked path in another letter case, and the instant GitHub wrote",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      const asks = [
        ...[world.asks.a, world.asks.b, world.asks.c].map((each) => askOf(world, each)),
        readAsk(world),
      ];
      const reached = new Set<string>();

      for (const ask of asks) {
        const label = `[${ask.actions.join(", ")}]`;
        const names = Object.keys(tableNeeds(ask.actions)).toSorted();
        const pick = names[drawn.drop % names.length] ?? "contents";
        const atRead = names.find((name) => tableNeeds(ask.actions)[name] === "read");
        const atWrite = names.find((name) => tableNeeds(ask.actions)[name] === "write");

        // (k1) to (k3): the actions the permissions open, by the core's rule, under both settings.
        const changed: ReadonlyArray<
          readonly [
            string,
            (permissions: Readonly<Record<string, string>>) => Record<string, string>,
          ]
        > = [
          ["(k1) as asked", (permissions) => ({ ...permissions })],
          ...(atRead === undefined
            ? []
            : [
                [
                  "(k2) one read raised",
                  (permissions: Readonly<Record<string, string>>) =>
                    withLevel(permissions, atRead, "write"),
                ] as const,
              ]),
          ["(k3) one left out", (permissions) => withLevel(permissions, pick, undefined)],
          ...(atWrite === undefined
            ? []
            : [
                [
                  "(k3) one write lowered",
                  (permissions: Readonly<Record<string, string>>) =>
                    withLevel(permissions, atWrite, "read"),
                ] as const,
              ]),
        ];

        for (const [kind, change] of changed) {
          reached.add(kind.slice(0, 4));

          for (const wider of [false, true]) {
            const run = yield* grantWith(world, ask, wider, {
              token: (written) => ({ ...written, permissions: change(permissionsOf(written)) }),
            });
            const permissions = change({ ...tableNeeds(ask.actions), metadata: "read" });

            expect(seen(run.answer), `${label} ${kind} wider ${wider}`).toBe(
              ruled(ask.actions, tableOpened(permissions), wider),
            );
          }
        }

        // (k4) to (k10): each answer that is no grant, by its error.
        const unnamed =
          ["members", "secrets", "workflows", "a_new_permission"][drawn.add % 4] ?? "secrets";
        const refusing: ReadonlyArray<readonly [string, (written: TokenJson) => unknown, string]> =
          [
            [
              "(k4) a permission no action names",
              (written) => ({
                ...written,
                permissions: { ...permissionsOf(written), [unnamed]: "read" },
              }),
              "HostUnreadable",
            ],
            [
              "(k5) a level none",
              (written) => ({
                ...written,
                permissions: withLevel(permissionsOf(written), pick, "none"),
              }),
              "HostUnreadable",
            ],
            [
              "(k5) an empty level",
              (written) => ({
                ...written,
                permissions: withLevel(permissionsOf(written), pick, ""),
              }),
              "HostUnreadable",
            ],
            [
              "(k6) no permissions",
              (written) => without(written, ["permissions"]),
              "HostUnreadable",
            ],
            ["(k6) null", (written) => ({ ...written, permissions: null }), "HostUnreadable"],
            [
              "(k6) a list",
              (written) => ({ ...written, permissions: ["issues"] }),
              "HostUnreadable",
            ],
            [
              "(k6) a number",
              (written) => ({ ...written, permissions: { ...permissionsOf(written), issues: 2 } }),
              "HostUnreadable",
            ],
            [
              "(k7) all",
              (written) => ({ ...without(written, ["repositories"]), repository_selection: "all" }),
              "GrantRefused repositories",
            ],
            [
              "(k7b) selected, no list",
              (written) => without(written, ["repositories"]),
              "HostUnreadable",
            ],
            [
              "(k7b) no selection, no list",
              (written) => without(written, ["repositories", "repository_selection"]),
              "HostUnreadable",
            ],
            [
              "(k8) another repository",
              (written) => ({
                ...written,
                repositories: [{ id: 2, name: "x", full_name: world.sibling }],
              }),
              "GrantRefused repositories",
            ],
            [
              "(k8b) the asked and another",
              (written) => ({
                ...written,
                repositories: [
                  ...(written.repositories ?? []),
                  { id: 2, name: "x", full_name: world.sibling },
                ],
              }),
              "GrantRefused repositories",
            ],
            [
              "(k9) every letter swapped",
              (written) => ({
                ...written,
                repositories: [{ id: 1, name: "x", full_name: world.folded }],
              }),
              "HostRefused letter_case",
            ],
            [
              "(k9) one letter swapped",
              (written) => ({
                ...written,
                repositories: [{ id: 1, name: "x", full_name: oneSwapped(world.repository) }],
              }),
              "HostRefused letter_case",
            ],
            [
              "(k10) expires soon",
              (written) => ({ ...written, expires_at: "soon" }),
              "HostUnreadable",
            ],
            [
              "(k10) expires empty",
              (written) => ({ ...written, expires_at: "" }),
              "HostUnreadable",
            ],
          ];

        for (const [kind, token, expected] of refusing) {
          reached.add(kind.slice(0, kind.indexOf(")") + 1));
          const run = yield* grantWith(world, ask, true, { token });

          expect(seen(run.answer), `${label} ${kind}`).toBe(expected);
        }

        // (k11): the instant GitHub wrote, in whole seconds, in UTC and at +02:00.
        const instant = Math.floor(DateTime.toEpochMillis(world.start) / 1000) * 1000 + 60_000;
        const utc = DateTime.formatIso(DateTime.makeUnsafe(instant)).replace(/\.\d{3}Z$/u, "Z");
        const shifted = `${DateTime.formatIso(DateTime.makeUnsafe(instant + 2 * 3_600_000)).replace(/\.\d{3}Z$/u, "")}+02:00`;

        for (const written of [utc, shifted]) {
          reached.add("(k11)");
          const run = yield* grantWith(world, ask, true, {
            token: (each) => ({ ...each, expires_at: written }),
          });

          expect(
            Result.isSuccess(run.answer)
              ? DateTime.toEpochMillis(run.answer.success.given.expires)
              : run.answer.failure._tag,
            `${label} (k11) ${written}: the instant GitHub wrote`,
          ).toBe(instant);
        }
      }

      expect([...reached].toSorted(), "every class of answer was reached").toEqual(
        [
          "(k1)",
          "(k2)",
          "(k3)",
          "(k4)",
          "(k5)",
          "(k6)",
          "(k7)",
          "(k7b)",
          "(k8)",
          "(k8b)",
          "(k9)",
          "(k10)",
          "(k11)",
        ].toSorted(),
      );
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// P3: what one grant sends
// ---------------------------------------------------------------------------------------------------------

// Plant: send `permissions` for all eight actions; send the whole path as the repository name; send the user read with the service's
// login; hard-code the installation id.
it.effect.prop(
  "P3 test: one grant sends exactly three requests, in order: the installation as the App with the asked owner and repository, the token as the App with GitHub's installation id, the repository name alone and exactly the permissions the actions need, then the App's own user with the token GitHub just gave, and no other request carries a token",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      expect(reachedGrants(world), "the generator reaches every class").toBe(GRANT_REACHED);

      for (const each of [world.asks.a, world.asks.b, world.asks.c]) {
        const ask = askOf(world, each);
        const { now } = yield* grantWith(world, ask, true);
        const slash = world.repository.indexOf("/");
        const [first, second, third, ...rest] = now.sent;

        expect(
          now.sent.map((request) => request.route),
          `${each.label}: three requests, in order`,
        ).toEqual([...STEPS]);
        expect(rest).toEqual([]);
        expect(first?.auth._tag, `${each.label}: the installation as the App`).toBe("App");
        expect(first?.params, `${each.label}: the asked owner and repository`).toEqual({
          owner: world.repository.slice(0, slash),
          repo: world.repository.slice(slash + 1),
        });
        expect(second?.auth._tag, `${each.label}: the token as the App`).toBe("App");
        expect(second?.params, `${each.label}: GitHub's installation id`).toEqual({
          installation_id: String(installationOf(world.repository)),
        });
        expect(
          second?.body,
          `${each.label}: the repository name alone and the permissions the actions need`,
        ).toEqual({
          repositories: [world.repository.slice(slash + 1)],
          permissions: tableNeeds(each.actions),
        });
        expect(third?.params, `${each.label}: the App's own user`).toEqual({
          username: `${SLUG}[bot]`,
        });
        expect(
          third?.auth._tag === "Token" ? Redacted.value(third.auth.token) : third?.auth._tag,
          `${each.label}: with the token GitHub just gave`,
        ).toBe(now.handed.map(Redacted.value)[0]);
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// P4 and P5: the failures at each step, and the secret in none of them
// ---------------------------------------------------------------------------------------------------------

// Plant: map 422 to `HostUnavailable` ((f2) red); map `LoginFailed` over a 5xx to `HostRefused` ((f8) red); drop the hidden cause ((f1)
// red); go on after a failed token ask ((f1) at the token red); map a 5xx to `HostRefused` ((f4) red).
it.effect.prop(
  "P4 test: each client failure (f1) to (f9) at each of the three steps fails the grant with the error the plan's table names, holding the client's failure as its hidden cause, and no later step is sent",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      const until = DateTime.addDuration(world.start, Duration.minutes(5));
      const ask = askOf(world, world.asks.b);
      let classes = 0;

      for (const [step, route] of STEPS.entries()) {
        const failures = stepFailures(route, until);
        classes = failures.length;

        for (const failure of failures) {
          const label = `${route} ${failure.label}`;
          const { answer, now } = yield* grantWith(world, ask, true, {
            broken: [route, failure.broken],
          });

          expect(seen(answer), `${label}: the error`).toBe(failure.expected);

          const cause = Result.isFailure(answer) ? causeOf(answer.failure) : undefined;

          expect(reasonOf(cause), `${label}: the client's failure is its hidden cause`).toBe(
            failure.cause,
          );

          if (
            failure.broken._tag === "Fails" &&
            !(route === TOKEN_ROUTE && failure.cause === "Undecodable")
          ) {
            expect(cause, `${label}: the very failure`).toBe(failure.broken.error);
          }

          // P6 holds the revoke a failure after the token step sends.
          expect(
            now.sent.map((request) => request.route).filter((route) => route !== REVOKE_ROUTE),
            `${label}: no later step is sent`,
          ).toEqual(STEPS.slice(0, step + 1));
        }
      }

      expect(classes, "every class of failure").toBe(STEP_FAILURES);
    }),
  RUNS,
);

// Plant: put the token in the user step's error (user step (f1) red); keep `Undecodable`'s `cause` on the token route (the cause that holds
// the answer red).
it.effect.prop(
  "P5 test: no secret is in the error of an unreadable token answer, of a token-route Undecodable whose cause holds the answer, or of any failure at the user step after a token was given: not in its text, its JSON, Node's inspect, nor the inspect of its hidden cause, in any of the core's needle forms",
  { drawn: legacyGrantScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      const until = DateTime.addDuration(world.start, Duration.minutes(5));
      const ask = askOf(world, world.asks.b);

      // A token the client's failure holds under it, as an Undecodable answer's cause may hold the whole answer.
      const probe = `ghs_PROBE${drawn.account.toString(36)}x${drawn.add}`;
      const holding: Broken = {
        _tag: "Fails",
        error: new GitHub.GitHubError({
          operation: TOKEN_ROUTE,
          reason: new GitHub.Undecodable({
            side: "answer",
            message: "Expected a valid UTC DateTime string",
            cause: { token: probe, expires_at: "soon" },
          }),
        }),
      };

      const cases: ReadonlyArray<readonly [string, Parameters<typeof grantWith>[3]]> = [
        [
          "(k10) an Undecodable whose cause holds the answer",
          { broken: [TOKEN_ROUTE, holding] as const },
        ],
        [
          "(k10) expires soon",
          { token: (written: TokenJson) => ({ ...written, expires_at: "soon" }) },
        ],
        [
          "(k10) expires empty",
          { token: (written: TokenJson) => ({ ...written, expires_at: "" }) },
        ],
        [
          "(k10) a token that is no text",
          {
            token: (written: TokenJson) => ({
              ...written,
              expires_at: 5,
              token: { held: written.token },
            }),
          },
        ],
        ...stepFailures(USER_ROUTE, until).map(
          (failure) =>
            [
              `user step ${failure.label}`,
              { broken: [USER_ROUTE, failure.broken] as const },
            ] as const,
        ),
      ];

      for (const [label, how] of cases) {
        const { answer, now } = yield* grantWith(world, ask, true, how);

        const held = label.includes("cause holds") ? [probe] : now.handed.map(Redacted.value);

        expect(Result.isFailure(answer), `${label}: no grant`).toBe(true);
        expect(held.length, `${label}: a token was handed out`).toBe(1);

        if (Result.isSuccess(answer)) {
          continue;
        }

        const error = answer.failure;
        const cause = causeOf(error);
        const texts = [
          String(error),
          JSON.stringify(error),
          inspect(error, { depth: null }),
          ...(cause === undefined ? [] : [inspect(cause, { depth: null }), String(cause)]),
        ];

        for (const secret of held) {
          expect(
            secretNeedles(secret).filter((needle) => texts.some((text) => text.includes(needle))),
            `${label}: no form of the secret`,
          ).toEqual([]);
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// Q1 and Q2: Code hosting sent with one grant
// ---------------------------------------------------------------------------------------------------------

/** A fake that answers one pull, the list in pages of two, and every comment target, recording each request. */
const readFake = (world: World) => {
  const cases = casesOf(world, 1);
  const [one] = cases;
  const pulls = cases.map((each) => each.pull);
  const [first = [], ...pages] = Array.from({ length: Math.ceil(pulls.length / 2) }, (_, index) =>
    pulls.slice(index * 2, index * 2 + 2),
  );

  return {
    one,
    layer: GitHubTest.layer([
      one === undefined
        ? GitHubTest.answer(OnePull, ({ params }) => ({ number: Number(params["pull_number"]) }))
        : onePull(one.pull),
      pullPages([first, ...pages]),
      GitHubTest.answer(OneIssue, ({ params }) => ({ number: Number(params["issue_number"]) })),
      GitHubTest.answer(PostAComment, ({ params }) => ({ id: 77, html_url: linkOf(params, 77) }), {
        status: 201,
      }),
    ]),
  };
};

const everything = new ChangeRequest.Filter({});

/** Every read and comment `granted` offers, on a repository, as results: one read, a list read, and a comment on each target kind. */
const calls = (repository: RepositoryPath, number: number, text: Comment.Text) => ({
  one: Effect.result(
    CodeHost.CodeHost.use((host) =>
      host.get(Read.Read.changeRequest(changeId(repository, number))),
    ),
  ),
  list: Effect.result(
    CodeHost.CodeHost.use((host) => host.get(Read.Read.changeRequests(repository, everything))),
  ),
  onChange: Effect.result(
    CodeHost.CommentWriter.use((writer) =>
      writer.write(Write.Write.comment(onChangeRequest(repository, number), text)),
    ),
  ),
  onIssue: Effect.result(
    CodeHost.CommentWriter.use((writer) =>
      writer.write(Write.Write.comment(onIssue(repository, number + 1), text)),
    ),
  ),
});

const everyCall = (repository: RepositoryPath, number: number, text: Comment.Text) =>
  Effect.all(calls(repository, number, text));

const COMMENT_TEXT = "a comment" as Comment.Text;

/** The answers of every call as plain data, each a tag or the value written as JSON. */
const plainAll = (all: Record<string, Result.Result<unknown, { readonly _tag: string }>>) =>
  Object.fromEntries(
    Object.entries(all).map(([key, each]) => [
      key,
      Result.isSuccess(each) ? JSON.stringify(each.success) : each.failure._tag,
    ]),
  );

// Plant: leave `Login` on the list's pages (the list read red); send the token only on the post (every read red).
it.effect.prop(
  "Q1 test: over a grant of every action, one read, a list read of several pages and a comment on each target kind send every request with the grant's secret, and answer what `layer` answers over the same fake",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(0);
      const fake = readFake(world);
      const number = fake.one?.expected.id.number ?? 1;
      const grant = yield* grantOf(
        world.repository,
        AccessGrant.ACTIONS,
        DateTime.makeUnsafe(3_600_000),
      );

      const run = (
        layer: Layer.Layer<CodeHost.CodeHost | CodeHost.CommentWriter, never, GitHub.GitHub>,
      ) =>
        Effect.gen(function* () {
          const answers = yield* everyCall(world.repository, number, COMMENT_TEXT);

          return { answers, requests: yield* sent };
        }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(recorded(fake.layer)))));

      const withGrant = yield* run(CodeHostGitHub.granted(grant, withMost(1000)));
      const plain = yield* run(CodeHostGitHub.layer(withMost(1000)));

      expect(plainAll(withGrant.answers), "the same answers as layer").toEqual(
        plainAll(plain.answers),
      );
      expect(withGrant.answers.list._tag, "the list read answers").toBe("Success");
      expect(
        withGrant.requests.filter((request) => request.route === ManyPulls.route).length,
        "the list read asked several pages",
      ).toBeGreaterThan(1);
      expect(
        withGrant.requests.map((request) =>
          request.auth._tag === "Token" ? Redacted.value(request.auth.token) : request.auth._tag,
        ),
        "every request with the grant's secret",
      ).toEqual(withGrant.requests.map(() => GRANT_SECRET));
    }),
  RUNS,
);

// Plant: drop the guard ((g2) red: the fake sees a request); check the instant before (at expires red); let a comment pass without
// `read` ((g3) red); compare paths in any case ((g4) red); the guard fails `grant` for every refusal ((i) red); check the repository before
// the time ((q3) red).
it.effect.prop(
  "Q2 test: granted refuses HostRefused grant and sends nothing for a comment without comment, for general reads and change request comments without read, on another repository or the asked path in another case, and HostRefused expired at and after expires, on another repository too; just before expires every call is sent",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const fake = readFake(world);
      const number = fake.one?.expected.id.number ?? 1;
      const expires = DateTime.makeUnsafe(3_600_000);
      const slash = world.repository.indexOf("/");
      const sibling =
        `${world.repository.slice(0, slash)}/${world.repository.slice(slash + 1)}-other` as RepositoryPath;
      const folded = [...world.repository]
        .map((each) => (each === each.toLowerCase() ? each.toUpperCase() : each.toLowerCase()))
        .join("") as RepositoryPath;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly on: RepositoryPath;
        readonly actions: ReadonlyArray<AccessGrant.Action>;
        readonly at: number;
        readonly refused: ReadonlyArray<string>;
        readonly reason: "grant" | "expired";
      }> = [
        {
          label: "(g2) read alone",
          on: world.repository,
          actions: ["read"],
          at: 0,
          refused: ["onChange", "onIssue"],
          reason: "grant",
        },
        {
          label: "(g3) comment alone",
          on: world.repository,
          actions: ["comment"],
          at: 0,
          refused: ["one", "list", "onChange"],
          reason: "grant",
        },
        {
          label: "(g2) all actions except comment",
          on: world.repository,
          actions: AccessGrant.ACTIONS.filter((action) => action !== "comment"),
          at: 0,
          refused: ["onChange", "onIssue"],
          reason: "grant",
        },
        {
          label: "(g3) all actions except read",
          on: world.repository,
          actions: AccessGrant.ACTIONS.filter((action) => action !== "read"),
          at: 0,
          refused: ["one", "list", "onChange"],
          reason: "grant",
        },
        {
          label: "(g4) another repository",
          on: sibling,
          actions: AccessGrant.ACTIONS,
          at: 0,
          refused: ["one", "list", "onChange", "onIssue"],
          reason: "grant",
        },
        ...(folded === world.repository
          ? []
          : [
              {
                label: "(g4) another letter case",
                on: folded,
                actions: AccessGrant.ACTIONS,
                at: 0,
                refused: ["one", "list", "onChange", "onIssue"],
                reason: "grant" as const,
              },
            ]),
        {
          label: "(i) at expires",
          on: world.repository,
          actions: AccessGrant.ACTIONS,
          at: 3_600_000,
          refused: ["one", "list", "onChange", "onIssue"],
          reason: "expired",
        },
        {
          label: "(i) after expires",
          on: world.repository,
          actions: AccessGrant.ACTIONS,
          at: 3_600_001,
          refused: ["one", "list", "onChange", "onIssue"],
          reason: "expired",
        },
        {
          label: "(q3) after expires, on another repository",
          on: sibling,
          actions: AccessGrant.ACTIONS,
          at: 3_600_001,
          refused: ["one", "list", "onChange", "onIssue"],
          reason: "expired",
        },
        {
          label: "(i) just before",
          on: world.repository,
          actions: AccessGrant.ACTIONS,
          at: 3_599_999,
          refused: [],
          reason: "grant",
        },
      ];

      for (const each of cases) {
        yield* TestClock.setTime(0);
        const grant = yield* grantOf(each.on, each.actions, expires);
        yield* TestClock.setTime(each.at);

        for (const call of ["one", "list", "onChange", "onIssue"] as const) {
          const { answer, requests } = yield* Effect.gen(function* () {
            const answer: Result.Result<unknown, { readonly _tag: string }> = yield* calls(
              world.repository,
              number,
              COMMENT_TEXT,
            )[call];

            return { answer, requests: yield* sent };
          }).pipe(
            Effect.provide(
              CodeHostGitHub.granted(grant, withMost(1000)).pipe(
                Layer.provideMerge(recorded(fake.layer)),
              ),
            ),
          );

          const refused = each.refused.includes(call);
          const label = `${each.label} ${call}`;

          if (refused) {
            expect(
              Result.isFailure(answer) ? failureWord(answer.failure) : "answers",
              `${label}: refused`,
            ).toBe(`HostRefused ${each.reason}`);
          } else {
            expect(Result.isSuccess(answer), `${label}: answered`).toBe(true);
          }

          expect(requests.length === 0, `${label}: ${refused ? "nothing sent" : "sent"}`).toBe(
            refused,
          );
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// Q3: a host commit sent with one grant
// ---------------------------------------------------------------------------------------------------------

// Plant: guard the commit with `["read"]` (no push red); guard it after the parent read (every refusal sends a request, red); the guard
// fails `grant` for every refusal ((i) red).
it.effect.prop(
  "Q3 test: a commit through granted fails HostRefused grant and sends nothing without push, on another repository, on the asked path in another case, and HostRefused expired at and after expires, on another repository too; with push alone, just before expires, every request goes with the grant's secret and the commit is made",
  { drawn: gitDataScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = gitDataWorld(drawn);
      expect(reachedGitData(world), "the generator reaches every class").toBe(GIT_DATA_REACHED);
      const { repository, asks } = world.core;
      const expires = DateTime.makeUnsafe(3_600_000);
      const noPush = AccessGrant.ACTIONS.filter((action) => action !== "push");
      const slash = repository.indexOf("/");
      const sibling =
        `${repository.slice(0, slash)}/${repository.slice(slash + 1)}-other` as RepositoryPath;
      const folded = [...repository]
        .map((each) => (each === each.toLowerCase() ? each.toUpperCase() : each.toLowerCase()))
        .join("") as RepositoryPath;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly on: RepositoryPath;
        readonly actions: ReadonlyArray<AccessGrant.Action>;
        readonly at: number;
        readonly gives: "a commit" | "HostRefused grant" | "HostRefused expired";
      }> = [
        {
          label: "(g) every action but push",
          on: repository,
          actions: noPush,
          at: 0,
          gives: "HostRefused grant",
        },
        {
          label: "(g) another repository",
          on: sibling,
          actions: AccessGrant.ACTIONS,
          at: 0,
          gives: "HostRefused grant",
        },
        ...(folded === repository
          ? []
          : [
              {
                label: "(g) another letter case",
                on: folded,
                actions: AccessGrant.ACTIONS,
                at: 0,
                gives: "HostRefused grant" as const,
              },
            ]),
        {
          label: "(i) at expires",
          on: repository,
          actions: ["push"],
          at: 3_600_000,
          gives: "HostRefused expired",
        },
        {
          label: "(i) after expires",
          on: repository,
          actions: ["push"],
          at: 3_600_001,
          gives: "HostRefused expired",
        },
        {
          label: "(q3) after expires, on another repository",
          on: sibling,
          actions: ["push"],
          at: 3_600_001,
          gives: "HostRefused expired",
        },
        {
          label: "(i) push alone, just before",
          on: repository,
          actions: ["push"],
          at: 3_599_999,
          gives: "a commit",
        },
      ];

      for (const each of cases) {
        yield* TestClock.setTime(0);
        const grant = yield* grantOf(each.on, each.actions, expires);
        yield* TestClock.setTime(each.at);

        const { answer, requests } = yield* Effect.gen(function* () {
          const answer = yield* Effect.result(
            CodeHost.CommitWriter.use((writer) => writer.write(Write.Write.commit(asks.a))),
          );

          return { answer, requests: (yield* heldGitData).sent };
        }).pipe(
          Effect.provide(
            CodeHostGitHub.granted(grant, withMost(1000)).pipe(
              Layer.provideMerge(gitData(seededData(world.seed))),
            ),
          ),
        );

        if (each.gives === "a commit") {
          expect(Result.isSuccess(answer), `${each.label}: the commit is made`).toBe(true);
          expect(
            requests.map((request) =>
              request.auth._tag === "Token"
                ? Redacted.value(request.auth.token)
                : request.auth._tag,
            ),
            `${each.label}: every request with the grant's secret`,
          ).toEqual(requests.map(() => GRANT_SECRET));
        } else {
          expect(
            Result.isFailure(answer) ? failureWord(answer.failure) : "a commit",
            `${each.label}: refused`,
          ).toBe(each.gives);
          expect(requests, `${each.label}: nothing sent`).toEqual([]);
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// R1: the grant keeps GitHub's own number of the repository it opened
// ---------------------------------------------------------------------------------------------------------

// R1. Plant: drop the id in `repositoriesOf`, so `given` holds none; keep the installation's id in its place; give every listed repository the
// first one's id.
it.effect.prop(
  "R1 a grant keeps GitHub's own number of the one repository its token answer lists, the very number GitHub wrote for that repository, under every exact mode; an answer that lists another repository, two, or all of them gives no grant, and its refusal keeps each listed path with the number GitHub wrote for it",
  {
    drawn: legacyGrantScene,
    id: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 40 }))),
  },
  ({ drawn, id }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);
      const listed = (written: TokenJson, repositories: TokenJson["repositories"]) => ({
        ...written,
        repositories,
      });
      const named = (full_name: string, number: number) => ({
        id: number,
        name: full_name.slice(full_name.indexOf("/") + 1),
        full_name,
      });
      const modes = [
        { ask: readAsk(world), options: undefined },
        {
          ask: AccessGrant.ask(world.repository, ["open", "close"], { proof: StandInProof }),
          options: { exactPullRequests: true },
        },
      ] as const;

      for (const { ask, options } of modes) {
        const { answer } = yield* grantWith(world, ask, true, {
          token: (written) => listed(written, [named(world.repository, id)]),
          ...(options === undefined
            ? {}
            : {
                options,
                token: (written: TokenJson) => ({
                  ...listed(written, [named(world.repository, id)]),
                  permissions: { pull_requests: "write", metadata: "read" },
                }),
              }),
        });
        expect(Result.isSuccess(answer), `a grant: ${seen(answer)}`).toBe(true);
        expect(Result.getOrUndefined(answer)?.given.repositoryId, "GitHub's own number").toBe(id);
      }

      for (const repositories of [
        [named(world.sibling, id)],
        [named(world.repository, id), named(world.sibling, id + 1)],
      ]) {
        const { answer } = yield* grantWith(world, readAsk(world), true, {
          token: (written) => listed(written, repositories),
        });
        expect(Result.isSuccess(answer), "no grant, so no number").toBe(false);
        expect(
          Result.isFailure(answer) && answer.failure._tag === "GrantRefused"
            ? answer.failure.answered.repositories
            : undefined,
          "the refusal keeps each listed path with its own number",
        ).toEqual(repositories.map((each) => ({ path: each.full_name, id: each.id })));
      }
      const all = yield* grantWith(world, readAsk(world), true, {
        token: (written) => ({
          ...without(written, ["repositories"]),
          repository_selection: "all",
        }),
      });
      expect(Result.isSuccess(all.answer), "all: no grant, so no number").toBe(false);
    }),
  RUNS,
);

// R2. Plant: check each listed id with `Schema.Int` in place of `AccessGrant.RepositoryId` in `repositoriesOf`.
it.effect.prop(
  "R2 a token answer that lists the asked repository with an id of 0 or below gives HostUnreadable, never a grant, and its token is ended",
  {
    drawn: legacyGrantScene,
    low: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -(2 ** 40), maximum: 0 }))),
  },
  ({ drawn, low }) =>
    Effect.gen(function* () {
      const world = grantWorld(drawn, legacyActions);

      for (const id of [0, low]) {
        const { answer, now } = yield* grantWith(world, readAsk(world), true, {
          token: (written) => ({
            ...written,
            repositories: [{ id, name: "x", full_name: world.repository }],
          }),
        });

        expect(seen(answer), `id ${id}`).toBe("HostUnreadable");
        expect(
          now.sent.map(({ route }) => route),
          `id ${id}`,
        ).toEqual([...STEPS.slice(0, 2), REVOKE_ROUTE]);
      }
    }),
  RUNS,
);
