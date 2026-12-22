// GitHub for the grant laws: the answers GitHub gives in each case a law draws, the constants of the workerd laws' Worker, and what a law
// reads of each request `GitHubTest.httpClient` was sent. The client itself is `@kalfa/github/test`'s, under the real App login, so
// auth-app really signs each JWT and the live client really sends. This file imports nothing of Node's, so the workerd test Worker uses it too.
import type * as GitHubTest from "@kalfa/github/test";
import { Predicate, Redacted } from "effect";

/** One request GitHub was sent, as a law reads it: its route text, its path, its body as JSON text, and the token it carried, if any. */
export interface Seen {
  readonly route: string;
  readonly path: string;
  readonly body: string;
  readonly token: string | undefined;
}

/** What `GitHubTest.httpClient` was sent, as the laws read it. */
export const seenBy = (client: GitHubTest.Client): ReadonlyArray<Seen> =>
  client.sent().map((request) => ({
    route: request.route,
    path: request.path,
    body: request.body === undefined ? "" : JSON.stringify(request.body),
    token: request.auth._tag === "Token" ? Redacted.value(request.auth.token) : undefined,
  }));

// ---- GitHub's answers, the same in Node and in workerd

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const json = (value: unknown, status = 200) => ({
  status,
  headers: JSON_HEADERS,
  body: JSON.stringify(value),
});

export const APP_ROUTE = "GET /app";
export const INSTALLATION_ROUTE = "GET /repos/{owner}/{repo}/installation";
export const TOKEN_ROUTE = "POST /app/installations/{installation_id}/access_tokens";
export const USER_ROUTE = "GET /users/{username}";
export const REVOKE_ROUTE = "DELETE /installation/token";
export const VARIABLE_ROUTE = "GET /repos/{owner}/{repo}/actions/variables/{name}";
export const ISSUE_ROUTE = "GET /repos/{owner}/{repo}/issues/{issue_number}";
export const COMMENT_ROUTE = "POST /repos/{owner}/{repo}/issues/{issue_number}/comments";
export const UPDATE_VARIABLE_ROUTE = "PATCH /repos/{owner}/{repo}/actions/variables/{name}";
export const LIST_PULLS_ROUTE = "GET /repos/{owner}/{repo}/pulls";
export const POST_PULL_ROUTE = "POST /repos/{owner}/{repo}/pulls";
export const GET_PULL_ROUTE = "GET /repos/{owner}/{repo}/pulls/{pull_number}";
export const CLOSE_PULL_ROUTE = "PATCH /repos/{owner}/{repo}/pulls/{pull_number}";

/** The routes a JWT goes on: the App's own. */
export const APP_ROUTES: ReadonlyArray<string> = [APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE];

/** (h) How GitHub answers after a good login. */
export const HOST = [
  "good",
  "installation-404",
  "installation-401",
  "token-422",
  "token-403",
  "token-5xx",
  "narrower",
  "wider",
  "other-repository",
  "letter-case",
] as const;

export type Host = (typeof HOST)[number];

/**
 * Why the record says each failing answer gave no grant: its reason, and for a refusal by the host, which of codehost's `HostRefused`
 * reasons it was. A 404 on a read is `missing`, a 401 is `login`, any other 4xx is `denied`, and a repository in another letter case is
 * `letter_case`.
 */
export const WHY: {
  readonly [H in Exclude<Host, "good">]: { readonly reason: string; readonly refused?: string };
} = {
  "installation-404": { reason: "host_refused", refused: "missing" },
  "installation-401": { reason: "host_refused", refused: "login" },
  "token-422": { reason: "host_refused", refused: "denied" },
  "token-403": { reason: "host_refused", refused: "denied" },
  "token-5xx": { reason: "host_unavailable" },
  narrower: { reason: "narrower" },
  wider: { reason: "wider" },
  "other-repository": { reason: "repositories" },
  "letter-case": { reason: "host_refused", refused: "letter_case" },
};

/**
 * The answers in which GitHub gave a token that nobody will hold: the core refuses the grant, or a step after the token fails. Each ends with
 * the token's revoke, sent with that token.
 */
export const REVOKED: ReadonlyArray<Host> = [
  "narrower",
  "wider",
  "other-repository",
  "letter-case",
];

/** The write permissions an ask can lack: `wider` adds the first one the ask did not name, so the token opens an action outside `gives`. */
const WRITES = [
  "administration",
  "contents",
  "pull_requests",
  "issues",
  "checks",
  "statuses",
] as const;

/** The bot's account. */
export const BOT = { id: 99, login: "fabrikalfa[bot]" } as const;

/** The repository the token answer names, for the asked one. */
const answeredRepository = (host: Host, repository: string): string =>
  host === "other-repository"
    ? `${repository}-other`
    : host === "letter-case"
      ? repository.toUpperCase()
      : repository;

