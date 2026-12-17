// T753, fabrika/. Shared start laws take their storage driver from the calling module (1805).
import { describe, expect, it } from "@effect/vitest";
import * as Snapshot from "@kalfa/config/Snapshot";
import { Origin } from "@kalfa/config/Sources";
import * as Arr from "effect/Array";
import type * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { property } from "../Testing.test-support.ts";
import * as Declarations from "./Declarations.ts";

export const options = { arbitrary: { seed: 119120, runs: 100 } };

/** What a start law may set: fast-check examples, and its case count when it is not the in-memory 100. */
interface LawOptions<A> {
  readonly examples?: Array<[A]>;
  /** A law over real IO passes `runsFor({ fast, full })` here, never a number (decision 0535). */
  readonly runs?: number;
}

// Stateful walks use fast-check because the plan requires fc.array move recipes.
export const law = <A>(
  name: string,
  arbitrary: fc.Arbitrary<A>,
  check: (value: A) => Effect.Effect<unknown, unknown, Scope.Scope | Digest.Digest>,
  { examples, runs = 100 }: LawOptions<A> = {},
) => {
  const parameters = { numRuns: runs, ...(examples === undefined ? {} : { examples }) };
  it.effect(name, () =>
    property(
      arbitrary,
      (value: A) => check(value).pipe(Effect.provide(Digest.layerWebCrypto)),
      parameters,
    ),
  );
};

export const recipe = fc.record({
  port: fc.integer({ min: 1, max: 65535 }),
  start: fc.uuid(),
  build: fc.uuid(),
  revision: fc.option(fc.uuid(), { nil: null }),
  origin: fc.constantFrom("default", "flag", "env", "file"),
});

export type Recipe = typeof recipe extends fc.Arbitrary<infer A> ? A : never;

export const originKinds = ["flag", "env", "file"] as const;

export interface OriginFault {
  readonly path: string;
  readonly origin: Origin;
}

// These strings fit Origin's wire schema but name no declared source, or reveal an absolute path.
export const originFault = (kind: (typeof originKinds)[number]): fc.Arbitrary<OriginFault> =>
  fc
    .tuple(
      fc.constantFrom(...Declarations.all.declarations.map((declaration) => declaration.path)),
      fc.uuid(),
      fc.nat(),
    )
    .map(([path, word, choice]) => ({
      path,
      origin: Match.value(kind).pipe(
        Match.when("flag", () => Origin.cases.flag.make({ name: `--undeclared.${word}` })),
        Match.when("env", () =>
          Origin.cases.env.make({ name: `FABRIKA_UNDECLARED_${Str.replaceAll("-", "_")(word)}` }),
        ),
        Match.orElse(() =>
          Origin.cases.file.make({
            file: Match.value(choice % 3).pipe(
              Match.when(0, () => `/${word}/fabrika.toml`),
              Match.when(1, () => `C:\\${word}\\fabrika.toml`),
              Match.orElse(() => `\\\\fixture\\${word}\\fabrika.toml`),
            ),
            line: 1 + (choice % 1000),
          }),
        ),
      ),
    }));

export const changeOrigin = (value: Input, fault: OriginFault): Input => ({
  ...value,
  settings: {
    ...value.settings,
    origins: { ...value.settings.origins, [fault.path]: fault.origin },
  },
});

export interface Input {
  readonly settings: Snapshot.Snapshot;
  readonly start: string;
  readonly build: string;
  readonly repo: { readonly revision: string } | null;
  readonly founding: {
    readonly person: string;
    readonly founder: string;
    readonly window: string | null;
  };
  readonly name: string;
  readonly origin?: {
    readonly by: string;
    readonly for: string;
    readonly sentAt: string;
    readonly seen: number;
    readonly parent: string | null;
    readonly traceId: string;
  };
  readonly limits?: { readonly recordBytes: number };
  readonly mail?: { readonly grants: Readonly<Record<string, ReadonlyArray<string>>> };
  readonly starts?: ReadonlyArray<{ readonly source: string; readonly to: string }>;
}

// T843's test policy: every start fixture names it, so no test start leans on the declared default.
export const rateLimit = { limit: 100_000, window: 60_000 };

/** Each declaration's default value, by its key, and the default origin, by its path. */
const defaults = {
  values: Rec.fromEntries(
    Rec.toEntries(Declarations.all.settings).map(([key, d]) => [key, d.default]),
  ) as Config.Success<typeof Declarations.all>,
  origins: Rec.fromEntries(
    Declarations.all.declarations.map((d) => [d.path, Origin.cases.default.make({})]),
  ),
};

/** Declared values a fixture sets in place of their defaults, by each setting's key. */
export type Values = Partial<Config.Success<typeof Declarations.all>>;

