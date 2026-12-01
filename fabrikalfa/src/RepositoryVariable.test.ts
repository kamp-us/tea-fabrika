import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { APP_ROUTE, INSTALLATION_ROUTE, REVOKE_ROUTE, TOKEN_ROUTE } from "./github-answers.test-support.ts";
import * as Law from "./laws.test-support.ts";

const repository = "kamp-us/tea-fabrika";
const name = "CI_CONFIG";
const get = "GET /repos/{owner}/{repo}/actions/variables/{name}";
const create = "POST /repos/{owner}/{repo}/actions/variables";
const update = "PATCH /repos/{owner}/{repo}/actions/variables/{name}";
const asker = { name: "config-law", binding: "ASKER_CONFIG_LAW_SHA256", token: "synthetic-config-asker" };
const token = "synthetic-installation-token";
const ask = (value: string) => ({ _tag: "SetRepositoryVariable", repository, name, value });
const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});
const empty = (status: number) => ({ status, headers: {}, body: "" });

const world = (options: {
  readonly before?: string;
  readonly allowed?: boolean;
  readonly fetch?: boolean;
  readonly permissions?: object;
  readonly repositories?: ReadonlyArray<string>;
  readonly readStatus?: number;
  readonly readName?: string;
  readonly writeStatus?: number;
  readonly breaks?: Law.Breaks;
} = {}): Law.World => ({
  file: Law.tomlOf({
    appId: 4242,
    askers: [asker],
    rows: [
      Law.holds(asker.name, "read", repository),
      ...(options.allowed !== true ? [] : [{ subject: "asker:config-law", relation: "variable-writer", object: `repository:${repository}` }]),
      ...(options.fetch === false ? [] : [Law.FETCHER]),
    ],
  }),
  env: Law.envOf(Law.keyAt(0).pkcs8, [asker]),
  answers: [
    ...Law.answers({ appId: 4242, repository, installationToken: token, host: "good" }).filter((answer) => answer.route !== TOKEN_ROUTE),
    {
      route: TOKEN_ROUTE,
      reply: () => json({
        token,
        expires_at: "2099-01-01T00:00:00Z",
        permissions: options.permissions ?? { variables: "write", metadata: "read" },
        repository_selection: "selected",
        repositories: (options.repositories ?? [repository]).map((full_name, index) => ({
          id: index + 1,
          name: full_name.split("/")[1],
          full_name,
        })),
      }, 201),
    },
    {
      route: get,
      reply: () => options.readStatus !== undefined
        ? json({ message: "private-upstream-diagnostic" }, options.readStatus)
        : options.before === undefined
          ? empty(404)
          : json({ name: options.readName ?? name, value: options.before, created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z" }),
    },
    { route: create, reply: () => empty(options.writeStatus ?? 201) },
    { route: update, reply: () => empty(options.writeStatus ?? 204) },
  ],
  ...(options.breaks === undefined ? {} : { breaks: options.breaks }),
});

const post = (input: unknown, setup = world(), authorization = `Bearer ${asker.token}`) =>
  Law.send(setup, { method: "POST", authorization, body: JSON.stringify(input) });
const routes = (run: Law.Run) => run.seen.map(({ route }) => route);
const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };

it.effect.prop("V1: only a signed, exact write ask enters the handler", {
  suffix: Law.askerName,
}, ({ suffix }) => Effect.gen(function* () {
  for (const body of [
    { ...ask("{}"), repository: `kamp-us/other-${suffix}`, actions: ["read"] },
    { ...ask("{}"), name: `OTHER_${suffix}`, actions: ["read"] },
    { ...ask("{}"), value: null, actions: ["read"] },
    { ...ask("{}"), actions: ["read"] },
    { repository, actions: ["putRepositoryVariable"] },
  ]) {
    const run = yield* post(body);
    expect(run.status).toBe(400);
    expect(run.seen).toEqual([]);
  }
  expect((yield* post(ask("{}"), world(), "Bearer wrong")).status).toBe(401);
  expect((yield* post(ask("{}"))).status).toBe(403);
}), runs);

it.effect.prop("V2: invalid replacements stop before the key fetch or host call", {
  n: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
}, ({ n }) => Effect.gen(function* () {
  for (const value of [
    "{", "null", "[]", String(n), `{"unknown_${n}":1}`, '{"__proto__":1}', '{"constructor":1}',
    '{"bad\u2603":1}', '{"turbo_timeout_minutes":"90"}', '{"turbo_timeout_minutes":0}',
    `{"turbo_timeout_minutes":${n}.5}`, '{"turbo_api":"http://test.invalid"}', '{"turbo_team":"Wrong"}',
    '{"turbo_run_timeout_minutes":90}', '{"turbo_times_timeout_minutes":90}', '{"turbo_test_max_workers":3}',
    `{"turbo_api":"https://test.invalid/${"a".repeat(49152)}"}`,
  ]) {
    const run = yield* post(ask(value));
    expect(run.status).toBe(422);
    expect(run.reads).toBe(0);
    expect(run.entries).toEqual([]);
    expect(run.seen).toEqual([]);
    expect(run.body).not.toContain(value === "{" ? "unknown_" : value);
  }
}), runs);

it.effect.prop("V3: only a checked asker and an exactly scoped token can read the variable", {
  other: Law.pick(["kamp-us/other", "KAMP-US/TEA-FABRIKA", "o/r"]),
}, ({ other }) => Effect.gen(function* () {
  for (const options of [{ allowed: false }, { fetch: false }]) {
    const run = yield* post(ask("{}"), world(options));
    expect(run.status).toBe(403);
    expect(run.reads).toBe(0);
    expect(run.seen).toEqual([]);
  }
  for (const options of [
    { permissions: { metadata: "read" } },
    { permissions: { metadata: "read", variables: "read" } },
    { permissions: { variables: "write" } },
    { permissions: { metadata: "read", variables: "write", contents: "read" } },
    { permissions: { metadata: "write", variables: "write" } },
    { repositories: [other] }, { repositories: [repository, other] },
  ]) {
    const run = yield* post(ask("{}"), world(options));
    expect(run.status).toBe(502);
    expect(routes(run)).toContain(TOKEN_ROUTE);
    expect(routes(run)).not.toContain(get);
    expect(routes(run).at(-1)).toBe(REVOKE_ROUTE);
  }
}), runs);

it.effect.prop("V5 V6 V8: one scoped mutation follows the hash record and the token is revoked", {
  days: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
  old: Law.pick(["missing", "equal", "stale", "spaces"] as const),
}, ({ days, old }) => Effect.gen(function* () {
  const value = `{ "fast_times_retention_days": ${days} }`;
  const before = old === "missing" ? undefined : old === "equal" ? value : old === "stale" ? '{"stale":"秘密"}' : value.trimEnd() + " ";
  const run = yield* post(ask(value), world(before === undefined ? {} : { before }));
  expect(run.status).toBe(200);
  const sent = routes(run);
  expect(sent.slice(0, 3)).toEqual([APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE]);
  expect(sent.slice(sent.indexOf(get))).toEqual([get, ...(old === "equal" ? [] : [old === "missing" ? create : update]), REVOKE_ROUTE]);
  expect(run.seen.find(({ route }) => route === get)?.token).toBe(token);
  expect(JSON.parse(run.seen.find(({ route }) => route === TOKEN_ROUTE)?.body ?? "{}")).toEqual({
    repositories: ["tea-fabrika"], permissions: { variables: "write" },
  });
  const { records } = JSON.parse(run.body);
  const [started, finished] = records.slice(-2);
  expect(started).toMatchObject({
    _tag: "VariableWriteStarted", asker: asker.name, repository, name,
    old: before === undefined ? { _tag: "Missing" } : { _tag: "Present", hash: Law.sha256(before) },
    next: Law.sha256(value),
  });
  expect(finished).toMatchObject({ _tag: "VariableWriteFinished", ask: started.ask, result: old === "equal" ? "unchanged" : "written" });
  expect(run.entries.map(({ type }) => type)).toEqual(expect.arrayContaining(["VariableWriteStarted", "VariableWriteFinished"]));
  const output = JSON.stringify([run.body, run.entries, run.spans.map(Law.spanText), run.logs, run.failures]);
  for (const secret of [token, "fast_times_retention_days", "stale", "秘密"]) expect(output).not.toContain(secret);
}), runs);

it.effect.prop("V5 V6: unexpected host replies and an unkept start never cause a second write", {
  status: Law.pick([200, 202, 400, 403, 409, 429, 500]),
}, ({ status }) => Effect.gen(function* () {
  const value = '{"fast_times_retention_days":21}';
  for (const options of [{ readStatus: 403 }, { readName: "OTHER", before: "{}" }]) {
    const run = yield* post(ask(value), world(options));
    expect(run.status).toBe(502);
    expect(routes(run).slice(-2)).toEqual([get, REVOKE_ROUTE]);
  }
  for (const before of [undefined, "{}"]) {
    const run = yield* post(ask(value), world({ ...(before === undefined ? {} : { before }), writeStatus: status }));
    expect(run.status).toBe(502);
    expect(routes(run).slice(-3)).toEqual([get, before === undefined ? create : update, REVOKE_ROUTE]);
    expect(run.body).not.toContain("private-upstream-diagnostic");
  }
  const stopped = yield* post(ask(value), world({ breaks: { at: 4, as: "TooBig" } }));
  expect(stopped.status).toBe(503);
  expect(routes(stopped)).not.toContain(create);
}), runs);
