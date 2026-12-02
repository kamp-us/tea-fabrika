import { expect, it } from "@effect/vitest";
import { type Entry, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Client, LATEST_PROTOCOL_VERSION, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Effect, Redacted, Stream } from "effect";
import { HttpServerRequest } from "effect/http";
import { vi } from "vitest";
import * as Fixture from "./feed.test-support.ts";
import * as FeedMcp from "./FeedMcp.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import * as ReadFeed from "./ReadFeed.ts";
import * as Routes from "./Routes.ts";

const sdk = vi.hoisted(() => ({ dispatches: 0 }));
vi.mock(import("@modelcontextprotocol/server"), async (load) => {
  const server = await load();
  return {
    ...server,
    createMcpHandler: (...args: Parameters<typeof server.createMcpHandler>) => {
      const handler = server.createMcpHandler(...args);
      return {
        ...handler,
        fetch: (...input: Parameters<typeof handler.fetch>) => {
          sdk.dispatches += 1;
          return handler.fetch(...input);
        },
      };
    },
  };
});

const { board, legacyHeaders, readCall, rpc, shared, variable, privateMark, repository } = Fixture;
const BOARD_BINDING = "BOARD_TOKEN_SHA256";
const ASKER_BINDING = "ASKER_AUDIT_SHA256";
const origin = "http://127.0.0.1:8787";
const bearer = (token: string) => `Bearer ${token}`;
const hash = Law.sha256(board);
const ok = { [BOARD_BINDING]: hash };
const runs = { arbitrary: { runs: runsFor({ fast: 12, full: 60 }), seed: 2671 } };

const world = (
  env: World.World["env"] = ok,
  entries: ReadonlyArray<Entry> = [],
  binding = ASKER_BINDING,
  fail?: (stream: string, rows: Stream.Stream<Entry>) => Stream.Stream<Entry, Unreachable>,
) => {
  const calls: Array<readonly [string, number]> = [];
  const listed: Array<string> = [];
  const input: World.World = {
    file: Law.tomlOf({ appId: 1, askers: [{ name: "audit", binding, token: "" }], rows: [Law.FETCHER] }),
    env,
    answers: [],
    mapLedger: (inner) =>
      Effect.succeed({
        ...inner,
        read: (stream, after) => {
          calls.push([stream, after]);
          const rows = Stream.fromIterable(entries.filter((item) => item.stream === stream && item.revision > after));
          return fail?.(stream, rows) ?? rows;
        },
        streams: (prefix) => {
          listed.push(prefix);
          return Stream.make(Fixture.other);
        },
      }),
  };
  const request = (request: Request, mounted = true) =>
    World.within(
      input,
      () =>
        Routes.serve(World.COMMIT, mounted ? FeedMcp.serve(ReadFeed.read) : undefined).pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
        ),
      World.responseOf,
    );
  return { request, calls, listed };
};

const post = (body: string, headers: HeadersInit, url = `${origin}/mcp`) =>
  new Request(url, { method: "POST", body, headers });
const asBoard = { ...legacyHeaders, authorization: bearer(board) };
const send = (test: ReturnType<typeof world>, message: object = readCall, headers: HeadersInit = asBoard) =>
  test.request(post(JSON.stringify(message), headers));
const grant = (authorization: string) =>
  post(JSON.stringify({ repository, actions: ["read"] }), { authorization }, `${origin}/grants`);
const initialize = rpc("initialize", {
  protocolVersion: "2025-11-25",
  capabilities: {},
  clientInfo: { name: "synthetic", version: "1" },
});
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
const list = rpc("tools/list");
const inputSchema = { type: "object", properties: {}, additionalProperties: false };

// Legacy stateless SDK replies can arrive as one SSE message even for a finite POST.
const envelope = (run: World.Run) => {
  const data = run.body.split("\n").find((line) => line.startsWith("data: "));
  return JSON.parse(data === undefined ? run.body : data.slice(6));
};
const noStore = (run: World.Run) => {
  const headers = Object.fromEntries(run.headers);
  expect(headers["cache-control"]).toBe("no-store");
  expect(headers["access-control-allow-origin"]).toBeUndefined();
  expect(headers["mcp-session-id"]).toBeUndefined();
};
const noWrites = (run: World.Run) => {
  expect([run.appends, run.seen, run.reads, run.entries]).toEqual([0, [], 0, []]);
};
const noReads = (test: ReturnType<typeof world>) => expect([test.calls, test.listed]).toEqual([[], []]);
const feedResult = (feed: object) => ({
  structuredContent: feed,
  content: [{ type: "text", text: JSON.stringify(feed) }],
});

