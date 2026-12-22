// W1 to W3 on real workerd: the fabrikalfa Worker's own program, with its real Ledger object and Secrets' real Cloudflare store, deployed by
// Alchemy's local dev with a throwaway key and an asker's hash in its env, and GitHub answered by the stand-in in the Worker
// (grant-worker.test-support.ts). What only this shows: the Ledger object's calls, the store's env read and auth-app's WebCrypto signing in
// workerd with no Node compatibility. It starts workerd and binds a port on 127.0.0.1, so it runs in CI and in a cloud session, never on the
// laptop. One draw per run, a fixed seed and no shrinking: each draw is a workerd start.
import { createHmac } from "node:crypto";

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";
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
  DIGEST_VARIABLE,
  HASH_VARIABLE,
  INSTALLATION_TOKEN,
  KEY_VARIABLE,
  LOST_PULL,
  REPOSITORY,
  UPDATE_VARIABLE_ROUTE,
  VARIABLE_ROUTE,
  WORKER_PULL,
} from "./github-answers.test-support.ts";
import * as Law from "./laws.test-support.ts";
import * as Settings from "./Settings.ts";

/** A module that would not load. It is a fault of the set-up, so the layer dies with it. */
class LoadFailed extends Schema.TaggedError<LoadFailed, { readonly brand: unique symbol }>()(
  "LoadFailed",
  {
    cause: Schema.Defect(),
  },
) {}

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

class Deployed extends Context.Service<
  Deployed,
  {
    readonly url: string;
    readonly pair: Law.Pair;
    readonly token: string;
    readonly digestKey: string;
    readonly request: string;
  }
>()("fabrikalfa/grant.integration.test/Deployed") {}

/** Sets each variable for the scope, and puts back what was there when it closes. */
const withEnv = (vars: Readonly<Record<string, string>>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const saved = Object.fromEntries(
        Object.keys(vars).map((key) => [key, process.env[key]] as const),
      );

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
    const [drawn] = yield* Arbitrary.sampleEffect(
      Arbitrary.all({
        key: Law.pick([0, 1]),
        token: Law.token,
        digestKey: Law.digestKey,
        request: Law.requestId,
      }),
      {
        count: runsFor({ fast: 1, full: 1 }),
        seed: Law.SEED,
      },
    ).pipe(Effect.orDie);
    const pair = Law.keyAt(drawn?.key ?? 0);
    const token = drawn?.token ?? "0".repeat(64);
    const digestKey = drawn?.digestKey ?? Law.DIGEST_KEY;
    const request = drawn?.request ?? "law";

    yield* withEnv({
      ALCHEMY_HOME: path.join(home, "alchemy"),
      DO_NOT_TRACK: "1",
      [KEY_VARIABLE]: pair.pkcs8,
      [HASH_VARIABLE]: Law.sha256(token),
      [DIGEST_VARIABLE]: digestKey,
    });

    const snapshot = yield* Settings.snapshot.pipe(
      Effect.provide(
        Law.settingsLayer(settingsOf(token)).pipe(Layer.provideMerge(Digest.layerWebCrypto)),
      ),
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

    const outputs = yield* deploy({
      stack,
      stage: "local",
      dev: true,
      scope: yield* Effect.scope,
    }).pipe(
      Effect.provide(
        localState().pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.succeed(AlchemyContext, {
                dotAlchemy: path.join(home, ".alchemy"),
                dev: true,
                adopt: false,
              }),
              Layer.succeed(ArtifactStore, createArtifactStore()),
              Interaction.layerNonInteractive(),
              AuthProvidersLive,
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  FABRIKALFA_COMMIT: COMMIT,
                  FABRIKALFA_SETTINGS: snapshot,
                }),
              ),
            ),
          ),
        ),
      ),
      Effect.orDie,
    );

    return { url: String(outputs.url), pair, token, digestKey, request };
  }).pipe(Effect.provide([NodeServices.layer])),
);

