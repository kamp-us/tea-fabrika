import { expect, it } from "@effect/vitest";
import { EntryId, Position, Revision, Unreachable, type Entry } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Stream } from "effect";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";

const BOARD_BINDING = "BOARD_TOKEN_SHA256";
const ASKER_BINDING = "ASKER_AUDIT_SHA256";
const SHARED_STREAM = "fabrikalfa/records";
const VARIABLE_STREAM = "fabrikalfa/repository-variables/CI_CONFIG";
const OTHER_STREAM = "secrets/fabrikalfa/records";
const REPO = "kamp-us/tea-fabrika";

const runs = { arbitrary: { runs: runsFor({ fast: 12, full: 60 }), seed: 2671 } };
const bearer = (token: string) => `Bearer ${token}`;
const marksOf = (...values: ReadonlyArray<string>) =>
  values
    .filter((value) => value !== "")
    .flatMap((value) => {
      const bytes = Buffer.from(value);
      return [
        value,
        encodeURIComponent(value),
        bytes.toString("base64"),
        bytes.toString("base64url"),
        bytes.toString("hex"),
      ];
    });
const bearerMarks = (...tokens: ReadonlyArray<string>) => [
  ...marksOf(...tokens, ...tokens.map(bearer), ...tokens.map(Law.sha256)),
  ...tokens.flatMap((token) => {
    const digest = Buffer.from(Law.sha256(token), "hex");
    return [digest.toString("base64"), digest.toString("base64url")];
  }),
];

const world = (env: World.World["env"], entries: ReadonlyArray<Entry> = [], binding = ASKER_BINDING) => {
  const read: Array<readonly [string, number]> = [];
  const listed: Array<string> = [];
  const inputs = {
    file: Law.tomlOf({ appId: 1, askers: [{ name: "audit", binding, token: "" }], rows: [Law.FETCHER] }),
    env,
    answers: [],
    mapLedger: (inner) =>
      Effect.succeed({
        ...inner,
        read: (stream, after) => {
          read.push([stream, after]);
          return Stream.fromIterable(entries.filter((entry) => entry.stream === stream && entry.revision > after));
        },
        streams: (prefix) => {
          listed.push(prefix);
          return Stream.fromIterable(
            [SHARED_STREAM, VARIABLE_STREAM, OTHER_STREAM].filter((name) => name.startsWith(prefix)),
          );
        },
      }),
  } satisfies World.World;
  return { inputs, read, listed };
};

it.effect.prop(
  "B1: only the board credential reads records, and rejected requests make no ledger or GitHub calls",
  { token: Law.token },
  ({ token }) =>
    Effect.gen(function* () {
      const ordinary = `id~-${token}`;
      const unknown = `unknown-${token}`;
      const credentials = bearerMarks(token, ordinary, unknown);
      const hash = Law.sha256(token);
      const uppercase = hash.toUpperCase();
      const askers = { [ASKER_BINDING]: Law.sha256(ordinary) };
      const env = { ...askers, [BOARD_BINDING]: hash };
      const checks = [
        { env, authorization: undefined },
        { env, authorization: `Basic ${token}` },
        { env, authorization: `Bearer  ${token}` },
        { env, authorization: bearer(ordinary) },
        { env, authorization: bearer(unknown) },
        { env: askers, authorization: bearer(token) },
        { env: { ...askers, [BOARD_BINDING]: "" }, authorization: bearer(token) },
        { env: { ...askers, [BOARD_BINDING]: hash.slice(1) }, authorization: bearer(token) },
        { env: { ...askers, [BOARD_BINDING]: `${hash}a` }, authorization: bearer(token) },
        { env: { ...askers, [BOARD_BINDING]: `g${hash.slice(1)}` }, authorization: bearer(token) },
        {
          env: { ...askers, [BOARD_BINDING]: uppercase === hash ? `A${hash.slice(1)}` : uppercase },
          authorization: bearer(token),
        },
      ];

      for (const attempted of checks) {
        const rejected = world(attempted.env);
        const run = yield* World.send(rejected.inputs, {
          path: "/records",
          method: "GET",
          ...(attempted.authorization === undefined ? {} : { authorization: attempted.authorization }),
        });
        expect([run.status, run.body]).toEqual([401, ""]);
        expect(Object.fromEntries(run.headers)["cache-control"]).toBe("no-store");
        expect(Object.fromEntries(run.headers)["www-authenticate"]).toBe("Bearer");
        expect([rejected.read, rejected.listed, run.seen, run.appends]).toEqual([[], [], [], 0]);
        expect(
          World.leaks(run, [
            ...credentials,
            ...marksOf(attempted.authorization ?? "", ...Object.values(attempted.env)),
          ]),
        ).toEqual([]);
      }

      const accepted = world(env);
      const run = yield* World.send(accepted.inputs, {
        path: "/records?any=query",
        method: "GET",
        authorization: bearer(token),
      });
      expect(run.status).toBe(200);
      expect(JSON.parse(run.body)).toEqual({ records: [] });
      expect(Object.fromEntries(run.headers)["cache-control"]).toBe("no-store");
      expect(Object.fromEntries(run.headers)["content-type"]).toContain("application/json");
      expect(World.leaks(run, credentials)).toEqual([]);
    }),
  runs,
);

