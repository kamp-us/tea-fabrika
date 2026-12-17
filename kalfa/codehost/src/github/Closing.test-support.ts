// A fake GitHub for the closing-issues read: the REST pull list with each row's `node_id`, and GraphQL's `nodes(ids:)` and `node(id:)` with each
// pull request's `closingIssuesReferences`, paged by `first` and `after` (the cursor is the index as text). It answers from a cell of held change
// requests and links, keeps every REST and GraphQL request it was sent, and can tamper with a GraphQL answer for the wire-form laws.
//
// GitHub's words, as the fake writes them: a pull request's node id and a repository's id are opaque text; a repository is one repository whatever
// the letter case, so its id is made from its lowercase path; an issue of the pull request's own repository carries GitHub's spelling, the asked path
// in the other letter case (j); any other issue carries its own path exactly. GraphQL nodes and REST rows come in reverse order (k).
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, DateTime, Effect, Layer, Match, Option, Ref } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import type { ClosingSubject } from "../ClosingTest.test-support.ts";
import type * as Errors from "../Errors.ts";
import type * as Issue from "../Issue.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import { asked, POLL, pullPages, toPull } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf } from "./Grants.test-support.ts";

type Links = ReadonlyArray<readonly [ChangeRequest.ChangeRequestId, ReadonlyArray<Issue.IssueId>]>;

interface Hosting {
  readonly held: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly links: Links;
  readonly failing: Option.Option<Errors.ReadError>;
}

interface Recorded {
  readonly rest: ReadonlyArray<GitHub.Request>;
  readonly graphql: ReadonlyArray<GitHub.GraphQLRequest>;
}

/** The cell the fake answers from, and what it was sent. */
class Closings extends Context.Service<
  Closings,
  { readonly cell: Ref.Ref<Hosting>; readonly sent: Ref.Ref<Recorded> }
>()("@kalfa/codehost/github/test/Closings") {}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const otherCase = (text: string): string =>
  [...text]
    .map((each) => (each === each.toUpperCase() ? each.toLowerCase() : each.toUpperCase()))
    .join("");

/** GitHub's node id of a pull request. */
export const nodeId = (id: ChangeRequest.ChangeRequestId): string =>
  `PR_${id.repository.toLowerCase()}#${id.number}`;

/** GitHub's id of a repository: one id for every letter case of its path. */
const repositoryNodeId = (path: string): string => `R_${path.toLowerCase()}`;

const same = (a: ChangeRequest.ChangeRequestId, b: ChangeRequest.ChangeRequestId) =>
  a.repository === b.repository && a.number === b.number;

const linksOf = (now: Hosting, id: ChangeRequest.ChangeRequestId): ReadonlyArray<Issue.IssueId> =>
  now.links.findLast(([each]) => same(each, id))?.[1] ?? [];

/** One page of a pull request's references, as GitHub writes it. */
const references = (
  changeRequest: ChangeRequest.ChangeRequest,
  issues: ReadonlyArray<Issue.IssueId>,
  after: string | undefined,
  first: number,
) => {
  const start = after === undefined ? 0 : Number(after) + 1;
  const page = issues.slice(start, start + first);
  const own = changeRequest.id.repository;

  return {
    pageInfo: {
      hasNextPage: start + first < issues.length,
      endCursor: page.length === 0 ? null : String(start + page.length - 1),
    },
    nodes: page.map((issue) => ({
      number: issue.number,
      repository: {
        id: repositoryNodeId(issue.repository),
        nameWithOwner: issue.repository === own ? otherCase(own) : issue.repository,
      },
    })),
  };
};

const pullNode = (now: Hosting, changeRequest: ChangeRequest.ChangeRequest, first: number) => ({
  __typename: "PullRequest",
  id: nodeId(changeRequest.id),
  number: changeRequest.id.number,
  repository: { id: repositoryNodeId(changeRequest.id.repository) },
  closingIssuesReferences: references(
    changeRequest,
    linksOf(now, changeRequest.id),
    undefined,
    first,
  ),
});

/** The honest GraphQL envelope for a request, from what the cell holds now. */
const answerOf = (now: Hosting, request: GitHub.GraphQLRequest): Record<string, unknown> => {
  const { variables } = request.body;
  const first = Number(variables["first"]);
  const find = (id: unknown) => now.held.find((each) => nodeId(each.id) === id);

  if (request.name === "ClosingIssues") {
    const ids = Array.isArray(variables["ids"]) ? variables["ids"] : [];

    return {
      data: {
        nodes: ids
          .map((id) =>
            Option.match(Option.fromNullishOr(find(id)), {
              onNone: () => null,
              onSome: (each) => pullNode(now, each, first),
            }),
          )
          .toReversed(),
      },
    };
  }
  const found = find(variables["id"]);

  return {
    data: {
      node:
        found === undefined
          ? null
          : {
              __typename: "PullRequest",
              id: nodeId(found.id),
              closingIssuesReferences: references(
                found,
                linksOf(now, found.id),
                String(variables["after"]),
                first,
              ),
            },
    },
  };
};