it.effect.prop(
  "F1: Routes retires full history, keeps exact local mounting and preserves health and asker routes",
  {
    token: Law.token,
    method: Law.pick(["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]),
    retired: Law.pick(["/records/", "/Records", "/records-other", "/records?query=1"]),
    near: Law.pick(["/Mcp", "/mcp/", "/mcp-other", "/mcpx"]),
  },
  ({ token, method, retired, near }) =>
    Effect.gen(function* () {
      const test = world({ ...ok, [ASKER_BINDING]: Law.sha256(token) });
      for (const mounted of [false, true]) {
        for (const authorization of [undefined, bearer(board)]) {
          const headers = authorization === undefined ? {} : { authorization };
          for (const [path, verb] of [
            ["/records", "GET"],
            [retired, method],
            [near, "POST"],
          ] as const) {
            const result = yield* test.request(new Request(`${origin}${path}`, { method: verb, headers }), mounted);
            expect([result.status, result.body]).toEqual([404, ""]);
            noWrites(result);
          }
        }
      }
      expect((yield* test.request(post(JSON.stringify(readCall), asBoard), false)).status).toBe(404);
      expect((yield* test.request(new Request(`${origin}/health`), false)).status).toBe(200);
      expect((yield* test.request(new Request(`${origin}/health`))).status).toBe(200);
      noReads(test);
      const refused = yield* test.request(grant(bearer(token)), false);
      expect([refused.status, refused.appends]).toEqual([403, 1]);
      expect(refused.records).toMatchObject([{ _tag: "Decided", result: "refused" }]);
    }),
  runs,
);

it.effect.prop(
  "F2: FeedMcp checks Origin, host and board authentication before dispatch; board auth cannot ask for grants",
  { token: Law.token, message: Law.pick([initialize, initialized, list, readCall]) },
  ({ token, message }) =>
    Effect.gen(function* () {
      const dispatches = sdk.dispatches;
      const boardHash = Law.sha256(token);
      const asker = `asker-${token}`;
      const askers = { [ASKER_BINDING]: Law.sha256(asker) };
      const env = { ...askers, [BOARD_BINDING]: boardHash };
      for (const [keys, authorization] of [
        [env, undefined],
        [env, `Basic ${token}`],
        [env, `Bearer  ${token}`],
        [env, bearer(asker)],
        [env, bearer(`wrong-${token}`)],
        [askers, bearer(token)],
        ...[
          "",
          boardHash.slice(1),
          `${boardHash}a`,
          `g${boardHash.slice(1)}`,
          boardHash.toUpperCase() === boardHash ? `A${boardHash.slice(1)}` : boardHash.toUpperCase(),
        ].map((bad) => [{ ...askers, [BOARD_BINDING]: bad }, bearer(token)] as const),
      ] as const) {
        const test = world(keys);
        const result = yield* send(test, message, {
          ...legacyHeaders,
          ...(authorization === undefined ? {} : { authorization }),
        });
        expect([result.status, result.body]).toEqual([401, ""]);
        expect(Object.fromEntries(result.headers)["www-authenticate"]).toBe("Bearer");
        noStore(result);
        noReads(test);
        noWrites(result);
        expect(World.leaks(result, [token, asker, boardHash])).toEqual([]);
      }
      const test = world(env);
      const headers = { ...legacyHeaders, authorization: bearer(token) };
      for (const [base, extra] of [
        [origin, { origin: "" }],
        [origin, { origin: origin }],
        [origin, { origin: "null" }],
        [origin, { host: "example.invalid:8787" }],
        [origin, { host: "foo@localhost" }],
        [origin, { host: "[invalid" }],
        ["http://example.invalid:8787", { host: "localhost" }],
        ["http://127.0.0.2:8787", {}],
      ] as const) {
        const result = yield* test.request(post(JSON.stringify(message), { ...headers, ...extra }, `${base}/mcp`));
        expect([result.status, result.body]).toEqual([403, ""]);
        noStore(result);
        noReads(test);
        noWrites(result);
      }
      for (const method of ["GET", "DELETE"]) {
        const result = yield* test.request(new Request(`${origin}/mcp`, { method }));
        expect([result.status, result.body]).toEqual([401, ""]);
        noStore(result);
      }
      expect(sdk.dispatches).toBe(dispatches);
      const accepted = yield* send(test, message, headers);
      expect(sdk.dispatches).toBe(dispatches + 1);
      expect(accepted.status).toBe(message === initialized ? 202 : 200);
      noStore(accepted);
      noWrites(accepted);
      expect(World.leaks(accepted, [token, asker, boardHash])).toEqual([]);
      for (const [keys, binding] of [
        [env, ASKER_BINDING],
        [{ ...env, [ASKER_BINDING]: boardHash }, ASKER_BINDING],
        [env, BOARD_BINDING],
      ] as const) {
        const attempt = world(keys, [], binding);
        const denied = yield* attempt.request(grant(bearer(token)));
        expect([denied.status, denied.body]).toEqual([401, ""]);
        noReads(attempt);
        noWrites(denied);
      }
    }),
  runs,
);

it.effect("F3 scenario: FeedMcp serves the 2025 lifecycle and stateless HTTP methods", () =>
  Effect.gen(function* () {
    const test = world();
    const ready = yield* send(test, initialize);
    expect(ready.status).toBe(200);
    expect(envelope(ready).result).toMatchObject({ protocolVersion: "2025-11-25" });
    expect(envelope(ready).result.capabilities).toStrictEqual({ tools: {} });
    const notification = yield* send(test, initialized);
    expect([notification.status, notification.body]).toEqual([202, ""]);
    const discovery = yield* send(test, list);
    expect(discovery.status).toBe(200);
    const tools = envelope(discovery).result.tools;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: "read_feed", annotations: { readOnlyHint: true } });
    expect(tools[0].inputSchema).toStrictEqual(inputSchema);
    for (const run of [ready, notification, discovery]) {
      noStore(run);
      noWrites(run);
    }
    for (const method of ["GET", "DELETE"]) {
      const result = yield* test.request(new Request(`${origin}/mcp`, { method, headers: asBoard }));
      expect(result.status).toBe(405);
      noStore(result);
      noWrites(result);
    }
    noReads(test);
    for (const invocation of [readCall, rpc("tools/call", { name: "read_feed" })]) {
      const call = yield* send(test, invocation);
      expect(call.status).toBe(200);
      expect(envelope(call).result).toStrictEqual(feedResult({ rows: [] }));
      noStore(call);
      noWrites(call);
    }
  }),
);

