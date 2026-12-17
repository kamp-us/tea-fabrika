// P13 slice 1, fabrika/. Replies' database laws, a suite that the module owning a real SQLite driver
// runs (1805): `RepliesTest.suite(database)`. Each law walks the stored replies: every move is
// chosen from what the walk has stored so far, and every answer is compared with an independent
// record of the first reply under each registered name and letter.
import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { expectTypeOf } from "vitest";

import type { Sql } from "../Sql.ts";
import type * as Module from "./Replies.ts";
import { Replies } from "./Replies.ts";
import * as RepliesSql from "./RepliesSql.ts";

const SEED = 119120;

const RUNS = 100;

/** A real SQLite database: each run of the inner Effect is a new connection to the same file,
 *  closed with its scope. Each run of the outer Effect is a new, empty database. */
export type Database = Effect.Effect<Effect.Effect<Sql, never, Scope.Scope>, never, Scope.Scope>;

// R13: the service speaks runtime types, shared names and its own error, never a lower module's.
type Service = Module.Replies["Service"];

type Reply = Module.Reply;

expectTypeOf<Effect.Error<ReturnType<Service["reply"]>>>().toEqualTypeOf<Module.RepliesError>();

expectTypeOf<
  Effect.Error<ReturnType<Service["rememberReply"]>>
>().toEqualTypeOf<Module.RepliesError>();

expectTypeOf<Effect.Success<ReturnType<Service["reply"]>>>().toEqualTypeOf<Reply | null>();

expectTypeOf<Effect.Success<ReturnType<Service["rememberReply"]>>>().toEqualTypeOf<Reply>();

expectTypeOf<Module.RepliesError["reason"]>().toEqualTypeOf<"storage" | "bad_row">();

expectTypeOf<Reply["answer"]["_tag"]>().toEqualTypeOf<"refused">();

expectTypeOf<Effect.Services<ReturnType<Service["reply"]>>>().toEqualTypeOf<never>();

expectTypeOf<Effect.Services<ReturnType<Service["rememberReply"]>>>().toEqualTypeOf<never>();

/** The `i`th item, wrapping around; a walk only asks when the list is not empty. */
export const nth = <A>(items: ReadonlyArray<A>, i: number): A => {
  const item = items[i % items.length];

  if (item === undefined) {
    throw new Error("a walk chose from an empty list");
  }

  return item;
};

/** The answer the record expects, made by its own schema rather than the module's. */
const Refused = Schema.TaggedStruct("refused", {
  reason: Schema.String,
  now: Schema.optionalKey(Schema.Number),
  most: Schema.optionalKey(Schema.Number),
});

/** What a corrupt row holds instead: an accepted placing, or a refusal with a malformed reason. */
const Wrong = Schema.TaggedUnion({
  accepted: { rev: Schema.Int, pos: Schema.Int },
  refused: { reason: Schema.Struct({ text: Schema.String }) },
});

/** The three forms a leaked body takes in text: as it is, JSON-escaped and URL-encoded. */
const forms = (secret: string): ReadonlyArray<string> => [
  secret,
  Str.slice(1, -1)(JSON.stringify(secret)),
  encodeURIComponent(secret),
  Str.slice(0, 14)(secret),
];

/** Fails when any output holds any form of any secret, and names each output that does. It scans
 *  first and asserts once: one `expect` for each output and form took more than half of a walk
 *  that looks after every move. */
export const unleaked = (outputs: ReadonlyArray<string>, secrets: ReadonlyArray<string>) => {
  const leaks = Arr.flatMap(secrets, forms);
  const leaked = Arr.filter(outputs, (output) =>
    Arr.some(leaks, (form) => Str.includes(form)(output)),
  );
  // The outputs go in the message: a property law prints the message and not the diff.
  expect(leaked, `input text leaked: ${Arr.join(leaked, "\n")}`).toEqual([]);
};

/** Made-up input text with a quote, a space, a slash and a non-ASCII letter, so its three forms
 *  differ. Its core is upper case, which no other generated text here uses. */
