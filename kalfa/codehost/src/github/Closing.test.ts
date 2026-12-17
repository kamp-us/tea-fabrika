import { expect, it } from "@effect/vitest";
import type * as GitHub from "@kalfa/github";
import { DateTime, Effect, Layer, Redacted, Result } from "effect";
import { TestClock } from "effect/testing";

import {
  closingScene,
  closingWorld,
  everything,
  expectedList,
  issueId,
  issueText,
  limitScene,
  limitWorld,
} from "../Closing.test-support.ts";
import { failureWord, listing, SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { Read } from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import {
  closings,
  closingSubject,
  fake,
  hostOver,
  nodeId,
  rawReply,
  sentSoFar,
  type Tamper,
} from "./Closing.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { GRANT_SECRET, grantOf } from "./Grants.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const plain = "GitHub closing issues";
const underGrant = "GitHub closing issues under a read grant";
CodeHostTest.closingIssues(plain, closingSubject("layer"), { runs: 100, timeout: 60_000 });
CodeHostTest.closingIssues(underGrant, closingSubject("granted"), { runs: 100, timeout: 60_000 });

it("scenario: the GitHub adapter runs every closing law, with no grant and under a read grant", () => {
  expect(CodeHostTest.lawsRun(plain)).toEqual([...CodeHostTest.CLOSING_LAWS].toSorted());
  expect(CodeHostTest.lawsRun(underGrant)).toEqual([...CodeHostTest.CLOSING_LAWS].toSorted());
});

const read = (repository: RepositoryPath) =>
  CodeHost.CodeHost.use((host) => host.get(Read.closingIssues(repository, everything))).pipe(
    Effect.result,
  );

const outcome = <A extends ReadonlyArray<unknown>>(
  result: Result.Result<A, { readonly _tag: string }>,
) => Result.match(result, { onSuccess: (each) => `${each.length}`, onFailure: failureWord });

const afterCalls = (requests: ReadonlyArray<GitHub.GraphQLRequest>) =>
  requests.filter((each) => each.name === "ClosingIssuesAfter").map((each) => each.body.variables);

// Plant: `hasNextPage` ignored (26 misses one); the first cursor sent each time (126 repeats a page); no stop past `most`.
it.effect.prop(
  "GC2 a pull request's references, 0, 25, 26, 125 or 126 of them, each come back once, each follow-up sends the last cursor, and the read stops asking once past the limit",
  { drawn: closingScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = closingWorld(drawn);
      const [pull] = world.world.held.filter((each) => each.id.repository === world.repository);
      if (pull === undefined) return expect.unreachable("the world holds a change request");
      const base = world.named.here.number;

      for (const count of [0, 25, 26, 125, 126]) {
        const issues = Array.from({ length: count }, (_, index) =>
          issueId(index % 2 === 0 ? world.world.other : world.repository, base + index),
        );
        const seen = yield* Effect.gen(function* () {
          return { answer: yield* read(world.repository), sent: yield* sentSoFar };
        }).pipe(
          Effect.provide(
            hostOver("layer", world.repository, withMost(200)).pipe(
              Layer.provideMerge(closings([pull], [[pull.id, issues]])),
            ),
          ),
        );
        const answer = Result.getOrThrow(seen.answer);
        expect(answer[0]?.issues.map(issueText), `${count}: every reference once`).toEqual(
          expectedList(issues),
        );
        expect(
          afterCalls(seen.sent.graphql),
          `${count}: each follow-up sends the last cursor of the page before`,
        ).toEqual(
          Array.from({ length: count > 25 ? Math.ceil((count - 25) / 100) : 0 }, (_, index) => ({
            id: nodeId(pull.id),
            after: String(25 + 100 * index - 1),
            first: 100,
          })),
        );
      }

      const many = Array.from({ length: 126 }, (_, index) =>
        issueId(world.world.other, base + index),
      );
      const stopped = yield* Effect.gen(function* () {
        return { answer: yield* read(world.repository), sent: yield* sentSoFar };
      }).pipe(
        Effect.provide(
          hostOver("layer", world.repository, withMost(30)).pipe(
            Layer.provideMerge(closings([pull], [[pull.id, many]])),
          ),
        ),
      );
      expect(outcome(stopped.answer), "past the limit").toBe("TooMany");
      expect(
        afterCalls(stopped.sent.graphql).length,
        "one follow-up reads past 30, and no more is asked",
      ).toBe(1);
    }),
  RUNS,
);