/** One request to the Worker: its status and its body as text. A bot write that names no request id gets one of its own. */
const call = (method: "GET" | "POST", path: string, body?: unknown) =>
  Effect.gen(function* () {
    const { url, token } = yield* Deployed;
    const request = HttpClientRequest.make(method)(`${url}${path}`).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${token}`),
      body === undefined
        ? (self) => self
        : HttpClientRequest.bodyText(JSON.stringify(Law.identified(body)), "application/json"),
    );
    const response = yield* HttpClient.execute(request);

    return { status: response.status, body: yield* response.text };
  }).pipe(Effect.orDie);

const Seen = Schema.Array(
  Schema.Struct({
    route: Schema.String,
    body: Schema.String,
    path: Schema.String,
    token: Schema.optional(Schema.String),
  }),
);

const Entries = Schema.Array(
  Schema.Struct({
    stream: Schema.String,
    type: Schema.String,
    position: Schema.Number,
    body: Schema.Unknown,
    metadata: Schema.Unknown,
  }),
);

const seenDetails = Effect.flatMap(call("GET", "/seen"), ({ body }) =>
  Effect.orDie(Schema.decodeUnknownEffect(Schema.fromJsonString(Seen))(body)),
);
const seenNow = Effect.map(seenDetails, (entries) =>
  entries.map(({ route, token }) => (token === undefined ? { route } : { route, token })),
);

/** Every entry the Ledger object holds, in the order it kept them across its streams. */
const ledgerNow = Effect.flatMap(call("GET", "/ledger"), ({ body }) =>
  Effect.orDie(Schema.decodeUnknownEffect(Schema.fromJsonString(Entries))(body)),
).pipe(Effect.map((rows) => rows.toSorted((a, b) => a.position - b.position)));

/** fabrikalfa's own records: the grant's on the records stream, and each bot write's on its target's stream. */
const isRecord = (stream: string) =>
  stream === "fabrikalfa/records" || stream.startsWith("fabrikalfa/targets/");

const kinds = (entries: typeof Entries.Type) =>
  entries
    .filter((entry) => isRecord(entry.stream))
    .map((entry) => [entry.type, (entry.body as { readonly result?: string }).result ?? ""]);

layer(Layer.mergeAll(deployed, FetchHttpClient.layer), {
  excludeTestServices: true,
  timeout: "180 seconds",
})("the grant route in workerd", (it) => {
  // Plants: the Worker binds a literal key; skip the `Granted` keep.
  it.effect(
    "W1: an allowed ask answers 200 with its decisions and Granted, the Ledger object holds them, and every JWT verifies",
    () =>
      Effect.gen(function* () {
        const answer = yield* call("POST", "/grants", {
          repository: REPOSITORY,
          actions: ["read"],
        });
        const entries = yield* ledgerNow;
        const seen = yield* seenNow;
        const { pair } = yield* Deployed;

        expect(answer.status, answer.body).toBe(200);
        expect(
          JSON.parse(answer.body).records.map((record: { readonly _tag: string }) => record._tag),
        ).toEqual(["Decided", "Decided", "Granted"]);
        expect(kinds(entries)).toEqual([
          ["Decided", "allowed"],
          ["Decided", "allowed"],
          ["Granted", ""],
        ]);
        expect(
          entries.some(
            (entry) => entry.stream.startsWith("secrets/uses/") && entry.type === "Fetched",
          ),
        ).toBe(true);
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
        const answer = yield* call("POST", "/grants", {
          repository: `${REPOSITORY}-other`,
          actions: ["open"],
        });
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
        const secrets = [
          ...Law.windows(Law.pemBody(pair.pkcs8)),
          INSTALLATION_TOKEN,
          token,
          ...jwts,
        ];
        const shown = [entries, ...answers.map((answer) => answer.body)];

        expect(secrets.filter((secret) => shown.some((text) => text.includes(secret)))).toEqual([]);
      }),
  );

  it.effect(
    "V8 scenario: workerd validates, writes and keeps the hashes in its Durable Object",
    () =>
      Effect.gen(function* () {
        const before = (yield* seenNow).length;
        const input = { _tag: "SetRepositoryVariable", repository: REPOSITORY, name: "CI_CONFIG" };
        const invalid = yield* call("POST", "/grants", {
          ...input,
          value: "a".repeat(48 * 1024 + 1),
        });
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
        const entries = (yield* ledgerNow).filter((entry) =>
          entry.type.startsWith("VariableWrite"),
        );
        expect(entries.map((entry) => entry.type)).toEqual([
          "VariableWriteStarted",
          "VariableWriteFinished",
        ]);
        expect(entries[0]?.body).toMatchObject({
          old: { _tag: "Present", hash: Law.sha256('{"stale":"古い"}') },
          next: Law.sha256(value),
        });
        expect(JSON.stringify(entries)).not.toContain("fast_times_retention_days");
        expect(written.body).not.toContain(INSTALLATION_TOKEN);
      }),
  );
  it.effect(
    "W scenario: a signed issue comment uses a scoped token and keeps the write in its Durable Object",
    () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const kept = (yield* ledgerNow).filter((entry) => isRecord(entry.stream)).length;
        const text = "  **こんにちは** ";
        const input = {
          _tag: "CommentOnIssue",
          on: { repository: REPOSITORY, number: 2411 },
          text,
        };
        const posted = yield* call("POST", "/grants", input);
        expect(posted.status, posted.body).toBe(200);
        const entries = (yield* ledgerNow).filter((entry) => isRecord(entry.stream)).slice(kept);
        expect(entries.map((entry) => entry.type)).toEqual([
          "Decided",
          "Decided",
          "Granted",
          "WriteStarted",
          "CommentWritten",
        ]);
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
          expect(Law.jwtProof(token, pair.publicPem), route).toEqual({
            verified: true,
            issuer: String(APP_ID),
          });
        }
        expect(seen.slice(Law.APP_ROUTES.length).map(({ route, token }) => [route, token])).toEqual(
          [
            [Law.USER_ROUTE, INSTALLATION_TOKEN],
            [ISSUE_ROUTE, INSTALLATION_TOKEN],
            [COMMENT_ROUTE, INSTALLATION_TOKEN],
            [Law.REVOKE_ROUTE, INSTALLATION_TOKEN],
          ],
        );
        expect(seen.at(-3)?.path).toBe(`/repos/${REPOSITORY}/issues/2411`);
        expect(seen.at(-2)?.path).toBe(`/repos/${REPOSITORY}/issues/2411/comments`);
        expect(seen.at(-2)?.body).toBe(JSON.stringify({ body: text }));

        const refused = yield* call("POST", "/grants", {
          ...input,
          on: { ...input.on, repository: "kamp-us/other" },
        });
        expect(refused.status, refused.body).toBe(403);
        expect((yield* seenDetails).slice(before)).toEqual(seen);
        expect(kinds(yield* ledgerNow).slice(kept + 5)).toEqual([["Decided", "refused"]]);
      }),
  );

  // D14 of the plan for ticket 3912. Plant: read another binding name in `Ask.ts` (every bot write answers 503).
  it.effect(
    "D14 in workerd, with the digest key on the Worker's own env and the request on its real Ledger object: a comment sent twice gives one answer and one POST, a changed one 409 request_changed and nothing sent, and the kept digest is Node's HMAC of the ask",
    () =>
      Effect.gen(function* () {
        const { digestKey, request } = yield* Deployed;
        const before = (yield* seenDetails).length;
        const input = {
          _tag: "CommentOnIssue",
          request,
          on: { repository: REPOSITORY, number: 2411 },
          text: "synthetic private **retry** 漢字",
        };
        const first = yield* call("POST", "/grants", input);
        expect(first.status, first.body).toBe(200);
        const sent = (yield* seenDetails).slice(before);
        expect(sent.filter(({ route }) => route === COMMENT_ROUTE)).toHaveLength(1);

        const again = yield* call("POST", "/grants", input);
        expect([again.status, again.body]).toEqual([200, first.body]);
        const changed = yield* call("POST", "/grants", { ...input, text: `${input.text}.` });
        expect(changed.status, changed.body).toBe(409);
        expect(JSON.parse(changed.body)).toEqual({ records: [], refused: "request_changed" });
        expect((yield* seenDetails).slice(before), "one run's requests").toEqual(sent);

        const entries = yield* ledgerNow;
        const kept = entries.filter(
          ({ stream }) => stream === `fabrikalfa/requests/law/${request}`,
        );
        expect(kept.map(({ type }) => type)).toEqual(["Requested", "Permitted", "Answered"]);
        expect(kept[0]?.body).toMatchObject({
          request,
          digest: createHmac("sha256", Buffer.from(digestKey, "base64"))
            .update(JSON.stringify(["fabrikalfa bot write 1", "law", input]))
            .digest("hex"),
        });
        const shown = [JSON.stringify(entries), first.body, again.body, changed.body];
        for (const mark of ["synthetic private", ...Law.windows(digestKey)])
          expect(shown.some((text) => text.includes(mark))).toBe(false);
      }),
  );

  // N14 of the plan for ticket 4079. Plant: keep the stop's 502 as the answer.
  it.effect(
    "N14 in workerd, on the real Ledger object: a comment whose token mint fails answers 502 and posts nothing, the same body again posts it once and answers 200, a third send gets that answer, and the request holds its Requested, the second ask's permit and its answer",
    () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const posts = Effect.map(seenDetails, (seen) =>
          seen.slice(before).filter(({ route }) => route === COMMENT_ROUTE),
        );
        const request = `retried-${(yield* Deployed).request.slice(0, 40)}`;
        const input = {
          _tag: "CommentOnIssue",
          request,
          on: { repository: REPOSITORY, number: 2411 },
          text: "synthetic private **second run** 漢字",
        };
        yield* call("POST", "/fail-mint");
        const first = yield* call("POST", "/grants", input);
        expect(first.status, first.body).toBe(502);
        expect(yield* posts).toEqual([]);

        const second = yield* call("POST", "/grants", input);
        expect(second.status, second.body).toBe(200);
        expect(yield* posts).toHaveLength(1);
        const third = yield* call("POST", "/grants", input);
        expect([third.status, third.body]).toEqual([200, second.body]);
        expect(yield* posts).toHaveLength(1);

        const kept = (yield* ledgerNow).filter(
          ({ stream }) => stream === `fabrikalfa/requests/law/${request}`,
        );
        expect(kept.map(({ type }) => type)).toEqual(["Requested", "Permitted", "Answered"]);
        const [{ ask }] = JSON.parse(second.body).records;
        expect(kept[1]?.body).toMatchObject({ ask });
        expect(JSON.parse(first.body).records[0]).not.toMatchObject({ ask });
      }),
  );

  it.effect("P5 scenario: workerd opens one draft, finds it again, and closes with a note", () =>
    Effect.gen(function* () {
      const before = (yield* seenDetails).length;
      const entries = Effect.map(ledgerNow, (rows) =>
        rows.filter(({ stream }) => isRecord(stream)),
      );
      const start = (yield* entries).length;
      const { repository, source, target, number } = WORKER_PULL;
      const on = { repository, number };
      const open = {
        _tag: "OpenChangeRequest",
        repository,
        source,
        target,
        title: "Synthetic Workerd draft",
      };
      const close = { _tag: "CloseChangeRequest", on, note: "  **fixture close** 漢字\n" };
      const replies = yield* Effect.forEach([open, open, close], (input) =>
        call("POST", "/grants", input),
      );
      expect(replies.map(({ status }) => status)).toEqual([200, 200, 200]);
      const rows = (yield* entries).slice(start);
      const attempts = rows.filter(
        ({ type }) => type === "ChangeRequestOpenAttempt" || type === "ChangeRequestCloseAttempt",
      );
      expect(rows.map(({ type }) => type)).toEqual([
        ...[0, 1].flatMap(() => [
          "Decided",
          "Decided",
          "Decided",
          "Granted",
          "WriteStarted",
          "ChangeRequestOpenAttempt",
        ]),
        "Decided",
        "Decided",
        "Decided",
        "Granted",
        "WriteStarted",
        "ChangeRequestCloseAttempt",
        "WriteStarted",
        "ChangeRequestNoteAttempt",
      ]);
      expect(attempts.map(({ body }) => body)).toEqual([
        ...[0, 1].map(() =>
          expect.objectContaining({
            for: { repository, source, target },
            result: { _tag: "FoundOrOpened", id: on, state: "Draft" },
          }),
        ),
        expect.objectContaining({ for: on, result: { _tag: "Closed" } }),
      ]);
      const cuts = [0, 6, 12, 20];
      for (const [index, answer] of replies.entries()) {
        expect(JSON.parse(answer.body)).toEqual({
          records: rows.slice(cuts[index], cuts[index + 1]).map(({ body }) => body),
        });
        for (const text of [open.title, close.note, INSTALLATION_TOKEN]) {
          expect(answer.body).not.toContain(JSON.stringify(text).slice(1, -1));
        }
      }
      const seen = (yield* seenDetails).slice(before);
      const pulls = seen.filter(
        ({ route }) => ![...Law.APP_ROUTES, Law.USER_ROUTE].includes(route),
      );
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
      expect(
        seen.filter(({ route }) => route === TOKEN_ROUTE).map(({ body }) => JSON.parse(body)),
      ).toEqual(
        replies.map(() => ({
          repositories: [repository.split("/")[1]],
          permissions: { pull_requests: "write" },
        })),
      );
      expect(pulls.find(({ route }) => route === COMMENT_ROUTE)?.body).toBe(
        JSON.stringify({ body: close.note }),
      );
    }),
  );

  // L12 of the plan for ticket 3803. Plant: build the Ledger object in `worker.ts` without the admission list (the second close sends a PATCH).
  it.effect(
    "L12 scenario: in workerd, through the real Worker and its Ledger object, a close whose reply GitHub lost holds the next close of that pull: the second ask answers 409 target_held, GitHub saw one PATCH and no second read, and the start carries the Worker's build",
    () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const kept = (yield* ledgerNow).length;
        const { repository, number } = LOST_PULL;
        const close = {
          _tag: "CloseChangeRequest",
          on: { repository, number },
          note: "  **lost close** 漢字\n",
        };
        const first = yield* call("POST", "/grants", close);
        expect(first.status, first.body).toBe(502);
        const second = yield* call("POST", "/grants", close);
        expect(second.status, second.body).toBe(409);
        expect(JSON.parse(second.body)).toMatchObject({ refused: "target_held" });
        const seen = (yield* seenDetails).slice(before);
        const onLost = (route: string) =>
          seen.filter((each) => each.route === route && each.path.endsWith(`/pulls/${number}`));
        expect(onLost(CLOSE_PULL_ROUTE)).toHaveLength(1);
        expect(onLost(GET_PULL_ROUTE)).toHaveLength(1);
        const rows = (yield* ledgerNow).slice(kept).filter(({ stream }) => isRecord(stream));
        const starts = rows.filter(({ type }) => type === "WriteStarted");
        expect(starts).toHaveLength(1);
        expect(starts[0]?.metadata).toMatchObject({ build: { "vcs.ref.head.revision": COMMIT } });
        expect(
          rows.filter(({ type }) => type === "ChangeRequestCloseAttempt").map(({ body }) => body),
        ).toEqual([
          expect.objectContaining({
            result: { _tag: "Failed", why: { reason: "write_may_have_applied" } },
          }),
        ]);
        for (const answer of [first, second]) expect(answer.body).not.toContain("lost close");
      }),
  );

  it.effect(
    "W scenario: a signed host commit moves its throwaway ref and keeps the result in Workerd",
    () =>
      Effect.gen(function* () {
        const before = (yield* seenDetails).length;
        const kept = (yield* ledgerNow).filter((entry) => isRecord(entry.stream)).length;
        const { branch, parent, next, changes, message } = workerdCommit;
        const written = yield* call("POST", "/grants", {
          _tag: "CommitOnBranch",
          repository: REPOSITORY,
          on: { _tag: "OnBranch", branch, parent },
          changes,
          message,
        });
        expect(written.status, written.body).toBe(200);
        const entries = (yield* ledgerNow).filter((entry) => isRecord(entry.stream)).slice(kept);
        expect(entries.map((entry) => entry.type)).toEqual([
          "Decided",
          "Decided",
          "Granted",
          "WriteStarted",
          "CommitWritten",
        ]);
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
          JSON.stringify({
            repositories: [REPOSITORY.split("/")[1]],
            permissions: { contents: "write" },
          }),
        );
        expect(JSON.parse(request(routes.writeCommit)?.body ?? "{}")).toMatchObject({
          message,
          parents: [parent],
        });
        expect(request(routes.move)).toMatchObject({
          path: `/repos/${REPOSITORY}/git/refs/${encodeURIComponent(`heads/${branch}`)}`,
          body: JSON.stringify({ sha: next, force: false }),
        });
        expect(written.body).not.toContain(INSTALLATION_TOKEN);
      }),
  );
});
