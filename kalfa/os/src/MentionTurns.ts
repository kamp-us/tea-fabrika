/** A paid turn that answers a mention: which post it is for, whether it may still start, its words and the one answer to it. */
import { AgentId, type HumanId, ProjectId, type Sender } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import type { Ledger, Prefix, Transaction } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result, Schema } from "effect";

import { type Scope, TurnRefused } from "./PaidTurns.ts";
import type { Content } from "./PostContent.ts";
import type { MentionTurn } from "./RoutingLedger.ts";
import type { Send } from "./Send.ts";
import { Ask, type MentionAsked } from "./TurnRows.ts";

/** Where the project keeps its posts, and how it writes one for an agent. */
export interface Place {
  readonly project: ProjectId;
  readonly root: typeof Process.Id.Type;
  readonly content: Content;
  /** The most bytes one post may hold as saved. */
  readonly limit?: number;
  /** The project's Ledger, written in this agent's name. */
  readonly as: (agent: typeof Sender.cases.agent.Type) => Effect.Effect<Ledger["Service"]>;
}
/** How the turn of a mention stands, by the mention's own send. Nothing for one that has no turn to speak of. */
export type MentionStates = (
  tx: Transaction,
  prefix?: Prefix,
) => (send: Send) => MentionTurn | undefined;

/** What an agent's step holds of one mention: its own id, the mail's place in its inbox, the mention's id and what the mail says. */
export const Mentioned = Schema.Struct({
  agent: AgentId,
  delivery: Program.DeliveryId,
  reference: Ask.fields.reference,
  project: ProjectId,
  room: RoomId,
  post: ProcessLedger.Addressed.fields.send,
  content: Schema.NonEmptyString,
});
/** What the agent said last in a turn that ended, and whether that is all of it. */
export const Said = Schema.Struct({
  reason: Schema.String,
  text: Schema.String,
  whole: Schema.Boolean,
});
export type Said = typeof Said.Type;

const later = () => Effect.fail(new TurnRefused({ reason: "unavailable" }));
const unbuilt = Result.fail("not built yet");
/** What the project's rows say of one mention's turn, read in the step that decides. */
export const mentionRules = (_place: Place) => ({
  /** Why this turn may not start, or nothing when it may. A failure says that nobody can tell now. */
  barred: (
    _tx: Transaction,
    _prefix: Prefix | undefined,
    _asked: MentionAsked,
  ): Result.Result<"removed" | "access" | undefined, unknown> => unbuilt,
});
export type MentionRules = ReturnType<typeof mentionRules>;

/** Whose session a mention's turn runs in, as the agents' side names it. */
interface Origin {
  readonly start: typeof Process.Id.Type;
  readonly work: {
    readonly starter: HumanId;
    readonly room: string;
    readonly agent: AgentId;
    readonly role: string;
    readonly job: string;
  };
  readonly caller: string;
}
/**
 * The project's half of a mention's turn, for the agents summoned on its own computer. Each call can come again with the same input after
 * an answer that was lost, and then finds what it saved the first time. A failure with the reason `unavailable` can pass, so ask again.
 * Any other one is a no for good.
 */
export const mentionTurns = (
  _scope: Scope,
  /** The project's own computer. The caller never says who asks. */
  _by: typeof Sender.cases.command.Type,
  _place: Place,
) => ({
  /** Saves the turn that a mention asks for, and says whose session it runs in and how its prompt begins. It starts nothing. */
  ask: (
    _mention: unknown,
  ): Effect.Effect<{ readonly origin: Origin; readonly text: string }, TurnRefused, Ledger> =>
    later(),
  /** The words of the post, for the attempt that heard yes. The post and everybody behind it are checked again. Nothing is saved. */
  words: (_ask: unknown): Effect.Effect<string, TurnRefused, Ledger> => later(),
  /** Saves what the agent said as its one post under the mention. The first one stays, whatever comes later. */
  answer: (_reference: string, _said: unknown): Effect.Effect<void, TurnRefused, Ledger> => later(),
});
