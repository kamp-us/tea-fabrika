// The law of fabrikalfa's records: every kind goes onto the ledger and comes back the same, and none can hold a secret's field.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { AccessGrant, Errors, RepositoryPath } from "@kalfa/codehost";
import { RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Predicate, Schema, Stream } from "effect";
import * as Law from "./laws.test-support.ts";
import {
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

/** Actions as an ask and a grant keep them, from codehost's own Schema: one or more, each once, in order. */
const actions = Arbitrary.schema(AccessGrant.Actions);

/** The fields every record has, and what a grant was asked for. */
const common = Arbitrary.all({
  asker: Law.askerName,
  ask: Arbitrary.array(Law.pick([..."0123456789abcdef"]), { minLength: 32, maxLength: 32 }).pipe(
    Arbitrary.map((digits) => digits.join("")),
  ),
  at: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4_102_444_800_000 }))),
  repository: Arbitrary.schema(RepositoryPath.RepositoryPath),
  asked: actions,
  given: actions,
  account: Arbitrary.all({
    id: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1e9 }))),
    name: Law.askerName,
  }),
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
    ...Errors.HostRefused.fields.reason.literals.map((refused) => ({ reason: "host_refused", refused })),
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
    ].map((encoded) => Schema.decodeUnknownSync(Schema.toCodecJson(GrantRecord))(encoded));
  }),
);

// Plant: add the AccessGrant whole to `Granted` (its `secret` is a key).
it.effect.prop(
  "R1: every record kind is kept as a ledger entry and read back equal, and no record's encoding has a key named secret, token, key or jwt at any depth",
  { records: Arbitrary.array(kinds, { minLength: 1, maxLength: 3 }).pipe(Arbitrary.map((each) => each.flat())) },
  ({ records }) =>
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;

      for (const [n, record] of records.entries()) {
        // Each its own decision number, so records of one ask never share an id.
        yield* keep(record, n + 1).pipe(Effect.orDie);
      }

      const entries = yield* Stream.runCollect(ledger.read(STREAM, Revision.make(0))).pipe(Effect.orDie);
      const distinct = records.filter(
        (record, at) =>
          record._tag === "Decided" ||
          records.findIndex((other) => other._tag === record._tag && other.ask === record.ask) === at,
      );

      expect(new Set(records.map((record) => record._tag))).toEqual(new Set(["Decided", "Granted", "GrantFailed"]));
      expect(entries.map((entry) => entry.type)).toEqual(distinct.map((record) => record._tag));
      expect(entries.map((entry) => decode(entry.body))).toEqual(distinct);

      for (const entry of entries) {
        expect(keysOf(entry.body).filter((key) => SECRET_KEYS.includes(key.toLowerCase()))).toEqual([]);
      }
    }).pipe(Effect.provide(MemoryLedger.layer())),
  { arbitrary: { runs: runsFor({ fast: 50, full: 300 }), seed: Law.SEED } },
);

it("V4 type: variable write records keep no raw value", () => {
  expectTypeOf<
    Extract<"value" | "token" | "secret", keyof VariableWriteStarted | keyof VariableWriteFinished>
  >().toEqualTypeOf<never>();
  expectTypeOf<VariableWriteStarted["next"]>().toExtend<string>();
  expectTypeOf<VariableWriteStarted["next"]>().not.toEqualTypeOf<string>();
});
