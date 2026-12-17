import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import {
  APP_ROUTE,
  INSTALLATION_ROUTE,
  REVOKE_ROUTE,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import {
  ask,
  asker,
  create,
  get,
  interruptBotLookup,
  interruptWrite,
  name,
  owner,
  post,
  repository,
  requestOf,
  routes,
  sendTogether,
  sequence,
  signed,
  token,
  update,
  world,
} from "./RepositoryVariable.test-support.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };

it.effect.prop(
  "V1: only a signed, exact write ask enters the handler",
  {
    suffix: Law.askerName,
  },
  ({ suffix }) =>
    Effect.gen(function* () {
      for (const body of [
        { ...ask("{}"), repository: `kamp-us/other-${suffix}` },
        { ...ask("{}"), name: `OTHER_${suffix}` },
        { ...ask("{}"), value: null },
        { ...ask("{}"), value: null, actions: ["read"] },
        { ...ask("{}"), actions: ["read"] },
        { repository, actions: ["putRepositoryVariable"] },
      ]) {
        const run = yield* post(body);
        expect(run.status).toBe(400);
        expect(run.seen).toEqual([]);
      }
      expect((yield* post(ask("{}"), world(), "Bearer wrong")).status).toBe(401);
      expect((yield* post(ask("{}"), world({ allowed: false }))).status).toBe(403);
    }),
  runs,
);

// (v) values up to the limit: any string, text of 1 to 4 byte characters, and texts that once failed CI's schema. (w)
// values 1 to 4 bytes past the limit, filled with 1, 2 or 3 byte characters, so a count of characters and of bytes
// disagree.
const LIMIT = 48 * 1024;

it.effect.prop(
  "V2: any text up to 48 KiB in UTF-8, JSON or not, reaches the write; one byte more stops before the key fetch or host call",
  {
    any: Arbitrary.schema(Schema.String),
    text: Arbitrary.array(Law.pick(["a", " ", "{", "\u00e9", "\u20ac", "\u{1F600}"]), {
      maxLength: 64,
    }).pipe(Arbitrary.map((characters) => characters.join(""))),
    listed: Law.pick([
      "{",
      "null",
      "[]",
      '{"unknown_1":1}',
      '{"__proto__":1}',
      '{"turbo_timeout_minutes":"90"}',
    ]),
    fill: Law.pick(["a", "\u00e9", "\u20ac"]),
    extra: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  },
  ({ any, text, listed, fill, extra }) =>
    Effect.gen(function* () {
      for (const value of [any, text, listed].filter((each) => each.length > 0)) {
        const run = yield* post(ask(value));
        expect(run.status, value).toBe(200);
        expect(routes(run)).toContain(create);
      }

      const width = new TextEncoder().encode(fill).byteLength;
      const over = fill.repeat(Math.floor(LIMIT / width)) + "a".repeat((LIMIT % width) + extra);
      expect(new TextEncoder().encode(over).byteLength).toBe(LIMIT + extra);
      const run = yield* post(ask(over));
      expect(run.status).toBe(422);
      expect(run.reads).toBe(0);
      expect(run.entries).toEqual([]);
      expect(run.seen).toEqual([]);
      expect(run.body).not.toContain(over);
    }),
  runs,
);

it.effect.prop(
  "V3: only a checked asker and an exactly scoped token can read the variable",
  {
    other: Law.pick(["kamp-us/other", "KAMP-US/TEA-FABRIKA", "o/r"]),
  },
  ({ other }) =>
    Effect.gen(function* () {
      const ownerWrite = yield* post(ask("{}"), world(), `Bearer ${owner.token}`);
      expect(ownerWrite.status).toBe(403);
      expect(ownerWrite.seen).toEqual([]);

      for (const options of [{ allowed: false }, { fetch: false }]) {
        const run = yield* post(ask("{}"), world(options));
        expect(run.status).toBe(403);
        expect(run.entries.some(({ type }) => type === "Fetched")).toBe(false);
        expect(run.seen).toEqual([]);
      }
      for (const options of [
        { permissions: { metadata: "read" } },
        { permissions: { metadata: "read", variables: "read" } },
        { permissions: { variables: "write" } },
        { permissions: { metadata: "read", variables: "write", contents: "read" } },
        { permissions: { metadata: "write", variables: "write" } },
        { repositories: [other] },
        { repositories: [repository, other] },
        { tokenStatus: 200 },
        { permissions: JSON.parse('{"metadata":"read","variables":"write","__proto__":"write"}') },
      ]) {
        const run = yield* post(ask("{}"), world({ ...options, wider: true }));
        expect(run.status).toBe(502);
        expect(routes(run)).toContain(TOKEN_ROUTE);
        expect(routes(run)).not.toContain(get);
        expect(routes(run).at(-1)).toBe(REVOKE_ROUTE);
      }
    }),
  runs,
);

it.effect.prop(
  "V5 V6 V8: one scoped mutation follows the hash record and the token is revoked",
  {
    days: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
    old: Law.pick(["missing", "equal", "stale", "spaces"] as const),
  },
  ({ days, old }) =>
    Effect.gen(function* () {
      const value = `{ "fast_times_retention_days": ${days} }`;
      const before =
        old === "missing"
          ? undefined
          : old === "equal"
            ? value
            : old === "stale"
              ? '{"stale":"秘密"}'
              : value.trimEnd() + " ";
      const events: Array<string> = [];
      const wire: Array<Uint8Array> = [];
      const run = yield* post(
        ask(value),
        world({ wire, ledgerEvents: events, ...(before === undefined ? {} : { before }) }),
      );
      const payload = old === "missing" ? { name, value } : { value };
      expect(wire).toEqual(
        old === "equal" ? [] : [new TextEncoder().encode(JSON.stringify(payload))],
      );
      expect(run.status).toBe(200);
      const sent = routes(run);
      expect(sent.slice(0, 3)).toEqual([APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE]);
      expect(sent.slice(sent.indexOf(get))).toEqual([
        get,
        ...(old === "equal" ? [] : [old === "missing" ? create : update]),
        REVOKE_ROUTE,
      ]);
      expect(
        run.seen
          .filter(({ route }) => [get, create, update, REVOKE_ROUTE].includes(route))
          .every((request) => request.token === token),
      ).toBe(true);
      expect(events.slice(0, 3)).toEqual(["Decided", "Decided", "Fetched"]);
      expect(events.slice(events.indexOf("Granted"))).toEqual([
        "Granted",
        "VariableWriteStarted",
        ...(old === "equal" ? [] : [old === "missing" ? create : update]),
        "VariableWriteFinished",
      ]);
      expect(JSON.parse(run.seen.find(({ route }) => route === TOKEN_ROUTE)?.body ?? "{}")).toEqual(
        {
          repositories: ["tea-fabrika"],
          permissions: { variables: "write" },
        },
      );
      const { records } = JSON.parse(run.body);
      const [started, finished] = records.slice(-2);
      expect(started).toMatchObject({
        _tag: "VariableWriteStarted",
        asker: asker.name,
        repository,
        name,
        old:
          before === undefined
            ? { _tag: "Missing" }
            : { _tag: "Present", hash: Law.sha256(before) },
        next: Law.sha256(value),
      });
      expect(finished).toMatchObject({
        _tag: "VariableWriteFinished",
        ask: started.ask,
        result: old === "equal" ? "unchanged" : "written",
      });
      expect(run.entries.map(({ type }) => type)).toEqual(
        expect.arrayContaining(["VariableWriteStarted", "VariableWriteFinished"]),
      );
      const output = JSON.stringify([
        run.body,
        run.entries,
        run.spans.map(World.spanText),
        run.logs,
        run.failures,
      ]);
      for (const secret of [token, "fast_times_retention_days", "stale", "秘密"])
        expect(output).not.toContain(secret);
    }),
  runs,
);

it.effect.prop(
  "V5 V6: unexpected host replies and an unkept start never cause a second write",
  {
    status: Law.pick([200, 202, 400, 403, 409, 429, 500]),
  },
  ({ status }) =>
    Effect.gen(function* () {
      const value = '{"fast_times_retention_days":21}';
      for (const options of [
        { readStatus: 403 },
        { readStatus: 410 },
        { readStatus: 206, before: "{}" },
        { readName: "OTHER", before: "{}" },
      ]) {
        const run = yield* post(ask(value), world(options));
        expect(run.status).toBe(502);
        expect(routes(run).slice(-2)).toEqual([get, REVOKE_ROUTE]);
      }
      for (const before of [undefined, "{}"]) {
        const run = yield* post(
          ask(value),
          world({ ...(before === undefined ? {} : { before }), writeStatus: status }),
        );
        expect(run.status).toBe(502);
        expect(routes(run).slice(-3)).toEqual([
          get,
          before === undefined ? create : update,
          REVOKE_ROUTE,
        ]);
        expect(run.body).not.toContain("private-upstream-diagnostic");
        expect(
          run.entries.find(({ type }) => type === "VariableWriteFinished")?.body,
        ).toMatchObject({
          result: status >= 400 && status < 500 ? "failed" : "unknown",
        });
      }
      const stopped = yield* post(ask(value), world({ breaks: { at: 5, as: "TooBig" } }));
      expect(stopped.status).toBe(503);
      expect(routes(stopped).slice(-2)).toEqual([get, REVOKE_ROUTE]);
      expect(routes(stopped)).not.toContain(create);
    }),
  runs,
);

it.effect.prop(
  "V6: overlapping starts allow one mutation and one conflict",
  {
    first: Law.pick([13, 27]),
    second: Law.pick([32, 64]),
    swap: Law.pick([true, false]),
  },
  ({ first, second, swap }) =>
    Effect.gen(function* () {
      const inputs = [first, second].map((days) =>
        requestOf(JSON.stringify({ fast_times_retention_days: days })),
      );
      const events: Array<string> = [];
      const run = yield* sendTogether(
        world({ overlap: "VariableWriteStarted", ledgerEvents: events }),
        swap ? inputs.toReversed() : inputs,
        true,
      );
      const replies = JSON.parse(run.body);
      expect(replies.map(({ status }: { status: number }) => status).toSorted()).toEqual([
        200, 409,
      ]);
      expect(routes(run).filter((route) => route === get)).toHaveLength(2);
      expect(routes(run).filter((route) => route === create)).toHaveLength(1);
      expect(routes(run).filter((route) => route === REVOKE_ROUTE)).toHaveLength(2);
      expect(events.filter((type) => type.startsWith("VariableWrite") || type === create)).toEqual([
        "VariableWriteStarted",
        create,
        "VariableWriteFinished",
      ]);
    }),
  runs,
);

it.effect.prop(
  "V6: a lost result append retries only the record and a pending or unknown write blocks the next ask",
  {
    afterCommit: Law.pick([true, false]),
    outcome: Law.pick(["retry", "pending", "unknown"] as const),
  },
  ({ afterCommit, outcome }) =>
    Effect.gen(function* () {
      const request = requestOf('{"fast_times_retention_days":21}');
      const options =
        outcome === "unknown"
          ? { writeStatus: 202 }
          : {
              breaks: {
                at: 6,
                as: "Unreachable" as const,
                afterCommit: outcome === "retry" && afterCommit,
                times: outcome === "retry" ? 1 : 2,
              },
            };
      const run = yield* sendTogether(
        world(options),
        outcome === "retry" ? [request] : [request, request],
      );
      const replies = JSON.parse(run.body);
      expect(replies.map(({ status }: { status: number }) => status)).toEqual(
        outcome === "retry" ? [200] : [outcome === "unknown" ? 502 : 503, 409],
      );
      if (outcome === "pending") expect(JSON.parse(replies[0].body).ask).toMatch(/^[0-9a-f]{32}$/u);
      expect(routes(run).filter((route) => route === get)).toHaveLength(1);
      expect(routes(run).filter((route) => route === create)).toHaveLength(1);
      expect(run.entries.filter(({ type }) => type === "VariableWriteFinished")).toHaveLength(
        outcome === "pending" ? 0 : 1,
      );
    }),
  runs,
);

it.effect(
  "V6 V8 scenario: interruption after send keeps an unknown result, revokes, and blocks another write",
  () =>
    Effect.gen(function* () {
      const interrupted = yield* interruptWrite(
        world(),
        requestOf('{"fast_times_retention_days":45}'),
      );
      expect(interrupted.status).toBe(409);
      expect(routes(interrupted).filter((route) => route === create)).toHaveLength(1);
      expect(routes(interrupted).filter((route) => route === REVOKE_ROUTE)).toHaveLength(2);
      expect(
        interrupted.entries.find(({ type }) => type === "VariableWriteFinished")?.body,
      ).toMatchObject({
        result: "unknown",
      });
    }),
);

it.effect.prop(
  "V2: the size limit is measured in UTF-8 bytes",
  {
    character: Law.pick([" ", " ", "﻿"]),
  },
  ({ character }) =>
    Effect.gen(function* () {
      const width = new TextEncoder().encode(character).byteLength;
      const limit = 48 * 1024;
      const boundary = character.repeat(Math.floor(limit / width)) + " ".repeat(limit % width);
      expect((yield* post(ask(boundary))).status).toBe(200);
      expect((yield* post(ask(boundary + " "))).status).toBe(422);
    }),
  runs,
);

it.effect.prop(
  "V3: an old ask rejects stray Variables permission even with wider grants enabled",
  {
    variables: Law.pick(["read", "write", "admin"] as const),
  },
  ({ variables }) =>
    Effect.gen(function* () {
      const run = yield* post(
        { repository, actions: ["read"] },
        world({
          wider: true,
          permissions: {
            variables,
            metadata: "read",
            contents: "read",
            pull_requests: "read",
            issues: "read",
            checks: "read",
            statuses: "read",
          },
        }),
      );
      expect(run.status).toBe(502);
      expect(routes(run)).toEqual([APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE, REVOKE_ROUTE]);
    }),
  runs,
);

it.effect("V5 scenario: a create reply with an unexpected body is unknown", () =>
  Effect.gen(function* () {
    const run = yield* post(ask("{}"), world({ writeBody: '{"upstream":"private-create-reply"}' }));
    expect(run.status).toBe(502);
    expect(routes(run).slice(-3)).toEqual([get, create, REVOKE_ROUTE]);
    expect(run.entries.find(({ type }) => type === "VariableWriteFinished")?.body).toMatchObject({
      result: "unknown",
    });
    expect(JSON.stringify([run.body, run.entries, run.spans.map(World.spanText)])).not.toContain(
      "private-create-reply",
    );
  }),
);

it.effect.prop(
  "V6: only the owner can resolve the matching pending or unknown ask",
  {
    blockedBy: Law.pick(["pending", "unknown"] as const),
    hasValue: Law.pick([true, false]),
    days: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
  },
  ({ blockedBy, hasValue, days }) =>
    Effect.gen(function* () {
      const replacement = JSON.stringify({ fast_times_retention_days: days });
      const request = requestOf(replacement);
      const setup = world(
        blockedBy === "pending"
          ? { breaks: { at: 6, times: 2, as: "Unreachable" } }
          : { writeStatus: 202 },
      );
      const observed = hasValue
        ? { _tag: "Present", hash: Law.sha256(replacement) }
        : { _tag: "Missing" };
      const result = yield* sequence(setup, () =>
        Effect.gen(function* () {
          const sent = yield* World.requestIn(request);
          const blocked = yield* World.requestIn(request);
          const { ask: id } = JSON.parse((yield* World.responseOf(blocked)).body);
          const different = (String(id).startsWith("0") ? "1" : "0") + String(id).slice(1);
          const recover = {
            _tag: "ResolveRepositoryVariable",
            repository,
            name,
            blocked: id,
            observed,
          };
          const responses = yield* Effect.forEach(
            [
              signed(recover, asker),
              signed({ ...recover, blocked: different }, owner),
              signed({ ...recover, observed: { _tag: "Present", hash: "bad" } }, owner),
              signed(recover, owner),
              signed(recover, owner),
              request,
            ],
            World.requestIn,
          );
          return [sent, blocked, ...responses];
        }),
      );
      const replies = JSON.parse(result.body);
      expect(replies.map(({ status }: { status: number }) => status)).toEqual([
        blockedBy === "pending" ? 503 : 502,
        409,
        403,
        409,
        400,
        200,
        409,
        blockedBy === "pending" ? 200 : 502,
      ]);
      const { ask: blocked } = JSON.parse(replies[1].body);
      const record = {
        _tag: "VariableWriteResolved",
        repository,
        name,
        blocked,
        observed,
        asker: "owner",
      };
      expect(JSON.parse(replies[5].body).records).toEqual([expect.objectContaining(record)]);
      expect(result.entries.filter(({ type }) => type === "VariableWriteResolved")).toEqual([
        expect.objectContaining({ body: expect.objectContaining(record) }),
      ]);
      expect(routes(result).filter((route) => route === create)).toHaveLength(2);
      expect(routes(result).filter((route) => route === TOKEN_ROUTE)).toHaveLength(3);
    }),
  runs,
);

it.effect("V8 scenario: interruption revokes before a stalled bot lookup returns", () =>
  Effect.gen(function* () {
    const { beforeRelease, result } = yield* interruptBotLookup(world(), requestOf("{}"));
    expect(beforeRelease).toBe(true);
    expect(routes(result)).toEqual([
      APP_ROUTE,
      INSTALLATION_ROUTE,
      TOKEN_ROUTE,
      USER_ROUTE,
      REVOKE_ROUTE,
    ]);
    expect(result.seen.at(-1)?.token).toBe(token);
  }),
);

it.effect.prop(
  "V8: only known rate-limit resource values reach traces",
  {
    suffix: Law.askerName,
    status: Law.pick([403, 429]),
  },
  ({ suffix, status }) =>
    Effect.gen(function* () {
      const marker = `private-resource-${suffix}`;
      for (const resource of [marker, "core", "search"]) {
        const run = yield* post(
          ask("{}"),
          world({
            writeStatus: status,
            writeHeaders: { "x-ratelimit-resource": resource, "retry-after": "60" },
          }),
        );
        expect(run.status).toBe(502);
        const spans = run.spans.map(World.spanText).join("\n");
        expect(spans).toContain("kalfa.github.limit=secondary");
        expect(spans).toContain("kalfa.github.until=");
        expect(spans).not.toContain(marker);
        if (resource !== marker) expect(spans).toContain(`kalfa.github.resource=${resource}`);
      }
    }),
  runs,
);

it.effect.prop(
  "V5 V6: a transport failure before send fails and one after send blocks",
  {
    before: Law.pick([undefined, '{ "fast_times_retention_days": 4 }']),
    days: Law.pick([21, 45, 90]),
  },
  ({ before, days }) =>
    Effect.gen(function* () {
      const value = JSON.stringify({ fast_times_retention_days: days });
      for (const fault of ["before", "after"] as const) {
        const request = requestOf(value);
        const run = yield* sendTogether(
          world({ fault, ...(before === undefined ? {} : { before }) }),
          [request, request],
        );
        expect(JSON.parse(run.body).map(({ status }: { status: number }) => status)).toEqual(
          fault === "before" ? [502, 502] : [502, 409],
        );
        expect(
          run.entries
            .filter(({ type }) => type === "VariableWriteFinished")
            .map(({ body }) => body),
        ).toEqual(
          fault === "before"
            ? [
                expect.objectContaining({ result: "failed" }),
                expect.objectContaining({ result: "failed" }),
              ]
            : [expect.objectContaining({ result: "unknown" })],
        );
        expect(routes(run).filter((route) => route === create || route === update)).toHaveLength(
          fault === "before" ? 0 : 1,
        );
        expect(routes(run).filter((route) => route === REVOKE_ROUTE)).toHaveLength(2);
      }
    }),
  runs,
);

it.effect.prop(
  "V6: two recoveries at the same revision keep one resolution",
  {
    days: Law.pick([21, 45, 90]),
  },
  ({ days }) =>
    Effect.gen(function* () {
      const replacement = JSON.stringify({ fast_times_retention_days: days });
      const run = yield* sequence(
        world({ writeStatus: 202, overlap: "VariableWriteResolved" }),
        () =>
          Effect.gen(function* () {
            yield* World.requestIn(requestOf(replacement));
            const blocked = yield* World.responseOf(yield* World.requestIn(requestOf(replacement)));
            const { ask: id } = JSON.parse(blocked.body);
            const requests = [
              { _tag: "Missing" },
              { _tag: "Present", hash: Law.sha256(replacement) },
            ].map((observed) =>
              signed(
                { _tag: "ResolveRepositoryVariable", repository, name, blocked: id, observed },
                owner,
              ),
            );
            return yield* Effect.forEach(requests, World.requestIn, { concurrency: "unbounded" });
          }),
      );
      expect(
        JSON.parse(run.body)
          .map(({ status }: { status: number }) => status)
          .toSorted(),
      ).toEqual([200, 409]);
      expect(run.entries.filter(({ type }) => type === "VariableWriteResolved")).toHaveLength(1);
      expect(routes(run).filter((route) => route === TOKEN_ROUTE)).toHaveLength(2);
    }),
  runs,
);
