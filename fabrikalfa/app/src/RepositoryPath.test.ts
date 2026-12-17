// The laws of one agreement between two packages that may not import each other: every repository path codehost accepts makes an ask whose object
// a real Permissions check takes (ticket 2917). codehost only copies Permissions' id rule (its V12); fabrikalfa may import both, so here the real
// pair runs together: codehost's own paths and asks, Permissions' own check and memory store. A change to either rule that lets codehost accept
// what Permissions refuses turns these red. Everything runs in memory.
import { expect, it } from "@effect/vitest";
import { AccessGrant, RepositoryPath } from "@kalfa/codehost";
import {
  type Denied,
  Model,
  Permission,
  Relation,
  type RelationshipStore,
} from "@kalfa/permissions";
import * as MemoryStore from "@kalfa/permissions/memory";
import { Arbitrary, Cause, Context, Effect, Exit, type Layer, Option, Schema } from "effect";

/** A fixed seed makes a red run repeat. */
const SEED = 2917;

// ---- the real pair

// The test's own model: one subject type and repositories a subject may read. Only the `repository` type matters to the id rule.
const model = Model.make("fabrikalfa-paths")
  .type("asker", {})
  .type("repository", {
    relations: { reader: Relation.many(["asker"]) },
    permissions: { read: (r) => r.union("reader") },
  });

class MayRead extends Permission<MayRead>()("fabrikalfa/test/MayRead", {
  model,
  on: "repository",
  permission: "read",
}) {}

// The ask's proof key. The laws never fill it: they only read `ask.object`.
class AskProof extends Context.Service<AskProof, AccessGrant.Proof>()("fabrikalfa/test/AskProof") {}

const LEAD = "asker:lead";

/** The object the laws expect, spelled here and not through `AccessGrant.object`, so a change to `object` shows. */
const expected = (path: string): `repository:${string}` => `repository:${path}`;

/** A store where the lead reads each of `objects`. It throws, with Permissions' own message, on an object that is no reference. */
const seeded = (objects: ReadonlyArray<`repository:${string}`>): Layer.Layer<RelationshipStore> =>
  MemoryStore.layer(
    model,
    objects.map((object) => ({ subject: LEAD, relation: "reader", object })),
  );

const EMPTY = MemoryStore.layer(model, []);

/** One check of the lead reading `object`, its exit kept: a proof, a failure or a defect. */
const checkExit = (object: `repository:${string}`, store: Layer.Layer<RelationshipStore>) =>
  MayRead.check(LEAD, object).pipe(Effect.provide(store), Effect.exit);

/** Why a seeded check's exit is wrong, or nothing: it must be a proof for exactly `object`. */
const notAProof = (
  exit: Exit.Exit<{ readonly object: string }, unknown>,
  object: string,
): string | undefined => {
  if (Exit.isFailure(exit)) {
    return `no proof: ${Cause.pretty(exit.cause)}`;
  }

  return exit.value.object === object ? undefined : `a proof for ${exit.value.object}`;
};

/** Why an empty store's exit is wrong, or nothing: it must fail `Denied` for exactly `object`, with no defect. */
const notDenied = (
  exit: Exit.Exit<unknown, Denied | { readonly _tag: string }>,
  object: string,
): string | undefined => {
  if (Exit.isSuccess(exit)) {
    return "a proof from an empty store";
  }

  if (Exit.hasDies(exit)) {
    return `a defect: ${Cause.pretty(exit.cause)}`;
  }

  const error = Option.getOrUndefined(Exit.findErrorOption(exit));

  if (error === undefined || error._tag !== "Denied" || !("object" in error)) {
    return `not Denied: ${Cause.pretty(exit.cause)}`;
  }

  return error.object === object ? undefined : `Denied for ${error.object}`;
};

const isPath = Schema.is(RepositoryPath.RepositoryPath);

/** A path codehost accepts, as its branded type; a text it refuses fails the law here. */
const accepted = (text: string): RepositoryPath.RepositoryPath => {
  expect(isPath(text), `${JSON.stringify(text)} is a repository path`).toBe(true);

  return Schema.decodeUnknownSync(RepositoryPath.RepositoryPath)(text);
};

const askOf = (path: RepositoryPath.RepositoryPath) =>
  AccessGrant.ask(path, ["read"], { proof: AskProof });

// ---- generators

/** (a) Paths drawn from codehost's own schema. */
const drawnPaths = Arbitrary.sampleEffect(Arbitrary.schema(RepositoryPath.RepositoryPath), {
  count: 500,
  seed: SEED,
});

const LAST_CODE_POINT = 0x10ffff;

/** How many code points one chunk of the sweep holds. */
const CHUNK = 4096;

