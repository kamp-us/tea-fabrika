// W1 to W3 on real workerd: the fabrikalfa Worker's own program, with its real Ledger object and Secrets' real Cloudflare store, deployed by
// Alchemy's local dev with a throwaway key and an asker's hash in its env, and GitHub answered by the stand-in in the Worker
// (grant-worker.test-support.ts). What only this shows: the Ledger object's calls, the store's env read and auth-app's WebCrypto signing in
// workerd with no Node compatibility. It starts workerd and binds a port on 127.0.0.1, so it runs in CI and in a cloud session, never on the
// laptop. One draw per run, a fixed seed and no shrinking: each draw is a workerd start.
import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { Entry } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, ConfigProvider, Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { routes, workerdCommit } from "./commit-answers.test-support.ts";
import {
  ASKER_BINDING,
  COMMENT_ROUTE,
  CLOSE_PULL_ROUTE,
  GET_PULL_ROUTE,
  ISSUE_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  TOKEN_ROUTE,
  APP_ID,
  HASH_VARIABLE,
  INSTALLATION_TOKEN,
  KEY_VARIABLE,
  REPOSITORY,
  UPDATE_VARIABLE_ROUTE,
  VARIABLE_ROUTE,
  WORKER_PULL,
} from "./github-answers.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { RecordJson } from "./Record.ts";
import * as Settings from "./Settings.ts";

/** A module that would not load. It is a fault of the set-up, so the layer dies with it. */
class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()("LoadFailed", {
  cause: Schema.Defect(),
}) {}

const load = <A>(module: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise({ try: module, catch: (cause) => new LoadFailed({ cause }) }));

/** The test Worker's settings: one asker with repository permissions and the app's fetcher row. */
const settingsOf = (token: string) =>
  Law.tomlOf({
    appId: APP_ID,
    askers: [{ name: "law", binding: ASKER_BINDING, token }],
    rows: [
      Law.holds("law", "read", REPOSITORY),
      Law.holds("law", "comment", REPOSITORY),
      Law.holds("law", "open", REPOSITORY),
      Law.holds("law", "close", REPOSITORY),
      Law.holds("law", "push", REPOSITORY),
      { subject: "asker:law", relation: "variable_writer", object: `repository:${REPOSITORY}` },
      Law.FETCHER,
    ],
  });

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const boardToken = (token: string) => `board-${token}`;

class Deployed extends Context.Service<
  Deployed,
  { readonly url: string; readonly pair: Law.Pair; readonly token: string }
>()("fabrikalfa/grant.integration.test/Deployed") {}

/** Sets each variable for the scope, and puts back what was there when it closes. */
const withEnv = (vars: Readonly<Record<string, string>>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]] as const));

      Object.assign(process.env, vars);

      return saved;
    }),
    (saved) =>
      Effect.sync(() => {
        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = value;
          }
        }
      }),
  );

