/**
 * The sign-in an app gives the Ledger object's class, so the class can take the signed-in connection of decision 1878. The Ledger knows no sender: the app's
 * sign-in says only whether a connection is in, and what the client reads after its hello.
 */
import { Duration, type Effect, type Schema } from "effect";

import type { RemoteLedger } from "../Ledger.ts";

/**
 * What the app's sign-in answers for one connection: in, with the answer the client reads, or refused, with its answer.
 *
 * @category models
 */
export type Signed<A> =
  | { readonly _tag: "SignedIn"; readonly answer: A }
  | { readonly _tag: "Refused"; readonly answer: A };

/**
 * The app's sign-in on the Ledger's connections: the challenge's, the proof's and the answer's schemas, how a challenge is made, and the check. The check may
 * read the Ledger it runs beside (Identity's membership log is on it), and nothing more: no transaction and no other service.
 *
 * @category models
 */
export interface SignIn<C extends Schema.Top, P extends Schema.Top, A extends Schema.Top> {
  readonly challenge: C;
  readonly proof: P;
  readonly answer: A;
  readonly issue: Effect.Effect<C["Type"]>;
  readonly check: (
    proof: P["Type"],
    challenge: C["Type"],
  ) => Effect.Effect<Signed<A["Type"]>, never, RemoteLedger>;
}

/**
 * The versions of the Ledger's wire a connection's hello may pick.
 *
 * @category constants
 */
export const VERSIONS: ReadonlyArray<number> = [1];

/**
 * The ping interval the Ledger's gateway answers a hello with.
 *
 * @category constants
 */
export const PING: Duration.Duration = Duration.seconds(30);