it.effect.prop(
  "B2: only GET at the exact records path reads the ledger",
  {
    token: Law.token,
    method: Law.pick(["HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"]),
    path: Law.pick(["/records/", "/Records", "/records-other"]),
  },
  ({ token, method, path }) =>
    Effect.gen(function* () {
      const test = world({ [BOARD_BINDING]: Law.sha256(token) });
      const authorization = bearer(token);
      const wrongPath = yield* World.send(test.inputs, { path, method: "GET", authorization });
      expect([wrongPath.status, wrongPath.body]).toEqual([404, ""]);
      for (const credential of [authorization, undefined, bearer(`wrong-${token}`)]) {
        const wrongMethod = yield* World.send(test.inputs, {
          path: "/records",
          method,
          ...(credential === undefined ? {} : { authorization: credential }),
        });
        expect([wrongMethod.status, wrongMethod.body]).toEqual([405, ""]);
        const headers = Object.fromEntries(wrongMethod.headers);
        expect(headers.allow).toBe("GET");
        expect(headers["cache-control"]).toBe("no-store");
        expect(wrongMethod.appends).toBe(0);
      }
      expect([test.read, test.listed]).toEqual([[], []]);
    }),
  runs,
);

it.effect.prop(
  "B3: the board credential cannot ask for grants even if configured as an asker credential",
  { token: Law.token },
  ({ token }) =>
    Effect.gen(function* () {
      const ordinary = `asker-${token}`;
      const hash = Law.sha256(token);
      const credentials = bearerMarks(token, ordinary);
      const body = JSON.stringify({ repository: REPO, actions: ["read"] });
      const ordinaryWorld = world({ [BOARD_BINDING]: hash, [ASKER_BINDING]: Law.sha256(ordinary) });
      const variants = [
        ordinaryWorld,
        world({ [BOARD_BINDING]: hash, [ASKER_BINDING]: hash }),
        world({ [BOARD_BINDING]: hash }, [], BOARD_BINDING),
      ];
      for (const input of variants) {
        const run = yield* World.send(input.inputs, { method: "POST", authorization: bearer(token), body });
        expect([run.status, run.body, run.appends, run.seen]).toEqual([401, "", 0, []]);
        expect(World.leaks(run, credentials)).toEqual([]);
      }

      const run = yield* World.send(ordinaryWorld.inputs, { method: "POST", authorization: bearer(ordinary), body });
      expect(run.status).toBe(403);
      expect(run.records).toHaveLength(1);
      expect(run.records[0]).toMatchObject({ _tag: "Decided", result: "refused" });
      expect(World.leaks(run, credentials)).toEqual([]);
    }),
  runs,
);