/** A flag origin for each value a fixture sets, so the snapshot never says a chosen value is a default. */
const chosen = (values: Values) =>
  Rec.fromEntries(
    Rec.keys<string, unknown>(values).map((key) => {
      const path = Declarations.all.settings[key as keyof Values].path;

      return [path, Origin.cases.flag.make({ name: `--${path}` })];
    }),
  );

export const input = Effect.fnUntraced(function* (
  r: Recipe,
  values: Values = {},
): Effect.fn.Return<Input, never, Digest.Digest> {
  const origin = Match.value(r.origin).pipe(
    Match.when("flag", () => Origin.cases.flag.make({ name: "--instance.port" })),
    Match.when("env", () => Origin.cases.env.make({ name: "FABRIKA_INSTANCE_PORT" })),
    Match.when("file", () => Origin.cases.file.make({ file: "~/.fabrika/fabrika.toml", line: 2 })),
    Match.orElse(() => Origin.cases.default.make({})),
  );

  const settings = yield* Snapshot.make(Declarations.all, {
    // Every declaration starts at its declared default, so a setting added to `all` (T1041's two
    // mail settings) needs no edit here; the fixture then names the values it chooses.
    values: {
      ...defaults.values,
      port: r.port,
      version: "0.0.0",
      gatewayLimit: rateLimit.limit,
      gatewayWindow: rateLimit.window,
      // P39 slice 3: no hands key is set, the person's default.
      handsTarget: null,
      ...values,
    },
    origins: {
      // Every declared setting this recipe does not name comes from its default.
      ...defaults.origins,
      "instance.port": origin,
      "gateway.limit": Origin.cases.flag.make({ name: "--gateway.limit" }),
      "gateway.window": Origin.cases.flag.make({ name: "--gateway.window" }),
      ...chosen(values),
    },
  });

  return {
    settings,
    start: r.start,
    build: r.build,
    repo: r.revision === null ? null : { revision: r.revision },
    founding: { person: "test-person", founder: "test-public-key", window: null },
    name: "settings-law",
  };
});

export interface Fixture {
  readonly port: number;
  readonly name: string;
  readonly person?: string;
  readonly founder?: string;
  readonly window?: string | null;
  readonly build?: string;
  readonly start?: string;
  readonly limits?: { readonly recordBytes: number };
  readonly mail?: { readonly grants: Readonly<Record<string, ReadonlyArray<string>>> };
  readonly starts?: ReadonlyArray<{ readonly source: string; readonly to: string }>;
  /** Declared values this start sets in place of their defaults, such as a law's tight quota. */
  readonly values?: Values;
}

// One start's input as the platform records it. Snapshot.make hashes the settings with Effect's
// Digest on WebCrypto, which Node, workerd and a browser all have, so no caller brings a hash.
export const fixture = Effect.fnUntraced(function* (config: Fixture) {
  const base = yield* input(
    {
      port: config.port,
      start: config.start ?? `${config.name}-fixture`,
      build: config.build ?? "fixture-build",
      revision: null,
      origin: "flag",
    },
    config.values,
  );

  return {
    ...base,
    name: config.name,
    founding: {
      person: config.person ?? "test-person",
      founder: config.founder ?? "test-public-key",
      window: config.window ?? null,
    },
    ...(config.limits === undefined ? {} : { limits: config.limits }),
    ...(config.mail === undefined ? {} : { mail: config.mail }),
    ...(config.starts === undefined ? {} : { starts: config.starts }),
  };
}, Effect.provide(Digest.layerWebCrypto));

export const corrupt = (value: Input, choice: number, secret = "invalid") => {
  const snapshot = value.settings;
  const { "instance.port": _port, ...withoutPort } = snapshot.values;
  const { "instance.port": _origin, ...withoutOrigin } = snapshot.origins;

  const variants = [
    { ...value, settings: undefined },
    { ...value, settings: { ...snapshot, values: withoutPort } },
    { ...value, settings: { ...snapshot, origins: withoutOrigin } },
    { ...value, settings: { ...snapshot, values: { ...snapshot.values, unexpected: secret } } },
    {
      ...value,
      settings: {
        ...snapshot,
        origins: { ...snapshot.origins, unexpected: Origin.cases.default.make({}) },
      },
    },
    {
      ...value,
      settings: { ...snapshot, values: { ...snapshot.values, "instance.port": secret } },
    },
    { ...value, settings: { ...snapshot, hash: `${snapshot.hash}0` } },
    {
      ...value,
      settings: {
        ...snapshot,
        values: {
          ...snapshot.values,
          "instance.port": value.settings.values["instance.port"] === 1 ? 2 : 1,
        },
      },
    },
    { ...value, port: 18800 },
    { ...value, secrets: { password: secret } },
  ];

  return variants[choice % variants.length];
};