const failureReply = (error: Errors.ReadError): GitHub.Reply =>
  Match.valueTags(error, {
    HostUnavailable: () => ({ status: 503, headers: JSON_HEADERS, body: "" }),
    HostRefused: () => ({
      status: 403,
      headers: JSON_HEADERS,
      body: JSON.stringify({ message: "Resource not accessible by integration" }),
    }),
    HostUnreadable: () => ({ status: 200, headers: JSON_HEADERS, body: "{ not json" }),
    TooMany: () => {
      throw new Error("the core counts a list, so no law sets TooMany on a host");
    },
  });

/** How a law changes an honest GraphQL answer: the honest envelope in, the reply out. */
export type Tamper = (name: string, honest: Record<string, unknown>) => GitHub.Reply;

const asJson = (envelope: Record<string, unknown>): GitHub.Reply => ({
  status: 200,
  headers: JSON_HEADERS,
  body: JSON.stringify(envelope),
});

/** In pages of `size`, at least one. */
const chunked = <A>(
  items: ReadonlyArray<A>,
  size: number,
): readonly [ReadonlyArray<A>, ...Array<ReadonlyArray<A>>] => {
  const [first = [], ...rest] = Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

  return [first, ...rest];
};

const inState = (
  state: GitHub.QueryValue | undefined,
  changeRequest: ChangeRequest.ChangeRequest,
): boolean =>
  state === "open"
    ? changeRequest._tag === "Draft" || changeRequest._tag === "Open"
    : state === "closed"
      ? changeRequest._tag === "Merged" || changeRequest._tag === "Closed"
      : true;

/** A `GitHub` service over the cell: REST pages of pulls with their node ids, and the two GraphQL reads. */
export const fake = (
  tamper: Tamper = (_name, honest) => asJson(honest),
): Layer.Layer<GitHub.GitHub, never, Closings> =>
  Layer.effect(
    GitHub.GitHub,
    Closings.use(({ cell, sent }) =>
      Effect.succeed(
        GitHub.GitHub.of({
          poll: POLL,
          send: (request) =>
            Effect.gen(function* () {
              yield* Ref.update(sent, (all) => ({ ...all, rest: [...all.rest, request] }));
              const now = yield* Ref.get(cell);
              const listed = now.held
                .filter(
                  (each) =>
                    each.id.repository === asked(request) && inState(request.query["state"], each),
                )
                .toSorted((a, b) => b.id.number - a.id.number)
                .map((each) => ({ ...toPull(each), node_id: nodeId(each.id) }));

              return yield* GitHub.GitHub.use((rest) => rest.send(request)).pipe(
                Effect.provide(
                  GitHubTest.layer([
                    pullPages(chunked(listed, Number(request.query["per_page"] ?? 30))),
                  ]),
                ),
              );
            }),
          sendGraphQL: (request) =>
            Effect.gen(function* () {
              yield* Ref.update(sent, (all) => ({ ...all, graphql: [...all.graphql, request] }));
              const now = yield* Ref.get(cell);

              return Option.match(now.failing, {
                onSome: failureReply,
                onNone: () => tamper(request.name, answerOf(now, request)),
              });
            }),
        }),
      ),
    ),
  );

/** A cell holding these change requests and links, with nothing sent yet. */
export const closings = (
  held: ReadonlyArray<ChangeRequest.ChangeRequest>,
  links: Links,
): Layer.Layer<Closings> =>
  Layer.effect(
    Closings,
    Effect.all({
      cell: Ref.make<Hosting>({ held, links, failing: Option.none() }),
      sent: Ref.make<Recorded>({ rest: [], graphql: [] }),
    }),
  );

/** What the fake was sent so far. */
export const sentSoFar: Effect.Effect<Recorded, never, Closings> = Closings.use(({ sent }) =>
  Ref.get(sent),
);

/** A reply GitHub gives as raw text, for a status the honest envelope cannot say. */
export const rawReply = (status: number, body: string): GitHub.Reply => ({
  status,
  headers: JSON_HEADERS,
  body,
});

/** The layer under test, with no grant or with a `read` grant on `repository`, over the fake. */
export const hostOver = (
  mode: "layer" | "granted",
  repository: RepositoryPath,
  settings: Settings.Values,
  tamper?: Tamper,
) => {
  const adapter =
    mode === "layer"
      ? CodeHostGitHub.layer(settings)
      : Layer.unwrap(
          Effect.gen(function* () {
            const expires = DateTime.add(yield* DateTime.now, { days: 1 });

            return CodeHostGitHub.granted(yield* grantOf(repository, ["read"], expires), settings);
          }),
        );

  return adapter.pipe(Layer.provide(fake(tamper)));
};

/** The closing laws' subject on GitHub, under `layer` or under `granted` with a `read` grant on the seed's repository. */
export const closingSubject = (mode: "layer" | "granted"): ClosingSubject<Closings> => ({
  host: (seed, settings) =>
    hostOver(mode, seed.repository, settings).pipe(
      Layer.provideMerge(closings(seed.changeRequests, seed.closes)),
    ),
  close: (id, issues) =>
    Closings.use(({ cell }) =>
      Ref.update(cell, (now) => ({ ...now, links: [...now.links, [id, issues] as const] })),
    ),
  fail: (_name, error) =>
    Closings.use(({ cell }) => Ref.update(cell, (now) => ({ ...now, failing: error }))),
});