const entry = (
  position: number,
  revision: number,
  stream: string,
  type: string,
  body: Entry["body"],
  mark: string,
): Entry => ({
  id: EntryId.make(`record-${position}`),
  stream,
  position: Position.make(position),
  revision: Revision.make(revision),
  arrivedAt: 0,
  type,
  body,
  metadata: { mark },
});

it.effect.prop(
  "B4: reads only the app's two streams and returns every record kind in time order with no ledger fields or extra properties",
  {
    token: Law.token,
    asker: Law.askerName,
    at: Law.instant,
    result: Law.pick(["written", "unchanged", "failed", "unknown"]),
    olderAsks: Arbitrary.array(Law.token, { maxLength: 4 }),
  },
  ({ token, asker, at, result, olderAsks }) =>
    Effect.gen(function* () {
      const mark = `private-${token}`;
      const fields = { asker, ask: token.slice(0, 32), at: new Date(at).toISOString() };
      const newer = new Date(at + 1).toISOString();
      const wanted = { repository: REPO, actions: ["read"] };
      const variable = { ...fields, repository: REPO, name: "CI_CONFIG" };
      const decided = {
        ...fields,
        at: newer,
        _tag: "Decided",
        for: { subject: `asker:${asker}`, permission: "read", object: `repository:${REPO}` },
        result: "refused",
      };
      const allowed = { ...decided, at: fields.at, result: "allowed" };
      const granted = {
        ...fields,
        _tag: "Granted",
        for: wanted,
        given: {
          repository: REPO,
          account: { id: 1, name: asker },
          gives: ["read"],
          actions: ["read"],
          expires: newer,
        },
      };
      const failed = {
        ...fields,
        _tag: "GrantFailed",
        for: wanted,
        why: { reason: "host_refused", refused: "denied" },
      };
      const comment = {
        ...fields,
        _tag: "CommentWritten",
        for: { repository: REPO, number: 1 },
        result: { _tag: "Posted", link: `https://github.com/${REPO}/issues/1#issuecomment-1` },
      };
      const failedComment = {
        ...comment,
        for: { repository: REPO, number: 2 },
        result: { _tag: "Failed", why: { reason: "host_unavailable" } },
      };
      const started = { ...variable, _tag: "VariableWriteStarted", old: { _tag: "Missing" }, next: Law.sha256(mark) };
      const finished = { ...variable, _tag: "VariableWriteFinished", result };
      const resolved = {
        ...variable,
        _tag: "VariableWriteResolved",
        blocked: token.slice(32),
        observed: { _tag: "Present", hash: Law.sha256(mark) },
      };
      const older = olderAsks.map((id) => ({ ...decided, ask: id.slice(0, 32), at: new Date(at - 1).toISOString() }));
      const entries = [
        entry(1, 1, SHARED_STREAM, decided._tag, { ...decided, token: mark }, mark),
        entry(2, 2, SHARED_STREAM, granted._tag, { ...granted, given: { ...granted.given, secret: mark } }, mark),
        entry(3, 1, VARIABLE_STREAM, started._tag, started, mark),
        entry(4, 3, SHARED_STREAM, failed._tag, failed, mark),
        entry(5, 2, VARIABLE_STREAM, finished._tag, finished, mark),
        entry(6, 3, VARIABLE_STREAM, resolved._tag, resolved, mark),
        entry(7, 4, SHARED_STREAM, comment._tag, comment, mark),
        entry(8, 5, SHARED_STREAM, failedComment._tag, failedComment, mark),
        entry(9, 6, SHARED_STREAM, allowed._tag, allowed, mark),
        entry(10, 1, OTHER_STREAM, decided._tag, { ...decided, asker: "unrelated" }, mark),
        ...older.map((record, index) => entry(index + 11, index + 7, SHARED_STREAM, record._tag, record, mark)),
      ];
      const test = world({ [BOARD_BINDING]: Law.sha256(token) }, entries);
      const run = yield* World.send(test.inputs, { path: "/records", method: "GET", authorization: bearer(token) });
      expect(run.status).toBe(200);
      expect(JSON.parse(run.body)).toEqual({
        records: [
          decided,
          allowed,
          failedComment,
          comment,
          resolved,
          finished,
          failed,
          started,
          granted,
          ...older.toReversed(),
        ],
      });
      expect(test.read.toSorted()).toEqual(
        [
          [SHARED_STREAM, 0],
          [VARIABLE_STREAM, 0],
        ].toSorted(),
      );
      expect([test.listed, run.appends, run.seen]).toEqual([[], 0, []]);
      expect(World.leaks(run, [mark])).toEqual([]);
    }),
  runs,
);

