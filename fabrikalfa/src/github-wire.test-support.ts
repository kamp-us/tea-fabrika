// GitHub for the grant laws, below the login: an `HttpClient` that carries each request the live client sends to the first answer made with
// `@kalfa/github/test` whose route text fits its method and path, and records what it saw. `@kalfa/github/test`'s own Layer replaces the
// whole `GitHub` service, so no caller could run the real App login over it; this one sits where `FetchHttpClient.layer` goes, so auth-app
// really signs each JWT and the live client really sends. It imports nothing of Node's, so the workerd test Worker uses it too.
import * as GitHub from "@kalfa/github";
import type * as GitHubTest from "@kalfa/github/test";
import { Effect, Layer, Predicate, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

/** One request the stand-in was sent: its route text, its path, its body as text, and the token it carried, if any. */
export interface Seen {
  readonly route: string;
  readonly path: string;
  readonly body: string;
  readonly token: string | undefined;
}

/** The path's values for a route's `{name}` parts, or none when the path is not the route's. */
const fill = (template: string, path: string): Readonly<Record<string, string>> | undefined => {
  const want = template.split("/");
  const got = path.split("/");

  if (want.length !== got.length) {
    return undefined;
  }

  const params: Record<string, string> = {};

  for (const [index, part] of want.entries()) {
    const value = got[index] ?? "";
    const name = /^\{(\w+)\}$/u.exec(part)?.[1];

    if (name === undefined) {
      if (part !== value) {
        return undefined;
      }
    } else {
      params[name] = decodeURIComponent(value);
    }
  }

  return params;
};

const decoder = new TextDecoder();

/**
 * The stand-in over `answers`, and the list it records each request in, in order. A request no answer covers answers 599 with a body that
 * names it, so a law that forgot one sees it fail.
 */
export const wire = (
  answers: ReadonlyArray<GitHubTest.Answer>,
): { readonly seen: ReadonlyArray<Seen>; readonly layer: Layer.Layer<HttpClient.HttpClient> } => {
  const seen: Array<Seen> = [];

  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const body = request.body._tag === "Uint8Array" ? decoder.decode(request.body.body) : "";
      const token = /^Bearer (.+)$/u.exec(request.headers.authorization ?? "")?.[1];
      const found = answers.flatMap((answer) => {
        const [method, template] = answer.route.split(" ");
        const params = method === request.method && template !== undefined ? fill(template, url.pathname) : undefined;

        return params === undefined ? [] : [{ answer, params }];
      })[0];

      seen.push({ route: found?.answer.route ?? `${request.method} ${url.pathname}`, path: url.pathname, body, token });

      if (found === undefined) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(`no answer covers ${request.method} ${url.pathname}`, { status: 599 }),
        );
      }

      const asked: GitHub.Request = {
        route: found.answer.route,
        method: Schema.decodeUnknownSync(GitHub.Method)(request.method),
        path: url.pathname,
        params: found.params,
        query: Object.fromEntries(url.searchParams),
        ...(body === "" ? {} : { body: JSON.parse(body) }),
        auth: { _tag: "None" },
      };
      const reply = found.answer.reply(asked);

      return HttpClientResponse.fromWeb(request, new Response(reply.body === "" ? null : reply.body, reply));
    }),
  );

  return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

// ---- GitHub's answers, the same in Node and in workerd

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const json = (value: unknown, status = 200) => ({ status, headers: JSON_HEADERS, body: JSON.stringify(value) });

export const APP_ROUTE = "GET /app";
export const INSTALLATION_ROUTE = "GET /repos/{owner}/{repo}/installation";
export const TOKEN_ROUTE = "POST /app/installations/{installation_id}/access_tokens";
export const USER_ROUTE = "GET /users/{username}";

/** The routes a JWT goes on: the App's own. */
export const APP_ROUTES: ReadonlyArray<string> = [APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE];

/** (h) How GitHub answers after a good login. */
export const HOST = [
  "good",
  "installation-404",
  "token-422",
  "token-5xx",
  "narrower",
  "other-repository",
  "letter-case",
] as const;

export type Host = (typeof HOST)[number];

/** The record's reason for each failing answer. */
export const REASON: { readonly [H in Exclude<Host, "good">]: string } = {
  "installation-404": "host_refused",
  "token-422": "host_refused",
  "token-5xx": "host_unavailable",
  narrower: "narrower",
  "other-repository": "repositories",
  "letter-case": "host_refused",
};

/** The bot's account. */
export const BOT = { id: 99, login: "fabrikalfa[bot]" } as const;

/** The repository the token answer names, for the asked one. */
const answeredRepository = (host: Host, repository: string): string =>
  host === "other-repository" ? `${repository}-other` : host === "letter-case" ? repository.toUpperCase() : repository;

/** GitHub's answers for one draw: a good App, then the installation, token and bot answers `host` says. */
export const answers = (options: {
  readonly appId: number;
  readonly repository: string;
  readonly installationToken: string;
  readonly host: Host;
}): ReadonlyArray<GitHubTest.Answer> => [
  { route: APP_ROUTE, reply: () => json({ id: options.appId, slug: "fabrikalfa" }) },
  {
    route: INSTALLATION_ROUTE,
    reply: () =>
      options.host === "installation-404"
        ? json({ message: "Not Found" }, 404)
        : json({ id: 7, app_slug: "fabrikalfa" }),
  },
  {
    route: TOKEN_ROUTE,
    reply: (asked) => {
      if (options.host === "token-422") {
        return json({ message: "The permissions requested are not granted to this installation." }, 422);
      }

      if (options.host === "token-5xx") {
        return json({ message: "Server Error" }, 502);
      }

      const body = Predicate.isObject(asked.body) && !Array.isArray(asked.body) ? asked.body : {};
      const permissions = Predicate.isObject(body["permissions"]) ? { ...body["permissions"] } : {};
      const narrowed =
        options.host === "narrower" ? Object.fromEntries(Object.entries(permissions).slice(1)) : permissions;
      const repository = answeredRepository(options.host, options.repository);

      return json(
        {
          token: options.installationToken,
          expires_at: "2099-01-01T00:00:00Z",
          permissions: { ...narrowed, metadata: "read" },
          repository_selection: "selected",
          repositories: [{ id: 1, name: repository.split("/")[1] ?? repository, full_name: repository }],
        },
        201,
      );
    },
  },
  { route: USER_ROUTE, reply: () => json(BOT) },
];

// ---- the workerd laws' Worker (grant-worker.test-support.ts), whose module reads its env when it loads: so the test reads these from here

/** The App id the test's settings name. */
export const APP_ID = 4242;

/** The installation token the stand-in gives. */
export const INSTALLATION_TOKEN = "ghs_workerdLawToken";

/** The repository the test asks on. */
export const REPOSITORY = "kamp-us/tea-fabrika";

/** The env variables the test sets before it loads this module: the key's PEM and the asker's hash. */
export const KEY_VARIABLE = "FABRIKALFA_LAW_KEY";
export const HASH_VARIABLE = "FABRIKALFA_LAW_HASH";

/** The Worker secret the asker's hash is under. */
export const ASKER_BINDING = "ASKER_LAW_SHA256";
