// The tasks laws' generated values (P39), shared with the pure laws beside this file and read through
// `TasksTest.ts`. Nothing here is key material: a key is named by a made-up fingerprint, made when the
// law runs. Split from `TasksTest.ts` so that file stays under its line cap (ticket 2907).
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Function from "effect/Function";
import * as Str from "effect/String";
import * as fc from "fast-check";

import * as Id from "../Id.ts";
import { Command, type Executor, type Recorded, type Request, Result } from "./Task.ts";

const typeIds = new Map<string, fc.Arbitrary<string>>();

/** A canonical UUIDv7 TypeID for `prefix`, as `Id.make(prefix)` accepts it. One arbitrary per prefix: making one is the slow part. */
export const fcTypeId = (prefix: string): fc.Arbitrary<string> =>
  typeIds.get(prefix) ?? typeIds.set(prefix, fc.stringMatching(Id.pattern(prefix))).get(prefix)!;

const fcWord = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/);

const fcTraceId = fc.stringMatching(/^[0-9a-f]{32}$/).filter((text) => !/^0+$/.test(text));

export const fcHash = fc.stringMatching(/^[0-9a-f]{16}$/);

/** A made-up public key fingerprint, in OpenSSH's `SHA256:` form. */
export const fcFingerprint = fc.stringMatching(/^SHA256:[A-Za-z0-9+/]{43}$/);

/** Capabilities a host may advertise. `git` is the one `git_version` needs. */
export const CAPABILITIES = ["git", "docker", "node"] as const;

const fcNeeds = fc.uniqueArray(fc.constantFrom(...CAPABILITIES), { minLength: 1, maxLength: 3 });

export const fcResult: fc.Arbitrary<Result> = fc.oneof(
  fc
    .record({ code: fc.integer({ min: -255, max: 255 }), version: fc.string({ maxLength: 40 }) })
    .map((fields) => Result.cases.exited.make(fields)),
  fc
    .constantFrom("unavailable", "spawn_failed", "output_limit")
    .map((reason) => Result.cases.failed.make({ reason })),
  fc.constant(Result.cases.unknown.make({ reason: "interrupted" })),
);

/** A request for the one command, from a generated process, to one of `targets`. */
export const fcRequest = (targets: ReadonlyArray<string>): fc.Arbitrary<Request> =>
  fc
    .record({
      process: fcTypeId("process"),
      pos: fc.integer({ min: 1, max: 9999 }),
      index: fc.integer({ min: 0, max: 9 }),
      name: fcWord,
      pack: fcWord,
      program: fcWord,
      needs: fcNeeds,
      target: fc.constantFrom(...targets),
      build: fcHash,
      settings: fc.option(fcHash, { nil: null }),
      parent: fc.option(fcTypeId("input"), { nil: null }),
      traceId: fcTraceId,
    })
    .map(({ process, pos, index, name, pack, program, ...rest }) => ({
      id: `${process}/${pos}/${index}`,
      process,
      name,
      program: `${pack}/${program}`,
      command: Command.cases.git_version.make({}),
      ...rest,
    }));

/** One executor: its key, the connection it came on, what it advertises and its build. */
export const fcExecutor = (keys: ReadonlyArray<string>): fc.Arbitrary<Executor> =>
  fc.record({
    key: fc.constantFrom(...keys),
    connection: fcTypeId("connection"),
    has: fc.uniqueArray(fc.constantFrom(...CAPABILITIES), { maxLength: 3 }),
    build: fcHash,
  });

/** What a writer says about one call, with `seen` filled in from the log the fold has reached. */
export const fcRecorded = fc.record({
  by: fc.constantFrom("brain", "gateway:hands", "gateway:window"),
  for: fcTypeId("person"),
  sentAt: fc
    .integer({ min: 1_700_000_000_000, max: 1_900_000_000_000 })
    .map((at) => DateTime.formatIso(DateTime.makeUnsafe(at))),
  parent: fc.option(fcTypeId("input"), { nil: null }),
  traceId: fcTraceId,
  build: fcHash,
});

export type Said = Omit<Recorded, "seen">;

/** A value as it comes back from JSON: equal in every field, never the same object. */
// SAFETY: its callers copy plain JSON data (exit reasons, task records, `fc.jsonValue`), which JSON gives back field for field as the same type.
export const copied = <A>(value: A): A => JSON.parse(JSON.stringify(value)) as A;

/** The item a tape number picks; never called on an empty list. */
export const choose = <A>(items: ReadonlyArray<A>, pick: number): A => {
  const item = items[pick % items.length];

  if (item === undefined) {
    throw new Error("a move chose from an empty list");
  }

  return item;
};

/** The same process id with its last character flipped: "0" becomes "1", anything else "0". */
export const flipLast = (id: string): string =>
  `${Function.pipe(id, Str.slice(0, -1))}${Function.pipe(id, Str.endsWith("0")) ? "1" : "0"}`;