export const sentinel = fc
  .tuple(fc.uuid(), fc.constantFrom('"', "+", "/", "&", " "))
  .map(([word, mark]) => `private-${word}${mark}end`);

export const exclude = (output: unknown, secret: string) => {
  const forms = [secret, Str.slice(1, -1)(JSON.stringify(secret)), encodeURIComponent(secret)];
  const seen = new WeakSet<object>();

  const visit = (value: unknown): void => {
    if (Predicate.isString(value)) {
      for (const form of forms) {
        // A walk visits every string of every output after each move. One assertion per string
        // took two thirds of an entry flow law's time, so only a string that holds the form
        // reaches the assertion, which then fails with its usual message.
        if (Str.includes(form)(value)) {
          expect(value).not.toContain(form);
        }
      }
    } else if (Predicate.isObjectOrArray(value) && !seen.has(value)) {
      seen.add(value);

      if (value instanceof ArrayBuffer) {
        visit(new TextDecoder().decode(value));
      }

      if (ArrayBuffer.isView(value)) {
        visit(
          new TextDecoder().decode(
            new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
          ),
        );
      }

      for (const [key, item] of Arr.isArray(value)
        ? Arr.map(value, (entry, at): [string, unknown] => [`${at}`, entry])
        : Rec.toEntries(value)) {
        visit(key);
        visit(item);
      }

      // Error messages and stacks are not enumerable, but a console can print them.
      if (value instanceof Error) {
        visit(value.message);
        visit(value.stack);
        visit(value.cause);
      }
    }
  };

  visit(output);
};

// The driver normalizes its checked receipt. No ledger or platform type enters settings.
export interface Saved {
  readonly start: string;
  readonly settings: Snapshot.Snapshot;
  readonly build: string;
  readonly repo: { readonly revision: string } | null;
  readonly entry: {
    readonly id: string;
    readonly stream: string;
    readonly rev: number;
    readonly pos: number;
    readonly arrivedAt: number;
    readonly by: string;
    readonly for: string;
    readonly sentAt: string;
    readonly seen: number;
    readonly parent: string | null;
    readonly traceId: string;
  };
}

export const receipt = (input: Input): Saved => ({
  start: input.start,
  settings: input.settings,
  build: input.build,
  repo: input.repo,
  entry: {
    id: input.start,
    stream: `settings/instance/${input.start}`,
    rev: 1,
    pos: 1,
    arrivedAt: 1794096000000,
    by: "fixture-writer",
    for: "test-person",
    sentAt: "2026-11-08T04:00:00.000Z",
    seen: 0,
    parent: null,
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  },
});

const Reply = Schema.TaggedStruct("ok", { value: Schema.Unknown });

export const reply = (input: Input) => Reply.make({ value: receipt(input) });

export interface Driver {
  readonly record: (input: Input) => Effect.Effect<Saved, unknown>;
  readonly read: (start: string) => Effect.Effect<Saved, unknown>;
  readonly entries: Effect.Effect<ReadonlyArray<Saved>, unknown>;
  readonly loseReply: (work: Effect.Effect<Saved, unknown>) => Effect.Effect<Saved, unknown>;
  readonly counts: () => {
    readonly reads: number;
    readonly appends: number;
    readonly consumers: number;
  };
}

/**
 * `runs` is the case count of the suite's walk law and `parts` how many laws it runs as, each with `runs` cases, which its caller sets
 * from `runsFor`: a walk of up to 50 moves is slow, so no one law holds all of its runs.
 */
