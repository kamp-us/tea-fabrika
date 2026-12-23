/** Whether the session of a turn can go on, which `edit` asks before a fix. It pays for nothing. */
import { NoSession } from "@kalfa/agents";
import type * as Mac from "@kalfa/agents/mac";
import { Cause, Effect } from "effect";

type Agents = Effect.Success<ReturnType<typeof Mac.makeApart>>;
interface Sides
  extends Pick<Agents, "origin" | "state" | "reopen">, Pick<Mac.ProjectSide, "summoned"> {}

export const resuming =
  (_: Sides) =>
  (_reference: string): Effect.Effect<boolean, NoSession | Cause.TimeoutError> =>
    Effect.fail(new Cause.TimeoutError("not built yet"));
