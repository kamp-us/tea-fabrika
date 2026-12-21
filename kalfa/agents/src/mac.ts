import type { Ledger } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Effect, Layer } from "effect";

import { Agents } from "./Agents.ts";
import { guard, type Workers } from "./mac/guard.ts";
import { makeTurns } from "./program/host.ts";
import type { Origin, PrivateRequest } from "./program/work.ts";
import { NoSession } from "./values.ts";

export type { Workers } from "./mac/guard.ts";
export { type Configuration, type Folder, inspect, Place, storage } from "./mac/worker.ts";

/** Install once on the service account, with a private book and a complete
 * inventory of prepared workers. Each row must inspect and start in the same
 * account with the same adapter configuration. No default harness is used. */
export const make = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Parameters<typeof makeTurns<D, S>>[1],
  workers: Workers,
) {
  const checked = yield* guard(book, host, workers);
  const turns = yield* makeTurns<D, S>(book, checked.callbacks).pipe(
    Effect.provide(yield* Layer.build(Agents.layer(checked.rows))),
  );
  const issue = Effect.fnUntraced(function* (origin: Origin, request: PrivateRequest) {
    yield* checked.verify(origin, "accept", true).pipe(
      Effect.catchTags({
        SummonRefused: () => new NoSession(),
        IdentityUnavailable: () => new NoSession(),
      }),
    );
    return yield* turns.issue(origin, request);
  }, Effect.withTracerEnabled(false));
  return { ...turns, issue };
});