export const sentinel = Arbitrary.array(
  Arbitrary.schema(Schema.Literals([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"])),
  {
    minLength: 10,
    maxLength: 10,
  },
).pipe(Arbitrary.map((core) => `BODY${Arr.join(core, "")} "x"/ü`));

/** Entropy a walk reads against its state. */
export const nat = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
);

/** Text of these characters, as long as asked. */
export const text = (chars: string, maxLength: number) =>
  Arbitrary.array(Arbitrary.schema(Schema.Literals([...chars])), { minLength: 1, maxLength }).pipe(
    Arbitrary.map((cs) => Arr.join(cs, "")),
  );

/** A tracer that keeps every span it makes. */
export const capture = () => {
  const spans: Array<Tracer.NativeSpan> = [];

  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);

      return span;
    },
  });

  // An ended NativeSpan takes no more attributes, events or end, so its text is made once. A walk
  // that looks after every move asks for every span again each time; remaking each one cost about
  // a tenth of queue S2's time.
  const ended = new WeakMap<Tracer.NativeSpan, string>();

  const write = (span: Tracer.NativeSpan) =>
    Arr.join(
      [
        span.name,
        JSON.stringify([...span.attributes], (_, value) =>
          Predicate.isBigInt(value) ? value.toString() : value,
        ),
        JSON.stringify(span.events, (_, value) =>
          Predicate.isBigInt(value) ? value.toString() : value,
        ),
        span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
          ? Cause.pretty(span.status.exit.cause)
          : "",
      ],
      "\n",
    );

  /** Each span as text: its name, tags, events and, once it ended, its exit. */
  const text = () =>
    Arr.map(spans, (span) => {
      const known = ended.get(span);

      if (known !== undefined) {
        return known;
      }

      const made = write(span);

      if (span.status._tag === "Ended") {
        ended.set(span, made);
      }

      return made;
    });

  return { tracer, text };
};

/** The writes a walk may fail on purpose, and the size a full disk reports. */
type Control = { failWrite: boolean; hits: number };

const WRITE = /^\s*(INSERT|UPDATE|REPLACE|DELETE)\b/i;

/** The connection with one armed fault: the next write throws, as a full or failing disk does. */
const faulty = (sql: Sql, control: Control): Sql => ({
  exec: (query, ...params) => {
    if (control.failWrite && WRITE.test(query)) {
      control.failWrite = false;
      control.hits++;
      throw new Error("disk I/O error");
    }

    return sql.exec(query, ...params);
  },
  transaction: (step) => sql.transaction(step),
  size: () => sql.size(),
});

/** Every table and row of the database, as text, for retained-row and body checks. */
const dump = (
  sql: Sql,
): ReadonlyArray<{ readonly table: string; readonly row: Record<string, unknown> }> =>
  Arr.flatMap(
    sql.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ),
    ({ name }) =>
      Arr.map(sql.exec(`SELECT * FROM "${String(name)}"`), (row) => ({ table: String(name), row })),
  );

const NAMES = ["notes:1", "notes:2", "counter:1"] as const;

const REASONS = ["changed_elsewhere", "too_long", "bad_msg"] as const;

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

const lower = text("abcdefghijklmnopqrstuvwxyz0123456789:_-", 12);

/** One move's entropy. Which move it is, and its parameters, are read against the walk's state. */
const char = Arbitrary.schema(Schema.Literals([...ALPHABET]));

const small = Arbitrary.schema(
  Schema.UndefinedOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
);

const Step = Arbitrary.all({
  pick: nat,
  kind: nat,
  id: lower,
  by: lower,
  for: lower,
  digest: lower,
  parent: Arbitrary.all([char, char]),
  reason: Arbitrary.schema(Schema.Literals(REASONS)),
  now: small,
  most: small,
  body: sentinel,
});

type Step = typeof Step extends Arbitrary.Arbitrary<infer A> ? A : never;

const Walk = Arbitrary.array(Step, { minLength: 4, maxLength: 30 });

