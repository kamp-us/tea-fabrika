// What the takeover laws of the registry share: a journal that notes the key of every open and can open one again, as a second place would, on
// the memory journal and on the journal on the memory ledger, and the services a law runs children on. The package names no app's words, so
// every program here is made up.
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Effect, Layer, type Scope } from "effect";
import { Journal, type Opened } from "./Journal.ts";
import * as JournalLedger from "./JournalLedger.ts";
import { makeLab } from "./Process.test-support.ts";
import { Process } from "./Process.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

/** The two journals the laws run on (j): the memory journal, and the journal on the ledger over a memory ledger. */
export const JOURNALS = {
  memory: () => Journal.layerMemory,
  ledger: () => JournalLedger.layer().pipe(Layer.provide(MemoryLedger.layer())),
} as const;

export type JournalKind = keyof typeof JOURNALS;

/**
 * A journal over `inner` that notes the key of every open, in order, and opens a key again on the same journal when a law asks: what a second
 * place does when it opens a process's journal.
 */
export const spying = (inner: Layer.Layer<Journal>) => {
  const keys: Array<string> = [];
  let real: Journal["Service"] | undefined;

  const layer = Layer.effect(
    Journal,
    Effect.map(Journal, (service) => {
      real = service;

      return Journal.of({
        open: (key) =>
          Effect.suspend(() => {
            keys.push(key);

            return service.open(key);
          }),
      });
    }),
  ).pipe(Layer.provide(inner));

  /** Opens `key` again, in the caller's scope, as a second place would. */
  const again = (key: string): Effect.Effect<Opened, never, Scope.Scope> =>
    Effect.suspend(() => (real === undefined ? Effect.die(new Error("the journal was never built")) : real.open(key)));

  /** The key of the last start of `name`: its process name, `#` and its start. */
  const keyOf = (name: string): Effect.Effect<string> =>
    Effect.suspend(() => {
      const found = keys.findLast((key) => key.startsWith(`${name}#`));

      return found === undefined ? Effect.die(new Error(`no journal was opened for ${name}`)) : Effect.succeed(found);
    });

  return { layer, keys, again, keyOf };
};

/** What a takeover law runs on: the spying journal over the drawn kind, the memory records, one place, and the lab. */
export const servicesOn = (kind: JournalKind) => {
  const lab = makeLab();
  const journal = spying(JOURNALS[kind]());
  const layer = Layer.mergeAll(journal.layer, SupervisorMemory.layer, lab.layer, Process.layerMemory());

  return { lab, journal, layer };
};