export const suite = <E>(open: Effect.Effect<Driver, E, Scope.Scope>, runs = 100, parts = 1) =>
  describe("L5 L6 instance starts, fabrika/", () => {
    for (let part = 1; part <= parts; part++) {
      law(
        `reachable deployments and lost replies retain immutable starts and original metadata${parts > 1 ? `, part ${part} of ${parts}` : ""}`,
        fc.tuple(
          recipe,
          fc.record({
            by: fc.uuid(),
            for: fc.uuid(),
            sentAt: fc
              .integer({ min: 0, max: 2_000_000_000_000 })
              .map((ms) => DateTime.formatIso(DateTime.makeUnsafe(ms))),
            seen: fc.nat(),
            parent: fc.option(
              fc
                .integer({ min: 1, max: 1_000_000 })
                .map((id) => `in-process_${Str.repeat(26)("0")}-${id}`),
              { nil: null },
            ),
            traceId: fc.uuid().map((id) => Str.replaceAll("-", "")(id)),
          }),
          fc.array(fc.nat(), { minLength: 12, maxLength: 50 }),
        ),
        ([first, origin, choices]) =>
          Effect.gen(function* () {
            const driver = yield* open;
            const inputs: Input[] = [{ ...(yield* input(first)), origin: { ...origin, seen: 0 } }];
            const saved = new Map<string, Saved>();

            for (const [index, choice] of choices.entries()) {
              const moves =
                saved.size === 0
                  ? ["record", "lost", "fresh"]
                  : ["record", "lost", "fresh", "repeat", "concurrent", "conflict", "read"];

              const move = moves[choice % moves.length];

              if (move === "fresh") {
                inputs.push({
                  ...(yield* input({
                    ...first,
                    start: `${first.start}-${index}`,
                    port: choice % 2 === 0 ? first.port : (choice % 65535) + 1,
                  })),
                  origin: {
                    ...origin,
                    seen: Math.min(origin.seen, saved.size),
                    sentAt: DateTime.formatIso(
                      DateTime.makeUnsafe(Date.parse(origin.sentAt) + index + 1),
                    ),
                  },
                });
                continue;
              }

              const selected =
                move === "repeat" || move === "read" || move === "conflict"
                  ? inputs.filter((value) => saved.has(value.start))
                  : inputs;

              const current = Option.getOrThrow(
                Option.fromUndefinedOr(selected[choice % selected.length]),
              );
              const before = driver.counts();
              const absent = !saved.has(current.start);

              if (move === "conflict") {
                const different = yield* input({
                  ...first,
                  start: current.start,
                  build: `${current.build}-different`,
                });
                expect(Exit.isFailure(yield* Effect.exit(driver.record(different)))).toBe(true);
                expect(yield* driver.read(current.start)).toEqual(saved.get(current.start));

                // A retry cannot replace the original writer clock, parent, trace or reader position.
                for (const key of ["by", "for", "sentAt", "seen", "parent", "traceId"] as const) {
                  const original = Option.getOrThrow(Option.fromUndefinedOr(current.origin));

                  const changed = {
                    ...current,
                    origin: {
                      ...original,
                      [key]: Match.value(key).pipe(
                        Match.when("seen", () => original.seen + 1),
                        Match.when("parent", () =>
                          original.parent === null ? `in-process_${Str.repeat(26)("0")}-1` : null,
                        ),
                        Match.when(
                          "traceId",
                          () =>
                            `${original.traceId[0] === "0" ? "1" : "0"}${Str.slice(1)(original.traceId)}`,
                        ),
                        Match.when("sentAt", () =>
                          DateTime.formatIso(DateTime.makeUnsafe(Date.parse(original.sentAt) + 1)),
                        ),
                        Match.orElse(() => `${original[key]}-different`),
                      ),
                    },
                  };

                  expect(Exit.isFailure(yield* Effect.exit(driver.record(changed)))).toBe(true);
                  expect(yield* driver.read(current.start)).toEqual(saved.get(current.start));
                }
              } else {
                if (move === "lost") {
                  expect(
                    Exit.isFailure(yield* Effect.exit(driver.loseReply(driver.record(current)))),
                  ).toBe(true);
                }

                const receipts =
                  move === "concurrent"
                    ? yield* Effect.forEach([current, current, current], driver.record, {
                        concurrency: "unbounded",
                      })
                    : [
                        yield* move === "read"
                          ? driver.read(current.start)
                          : driver.record(current),
                      ];

                for (const receipt of receipts) {
                  expect(receipt).toMatchObject({
                    start: current.start,
                    build: current.build,
                    repo: current.repo,
                    settings: current.settings,
                    entry: {
                      ...current.origin,
                      id: current.start,
                      stream: `settings/instance/${current.start}`,
                    },
                  });

                  if (saved.has(current.start)) {
                    expect(receipt).toEqual(saved.get(current.start));
                  } else {
                    saved.set(current.start, receipt);
                  }
                }

                const after = driver.counts();

                const deliveries = Match.value(move).pipe(
                  Match.when("concurrent", () => 3),
                  Match.when("lost", () => 2),
                  Match.orElse(() => 1),
                );

                expect(after.reads - before.reads).toBe(deliveries + (absent ? 1 : 0));
                expect(after.appends - before.appends).toBe(absent ? 1 : 0);
              }

              const entries = yield* driver.entries;
              expect(entries).toHaveLength(saved.size);
              expect(new Set(entries.map((entry) => entry.entry.stream)).size).toBe(saved.size);
              expect(new Set(entries.map((entry) => entry.entry.id)).size).toBe(saved.size);
              expect(driver.counts().consumers).toBe(0);

              for (const entry of entries) {
                expect(entry).toEqual(saved.get(entry.start));
                expect(Schema.is(Snapshot.Snapshot)(entry.settings)).toBe(true);
                expect(entry.entry.rev).toBeGreaterThan(0);
                expect(entry.entry.pos).toBe(1);
                expect(entry.entry.sentAt).not.toBe("");
                expect(entry.entry.traceId).not.toBe("");
              }
            }
          }),
        { runs },
      );
    }
  });