type Move = "fresh" | "repeat" | "read" | "reopen" | "fault" | "full" | "corrupt" | "accepted";

/** The corruptions of R5: broken JSON, a missing required field, a key that disagrees with its
 *  row, a field of the wrong type holding input text. R6's are an answer of the wrong case and a
 *  malformed refusal. */
const CORRUPT = ["json", "missing", "key", "typed"] as const;

const ANSWER = ["accepted", "malformed"] as const;

const key = (name: string, id: string) => JSON.stringify([name, id]);

/** A stored cell read as a JSON object, or undefined when it is not one. */
export const parsed = (cell: string): Record<string, unknown> | undefined => {
  // SAFETY: JSON.parse answers any JSON value, and unknown says only that.
  const value = Result.try(() => JSON.parse(cell) as unknown);

  // SAFETY: the cast runs only after Predicate.isObject checked that the value is an object.
  return Result.isSuccess(value) && Predicate.isObject(value.success)
    ? (value.success as Record<string, unknown>)
    : undefined;
};

type Proposed = Reply & { readonly body: string };

/** A reply the walk has not stored, with an input body the store must not keep. */
const propose = (n: number, step: Step, name: string, id: string): Proposed => ({
  name,
  id,
  // SAFETY: a reply's parent is an input id: `input_`, then 26 characters, as this one is built.
  parent: `input_0000000000e0080000000000${step.parent[0]}${step.parent[1]}` as Reply["parent"],
  by: `SHA256:${step.by}`,
  for: step.for,
  digest: `${step.digest}-${n}`,
  answer: Refused.make({
    reason: step.reason,
    ...(step.now === undefined ? {} : { now: step.now }),
    ...(step.most === undefined ? {} : { most: step.most }),
  }),
  body: step.body,
});

/** The stored reply as the record expects it back: the body dropped. */
const plain = ({ body: _body, ...reply }: Proposed): Reply => reply;

/** Asserts the Effect failed in the error channel with this reason, and returns the error. */
const refusedWith = Effect.fnUntraced(function* <A>(
  effect: Effect.Effect<A, Module.RepliesError>,
  reason: Module.RepliesError["reason"],
) {
  const exit = yield* Effect.exit(effect);
  expect(
    Exit.isFailure(exit),
    `expected a ${reason} failure, got ${Formatter.formatJson(exit)}`,
  ).toBe(true);

  if (Exit.isSuccess(exit)) {
    return null;
  }

  // A throw or defect is not a typed failure: the plant of R5.
  expect(Cause.hasFails(exit.cause), Cause.pretty(exit.cause)).toBe(true);
  // SAFETY: the expect above failed the law unless the cause holds a typed failure, and refusedWith takes an Effect whose only typed failure is RepliesError.
  const error = Cause.squash(exit.cause) as Module.RepliesError;
  expect(error._tag).toBe("RepliesError");
  expect(error.reason).toBe(reason);

  return error;
});

