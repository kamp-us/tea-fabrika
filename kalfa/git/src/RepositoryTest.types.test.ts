// T-fingerprint: a fingerprint is plain data read fresh, never the live store or a part of it. Compile the exact
// expressions, never execute them.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type * as Commit from "./Commit.ts";
import type { FetchSeeded } from "./Fetch.test-support.ts";
import type * as MemoryRepository from "./MemoryRepository.ts";
import type { Held } from "./MemorySeed.test-support.ts";
import type { Seeded } from "./RepositoryTest.test-support.ts";

type Of<A> = Effect.Effect<A>;

// Plant (T-fingerprint): widen `Plain` to `unknown`, so the `@ts-expect-error` lines go unused; make `Held` an interface,
// so the line that hands it over does not compile.
const fingerprints = (
  memory: {
    readonly store: Of<MemoryRepository.Store>;
    readonly refs: Of<MemoryRepository.Store["refs"]>;
  },
  commit: Of<Commit.Commit>,
  held: Of<Held>,
  text: Of<[string, string]>,
  seeded: Omit<Seeded, "fingerprint">,
  fetched: Omit<FetchSeeded, "fingerprint">,
) => {
  // @ts-expect-error The live store is no fingerprint: two reads of it are one object.
  const live: Seeded = { ...seeded, fingerprint: memory.store };
  // @ts-expect-error A Map of the store is a live part of it.
  const map: Seeded = { ...seeded, fingerprint: memory.refs };
  // @ts-expect-error A class instance is no plain data.
  const instance: Seeded = { ...seeded, fingerprint: commit };
  // @ts-expect-error The fetch subject takes the same type.
  const fetchLive: FetchSeeded = { ...fetched, fingerprint: memory.store };

  // The memory store read out, and the process subject's git text, are plain data.
  const fromHeld: Seeded = { ...seeded, fingerprint: held };
  const fetchHeld: FetchSeeded = { ...fetched, fingerprint: held };
  const fromText: Seeded = { ...seeded, fingerprint: text };

  return [live, map, instance, fetchLive, fromHeld, fetchHeld, fromText];
};

it("T-fingerprint type: a fingerprint that answers the live store, a Map of it or a Commit does not compile, on both seeded types; the held store and git's text do", () => {
  // These compile-time laws need tsc, which the typecheck task runs.
  expectTypeOf(fingerprints).toBeFunction();
});
