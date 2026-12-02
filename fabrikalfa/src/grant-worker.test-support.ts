// The laws use the real program and SQLite-backed Ledger with GitHub standing in for fetch.
// `/seen` inspects the GitHub stand-in; `/ledger` only inspects the grant object. The Feed object
// seeds itself once in its constructor, without a writer route or RPC during the shared Worker build.
import { DurableObjectState } from "@alchemy.run/cloudflare";
import * as GitHubTest from "@kalfa/github/test";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { layer as ledgerLayer, serve as ledgerCalls, stub } from "@kalfa/ledger/cloudflare";
import { Effect, Layer, Result, Scope, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { shared, trace } from "./feed.test-support.ts";
import * as FeedMcp from "./FeedMcp.ts";
import {
  APP_ID,
  ASKER_BINDING,
  answers,
  HASH_VARIABLE,
  INSTALLATION_TOKEN,
  issueAnswers,
  KEY_VARIABLE,
  REPOSITORY,
  seenBy,
  UPDATE_VARIABLE_ROUTE,
  VARIABLE_ROUTE,
} from "./github-answers.test-support.ts";
import * as ReadFeed from "./ReadFeed.ts";
import { Fabrikalfa, program, Records } from "./worker.ts";

const github = GitHubTest.httpClient([
  ...answers({ appId: APP_ID, repository: REPOSITORY, installationToken: INSTALLATION_TOKEN, host: "good" }),
  ...issueAnswers(2411, "https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-77"),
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

const syntheticName = "fabrikalfa-synthetic-feed";
const RecordsFixture = Records.make(
  Effect.succeed(
    Effect.gen(function* () {
      const state = yield* DurableObjectState;
      const built = yield* Layer.buildWithScope(ledgerLayer(), yield* Scope.make()).pipe(Effect.orDie);
      if (state.id.name === syntheticName) {
        yield* Ledger.use((ledger) =>
          ledger.transaction((tx) => {
            if (tx.head(shared).revision !== 0) return;
            for (const { stream, id, type, body } of trace) {
              const kept = tx.append(stream, id, { type, body });
              if (Result.isFailure(kept)) throw kept.failure;
            }
          }),
        ).pipe(Effect.provide(built), Effect.orDie);
      }
      return yield* ledgerCalls.pipe(Effect.provide(built));
    }),
  ),
);

const json = (value: unknown) => HttpServerResponse.text(JSON.stringify(value), { contentType: "application/json" });

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy runs this Worker from main: import.meta.url, and workerd loads a Worker by its default export (0058)
export default Fabrikalfa.make(
  {
    name: "fabrikalfa-laws",
    main: import.meta.url,
    compatibility: { date: "2026-10-12" },
    env: {
      GITHUB_APP_KEY: process.env[KEY_VARIABLE] ?? "",
      [ASKER_BINDING]: process.env[HASH_VARIABLE] ?? "",
      BOARD_TOKEN_SHA256: process.env.FABRIKALFA_LAW_BOARD_HASH ?? "",
    },
  },
  Effect.gen(function* () {
    const binding = yield* Records.from(Fabrikalfa);
    const ledger = stub(binding, "fabrikalfa");
    const synthetic = stub(binding, syntheticName);
    const app = yield* program(github.layer, FeedMcp.serve(ReadFeed.read.pipe(Effect.provide(synthetic))));

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const path = new URL(request.url, "http://laws").pathname;

        if (path === "/seen") {
          return json(seenBy(github));
        }

        if (path === "/ledger") {
          return yield* RemoteLedger.use((remote) =>
            remote.streams("").pipe(
              Stream.flatMap((stream) => remote.read(stream, Revision.make(0))),
              Stream.runCollect,
            ),
          ).pipe(Effect.provide(ledger), Effect.map(json), Effect.orDie);
        }

        return yield* app.fetch;
      }),
    };
  }).pipe(Effect.provide(RecordsFixture)),
);