const walk = (
  database: Database,
  enabled: ReadonlyArray<Move>,
  steps: ReadonlyArray<Step>,
  spans: ReturnType<typeof capture>,
) =>
  Effect.gen(function* () {
    const open = yield* database;
    const control: Control = { failWrite: false, hits: 0 };
    /** The independent record: the first reply stored under each key, and the rows made corrupt. */
    const first = new Map<string, Reply>();
    const corrupt = new Map<string, string>();
    const secrets: Array<string> = [];
    const errors: Array<string> = [];
    let scope = yield* Scope.make();
    let raw = yield* open.pipe(Scope.provide(scope));

    const connect = Effect.fnUntraced(function* (capacity: number) {
      const context = yield* Layer.build(RepliesSql.layer(faulty(raw, control), { capacity })).pipe(
        Scope.provide(scope),
      );

      return Context.get(context, Replies);
    });

    let service = yield* connect(1024 ** 3);
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));

    const reopen = Effect.fnUntraced(function* () {
      yield* Scope.close(scope, Exit.void);
      scope = yield* Scope.make();
      raw = yield* open.pipe(Scope.provide(scope));
      service = yield* connect(1024 ** 3);
    });

    const unseen = (step: Step, n: number): { name: string; id: string } => {
      // Half the time, a letter already stored under another registered name.
      const known = Arr.filter(
        [...first.values()],
        (r) => !first.has(key(nth(NAMES, step.kind), r.id)),
      );
      const reuse = step.kind % 2 === 0 ? known[step.pick % Math.max(known.length, 1)] : undefined;
      const name = nth(NAMES, step.kind);

      return { name, id: reuse?.id ?? `${step.id}-${n}` };
    };

    const note = (error: unknown) => {
      errors.push(String(error), JSON.stringify(error), Cause.pretty(Cause.fail(error)));
    };

    for (const [n, step] of steps.entries()) {
      const good = Arr.filter([...first.entries()], ([k]) => !corrupt.has(k));

      const moves = Arr.filter(enabled, (move) =>
        move === "repeat" || move === "read" || move === "corrupt" || move === "accepted"
          ? good.length > 0
          : true,
      );

      const move = nth(moves, step.pick);
      const chosen = good[step.kind % Math.max(good.length, 1)];

      if (move === "fresh") {
        const { name, id } = unseen(step, n);
        const proposed = propose(n, step, name, id);
        secrets.push(proposed.body);
        expect(yield* service.reply(name, id), "an unstored key reads as absent").toBeNull();
        expect(yield* service.rememberReply(proposed)).toEqual(plain(proposed));
        first.set(key(name, id), plain(proposed));
      } else if (move === "repeat" && chosen !== undefined) {
        // Same key, another answer or binding: the first stored row wins (R1).
        const [, stored] = chosen;
        const proposed = propose(n, step, stored.name, stored.id);
        secrets.push(proposed.body);
        expect(yield* service.rememberReply(proposed)).toEqual(stored);
      } else if (move === "read" && chosen !== undefined) {
        const [, stored] = chosen;
        expect(yield* service.reply(stored.name, stored.id)).toEqual(stored);
        // The same letter under a registered name that holds no reply for it.
        const other = Option.getOrUndefined(
          Arr.findFirst(NAMES, (name) => !first.has(key(name, stored.id))),
        );

        if (other !== undefined) {
          expect(yield* service.reply(other, stored.id)).toBeNull();
        }
      } else if (move === "reopen") {
        yield* reopen();
      } else if (move === "fault" || move === "full") {
        // A write that cannot commit fails, keeps nothing, and leaves every earlier reply.
        const { name, id } = unseen(step, n);
        const proposed = propose(n, step, name, id);
        secrets.push(proposed.body);
        const before = dump(raw);

        if (move === "fault") {
          control.failWrite = true;
        } else {
          service = yield* connect(raw.size());
        }

        const error = yield* refusedWith(service.rememberReply(proposed), "storage");
        note(error);
        control.failWrite = false;
        service = yield* connect(1024 ** 3);
        expect(dump(raw), "a failed write keeps nothing").toEqual(before);
        expect(yield* service.reply(name, id), "a failed write is not a stored reply").toBeNull();
      } else if ((move === "corrupt" || move === "accepted") && chosen !== undefined) {
        const [k, stored] = chosen;

        const located = Arr.flatMap(dump(raw), ({ table, row }) =>
          Arr.flatMap(Rec.toEntries(row), ([column, value]) => {
            if (!Predicate.isString(value) || parsed(value)?.["digest"] !== stored.digest) {
              return [];
            }

            return [{ table, column, value }];
          }),
        );

        expect(located, "one stored JSON value holds the reply").toHaveLength(1);
        // SAFETY: the expect above failed the law unless exactly one location was found.
        const [{ table, column, value }] = located as [
          { table: string; column: string; value: string },
        ];

        const json = yield* Schema.decodeUnknownEffect(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
        )(value);

        const secret = step.body;
        secrets.push(secret);
        const kind = move === "corrupt" ? nth(CORRUPT, step.kind) : nth(ANSWER, step.kind);
        const fields = ["parent", "by", "for", "digest", "answer"] as const;

        const damaged = Match.value(kind).pipe(
          Match.when("json", () => `${Str.slice(0, -1)(value)}${secret}`),
          Match.when("missing", () =>
            Formatter.formatJson(
              Rec.fromEntries(
                Arr.filter(Rec.toEntries(json), ([f]) => f !== fields[n % fields.length]),
              ),
            ),
          ),
          Match.when("key", () =>
            Formatter.formatJson({
              ...json,
              ...(n % 2 === 0 ? { id: `${stored.id}-other` } : { name: "other:1" }),
            }),
          ),
          Match.when("typed", () => Formatter.formatJson({ ...json, by: { text: secret } })),
          Match.when("accepted", () =>
            Formatter.formatJson({
              ...json,
              answer: Wrong.cases.accepted.make({ rev: n + 1, pos: n + 1 }),
            }),
          ),
          Match.orElse(() =>
            Formatter.formatJson({
              ...json,
              answer: Wrong.cases.refused.make({ reason: { text: secret } }),
            }),
          ),
        );

        raw.exec(`UPDATE "${table}" SET "${column}"=? WHERE "${column}"=?`, damaged, value);
        corrupt.set(k, damaged);
      }

      // After every move: each corrupt row fails visibly, under read and write, and stays stored.
      for (const [k, damaged] of corrupt) {
        const stored = first.get(k);

        if (stored === undefined) {
          continue;
        }

        note(yield* refusedWith(service.reply(stored.name, stored.id), "bad_row"));
        note(yield* refusedWith(service.rememberReply(stored), "bad_row"));
        const cells = Arr.flatMap(dump(raw), ({ row }) => Rec.values(row));
        expect(cells, "a corrupt row is retained as it was").toContain(damaged);
      }

      // After every move: no stored row, printed error or span holds a body (R11).
      const damaged = new Set(corrupt.values());

      const cells = Arr.filter(
        Arr.flatMap(dump(raw), ({ row }) => Rec.values(row)),
        (cell): cell is string => Predicate.isString(cell) && !damaged.has(cell),
      );

      unleaked([...cells, ...errors, ...spans.text()], secrets);
    }

    // The record and the store agree at the end, after one more reopen.
    yield* reopen();

    for (const [k, stored] of first) {
      if (!corrupt.has(k)) {
        expect(yield* service.reply(stored.name, stored.id)).toEqual(stored);
      }
    }
  }).pipe(Effect.withTracer(spans.tracer));