it.effect.prop(
  "F3: FeedMcp rejects other capabilities, tool names, arguments and malformed protocol messages without reading",
  {
    token: Law.token,
    argument: Law.pick(["stream", "selector", "cursor", "raw", "extra"]),
    notAnObject: Law.pick([true, false, [], 17, "not-object", null]),
    notATool: Law.pick(["write", "append", "read_records", "Read_Feed", "read_feed/", "grant", "invented"]),
    capability: Law.pick([
      "resources/list",
      "resources/templates/list",
      "prompts/list",
      "resources/read",
      "prompts/get",
    ]),
  },
  ({ token, argument, notAnObject, notATool, capability }) =>
    Effect.gen(function* () {
      const test = world();
      for (const invocation of [
        rpc("tools/call", { name: "read_feed", arguments: { [argument]: token } }),
        rpc("tools/call", { name: "read_feed", arguments: notAnObject }),
        rpc("tools/call", { name: notATool, arguments: {} }),
        rpc(capability),
      ]) {
        const rejected = yield* send(test, invocation);
        const message = envelope(rejected);
        expect(
          message.result?.isError ?? Object.hasOwn(message, "error"),
          JSON.stringify({ invocation, message }),
        ).toBe(true);
        expect(message.result?.structuredContent).toBeUndefined();
        noWrites(rejected);
        noStore(rejected);
      }
      const invalidJson = yield* test.request(post(`{"${token}":`, asBoard));
      expect(envelope(invalidJson)).toHaveProperty("error");
      const invalidVersion = yield* send(test, list, { ...asBoard, "mcp-protocol-version": "2099-01-01" });
      expect(invalidVersion.status).toBe(400);
      for (const run of [invalidJson, invalidVersion]) {
        noWrites(run);
        noStore(run);
      }
      noReads(test);
    }),
  runs,
);