/** The test Worker, deployed by Alchemy's local dev in a fresh home, with the settings' snapshot carried as the real stack carries it. */
const deployed = Layer.effect(
  Deployed,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "fabrikalfa-grant-" });
    // The one draw of a run, with the seed: each draw is a workerd start.
    const [drawn] = yield* Arbitrary.sampleEffect(Arbitrary.all({ key: Law.pick([0, 1]), token: Law.token }), {
      count: runsFor({ fast: 1, full: 1 }),
      seed: Law.SEED,
    }).pipe(Effect.orDie);
    const pair = Law.keyAt(drawn?.key ?? 0);
    const token = drawn?.token ?? "0".repeat(64);

    yield* withEnv({
      ALCHEMY_HOME: path.join(home, "alchemy"),
      DO_NOT_TRACK: "1",
      [KEY_VARIABLE]: pair.pkcs8,
      [HASH_VARIABLE]: Law.sha256(token),
      FABRIKALFA_LAW_BOARD_HASH: Law.sha256(boardToken(token)),
    });

    const snapshot = yield* Settings.snapshot.pipe(
      Effect.provide(Law.settingsLayer(settingsOf(token))),
      Effect.provide(Digest.layerWebCrypto),
    );
    const Cloudflare = yield* load(() => import("@alchemy.run/cloudflare"));
    const Alchemy = yield* load(() => import("alchemy"));
    const { deploy } = yield* load(() => import("alchemy/Deploy"));
    const { localState } = yield* load(() => import("alchemy/State/LocalState"));
    const { AlchemyContext } = yield* load(() => import("alchemy/AlchemyContext"));
    const { ArtifactStore, createArtifactStore } = yield* load(() => import("alchemy/Artifacts"));
    const Interaction = yield* load(() => import("alchemy/Interaction"));
    const { AuthProvidersLive } = yield* load(() => import("alchemy/Auth/Registry"));
    const { Fabrikalfa } = yield* load(() => import("./worker.ts"));
    const fixture = yield* load(() => import("./grant-worker.test-support.ts"));

    const stack = Alchemy.Stack(
      "fabrikalfa-laws",
      { providers: Cloudflare.providers(), state: Alchemy.localState() },
      Effect.gen(function* () {
        const worker = yield* Fabrikalfa.pipe(Effect.provide(fixture.default));

        return { url: worker.url };
      }),
    );

    const outputs = yield* deploy({ stack, stage: "local", dev: true, scope: yield* Effect.scope }).pipe(
      Effect.provide(localState()),
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(AlchemyContext, { dotAlchemy: path.join(home, ".alchemy"), dev: true, adopt: false }),
          Layer.succeed(ArtifactStore, createArtifactStore()),
          Interaction.layerNonInteractive(),
          AuthProvidersLive,
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ FABRIKALFA_COMMIT: COMMIT, FABRIKALFA_SETTINGS: snapshot }),
          ),
        ),
      ),
      Effect.orDie,
    );

    return { url: String(outputs.url), pair, token };
  }).pipe(Effect.provide([NodeServices.layer])),
);

const call = (method: "GET" | "POST", path: string, body?: unknown, as: "asker" | "board" | "anonymous" = "asker") =>
  Effect.gen(function* () {
    const { url, token } = yield* Deployed;
    const request = HttpClientRequest.make(method)(`${url}${path}`).pipe(
      as === "anonymous"
        ? (self) => self
        : HttpClientRequest.setHeader("authorization", `Bearer ${as === "board" ? boardToken(token) : token}`),
      body === undefined ? (self) => self : HttpClientRequest.bodyText(JSON.stringify(body), "application/json"),
    );
    const response = yield* HttpClient.execute(request);

    return { status: response.status, headers: response.headers, body: yield* response.text };
  }).pipe(Effect.orDie);

const Seen = Schema.Array(
  Schema.Struct({
    route: Schema.String,
    body: Schema.String,
    path: Schema.String,
    token: Schema.optional(Schema.String),
  }),
);

const Entries = Schema.Array(Entry);
const decodeEntries = Schema.decodeUnknownSync(Schema.fromJsonString(Entries));
const recordTime = Schema.decodeUnknownSync(Schema.Struct({ at: Schema.String }));
const replyJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ records: Schema.Array(Schema.Json) })),
);
const decodeRecords = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ records: Schema.Array(RecordJson) })),
);

const seenDetails = Effect.flatMap(call("GET", "/seen"), ({ body }) =>
  Effect.orDie(Schema.decodeUnknownEffect(Schema.fromJsonString(Seen))(body)),
);
const seenNow = Effect.map(seenDetails, (entries) =>
  entries.map(({ route, token }) => (token === undefined ? { route } : { route, token })),
);

const ledgerNow = Effect.map(call("GET", "/ledger"), ({ body }) => decodeEntries(body));

const kinds = (entries: typeof Entries.Type) =>
  entries
    .filter((entry) => entry.stream === "fabrikalfa/records")
    .map((entry) => [entry.type, (entry.body as { readonly result?: string }).result ?? ""]);

