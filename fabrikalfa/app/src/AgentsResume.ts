/** Whether the session of a turn can go on, which `edit` asks before a fix. It pays for nothing. */
import { NoSession } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Mac from "@kalfa/agents/mac";
import { Unreachable } from "@kalfa/ledger";
import { Effect, Option, Redacted } from "effect";

type Agents = Effect.Success<ReturnType<typeof Mac.makeApart>>;
interface Sides
  extends Pick<Agents, "origin" | "state" | "reopen">, Pick<Mac.ProjectSide, "summoned"> {}
const no = () => Effect.succeed(false);
const unknown = () => Effect.succeedNone;

/**
 * True for a session that is open, and for one that could be opened again. False, and `NoSession`, only for one that can never go on:
 * whoever hears that starts a fresh one, which costs a new container. Every other failure can pass, so ask again later. A home whose files
 * are gone is one of those: its harness only fails, and nobody can tell that from a harness that works tomorrow.
 */
export const resuming = ({ origin, state, reopen, summoned }: Sides) =>
  Effect.fnUntraced(function* (reference: string) {
    const from = yield* origin(reference);
    /** The agents' side says `NoSession` as well while the agent's own process is not up, such as right after a restart. */
    const up = Effect.gen(function* () {
      const found = yield* summoned({ agent: from.work.agent });
      if (Option.isNone(found)) return yield* new NoSession();
      const { started, life } = found.value;
      if (started.id !== from.start || life === "over") return yield* new NoSession();
      if (life === "down")
        return yield* new AgentsUnavailable({
          reason: new Unreachable({ cause: Redacted.make("the agent is not up") }),
        });
    });
    let closed = false;
    // Twice: the agent can be down for a moment between two looks, and somebody else can open the session first.
    for (const _ of [1, 2]) {
      yield* up;
      const now = yield* Effect.asSome(state(reference)).pipe(
        Effect.catchTag("NoSession", unknown),
      );
      closed = Option.isSome(now);
      if (Option.isNone(now)) continue;
      if (now.value._tag !== "closed") return true;
      const opened = yield* reopen(from, reference).pipe(
        Effect.as(true),
        Effect.catchTags({
          CannotReopen: no,
          InvalidProgram: no,
          NotListable: no,
          NotOffered: no,
          ServersDiffer: no,
        }),
        Effect.asSome,
        Effect.catchTag("NoSession", unknown),
      );
      if (Option.isSome(opened)) return opened.value;
    }
    yield* up;
    return closed ? false : yield* new NoSession();
  }, Effect.withTracerEnabled(false));
