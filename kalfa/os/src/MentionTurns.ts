/** A paid turn that answers a mention: which post it is for, whether it may still start, its words and the one answer to it. */
import type { ProjectId, Sender } from "@kalfa/identity";
import type { Ledger, Prefix, Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Effect, Result, Schema } from "effect";

import type { Binding } from "./PaidTurns.ts";
import type { Content } from "./PostContent.ts";
import type { MentionTurn, PostDecision } from "./RoutingLedger.ts";
import type { Send } from "./Send.ts";
import type { MentionAsked } from "./TurnRows.ts";

/** Where the project keeps its posts, and how it writes one for an agent. */
interface Place {
  readonly project: ProjectId;
  readonly root: typeof Process.Id.Type;
  readonly content: Content;
  /** The most bytes one post may hold as saved. */
  readonly limit?: number;
  /** The project's Ledger, written in this agent's name. */
  readonly as: (agent: typeof Sender.cases.agent.Type) => Effect.Effect<Ledger["Service"]>;
}
/** What an agent said at the end of the turn with this reference. */
export const Said = Schema.Struct({
  reference: Schema.String.check(Schema.isUUID(4)),
  text: Schema.String,
});
export type Said = typeof Said.Type;

/** How the turn of a mention stands, by the mention's own send. Nothing for one that has no turn to speak of. */
export type MentionStates = (
  tx: Transaction,
  prefix?: Prefix,
) => (send: Send) => MentionTurn | undefined;

const later = () => Result.fail(new Error("not built yet"));
export const mentionTurns = (_place: Place) => ({
  /** The turn that one mention in an agent's inbox asks for. All of it comes from the project's rows. */
  find: (
    _tx: Transaction,
    _prefix: Prefix | undefined,
    _binding: Binding,
  ): Result.Result<MentionAsked, unknown> => later(),
  /** Why this turn may not start, or nothing when it may. A failure says that nobody can tell now. */
  barred: (
    _tx: Transaction,
    _prefix: Prefix | undefined,
    _asked: MentionAsked,
  ): Result.Result<"removed" | "access" | undefined, unknown> => later(),
  words: (
    _tx: Transaction,
    _prefix: Prefix | undefined,
    _asked: MentionAsked,
  ): Result.Result<string, unknown> => later(),
  /** The one answer that was saved for a turn, if there is one. */
  answered: (
    _tx: Transaction,
    _prefix: Prefix | undefined,
    _asked: MentionAsked,
  ): Result.Result<PostDecision | undefined, unknown> => later(),
  /** Saves the answer as one post of the agent. A repeat finds the first one. */
  answer: (_asked: MentionAsked, _text: string): Effect.Effect<PostDecision, unknown> =>
    Effect.fail(new Error("not built yet")),
});
export type MentionHost = ReturnType<typeof mentionTurns>;