/** One law: a property over generated walks with these moves, each walk in its own scope. */
const law = (name: string, database: Database, enabled: ReadonlyArray<Move>) =>
  it.live.prop(
    name,
    [Walk],
    ([steps]) => Effect.scoped(walk(database, enabled, steps, capture())),
    {
      timeout: 120_000,
      arbitrary: { seed: SEED, runs: RUNS },
    },
  );

export const suite = (database: Database) =>
  describe("P13 Replies", () => {
    law(
      "R1: the first reply wins under each registered name and letter, and names stay separate",
      database,
      ["fresh", "repeat", "read"],
    );
    law("R2: replies survive every reopen", database, ["fresh", "repeat", "read", "reopen"]);
    law(
      "R4: a write that cannot commit fails, keeps nothing and keeps every earlier reply",
      database,
      ["fresh", "read", "fault", "full", "reopen"],
    );
    law("R5: corrupt stored JSON and fields fail visibly as bad_row and remain stored", database, [
      "fresh",
      "read",
      "corrupt",
      "reopen",
    ]);
    law("R6: a stored accepted or malformed answer is never a terminal reply", database, [
      "fresh",
      "read",
      "accepted",
      "reopen",
    ]);
    law("R11 [secrets]: reply rows, errors and spans hold no input body", database, [
      "fresh",
      "repeat",
      "fault",
      "full",
      "corrupt",
      "accepted",
      "reopen",
    ]);
  });
