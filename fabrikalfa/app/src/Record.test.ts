// The law of fabrikalfa's records: every kind goes onto the ledger and comes back the same, and none can hold a secret's field.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { AccessGrant, ChangeRequest, Errors, RepositoryPath } from "@kalfa/codehost";
import { child, EntryId, EntryName, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Predicate, Schema, Stream } from "effect";

import * as Law from "./laws.test-support.ts";
import {
  ChangeRequestCloseAttempt,
  AskId,
  ChangeRequestOpenAttempt,
  Granted,
  keep,
  GrantRecord,
  RecordJson,
  STREAM,
  type VariableWriteFinished,
  type VariableWriteStarted,
} from "./Record.ts";

/** The names no record's encoding may hold, at any depth. */
const SECRET_KEYS = ["secret", "token", "key", "jwt"];

/** Every key of a JSON value, at every depth. */
const keysOf = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value)
    ? value.flatMap(keysOf)
    : Predicate.isObject(value)
      ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)])
      : [];

const decode = Schema.decodeUnknownSync(RecordJson);

/** A record as the ledger's body holds it. */
const encodeRecord = Schema.encodeSync(RecordJson);

/** Actions as an ask and a grant keep them, from codehost's own Schema: one or more, each once, in order. */
const actions = Arbitrary.schema(AccessGrant.Actions);

/** The fields every record has, and what a grant was asked for. */
const common = Arbitrary.all({
  asker: Law.askerName,
  ask: Arbitrary.array(Law.pick([..."0123456789abcdef"]), { minLength: 32, maxLength: 32 }).pipe(
    Arbitrary.map((digits) => digits.join("")),
  ),
  at: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4_102_444_800_000 })),
  ),
  repository: Arbitrary.schema(RepositoryPath.RepositoryPath),
  asked: actions,
  given: actions,
  account: Arbitrary.all({
    id: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1e9 }))),
    name: Law.askerName,
  }),
  // (f) the host's own number of the repository, as a fresh grant keeps it.
  repositoryId: Arbitrary.schema(AccessGrant.RepositoryId),
  // Every reason a GrantFailed may give, a host refusal once for each of codehost's own reasons.
  why: Law.pick([
    ...[
      "repositories",
      "narrower",
      "wider",
      "expired",
      "host_unavailable",
      "host_unreadable",
      "key_missing",
      "login",
    ].map((reason) => ({ reason })),
    ...Errors.HostRefused.fields.reason.literals.map((refused) => ({
      reason: "host_refused",
      refused,
    })),
  ]),
  result: Law.pick(["allowed", "refused"] as const),
  subject: Law.askerName,
});

/** One of each kind of record, built from one draw in its JSON form and decoded by the records' own codec: every run reaches every kind. */
const kinds = common.pipe(
  Arbitrary.map((drawn): ReadonlyArray<GrantRecord> => {
    const fields = { asker: drawn.asker, ask: drawn.ask, at: new Date(drawn.at).toISOString() };
    const wanted = { repository: drawn.repository, actions: drawn.asked };

    return [
      {
        _tag: "Decided",
        ...fields,
        for: {
          subject: `asker:${drawn.subject}`,
          permission: drawn.asked[0],
          object: `repository:${drawn.repository}`,
        },
        result: drawn.result,
      },
      {
        _tag: "Granted",
        ...fields,
        for: wanted,
        given: {
          account: drawn.account,
          repository: drawn.repository,
          gives: drawn.given,
          actions: drawn.given,
          expires: fields.at,
        },
      },
      { _tag: "GrantFailed", ...fields, for: wanted, why: drawn.why },
    ]
      .map((encoded) => Schema.decodeUnknownSync(Schema.toCodecJson(GrantRecord))(encoded))
      .flatMap((record): ReadonlyArray<GrantRecord> =>
        record._tag === "Granted"
          ? [
              record,
              // (f) a Granted as the route keeps it: its given the Fresh of a grant the core just made, under an ask of its own.
              new Granted({
                asker: record.asker,
                ask: Schema.decodeSync(AskId)(
                  `${record.ask.slice(1)}${record.ask.startsWith("f") ? "e" : "f"}`,
                ),
                at: record.at,
                for: record.for,
                given: new AccessGrant.Fresh({ ...record.given, repositoryId: drawn.repositoryId }),
              }),
            ]
          : [record],
      );
  }),
);

// Plant: add the AccessGrant whole to `Granted` (its `secret` is a key); switch `Granted.given` to `AccessGrant.Fresh` ((o) cannot decode);
// write a Fresh given with no id ((f) reads back with none).
it.effect.prop(
  "R1: every record kind is kept as a ledger entry and read back equal by its encoded body, a Granted whose given is a fresh grant's (f) and one whose body has no repository id (o) too, and no record's encoding has a key named secret, token, key or jwt at any depth",
  {
    records: Arbitrary.array(kinds, { minLength: 1, maxLength: 3 }).pipe(
      Arbitrary.map((each) => each.flat()),
    ),
  },
  ({ records }) =>
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;

      for (const [n, record] of records.entries()) {
        // Each its own decision number, so records of one ask never share an id.
        yield* keep(record, n + 1).pipe(Effect.orDie);
      }

      const entries = yield* Stream.runCollect(ledger.read(STREAM, Revision.make(0))).pipe(
        Effect.orDie,
      );
      const distinct = records.filter(
        (record, at) =>
          record._tag === "Decided" ||
          records.findIndex((other) => other._tag === record._tag && other.ask === record.ask) ===
            at,
      );

      expect(new Set(records.map((record) => record._tag))).toEqual(
        new Set(["Decided", "Granted", "GrantFailed"]),
      );
      expect(entries.map((entry) => entry.type)).toEqual(distinct.map((record) => record._tag));
      expect(entries.map((entry) => encodeRecord(decode(entry.body)))).toEqual(
        distinct.map((record) => encodeRecord(record)),
      );
      expect(
        new Set(
          entries
            .filter((entry) => entry.type === "Granted")
            .map(
              (entry) =>
                Predicate.hasProperty(entry.body, "given") &&
                Predicate.hasProperty(entry.body.given, "repositoryId"),
            ),
        ),
        "the ledger holds (o) a Granted with no repository id and (f) one with it",
      ).toEqual(new Set([false, true]));

      for (const entry of entries) {
        expect(keysOf(entry.body).filter((key) => SECRET_KEYS.includes(key.toLowerCase()))).toEqual(
          [],
        );
      }
    }).pipe(Effect.provide(MemoryLedger.layer())),
  { arbitrary: { runs: runsFor({ fast: 50, full: 300 }), seed: Law.SEED } },
);

