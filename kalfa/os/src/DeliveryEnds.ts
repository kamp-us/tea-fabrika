/** What becomes of a delivery once its job is over. */
import { Ledger } from "@kalfa/ledger";
import { Effect } from "effect";

import { known, settleOne } from "./Deliveries.ts";
import { leftOpen } from "./DeliveryFacts.ts";

/**
 * One round over the deliveries whose jobs are over: takes out what a saved stop owes, and saves what became of every other. It needs no person and no
 * open question, so what a computer left half done is finished by the next one. One that cannot be settled now waits for the next round and
 * holds up no other.
 */
export const settleEnded = Effect.gen(function* () {
  const { all, unread } = yield* Ledger.use((log) =>
    log.transaction((tx, prefix) => leftOpen(tx, prefix)),
  );
  if (unread > 0) yield* Effect.logWarning("deliveries left out, a row does not read", unread);
  for (const { at, change, commit, ...rest } of all)
    yield* known(at, commit).pipe(
      Effect.flatMap((run) => settleOne(run, change, rest)),
      Effect.catch((error) => Effect.logWarning("delivery pending", error._tag)),
      // Such as a row that does not read. It says nothing of the others.
      Effect.catchDefect(() => Effect.logWarning("delivery pending", "defect")),
    );
}).pipe(Effect.catch((error) => Effect.logWarning("deliveries pending", error._tag)));