// Plant: one GraphQL call per pull request; all ids in one call (101); GraphQL sent before the count check.
it.effect.prop(
  "GC3 matched counts 0, 1, 100 and 101 send ceil(n / 100) GraphQL calls of at most 100 ids each, and more than the limit sends none and fails TooMany",
  { drawn: limitScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { world } = limitWorld(drawn);

      for (const count of [0, 1, 100, 101]) {
        const held = listing(world, world.repository, count, drawn.drawn.number);
        for (const most of count > 1 ? [500, count - 1] : [500]) {
          const seen = yield* Effect.gen(function* () {
            return { answer: yield* read(world.repository), sent: yield* sentSoFar };
          }).pipe(
            Effect.provide(
              hostOver("layer", world.repository, withMost(most)).pipe(
                Layer.provideMerge(closings(held, [])),
              ),
            ),
          );
          const batches = seen.sent.graphql.filter((each) => each.name === "ClosingIssues");
          if (most < count) {
            expect(outcome(seen.answer), `${count} past ${most}`).toBe("TooMany");
            expect(seen.sent.graphql, `${count} past ${most}: no GraphQL`).toEqual([]);
          } else {
            expect(outcome(seen.answer), `${count}`).toBe(`${count}`);
            expect(batches.length, `${count}: ceil(n / 100) calls`).toBe(Math.ceil(count / 100));
            const ids = batches.map((each) => each.body.variables["ids"]);
            expect(
              ids.every((each) => Array.isArray(each) && each.length <= 100),
              `${count}: at most 100 ids a call`,
            ).toBe(true);
            expect(ids.flat().toSorted(), `${count}: every pull request asked once`).toEqual(
              held.map((each) => nodeId(each.id)).toSorted(),
            );
            expect(
              batches.every((each) => each.body.variables["first"] === 25),
              "25 references each",
            ).toBe(true);
          }
        }
      }
    }),
  RUNS,
);

interface PullNode {
  __typename: string;
  id: string;
  number: number;
  repository: { id: string };
  closingIssuesReferences: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{ number: number; repository: { id: string; nameWithOwner: string } } | null>;
  } | null;
}

interface FollowUp {
  id: string;
  closingIssuesReferences: { pageInfo: { hasNextPage: boolean; endCursor: string | null } };
}

/** Changes the honest batch answer's node `target`: the rest of the answer, and every follow-up, stays honest. */
const onNode =
  (target: string, change: (node: PullNode, nodes: Array<PullNode | null>) => void): Tamper =>
  (name, honest) => {
    const copy: { data: { nodes: Array<PullNode | null> } } = JSON.parse(JSON.stringify(honest));
    if (name === "ClosingIssues") {
      const node = copy.data.nodes.find((each) => each?.id === target);
      if (node !== undefined && node !== null) change(node, copy.data.nodes);
    }

    return rawReply(200, JSON.stringify(copy));
  };