const writeFailures = [
  { reason: "host_unavailable" },
  { reason: "write_may_have_applied" },
  ...Errors.HostRefused.fields.reason.literals.map((refused) => ({
    reason: "host_refused",
    refused,
  })),
];

it.effect.prop(
  "P3: change request records round trip on the shared stream under separate ask children",
  {
    drawn: common,
    number: Arbitrary.schema(ChangeRequest.ChangeNumber),
    branch: Law.askerName,
    openWhy: Law.pick([
      ...writeFailures,
      { reason: "host_unreadable" },
      { reason: "too_many" },
      { reason: "no_such_branch" },
    ]),
    closeWhy: Law.pick([
      ...writeFailures,
      { reason: "no_such_change_request" },
      { reason: "change_request_ended" },
    ]),
  },
  ({ drawn, number, branch, openWhy, closeWhy }) =>
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;
      const encode = Schema.encodeSync(RecordJson);
      const at = new Date(drawn.at).toISOString();
      const on = { repository: drawn.repository, number };
      const branches = {
        repository: drawn.repository,
        source: `work/${branch}`,
        target: `Main-${branch}`,
      };
      const fields = { asker: drawn.asker, ask: `0${drawn.ask.slice(1)}`, at };
      const next = { ...fields, ask: `1${drawn.ask.slice(1)}` };
      const fixtures = [
        {
          name: "change-request-open-attempt",
          body: {
            _tag: "ChangeRequestOpenAttempt",
            ...fields,
            for: branches,
            result: { _tag: "FoundOrOpened", id: on, state: "Draft" },
          },
        },
        {
          name: "change-request-close-attempt",
          body: {
            _tag: "ChangeRequestCloseAttempt",
            ...fields,
            for: on,
            result: { _tag: "Closed" },
          },
        },
        {
          name: "change-request-open-attempt",
          body: {
            _tag: "ChangeRequestOpenAttempt",
            ...next,
            for: branches,
            result: { _tag: "FoundOrOpened", id: on, state: "Open" },
          },
        },
        {
          name: "change-request-close-attempt",
          body: {
            _tag: "ChangeRequestCloseAttempt",
            ...next,
            for: on,
            result: { _tag: "Failed", why: closeWhy },
          },
        },
        {
          name: "change-request-open-attempt",
          body: {
            _tag: "ChangeRequestOpenAttempt",
            ...next,
            ask: `2${drawn.ask.slice(1)}`,
            for: branches,
            result: { _tag: "Failed", why: openWhy },
          },
        },
        {
          name: "comment-written",
          body: {
            _tag: "CommentWritten",
            ...fields,
            for: on,
            result: { _tag: "Posted", link: `https://example.invalid/issue/${number}` },
          },
        },
      ];
      for (const { body } of fixtures) {
        const record = decode(body);
        if (
          record._tag === "VariableWriteStarted" ||
          record._tag === "VariableWriteFinished" ||
          record._tag === "VariableWriteResolved"
        ) {
          return yield* Effect.die("expected a shared record, not a variable record");
        }
        yield* keep(record, 0).pipe(Effect.orDie);
      }
      const entries = yield* Stream.runCollect(ledger.read(STREAM, Revision.make(0))).pipe(
        Effect.orDie,
      );
      expect(entries.map((entry) => [entry.id, entry.type, entry.body])).toEqual(
        fixtures.map(({ name, body }) => [
          child(EntryName.make(name), EntryId.make(body.ask)),
          body._tag,
          body,
        ]),
      );
      const reread = entries.map((entry) => decode(entry.body));
      expect(reread.map((record) => encode(record))).toEqual(fixtures.map(({ body }) => body));
      expect(reread[0]).toBeInstanceOf(ChangeRequestOpenAttempt);
      expect(reread[1]).toBeInstanceOf(ChangeRequestCloseAttempt);
    }).pipe(Effect.provide(MemoryLedger.layer())),
  { arbitrary: { runs: runsFor({ fast: 30, full: 150 }), seed: Law.SEED } },
);

it("V4 type: variable write records keep no raw value", () => {
  expectTypeOf<
    Extract<"value" | "token" | "secret", keyof VariableWriteStarted | keyof VariableWriteFinished>
  >().toEqualTypeOf<never>();
  expectTypeOf<VariableWriteStarted["next"]>().toExtend<string>();
  expectTypeOf<VariableWriteStarted["next"]>().not.toEqualTypeOf<string>();
});