/** One field of a request changed to another valid value: same id, different bytes. */
export const changedRequest = (request: Request, pick: number, other: Request): Request => {
  const field = choose(
    ["target", "process", "name", "program", "needs", "build", "settings", "parent"] as const,
    pick,
  );
  const differs = <A>(a: A, b: A, fallback: A): A =>
    JSON.stringify(a) === JSON.stringify(b) ? fallback : b;

  if (field === "target") {
    return { ...request, target: differs(request.target, other.target, `${request.target}x`) };
  }

  if (field === "process") {
    const flipped = flipLast(request.process);

    return { ...request, process: differs(request.process, other.process, flipped) };
  }

  if (field === "name") {
    return { ...request, name: `${request.name}-changed` };
  }

  if (field === "program") {
    return { ...request, program: `${request.program}-changed` };
  }

  if (field === "needs") {
    return {
      ...request,
      needs: request.needs.length === 1 ? [...CAPABILITIES] : request.needs.slice(0, 1),
    };
  }

  if (field === "build") {
    return { ...request, build: `${request.build}0` };
  }

  if (field === "settings") {
    return { ...request, settings: request.settings === null ? "changed" : null };
  }

  if (request.parent === null && other.parent === null) {
    return { ...request, build: `${request.build}1` };
  }

  return { ...request, parent: request.parent === null ? other.parent : null };
};

/** A value one field away from valid: wrong type, empty text or a missing key. */
export const broken = (
  value: object,
  pick: number,
  bad: ReadonlyArray<readonly [string, unknown]>,
): object => {
  const [key, replacement] = choose(bad, pick);

  if (replacement === MISSING) {
    // SAFETY: `value` is an object, and this only drops the field `key` names and keeps the rest by their string keys.
    const { [key]: _gone, ...rest } = value as Record<string, unknown>;

    return rest;
  }

  return { ...value, [key]: replacement };
};

export const MISSING = Symbol("missing");

/** Invalid replacements for each field a request decodes, one per pick. */
export const BAD_REQUEST: ReadonlyArray<readonly [string, unknown]> = [
  ["id", ""],
  ["id", MISSING],
  ["process", "not-a-process"],
  ["process", 7],
  ["name", ""],
  ["program", ""],
  ["program", MISSING],
  // A command case the closed schema does not have, written as JSON would bring it.
  ["command", JSON.parse('{"_tag":"shell","text":"rm -rf ."}')],
  ["command", "git --version"],
  ["needs", "git"],
  ["needs", [""]],
  ["target", ""],
  ["target", MISSING],
  ["build", ""],
  ["settings", 5],
  ["settings", MISSING],
  ["parent", "not-an-input"],
  ["parent", MISSING],
  ["traceId", Function.pipe("0", Str.repeat(32))],
  ["traceId", "XYZ"],
];

/** A request with one valid field made undecodable in a way `makeEffect` would hide: its command has no `_tag`. */
export const TAGLESS_COMMAND: ReadonlyArray<(request: Request) => object> = [
  (request) => ({ ...request, command: {} }),
  (request) => {
    const { _tag: _gone, ...bare } = request.command;

    return { ...request, command: bare };
  },
];

export const BAD_EXECUTOR: ReadonlyArray<readonly [string, unknown]> = [
  ["key", ""],
  ["key", MISSING],
  ["connection", ""],
  ["has", "git"],
  ["has", [""]],
  ["build", MISSING],
];

/** Invalid executions for `started` and `finish`, one per pick: empty text, a number, `null`, nothing. Boxed, as `choose` refuses an `undefined` item. */
export const BAD_EXECUTION: ReadonlyArray<readonly [unknown]> = [[""], [7], [null], [undefined]];

/** Invalid replacements for each field a collection decodes, one per pick. */
export const BAD_COLLECTION: ReadonlyArray<readonly [string, unknown]> = [
  ["process", ""],
  ["process", "not-a-process"],
  ["process", MISSING],
  ["letter", ""],
  ["letter", MISSING],
];

export const BAD_RESULT: ReadonlyArray<readonly [string, unknown]> = [
  ["_tag", "succeeded"],
  ["_tag", MISSING],
  ["code", 1.5],
  ["code", "0"],
  ["reason", "boom"],
];

export const BAD_RECORDED: ReadonlyArray<readonly [string, unknown]> = [
  ["by", ""],
  ["for", ""],
  ["for", MISSING],
  ["sentAt", 5],
  ["seen", -1],
  ["seen", 1.5],
  ["parent", "not-an-input"],
  ["traceId", "nope"],
  ["build", ""],
];

/** A result one field away from valid, for the case it has. */
export const brokenResult = (result: Result, pick: number): object => {
  const fits = Arr.filter(
    BAD_RESULT,
    ([key]) =>
      key === "_tag" ||
      (key === "code" ? result._tag === "exited" : key === "reason" && result._tag !== "exited"),
  );

  return broken(result, pick, fits);
};