// Plant: a null issue node skipped; a node of no asked id ignored; `hasNextPage` with a null cursor read as the end; the batch's
// node count and repeat check deleted (an extra node passes); the follow-up's id check deleted (another id passes).
it.effect.prop(
  "GC4 each GraphQL answer GitHub's words do not vouch for fails the read HostUnreadable, a 502 is HostUnavailable and a 401 is HostRefused login",
  { drawn: closingScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = closingWorld(drawn);
      const target = nodeId(world.roles.several);
      const forms: ReadonlyArray<readonly [string, Tamper, string]> = [
        [
          "a null pull request node",
          onNode(target, (node, nodes) => nodes.splice(nodes.indexOf(node), 1, null)),
          "HostUnreadable",
        ],
        [
          "a node of another type",
          onNode(target, (node) => {
            node.__typename = "Issue";
          }),
          "HostUnreadable",
        ],
        [
          "a node of an id not asked",
          onNode(target, (node) => {
            node.id = "PR_not_asked";
          }),
          "HostUnreadable",
        ],
        [
          "an asked id with no node",
          onNode(target, (node, nodes) => nodes.splice(nodes.indexOf(node), 1)),
          "HostUnreadable",
        ],
        [
          "a node whose number is not the row's",
          onNode(target, (node) => {
            node.number += 1;
          }),
          "HostUnreadable",
        ],
        [
          "closingIssuesReferences: null",
          onNode(target, (node) => {
            node.closingIssuesReferences = null;
          }),
          "HostUnreadable",
        ],
        [
          "a null issue node",
          onNode(target, (node) => node.closingIssuesReferences?.nodes.splice(0, 1, null)),
          "HostUnreadable",
        ],
        [
          "hasNextPage with a null cursor",
          onNode(target, (node) => {
            if (node.closingIssuesReferences !== null) {
              node.closingIssuesReferences.pageInfo = { hasNextPage: true, endCursor: null };
            }
          }),
          "HostUnreadable",
        ],
        [
          "the honest answer and an asked node again",
          onNode(target, (node, nodes) => nodes.push(structuredClone(node))),
          "HostUnreadable",
        ],
        [
          "the honest answer and a node of an id not asked",
          onNode(target, (node, nodes) =>
            nodes.push({ ...structuredClone(node), id: "PR_not_asked" }),
          ),
          "HostUnreadable",
        ],
        [
          "a nameWithOwner that is no repository path",
          onNode(target, (node) => {
            for (const each of node.closingIssuesReferences?.nodes ?? []) {
              if (each !== null && each.repository.id !== node.repository.id)
                each.repository.nameWithOwner = "no-path";
            }
          }),
          "HostUnreadable",
        ],
        [
          "an errors envelope with data",
          (_name, honest) =>
            rawReply(
              200,
              JSON.stringify({ ...honest, errors: [{ message: "Something went wrong" }] }),
            ),
          "HostUnreadable",
        ],
        ["a 502", () => rawReply(502, ""), "HostUnavailable"],
        [
          "a 401",
          () => rawReply(401, JSON.stringify({ message: "Bad credentials" })),
          "HostRefused login",
        ],
      ];

      for (const [label, tamper, expected] of forms) {
        const answer = yield* read(world.repository).pipe(
          Effect.provide(
            hostOver("layer", world.repository, withMost(1000), tamper).pipe(
              Layer.provideMerge(closings(world.world.held, world.closes)),
            ),
          ),
        );
        expect(outcome(answer), label).toBe(expected);
      }

      // A pull request with more than 25 references, so the follow-up page is asked; each bad follow-up answer fails the read.
      const pull = world.world.held.find(
        (each) =>
          each.id.number === world.roles.several.number && each.id.repository === world.repository,
      );
      if (pull === undefined) return expect.unreachable("the world holds the change request");
      const many = Array.from({ length: 30 }, (_, index) =>
        issueId(world.world.other, world.named.here.number + index),
      );
      const onFollowUp =
        (change: (data: { node: FollowUp | null }) => void): Tamper =>
        (name, honest) => {
          const copy: { data: { node: FollowUp | null } } = JSON.parse(JSON.stringify(honest));
          if (name === "ClosingIssuesAfter") change(copy.data);

          return rawReply(200, JSON.stringify(copy));
        };
      const followUps: ReadonlyArray<readonly [string, Tamper, string]> = [
        ["an honest follow-up", onFollowUp(() => undefined), "1"],
        [
          "a follow-up node of another id",
          onFollowUp((data) => {
            if (data.node !== null) data.node.id = "PR_another";
          }),
          "HostUnreadable",
        ],
        [
          "a null follow-up node",
          onFollowUp((data) => {
            data.node = null;
          }),
          "HostUnreadable",
        ],
        [
          "a follow-up with a next page and no cursor",
          onFollowUp((data) => {
            if (data.node !== null)
              data.node.closingIssuesReferences.pageInfo = { hasNextPage: true, endCursor: null };
          }),
          "HostUnreadable",
        ],
      ];
      for (const [label, tamper, expected] of followUps) {
        const seen = yield* Effect.gen(function* () {
          return { answer: yield* read(world.repository), sent: yield* sentSoFar };
        }).pipe(
          Effect.provide(
            hostOver("layer", world.repository, withMost(1000), tamper).pipe(
              Layer.provideMerge(closings([pull], [[pull.id, many]])),
            ),
          ),
        );
        expect(
          afterCalls(seen.sent.graphql).length,
          `${label}: the follow-up was asked`,
        ).toBeGreaterThan(0);
        expect(outcome(seen.answer), label).toBe(expected);
      }
    }),
  RUNS,
);

