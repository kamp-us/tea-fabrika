// What the listener's laws share: the generators the plan names ((s) subjects, (i) intervals, (a) answers), times as `Utc`, and
// recording ports, which note every timer, read and event `step` asks for and hand out refs of their own.
import { Process } from "@kalfa/program";
import { Arbitrary, DateTime, Duration, Effect, Schema } from "effect";

import type { Event, Limits, Ports, ReadId, Subject, WatchRequest } from "./listener.fab.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 3827;

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

/** The point `millis` after the epoch. */
export const at = (millis: number): DateTime.Utc => DateTime.makeUnsafe(millis);

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;

// ---- (s) subjects

/** The listener's own repository, and one it does not watch: both pass the schema. */
export const REPO = "kamp-us/tea-fabrika";
export const OTHER = "kamp-us/elsewhere";

/** A subject of each of the three kinds, in the given repository. */
export const subjectIn = (repository: string): Arbitrary.Arbitrary<Subject> =>
  Arbitrary.all({
    kind: pick(["changeRequest", "reviews", "checks"] as const),
    number: between(1, 9),
    commit: pick(["a1", "b2", "c3"]),
  }).pipe(
    Arbitrary.map(({ kind, number, commit }): Subject =>
      kind === "checks" ? { _tag: kind, repository, commit } : { _tag: kind, repository, number },
    ),
  );

// ---- (i) intervals

/** The listener's limits: the minimum and the catch-up rhythm in whole seconds, the minimum at most the catch-up. */
export const limits: Arbitrary.Arbitrary<Limits> = Arbitrary.all({
  minimum: between(1, 120),
  more: between(0, 600),
}).pipe(
  Arbitrary.map(({ minimum, more }) => ({
    repo: REPO,
    minimum: Duration.seconds(minimum),
    catchUp: Duration.seconds(minimum + more),
  })),
);

/** An interval class a watch may ask, against the listener's limits. */
export const Interval = ["absent", "below", "equal", "above", "beyondCatchUp"] as const;
export type Interval = (typeof Interval)[number];

/** The interval of a class: one millisecond below the minimum is the closest a refusal gets to the line. */
export const everyOf = (interval: Interval, { minimum, catchUp }: Limits, extra: number) => {
  const least = Duration.toMillis(minimum);
  switch (interval) {
    case "absent":
      return undefined;
    case "below":
      return Duration.millis(Math.max(0, least - 1 - (extra % least)));
    case "equal":
      return minimum;
    case "above":
      return Duration.millis(least + 1 + extra);
    case "beyondCatchUp":
      return Duration.millis(Duration.toMillis(catchUp) + 1 + extra);
  }
};

/** An interval a watch may ask: none, whole milliseconds, or a fraction of a millisecond, which is saved as nanoseconds. */
export const everies: Arbitrary.Arbitrary<Duration.Duration | undefined> = Arbitrary.all({
  kind: pick(["absent", "millis", "nanos"] as const),
  millis: between(120_000, 600_000),
  part: between(1, 999_999),
}).pipe(
  Arbitrary.map(({ kind, millis, part }) =>
    kind === "absent"
      ? undefined
      : kind === "millis"
        ? Duration.millis(millis)
        : Duration.nanos(BigInt(millis) * 1_000_000n + BigInt(part)),
  ),
);

/** A watch request, with `every` only when one is asked. */
export const requestOf = (subject: Subject, every?: Duration.Duration): WatchRequest =>
  every === undefined ? { subject } : { subject, every };

// ---- (a) answers

/** The same JSON value with every object's keys in reverse order: a fresh equal value whose text differs. */
export const reordered = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(reordered);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .toReversed()
        .map(([key, one]) => [key, reordered(one)]),
    );
  return value;
};

/** A JSON value with keys in a fixed order, so two equal values print alike. */
export const canonical = (value: Schema.Json): string =>
  JSON.stringify(value, (_key, one: unknown) =>
    one !== null && typeof one === "object" && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

/** A drawn answer: any JSON, or an object of a few keys, so reordering it changes its text. */
export const answers: Arbitrary.Arbitrary<Schema.Json> = Arbitrary.all({
  any: Arbitrary.schema(Schema.Json),
  a: between(0, 3),
  b: Arbitrary.schema(Schema.String),
  object: Arbitrary.schema(Schema.Boolean),
}).pipe(Arbitrary.map(({ any, a, b, object }) => (object ? { a, b, list: [a, { b, a }] } : any)));

// ---- recording ports

type Ref = typeof Process.Ref.Type;

/** What the ports were asked, in order. */
export type Call =
  | { readonly _tag: "arm"; readonly at: number; readonly ref: Ref }
  | { readonly _tag: "disarm"; readonly ref: Ref }
  | { readonly _tag: "read"; readonly read: ReadId; readonly request: WatchRequest }
  | { readonly _tag: "emit"; readonly event: Event };

/** Ports that note each call and hand out refs `r1`, `r2`, ... */
export const recording = () => {
  const calls: Array<Call> = [];
  let next = 0;
  const ports: Ports<never> = {
    arm: (due) =>
      Effect.sync(() => {
        next += 1;
        const ref = Process.Ref.make(`r${next}`);
        calls.push({ _tag: "arm", at: DateTime.toEpochMillis(due), ref });
        return ref;
      }),
    disarm: (ref) =>
      Effect.sync(() => {
        calls.push({ _tag: "disarm", ref });
      }),
    read: (read, request) =>
      Effect.sync(() => {
        calls.push({ _tag: "read", read, request });
      }),
    emit: (event) =>
      Effect.sync(() => {
        calls.push({ _tag: "emit", event });
      }),
  };
  /** The calls since the last `take`, and forgets them. */
  const take = () => calls.splice(0);
  return { ports, calls, take };
};

/** The calls of one kind. */
export const only = <T extends Call["_tag"]>(calls: ReadonlyArray<Call>, tag: T) =>
  calls.filter((call): call is Extract<Call, { _tag: T }> => call._tag === tag);
