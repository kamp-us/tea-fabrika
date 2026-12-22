import * as GitHubTest from "@kalfa/github/test";
// The Worker W1 to W3 (grant.integration.test.ts) talk to: the real fabrikalfa Worker's program, its real Ledger object and Secrets' real
// Cloudflare store, with one change: GitHub is `GitHubTest.httpClient` over the answers of `github-answers.test-support.ts`, in place of `fetch`. Three routes of its own let the
// test see inside: `/seen` answers what the stand-in was sent, `/ledger` every entry the Ledger object holds, and `/fail-mint` makes the next
// token mint answer 502. Its env holds a throwaway
// key and an asker's hash, which the test sets before it loads this module. It is bundled by Alchemy and run by workerd with no Node
// compatibility, so it imports nothing of Node's.
import { RemoteLedger, Revision } from "@kalfa/ledger";
import { Reader, stub } from "@kalfa/ledger/cloudflare";
import { Effect, Layer, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import { gitData, workerdCommit } from "./commit-answers.test-support.ts";
import {
  APP_ID,
  ASKER_BINDING,
  answers,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  DIGEST_BINDING,
  DIGEST_VARIABLE,
  GET_PULL_ROUTE,
  HASH_VARIABLE,
  INSTALLATION_TOKEN,
  issueAnswers,
  KEY_VARIABLE,
  LOST_PULL,
  pull,
  pullAnswers,
  REPOSITORY,
  seenBy,
  TOKEN_ROUTE,
  UPDATE_VARIABLE_ROUTE,
  VARIABLE_ROUTE,
  WORKER_PULL,
} from "./github-answers.test-support.ts";
import { Fabrikalfa, program, records, RecordsLive } from "./worker.ts";

const commits = gitData({
  commits: [workerdCommit.parent],
  branches: [[workerdCommit.branch, workerdCommit.parent]],
  made: workerdCommit.next,
});

/** The worker's pull, and one more whose close GitHub applies and whose reply it loses: each answer picks by the pull's number. */
const lost = (route: string): GitHubTest.Answer | undefined =>
  route === GET_PULL_ROUTE
    ? { route, reply: () => json(pull(LOST_PULL)) }
    : route === CLOSE_PULL_ROUTE
      ? { route, reply: () => json({ message: "synthetic lost reply" }, 502) }
      : undefined;
const pulls = pullAnswers(WORKER_PULL).map((answer): GitHubTest.Answer => {
  const other = lost(answer.route);
  return other === undefined
    ? answer
    : {
        route: answer.route,
        reply: (request) =>
          (Number(request.params["pull_number"]) === LOST_PULL.number ? other : answer).reply(
            request,
          ),
      };
});
let mintFails = false;
const github = GitHubTest.httpClient([
  ...answers({
    appId: APP_ID,
    repository: REPOSITORY,
    installationToken: INSTALLATION_TOKEN,
    host: "good",
  }).map((answer): GitHubTest.Answer => {
    if (answer.route !== TOKEN_ROUTE) return answer;
    return {
      ...answer,
      reply: (request) => {
        if (!mintFails) return answer.reply(request);
        mintFails = false;
        return json({ message: "Server Error" }, 502);
      },
    };
  }),
  ...issueAnswers(2411, "https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-77").map(
    (answer): GitHubTest.Answer =>
      answer.route === COMMENT_ROUTE
        ? {
            ...answer,
            reply: (request) =>
              (Number(request.params["issue_number"]) === WORKER_PULL.number
                ? (pulls.find(({ route }) => route === COMMENT_ROUTE) ?? answer)
                : answer
              ).reply(request),
          }
        : answer,
  ),
  ...pulls.filter(({ route }) => route !== COMMENT_ROUTE),
  ...commits.answers,
  {
    route: VARIABLE_ROUTE,
    reply: () => ({
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "CI_CONFIG", value: '{"stale":"古い"}' }),
    }),
  },
  { route: UPDATE_VARIABLE_ROUTE, reply: () => ({ status: 204, headers: {}, body: "" }) },
]);

const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});

const answerJson = (value: unknown) =>
  HttpServerResponse.text(JSON.stringify(value), { contentType: "application/json" });

export default Fabrikalfa.make(
  {
    name: "fabrikalfa-laws",
    main: import.meta.url,
    compatibility: { date: "2026-10-12" },
    env: {
      GITHUB_APP_KEY: process.env[KEY_VARIABLE] ?? "",
      [ASKER_BINDING]: process.env[HASH_VARIABLE] ?? "",
      [DIGEST_BINDING]: process.env[DIGEST_VARIABLE] ?? "",
    },
  },
  Effect.gen(function* () {
    const app = yield* program(github.layer);
    const ledger = stub(yield* records, "fabrikalfa").pipe(
      Layer.provide(Reader.layer("fabrikalfa-laws")),
    );

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = new URL(request.url, "http://laws").pathname;

        if (path === "/seen") {
          return answerJson(seenBy(github));
        }

        if (path === "/fail-mint") {
          mintFails = true;
          return answerJson({});
        }

        if (path === "/ledger") {
          return yield* RemoteLedger.use((remote) =>
            remote.streams("").pipe(
              Stream.flatMap((stream) => remote.read(stream, Revision.make(0))),
              Stream.runCollect,
            ),
          ).pipe(Effect.provide(ledger), Effect.map(answerJson), Effect.orDie);
        }

        return yield* app.fetch;
      }),
    };
  }).pipe(Effect.provide(RecordsLive)),
);