it.effect("F4 scenario: the current SDK client receives the same ordered Feed in both result formats", () =>
  Effect.gen(function* () {
    const test = world(ok, Fixture.trace);
    const services = yield* Effect.context<never>();
    const client = new Client({ name: "synthetic", version: "1" });
    const requests: Array<string | null> = [];
    const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: { headers: { authorization: bearer(board) } },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        requests.push(request.headers.get("mcp-protocol-version"));
        const run = await Effect.runPromiseWith(services)(test.request(request));
        noStore(run);
        noWrites(run);
        return new Response(run.body || null, {
          status: run.status,
          headers: new Headers(run.headers.map(([key, value]) => [key, value])),
        });
      },
    });
    yield* Effect.acquireRelease(
      Effect.promise(() => client.connect(transport)),
      () => Effect.promise(() => client.close()),
    );
    const discovery = yield* Effect.promise(() => client.listTools());
    expect(discovery.tools.map(({ name }) => name)).toEqual(["read_feed"]);
    const result = yield* Effect.promise(() => client.callTool({ name: "read_feed", arguments: {} }));
    const expected = feedResult(Fixture.traceFeed);
    expect(result.structuredContent).toStrictEqual(expected.structuredContent);
    expect(result.content).toStrictEqual(expected.content);
    expect(requests).toContain(LATEST_PROTOCOL_VERSION);
    expect([test.calls.toSorted(), test.listed]).toEqual([
      [
        [shared, 0],
        [variable, 0],
      ].toSorted(),
      [],
    ]);
  }),
);

const failedRead = (test: ReturnType<typeof world>) =>
  Effect.gen(function* () {
    const run = yield* send(test);
    expect(run.status).toBe(200);
    const { result } = envelope(run);
    expect(result).toMatchObject({ isError: true });
    expect(result.structuredContent).toBeUndefined();
    expect(result.content).toEqual([{ type: "text", text: expect.any(String) }]);
    expect(
      World.leaks(run, [
        privateMark,
        Fixture.link,
        Fixture.fields.asker,
        "permission check",
        "repository variable write",
      ]),
    ).toEqual([]);
    noStore(run);
    noWrites(run);
    return result.content;
  });

it.effect.prop(
  "F5: FeedMcp reports a generic tool failure for a read or decode failure in either stream, including after a record",
  { mode: Law.pick(["before", "after", "tag", "missing", "type"]), token: Law.token },
  ({ mode, token }) =>
    Effect.gen(function* () {
      const mark = `${privateMark}-${token}`;
      const baseline = yield* failedRead(
        world(ok, Fixture.trace, ASKER_BINDING, (stream, rows) =>
          stream === variable ? Stream.concat(rows, Stream.die(new Error(mark))) : rows,
        ),
      );
      for (const failed of [shared, variable]) {
        const base = [...Fixture.trace];
        if (mode === "before" || mode === "after") {
          const failure = Stream.fail(new Unreachable({ cause: Redacted.make(`${privateMark}-${token}`) }));
          const test = world(ok, base, ASKER_BINDING, (stream, rows) =>
            stream !== failed ? rows : mode === "before" ? failure : Stream.concat(rows, failure),
          );
          expect(yield* failedRead(test)).toStrictEqual(baseline);
        } else {
          const bad =
            mode === "tag"
              ? { _tag: "Unknown", mark }
              : mode === "missing"
                ? { _tag: "Decided", mark }
                : { ...Fixture.decision, result: 0, mark };
          expect(yield* failedRead(world(ok, [...base, Fixture.entry(5, failed, bad)]))).toStrictEqual(baseline);
        }
      }
    }),
  runs,
);

it.effect.prop(
  "F5: FeedMcp rejects posted links that do not canonically identify the recorded GitHub issue comment",
  {
    suffix: Law.pick([
      "#issuecomment-0",
      "#issuecomment-01",
      "#issuecomment--1",
      "#comment-77",
      "#issuecomment-77/",
      "",
      "?#issuecomment-77",
    ]),
  },
  ({ suffix }) =>
    Effect.gen(function* () {
      for (const link of [
        Fixture.link.replace("github.com", "example.invalid"),
        Fixture.link.replace("github.com", "github.com.example.invalid"),
        Fixture.link.replace("github.com", "user@github.com"),
        Fixture.link.replace("github.com", "github.com:443"),
        Fixture.link.replace("github.com", "github.com:8443"),
        Fixture.link.replace("github.com", "GitHub.com"),
        Fixture.link.replace(repository, "synthetic-owner/wrong-repo"),
        Fixture.link.replace("/42#", "/43#"),
        Fixture.link.replace("/42#", "/042#"),
        Fixture.link.replace("/42#", "/./42#"),
        Fixture.link.replace("/42#", `/42?mark=${privateMark}#`),
        Fixture.link.replace("#issuecomment-77", suffix),
      ]) {
        const bad = { ...Fixture.comment, result: { _tag: "Posted", link } };
        yield* failedRead(world(ok, [...Fixture.trace, Fixture.entry(5, shared, bad)]));
      }
    }),
  runs,
);