/** `U+XXXX`, as Unicode writes a code point. */
const named = (codePoint: number): string =>
  `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

/** The one-character path a lone kept code point is checked in. */
const single = (codePoint: number): string => `a${String.fromCodePoint(codePoint)}/b`;

/** (b) Every code point, each put in a path as `a<c>b/c`, and those codehost accepts inside a part, in order. `/` splits the part, so it is not kept. */
const sweep = (): { readonly walked: number; readonly kept: ReadonlyArray<number> } => {
  const kept: Array<number> = [];
  let walked = 0;

  for (let codePoint = 0; codePoint <= LAST_CODE_POINT; codePoint++) {
    walked++;

    const character = String.fromCodePoint(codePoint);

    if (character !== "/" && isPath(`a${character}b/c`)) {
      kept.push(codePoint);
    }
  }

  return { walked, kept };
};

/** The kept code points, joined into one part, CHUNK to a chunk, each as a path `a<chunk>/b`. */
const chunksOf = (kept: ReadonlyArray<number>) => {
  const chunks: Array<{ readonly members: ReadonlyArray<number>; readonly path: string }> = [];

  for (let start = 0; start < kept.length; start += CHUNK) {
    const members = kept.slice(start, start + CHUNK);

    chunks.push({ members, path: `a${String.fromCodePoint(...members)}/b` });
  }

  return chunks;
};

// ---- the laws

// P1. Plants: in `kalfa/permissions/src/Reference.ts` refuse past ASCII, `/^[!-~]+$/u` less `#` and `:` ((a1) red, the seed throws); add `/` to
// Permissions' refused class (every path red); in `kalfa/codehost/src/AccessGrant.ts` write `repo:` in `object` (the check dies, no declared
// type); lowercase the path in `object` ((a4) red, Denied where a proof is due).
it.effect(
  "P1 drawn repository paths: for every path RepositoryPath draws, the ask's object is repository: and the path, a store seeded with it loads, the check gives a proof for it, an empty store fails Denied for it with no defect, and the sample reaches a code point past ASCII, one past U+FFFF, three parts and an ASCII upper case letter",
  () =>
    Effect.gen(function* () {
      const paths = yield* drawnPaths;
      const reached = { pastAscii: false, pastBmp: false, threeParts: false, upperCase: false };

      for (const path of paths) {
        const label = JSON.stringify(path);
        const object = expected(path);
        const ask = askOf(path);

        expect(ask.object, `${label}: the ask's object`).toBe(object);
        expect(
          notAProof(yield* checkExit(ask.object, seeded([object])), object),
          `${label}: seeded`,
        ).toBeUndefined();
        expect(
          notDenied(yield* checkExit(ask.object, EMPTY), object),
          `${label}: empty store`,
        ).toBeUndefined();

        reached.pastAscii ||= /\P{ASCII}/u.test(path);
        reached.pastBmp ||= [...path].some((character) => (character.codePointAt(0) ?? 0) > 0xffff);
        reached.threeParts ||= path.split("/").length >= 3;
        reached.upperCase ||= /[A-Z]/u.test(path);
      }

      expect(reached, "the sample reaches every class").toEqual({
        pastAscii: true,
        pastBmp: true,
        threeParts: true,
        upperCase: true,
      });
    }),
);

/** The first kept code point whose own path an empty store's check does not deny cleanly, named, or nothing. */
const firstRefused = Effect.fnUntraced(function* (members: ReadonlyArray<number>) {
  for (const codePoint of members) {
    const object = expected(single(codePoint));
    const wrong = notDenied(yield* checkExit(object, EMPTY), object);

    if (wrong !== undefined) {
      return `${named(codePoint)}: ${wrong}`;
    }
  }

  return undefined;
});

// P2. Plants: in `kalfa/permissions/src/Reference.ts` add `\p{Cf}` to the refused class (a format character codehost accepts, red); refuse past
// U+FFFF ((b3) red); in `kalfa/codehost/src/RepositoryPath.ts` let `:` into `PART` (U+003A red); drop `#` from `PART` (U+0023 red).
it.effect(
  "P2 every code point: each code point RepositoryPath accepts in a part is one a Permissions id takes, so each chunk of them decodes as a path, a store seeded with every chunk loads, each chunk's check gives a proof, and an empty store fails Denied with no defect; the sweep walks 1,114,112 code points and keeps an ASCII mark, one in U+0080 to U+FFFF and one past U+FFFF",
  () =>
    Effect.gen(function* () {
      const { walked, kept } = sweep();

      expect(walked, "every code point").toBe(LAST_CODE_POINT + 1);
      expect(
        {
          asciiMark: kept.some((codePoint) => [0x2d, 0x2e, 0x5f].includes(codePoint)),
          basicPlane: kept.some((codePoint) => codePoint >= 0x80 && codePoint <= 0xffff),
          pastBmp: kept.some((codePoint) => codePoint > 0xffff),
        },
        "the sweep keeps every class",
      ).toEqual({ asciiMark: true, basicPlane: true, pastBmp: true });

      const chunks = chunksOf(kept).map((chunk) => ({ ...chunk, path: accepted(chunk.path) }));

      for (const chunk of chunks) {
        const object = expected(chunk.path);

        const wrong = notDenied(yield* checkExit(askOf(chunk.path).object, EMPTY), object);

        if (wrong !== undefined) {
          // Name the first code point to blame; a chunk that fails while each of its members passes is named whole.
          const blamed =
            (yield* firstRefused(chunk.members)) ??
            `the chunk from ${named(chunk.members[0] ?? 0)}: ${wrong}`;

          expect(blamed, "a code point codehost accepts and Permissions refuses").toBeUndefined();
        }
      }

      const store = seeded(chunks.map((chunk) => expected(chunk.path)));

      for (const chunk of chunks) {
        const object = expected(chunk.path);

        expect(
          notAProof(yield* checkExit(askOf(chunk.path).object, store), object),
          `the chunk from ${named(chunk.members[0] ?? 0)}: seeded`,
        ).toBeUndefined();
      }
    }),
);