const validEntries = (token: string, mark: string) => {
  const fields = { asker: "audit", ask: token.slice(0, 32), at: "2026-11-30T00:00:00.000Z" };
  return [
    entry(
      1,
      1,
      SHARED_STREAM,
      "Decided",
      {
        ...fields,
        _tag: "Decided",
        for: { subject: "asker:audit", permission: "read", object: `repository:${REPO}` },
        result: "refused",
      },
      mark,
    ),
    entry(
      2,
      1,
      VARIABLE_STREAM,
      "VariableWriteFinished",
      {
        ...fields,
        _tag: "VariableWriteFinished",
        repository: REPO,
        name: "CI_CONFIG",
        result: "written",
      },
      mark,
    ),
  ];
};

it.effect.prop(
  "B5: a failed ledger read returns a generic response without exposing the cause",
  {
    token: Law.token,
    failedStream: Law.pick([SHARED_STREAM, VARIABLE_STREAM]),
    failBeforeEntry: Law.pick([true, false]),
  },
  ({ token, failedStream, failBeforeEntry }) =>
    Effect.gen(function* () {
      const mark = `private-${token}`;
      const test = world({ [BOARD_BINDING]: Law.sha256(token) }, validEntries(token, mark));
      const failure = Stream.fail(new Unreachable({ cause: Redacted.make(mark) }));
      const run = yield* World.send(
        {
          ...test.inputs,
          mapLedger: (inner) =>
            Effect.map(test.inputs.mapLedger(inner), (ledger) => ({
              ...ledger,
              read: (stream, after) => {
                const rows = ledger.read(stream, after);
                if (stream !== failedStream) return rows;
                return failBeforeEntry ? failure : Stream.concat(rows, failure);
              },
            })),
        },
        { path: "/records", method: "GET", authorization: bearer(token) },
      );
      expect([run.status, run.body]).toEqual([503, ""]);
      expect(Object.fromEntries(run.headers)["cache-control"]).toBe("no-store");
      expect(World.leaks(run, [mark])).toEqual([]);
    }),
  runs,
);

it.effect.prop(
  "B5: invalid record bodies fail the whole read without returning data from either stream",
  {
    token: Law.token,
    stream: Law.pick([SHARED_STREAM, VARIABLE_STREAM]),
    invalid: Law.pick(["wrong-tag", "missing-required-field", "wrong-type"]),
  },
  ({ token, stream, invalid }) =>
    Effect.gen(function* () {
      const mark = `private-${token}`;
      const decided = {
        _tag: "Decided",
        asker: "audit",
        ask: token.slice(0, 32),
        at: "2026-11-30T00:00:00.000Z",
        for: { subject: "asker:audit", permission: "read", object: `repository:${REPO}` },
        result: "refused",
      };
      const bad =
        invalid === "wrong-tag"
          ? { _tag: "Unknown", mark }
          : invalid === "missing-required-field"
            ? { _tag: "Decided", mark }
            : { ...decided, result: 0, mark };
      const test = world({ [BOARD_BINDING]: Law.sha256(token) }, [
        ...validEntries(token, mark),
        entry(3, 1, stream, "Decided", bad, mark),
      ]);
      const run = yield* World.send(test.inputs, { path: "/records", method: "GET", authorization: bearer(token) });
      expect([run.status, run.body]).toEqual([503, ""]);
      expect(Object.fromEntries(run.headers)["cache-control"]).toBe("no-store");
      expect(World.leaks(run, [mark])).toEqual([]);
    }),
  runs,
);
