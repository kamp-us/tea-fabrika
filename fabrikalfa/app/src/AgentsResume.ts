/** Whether the session of a turn can go on, which `edit` asks before a fix. It pays for nothing. */
import type { NoSession } from "@kalfa/agents";
import type { AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Mac from "@kalfa/agents/mac";
import { Effect } from "effect";

type Agents = Effect.Success<ReturnType<typeof Mac.makeApart>>;
interface Sides
  extends Pick<Agents, "origin" | "state" | "reopen">, Pick<Mac.ProjectSide, "summoned"> {}
/**
 * True for a session that is open, and for one that could be opened again. False, and `NoSession`, only for one that can never go on:
 * whoever hears that starts a fresh one, which costs a new container. Every other failure can pass, so ask again later. A home whose files
 * are gone is one of those: its harness only fails, and nobody can tell that from a harness that works tomorrow.
 */
export const resuming: (
  sides: Sides,
) => (reference: string) => Effect.Effect<boolean, NoSession | AgentsUnavailable> = () => () =>
  Effect.die("not built yet");