// Plant: `nameWithOwner` used for every issue (j); nodes matched by position, not id (k).
it.effect.prop(
  "GC5 asked in another letter case than GitHub's spelling, issues of the asked repository carry the asked path and others GitHub's own, whatever order the nodes come in",
  { drawn: closingScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = closingWorld(drawn);
      const answer = Result.getOrThrow(
        yield* read(world.repository).pipe(
          Effect.provide(
            hostOver("layer", world.repository, withMost(1000)).pipe(
              Layer.provideMerge(closings(world.world.held, world.closes)),
            ),
          ),
        ),
      );
      const { here, there, third, lower } = world.named;
      const several = answer.find((each) => each.id.number === world.roles.several.number);
      const one = answer.find((each) => each.id.number === world.roles.one.number);

      expect(
        several?.issues.map(issueText),
        "the asked path for its own, the exact path for the others",
      ).toEqual(expectedList([lower, there, here, third]));
      expect(one?.issues.map(issueText), "matched by id: the right list for each").toEqual(
        expectedList([here]),
      );
      expect(answer.map((each) => each.id.number)).toEqual(
        answer.map((each) => each.id.number).toSorted((a, b) => a - b),
      );
    }),
  RUNS,
);

const tokens = (sent: {
  readonly rest: ReadonlyArray<GitHub.Request>;
  readonly graphql: ReadonlyArray<GitHub.GraphQLRequest>;
}) =>
  [...sent.rest, ...sent.graphql].map(({ auth }) =>
    auth._tag === "Token" ? Redacted.value(auth.token) : auth._tag,
  );

// Plant: today's `sendWith` (no `sendGraphQL`: the read fails `HostRefused login`); `sendGraphQL` forwarded with the service's own login.
it.effect.prop(
  "GC6 under a read grant the pull pages and the GraphQL calls all go with the grant's secret, and a grant without read, or an expired one, fails HostRefused and sends nothing",
  { drawn: closingScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = closingWorld(drawn);
      const over = (actions: ReadonlyArray<"read" | "comment">, life: number, wait: number) =>
        Effect.gen(function* () {
          const expires = DateTime.add(yield* DateTime.now, { seconds: life });
          const grant = yield* grantOf(world.repository, actions, expires);
          yield* TestClock.adjust(`${wait} seconds`);

          return yield* Effect.gen(function* () {
            return { answer: yield* read(world.repository), sent: yield* sentSoFar };
          }).pipe(
            Effect.provide(
              CodeHostGitHub.granted(grant, withMost(1000)).pipe(
                Layer.provide(fake()),
                Layer.provideMerge(closings(world.world.held, world.closes)),
              ),
            ),
          );
        });

      const granted = yield* over(["read"], 3600, 0);
      expect(outcome(granted.answer), "a read grant answers").toBe(
        `${world.world.held.filter((each) => each.id.repository === world.repository).length}`,
      );
      expect(granted.sent.graphql.length, "GraphQL was asked").toBeGreaterThan(0);
      expect(new Set(tokens(granted.sent)), "every request with the grant's secret").toEqual(
        new Set([GRANT_SECRET]),
      );

      for (const [label, seen, why] of [
        ["a grant without read", yield* over(["comment"], 3600, 0), "HostRefused grant"],
        ["an expired grant", yield* over(["read"], 1, 2), "HostRefused expired"],
      ] as const) {
        expect(outcome(seen.answer), label).toBe(why);
        expect(tokens(seen.sent), `${label}: nothing sent`).toEqual([]);
      }
    }),
  RUNS,
);
