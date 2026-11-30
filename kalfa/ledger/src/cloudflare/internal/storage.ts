/**
 * The SQLite ledger's `Database` over a Durable Object's own SQLite, as Alchemy wraps it. `run` is the platform's `sql.exec` read to its end, and
 * `transaction` is the platform's `transactionSync` (added to Alchemy by this repository's patch until a release has it), since the platform refuses `BEGIN`
 * through `exec`. Both answer at once, as `/sqlite` needs, in the context the object was built in. A throw from the platform, or from the body a transaction
 * runs, comes back as the very value thrown, so `/sqlite` tells its own failures from the platform's.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import { Cause, Context, Effect, Exit, Result } from "effect";
import type { Database } from "../../SqliteLedger.ts";

/** The value a failed run threw: the defect itself, or the whole cause when there is none, which a synchronous run never gives. */
const thrownOf = (cause: Cause.Cause<never>): unknown => {
  const found = Cause.findDefect(cause);

  return Result.isSuccess(found) ? found.success : cause;
};

/** The database of the object this runs in, over its storage, run in the context it was made in. */
export const database: Effect.Effect<Database, never, Cloudflare.DurableObjectState | RuntimeContext> = Effect.gen(
  function* () {
    const context = yield* Effect.context<Cloudflare.DurableObjectState | RuntimeContext>();
    const { storage } = Context.get(context, Cloudflare.DurableObjectState);

    const now = <A>(effect: Effect.Effect<A, never, RuntimeContext>): A => {
      // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: /sqlite's Database is synchronous, and Alchemy types the platform's synchronous SQL as an Effect
      const exit = Effect.runSyncExitWith(context)(effect);

      if (Exit.isSuccess(exit)) {
        return exit.value;
      }

      throw thrownOf(exit.cause);
    };

    return {
      run: (query, params) => now(Effect.flatMap(storage.sql.exec(query, ...params), (cursor) => cursor.toArray())),
      transaction: (body) => now(storage.transactionSync(body)),
    };
  },
);