layer(Layer.mergeAll(deployed, FetchHttpClient.layer), { excludeTestServices: true, timeout: "180 seconds" })(
  "the grant route in workerd",
  (it) => {
    // Plants: the Worker binds a literal key; skip the `Granted` keep.
    it.effect(
      "W1: an allowed ask answers 200 with its decisions and Granted, the Ledger object holds them, and every JWT verifies",
      () =>
        Effect.gen(function* () {
          const answer = yield* call("POST", "/grants", { repository: REPOSITORY, actions: ["read"] });
          const entries = yield* ledgerNow;
          const seen = yield* seenNow;
          const { pair } = yield* Deployed;

          expect(answer.status, answer.body).toBe(200);
          expect(JSON.parse(answer.body).records.map((record: { readonly _tag: string }) => record._tag)).toEqual([
            "Decided",
            "Decided",
            "Granted",
          ]);
          expect(kinds(entries)).toEqual([
            ["Decided", "allowed"],
            ["Decided", "allowed"],
            ["Granted", ""],
          ]);
          expect(entries.some((entry) => entry.stream.startsWith("secrets/uses/") && entry.type === "Fetched")).toBe(
            true,
          );
          expect(seen.map((each) => each.route)).toEqual([
            Law.APP_ROUTE,
            Law.INSTALLATION_ROUTE,
            Law.TOKEN_ROUTE,
            Law.USER_ROUTE,
          ]);

          for (const each of seen.filter((one) => Law.APP_ROUTES.includes(one.route))) {
            const jwt = Option.getOrUndefined(Law.readJwt(each.token ?? "", pair.publicPem));

            expect(jwt?.verified, each.route).toBe(true);
            expect(String(jwt?.iss), each.route).toBe(String(APP_ID));
          }
        }),
    );

    // Plant: as G2, check the asked actions instead of gives.
    it.effect(
      "W2: a refused ask answers 403, the Ledger object holds the refused decision, and GitHub is sent nothing",
      () =>
        Effect.gen(function* () {
          const before = (yield* seenNow).length;
          const kept = kinds(yield* ledgerNow).length;
          const answer = yield* call("POST", "/grants", { repository: `${REPOSITORY}-other`, actions: ["open"] });
          const entries = yield* ledgerNow;

          expect(answer.status, answer.body).toBe(403);
          expect(kinds(entries).slice(kept)).toEqual([
            ["Decided", "refused"],
            ["Decided", "refused"],
          ]);
          expect((yield* seenNow).length).toBe(before);
        }),
    );

    // Plant: as G5, put the grant's secret in `Granted`.
    it.effect(
      "W3: no answer and no entry of the Ledger object shows a window of the key, the installation token, a JWT or the bearer token",
      () =>
        Effect.gen(function* () {
          const { pair, token } = yield* Deployed;
          const answers = [
            yield* call("POST", "/grants", { repository: REPOSITORY, actions: ["read"] }),
            yield* call("POST", "/grants", { repository: `${REPOSITORY}-other`, actions: ["open"] }),
          ];
          const entries = JSON.stringify(yield* ledgerNow);
          const jwts = (yield* seenNow).flatMap((each) =>
            Law.APP_ROUTES.includes(each.route) && each.token !== undefined ? [each.token] : [],
          );
          const secrets = [...Law.windows(Law.pemBody(pair.pkcs8)), INSTALLATION_TOKEN, token, ...jwts];
          const shown = [entries, ...answers.map((answer) => answer.body)];

          expect(secrets.filter((secret) => shown.some((text) => text.includes(secret)))).toEqual([]);
        }),
    );

    it.effect("V8 scenario: workerd validates, writes and keeps the hashes in its Durable Object", () =>
      Effect.gen(function* () {
        const before = (yield* seenNow).length;
        const input = { _tag: "SetRepositoryVariable", repository: REPOSITORY, name: "CI_CONFIG" };
        const invalid = yield* call("POST", "/grants", { ...input, value: '{"stale":1}' });
        expect(invalid.status).toBe(422);
        expect((yield* seenNow).length).toBe(before);

        const value = '{ "fast_times_retention_days": 45 }';
        const written = yield* call("POST", "/grants", { ...input, value });
        expect(written.status).toBe(200);
        const seen = (yield* seenNow).slice(before);
        expect(seen.slice(-3)).toEqual([
          { route: VARIABLE_ROUTE, token: INSTALLATION_TOKEN },
          { route: UPDATE_VARIABLE_ROUTE, token: INSTALLATION_TOKEN },
          { route: Law.REVOKE_ROUTE, token: INSTALLATION_TOKEN },
        ]);
        const entries = (yield* ledgerNow).filter((entry) => entry.type.startsWith("VariableWrite"));
        expect(entries.map((entry) => entry.type)).toEqual(["VariableWriteStarted", "VariableWriteFinished"]);
        expect(entries[0]?.body).toMatchObject({
          old: { _tag: "Present", hash: Law.sha256('{"stale":"古い"}') },
          next: Law.sha256(value),
        });
        expect(JSON.stringify(entries)).not.toContain("fast_times_retention_days");
        expect(written.body).not.toContain(INSTALLATION_TOKEN);
      }),
    );
    it.effect("W scenario: a signed issue comment uses a scoped token and keeps the write in its Durable Object", () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const kept = (yield* ledgerNow).filter((entry) => entry.stream === "fabrikalfa/records").length;
        const text = "  **こんにちは** ";
        const input = { _tag: "CommentOnIssue", on: { repository: REPOSITORY, number: 2411 }, text };
        const posted = yield* call("POST", "/grants", input);
        expect(posted.status, posted.body).toBe(200);
        const entries = (yield* ledgerNow).filter((entry) => entry.stream === "fabrikalfa/records").slice(kept);
        expect(entries.map((entry) => entry.type)).toEqual(["Decided", "Decided", "Granted", "CommentWritten"]);
        expect(JSON.parse(posted.body)).toEqual({ records: entries.map((entry) => entry.body) });
        const seen = (yield* seenDetails).slice(before);
        const { pair } = yield* Deployed;
        expect(seen.map(({ route }) => route)).toEqual([
          ...Law.APP_ROUTES,
          Law.USER_ROUTE,
          ISSUE_ROUTE,
          COMMENT_ROUTE,
          Law.REVOKE_ROUTE,
        ]);
        for (const { route, token } of seen.filter(({ route }) => Law.APP_ROUTES.includes(route))) {
          expect(Law.jwtProof(token, pair.publicPem), route).toEqual({ verified: true, issuer: String(APP_ID) });
        }
        expect(seen.slice(Law.APP_ROUTES.length).map(({ route, token }) => [route, token])).toEqual([
          [Law.USER_ROUTE, INSTALLATION_TOKEN],
          [ISSUE_ROUTE, INSTALLATION_TOKEN],
          [COMMENT_ROUTE, INSTALLATION_TOKEN],
          [Law.REVOKE_ROUTE, INSTALLATION_TOKEN],
        ]);
        expect(seen.at(-3)?.path).toBe(`/repos/${REPOSITORY}/issues/2411`);
        expect(seen.at(-2)?.path).toBe(`/repos/${REPOSITORY}/issues/2411/comments`);
        expect(seen.at(-2)?.body).toBe(JSON.stringify({ body: text }));

        const refused = yield* call("POST", "/grants", { ...input, on: { ...input.on, repository: "kamp-us/other" } });
        expect(refused.status, refused.body).toBe(403);
        expect((yield* seenDetails).slice(before)).toEqual(seen);
        expect(kinds(yield* ledgerNow).slice(kept + 4)).toEqual([["Decided", "refused"]]);
      }),
    );
    it.effect("P5 scenario: workerd opens one draft, finds it again, and closes with a note", () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const entries = Effect.map(ledgerNow, (rows) => rows.filter(({ stream }) => stream === "fabrikalfa/records"));
        const start = (yield* entries).length;
        const { repository, source, target, number } = WORKER_PULL;
        const on = { repository, number };
        const open = { _tag: "OpenChangeRequest", repository, source, target, title: "Synthetic Workerd draft" };
        const close = { _tag: "CloseChangeRequest", on, note: "  **fixture close** 漢字\n" };
        const replies = yield* Effect.forEach([open, open, close], (input) => call("POST", "/grants", input));
        expect(replies.map(({ status }) => status)).toEqual([200, 200, 200]);
        const rows = (yield* entries).slice(start);
        const attempts = rows.filter(
          ({ type }) => type === "ChangeRequestOpenAttempt" || type === "ChangeRequestCloseAttempt",
        );
        expect(attempts.map(({ body }) => body)).toEqual([
          ...[0, 1].map(() =>
            expect.objectContaining({
              for: { repository, source, target },
              result: { _tag: "FoundOrOpened", id: on, state: "Draft" },
            }),
          ),
          expect.objectContaining({ for: on, result: { _tag: "Closed" } }),
        ]);
        for (const [index, answer] of replies.entries()) {
          expect(JSON.parse(answer.body)).toEqual({
            records: rows.slice(index * 5, (index + 1) * 5).map(({ body }) => body),
          });
          for (const text of [open.title, close.note, INSTALLATION_TOKEN]) {
            expect(answer.body).not.toContain(JSON.stringify(text).slice(1, -1));
          }
        }
        const seen = (yield* seenDetails).slice(before);
        const pulls = seen.filter(({ route }) => ![...Law.APP_ROUTES, Law.USER_ROUTE].includes(route));
        expect(pulls.map(({ route, token }) => [route, token])).toEqual(
          [
            LIST_PULLS_ROUTE,
            POST_PULL_ROUTE,
            Law.REVOKE_ROUTE,
            LIST_PULLS_ROUTE,
            Law.REVOKE_ROUTE,
            GET_PULL_ROUTE,
            CLOSE_PULL_ROUTE,
            COMMENT_ROUTE,
            Law.REVOKE_ROUTE,
          ].map((route) => [route, INSTALLATION_TOKEN]),
        );
        expect(seen.filter(({ route }) => route === TOKEN_ROUTE).map(({ body }) => JSON.parse(body))).toEqual(
          replies.map(() => ({ repositories: [repository.split("/")[1]], permissions: { pull_requests: "write" } })),
        );
        expect(pulls.find(({ route }) => route === COMMENT_ROUTE)?.body).toBe(JSON.stringify({ body: close.note }));
      }),
    );

    it.effect("W scenario: a signed host commit moves its throwaway ref and keeps the result in Workerd", () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const kept = (yield* ledgerNow).filter((entry) => entry.stream === "fabrikalfa/records").length;
        const { branch, parent, next, changes, message } = workerdCommit;
        const written = yield* call("POST", "/grants", {
          _tag: "CommitOnBranch",
          repository: REPOSITORY,
          on: { _tag: "OnBranch", branch, parent },
          changes,
          message,
        });
        expect(written.status, written.body).toBe(200);
        const entries = (yield* ledgerNow).filter((entry) => entry.stream === "fabrikalfa/records").slice(kept);
        expect(entries.map((entry) => entry.type)).toEqual(["Decided", "Decided", "Granted", "CommitWritten"]);
        expect(entries.at(-1)?.body).toMatchObject({
          asker: "law",
          for: { repository: REPOSITORY, branch, old: parent },
          result: { _tag: "Committed", next },
        });
        expect(JSON.parse(written.body)).toEqual({ records: entries.map((entry) => entry.body) });

        const seen = (yield* seenDetails).slice(before);
        expect(seen.slice(Law.APP_ROUTES.length).map(({ route, token }) => [route, token])).toEqual(
          [
            Law.USER_ROUTE,
            routes.commit,
            routes.tree,
            routes.blob,
            routes.writeTree,
            routes.writeCommit,
            routes.ref,
            routes.move,
            Law.REVOKE_ROUTE,
          ].map((route) => [route, INSTALLATION_TOKEN]),
        );
        const request = (route: string) => seen.find((entry) => entry.route === route);
        expect(request(Law.TOKEN_ROUTE)?.body).toBe(
          JSON.stringify({ repositories: [REPOSITORY.split("/")[1]], permissions: { contents: "write" } }),
        );
        expect(JSON.parse(request(routes.writeCommit)?.body ?? "{}")).toMatchObject({ message, parents: [parent] });
        expect(request(routes.move)).toMatchObject({
          path: `/repos/${REPOSITORY}/git/refs/${encodeURIComponent(`heads/${branch}`)}`,
          body: JSON.stringify({ sha: next, force: false }),
        });
        expect(written.body).not.toContain(INSTALLATION_TOKEN);
      }),
    );

    it.effect("B6 scenario: workerd returns the full ordered board feed without allowing writes", () =>
      Effect.gen(function* () {
        const input = { repository: `${REPOSITORY}-other`, actions: ["open"] };
        const seenBeforeRefusal = yield* seenDetails;
        const ledgerBeforeRefusal = (yield* ledgerNow).toSorted((a, b) => a.position - b.position);
        const refused = yield* call("POST", "/grants", input);
        expect(refused.status).toBe(403);
        const refusal = decodeRecords(refused.body);
        expect(refusal.records).toMatchObject([
          { _tag: "Decided", asker: "law", result: "refused" },
          { _tag: "Decided", asker: "law", result: "refused" },
        ]);
        expect(yield* seenDetails).toEqual(seenBeforeRefusal);
        const ledgerAfterRefusal = (yield* ledgerNow).toSorted((a, b) => a.position - b.position);
        expect(ledgerAfterRefusal.slice(0, ledgerBeforeRefusal.length)).toEqual(ledgerBeforeRefusal);
        const refusedEntries = ledgerAfterRefusal
          .slice(ledgerBeforeRefusal.length)
          .map(({ stream, type, body }) => ({ stream, type, body }));
        expect(refusedEntries).toEqual(
          replyJson(refused.body).records.map((body) => ({ stream: "fabrikalfa/records", type: "Decided", body })),
        );
        const comment = yield* call("POST", "/grants", {
          _tag: "CommentOnIssue",
          on: { repository: REPOSITORY, number: 2411 },
          text: "Comment for the board Feed",
        });
        expect(comment.status).toBe(200);
        const posted = decodeRecords(comment.body);
        expect(posted.records.map(({ _tag }) => _tag)).toEqual(["Decided", "Decided", "Granted", "CommentWritten"]);
        expect(posted.records.at(-1)).toMatchObject({
          _tag: "CommentWritten",
          result: { _tag: "Posted", link: `https://github.com/${REPOSITORY}/issues/2411#issuecomment-77` },
        });

        const variable = yield* call("POST", "/grants", {
          _tag: "SetRepositoryVariable",
          repository: REPOSITORY,
          name: "CI_CONFIG",
          value: '{ "fast_times_retention_days": 46 }',
        });
        expect(variable.status).toBe(200);
        expect(decodeRecords(variable.body).records.slice(-2)).toMatchObject([
          { _tag: "VariableWriteStarted" },
          { _tag: "VariableWriteFinished", result: "written" },
        ]);

        const before = JSON.parse((yield* call("GET", "/ledger")).body);
        const entries = Schema.decodeUnknownSync(Entries)(before);
        const shared = entries.filter((entry) => entry.stream === "fabrikalfa/records");
        const variables = entries.filter((entry) => entry.stream === "fabrikalfa/repository-variables/CI_CONFIG");
        const variableReply = replyJson(variable.body).records;
        const sharedBodies = shared.map(({ body }) => body);
        for (const record of variableReply.slice(0, -2)) {
          expect(sharedBodies).toContainEqual(record);
        }
        const variableBodies = variables.map(({ body }) => body);
        for (const record of variableReply.slice(-2)) {
          expect(variableBodies).toContainEqual(record);
        }
        expect(entries.some(({ stream }) => stream.startsWith("secrets/uses/"))).toBe(true);
        const records = [...shared, ...variables]
          .map(({ body, position }) => ({ body, position, at: Date.parse(recordTime(body).at) }))
          .toSorted((a, b) => b.at - a.at || b.position - a.position)
          .map(({ body }) => body);
        const seen = yield* seenDetails;

        const response = yield* call("GET", "/records", undefined, "board");
        expect(response.status).toBe(200);
        expect(response.headers["content-type"]).toContain("application/json");
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(JSON.parse(response.body)).toEqual({ records });
        const feed = decodeRecords(response.body).records;
        const decodeRecord = Schema.decodeUnknownSync(RecordJson);
        const saved = sharedBodies.map((body) => decodeRecord(body));
        const savedAskInFeed = (ask: (typeof RecordJson.Type)["ask"]) => {
          const kept = saved.filter((record) => record.ask === ask);
          const read = feed.filter((record) => record.ask === ask);
          expect(read).toHaveLength(kept.length);
          expect(read).toEqual(expect.arrayContaining(kept));
          expect(kept.map(({ asker }) => asker)).toEqual(kept.map(() => "law"));
          return kept;
        };
        for (const { records: reply } of [refusal, posted]) {
          const asks = new Set(reply.map(({ ask }) => ask));
          expect(asks.size).toBe(1);
          for (const ask of asks) {
            expect(savedAskInFeed(ask)).toEqual(reply);
          }
        }

        const { repository, source, target, number } = WORKER_PULL;
        const { branch, parent, next } = workerdCommit;
        const opens = feed.filter((record) => record._tag === "ChangeRequestOpenAttempt");
        const closes = feed.filter((record) => record._tag === "ChangeRequestCloseAttempt");
        const commits = feed.filter((record) => record._tag === "CommitWritten");
        const on = { repository, number };
        expect(opens).toMatchObject(
          [0, 1].map(() => ({
            for: { repository, source, target },
            result: { _tag: "FoundOrOpened", id: on, state: "Draft" },
          })),
        );
        expect(closes).toMatchObject([{ for: on, result: { _tag: "Closed" } }]);
        expect(commits).toMatchObject([
          { for: { repository: REPOSITORY, branch, old: parent }, result: { _tag: "Committed", next } },
        ]);
        const writes = [...opens, ...closes, ...commits];
        expect(new Set(writes.map(({ ask }) => ask)).size).toBe(4);
        for (const write of writes) {
          const kept = savedAskInFeed(write.ask);
          const actions = write._tag === "CommitWritten" ? ["push"] : ["open", "close"];
          expect(kept).toMatchObject([
            ...[...actions, "fetch"].map((permission) => ({ _tag: "Decided", for: { permission }, result: "allowed" })),
            { _tag: "Granted", for: { repository: REPOSITORY, actions } },
            write,
          ]);
        }

        for (const as of ["anonymous", "asker"] as const) {
          const denied = yield* call("GET", "/records", undefined, as);
          expect([denied.status, denied.body]).toEqual([401, ""]);
          expect(denied.headers["www-authenticate"]).toBe("Bearer");
          expect(denied.headers["cache-control"]).toBe("no-store");
        }
        const wrongMethod = yield* call("POST", "/records", input, "board");
        expect([wrongMethod.status, wrongMethod.body]).toEqual([405, ""]);
        expect(wrongMethod.headers.allow).toBe("GET");
        expect(wrongMethod.headers["cache-control"]).toBe("no-store");
        const boardAsk = yield* call("POST", "/grants", input, "board");
        expect([boardAsk.status, boardAsk.body]).toEqual([401, ""]);
        expect(JSON.parse((yield* call("GET", "/ledger")).body)).toEqual(before);
        expect(yield* seenDetails).toEqual(seen);
      }),
    );
  },
);