/** GitHub's answers for one draw: a good App, then the installation, token and bot answers `host` says. */
export const answers = (options: {
  readonly appId: number;
  readonly repository: string;
  readonly installationToken: string;
  readonly host: Host;
  /** GitHub's own id for the repository, 1 when left out. */
  readonly repositoryId?: number;
}): ReadonlyArray<GitHubTest.Answer> => [
  { route: APP_ROUTE, reply: () => json({ id: options.appId, slug: "fabrikalfa" }) },
  {
    route: INSTALLATION_ROUTE,
    reply: () =>
      options.host === "installation-404"
        ? json({ message: "Not Found" }, 404)
        : options.host === "installation-401"
          ? json({ message: "A JSON web token could not be decoded" }, 401)
          : json({ id: 7, app_slug: "fabrikalfa" }),
  },
  {
    route: TOKEN_ROUTE,
    reply: (asked) => {
      if (options.host === "token-422") {
        return json(
          { message: "The permissions requested are not granted to this installation." },
          422,
        );
      }

      if (options.host === "token-403") {
        return json({ message: "Resource not accessible by integration" }, 403);
      }

      if (options.host === "token-5xx") {
        return json({ message: "Server Error" }, 502);
      }

      const body = Predicate.isObject(asked.body) && !Array.isArray(asked.body) ? asked.body : {};
      const permissions = Predicate.isObject(body["permissions"]) ? { ...body["permissions"] } : {};
      const unasked = WRITES.find((name) => permissions[name] !== "write");
      const narrowed =
        options.host === "narrower"
          ? Object.fromEntries(Object.entries(permissions).slice(1))
          : options.host === "wider" && unasked !== undefined
            ? { ...permissions, [unasked]: "write" }
            : permissions;
      const repository = answeredRepository(options.host, options.repository);

      return json(
        {
          token: options.installationToken,
          expires_at: "2099-01-01T00:00:00Z",
          permissions: { ...narrowed, metadata: "read" },
          repository_selection: "selected",
          repositories: [
            {
              id: options.repositoryId ?? 1,
              name: repository.split("/")[1] ?? repository,
              full_name: repository,
            },
          ],
        },
        201,
      );
    },
  },
  { route: USER_ROUTE, reply: () => json(BOT) },
  // GitHub ends a token with 204 and no body.
  { route: REVOKE_ROUTE, reply: () => ({ status: 204, headers: {}, body: "" }) },
];

// ---- the workerd laws' Worker (grant-worker.test-support.ts), whose module reads its env when it loads: so the test reads these from here

/** The App id the test's settings name. */
export const APP_ID = 4242;

/** The installation token the stand-in gives. */
export const INSTALLATION_TOKEN = "ghs_workerdLawToken";

/** The repository the test asks on. */
export const REPOSITORY = "kamp-us/tea-fabrika";

/** The env variables the test sets before it loads this module: the key's PEM, the asker's hash and the digest key. */
export const KEY_VARIABLE = "FABRIKALFA_LAW_KEY";
export const HASH_VARIABLE = "FABRIKALFA_LAW_HASH";
export const DIGEST_VARIABLE = "FABRIKALFA_LAW_DIGEST_KEY";

/** The Worker secret the asker's hash is under. */
export const ASKER_BINDING = "ASKER_LAW_SHA256";

/** The Worker secret the request digests are keyed with. */
export const DIGEST_BINDING = "BOT_WRITE_DIGEST_KEY";

interface PullFixture {
  readonly repository: string;
  readonly number: number;
  readonly source: string;
  readonly target: string;
  readonly state?: "Draft" | "Open" | "Closed" | "Merged";
  readonly sourceRepository?: string;
}

/** A GitHub wire reply, with private text different from what the asker supplied. */
export const pull = (input: PullFixture) => ({
  number: input.number,
  state: input.state === "Closed" || input.state === "Merged" ? "closed" : "open",
  draft: input.state === undefined || input.state === "Draft",
  merged_at: input.state === "Merged" ? "2025-10-01T00:00:00Z" : null,
  merge_commit_sha: input.state === "Merged" ? "b".repeat(40) : null,
  title: "synthetic private host title",
  body: "synthetic private host body",
  user: BOT,
  head: {
    ref: input.source,
    sha: "a".repeat(40),
    repo: {
      id:
        input.sourceRepository === undefined || input.sourceRepository === input.repository ? 1 : 2,
      full_name: input.sourceRepository ?? input.repository,
    },
  },
  base: { ref: input.target, repo: { id: 1, full_name: input.repository } },
});

/** A fresh pull that the stand-in remembers at the HTTP boundary. */
export const pullAnswers = (
  input: Omit<PullFixture, "state" | "sourceRepository">,
): ReadonlyArray<GitHubTest.Answer> => {
  let state: PullFixture["state"];
  const found = () => ({ ...input, state: state ?? "Draft" });
  return [
    {
      route: LIST_PULLS_ROUTE,
      reply: () => json(state === "Open" || state === "Draft" ? [pull(found())] : []),
    },
    {
      route: POST_PULL_ROUTE,
      reply: () => {
        state = "Draft";
        return json(pull(found()), 201);
      },
    },
    {
      route: GET_PULL_ROUTE,
      reply: () =>
        state === undefined ? json({ message: "Not Found" }, 404) : json(pull(found())),
    },
    {
      route: CLOSE_PULL_ROUTE,
      reply: () => {
        state = "Closed";
        return json(pull(found()));
      },
    },
    {
      route: COMMENT_ROUTE,
      reply: () =>
        json(
          {
            id: input.number,
            html_url: `https://github.com/${input.repository}/issues/${input.number}#issuecomment-${input.number}`,
          },
          201,
        ),
    },
  ];
};

export const WORKER_PULL = {
  repository: REPOSITORY,
  source: "Work/fixture-2669",
  target: "Main",
  number: 2669,
};

/** A pull whose close GitHub applies and whose reply is lost: GitHub answers its PATCH 502 (L12 of the plan for ticket 3803). */
export const LOST_PULL = { ...WORKER_PULL, source: "Work/fixture-2670", number: 2670 };

export const issueAnswers = (number: number, link: string): ReadonlyArray<GitHubTest.Answer> => [
  { route: ISSUE_ROUTE, reply: () => json({ number }) },
  { route: COMMENT_ROUTE, reply: () => json({ id: number, html_url: link }, 201) },
];
