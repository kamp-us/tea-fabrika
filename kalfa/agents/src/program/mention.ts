/** Joins a mention of an agent to its turn: the project knows the post, and the worker knows the turn. */
import { Effect } from "effect";

import type { AgentsRefused, AgentsUnavailable } from "../ledger/history.ts";
import type { NoSession, StopReason } from "../values.ts";
import type { TurnOperation, Turns } from "./turn.ts";
import type { Origin } from "./work.ts";

/** NoSession is a no for good. AgentsUnavailable is trouble that can pass, and the step asks again. */
type Asked<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;

/** What the agent said last in a turn that ended, and whether that is all of it. */
export interface Answer {
  readonly reason: StopReason;
  readonly text: string;
  readonly whole: boolean;
}
/** The project's half. Both calls can come again after an answer that was lost, so each finds what it saved the first time. */
export interface Mentions {
  /** Checks the post and everybody behind it, and saves the turn that is asked for under the mention's id. It answers whose session
   * the turn runs in, and the fixed text its prompt begins with. */
  readonly ask: (
    mention: Extract<TurnOperation, { readonly _tag: "mention" }>,
  ) => Asked<{ readonly origin: Origin; readonly text: string }>;
  /** Saves the one post that answers this mention. */
  readonly answer: (reference: string, answer: Answer) => Asked<void>;
}

/** The turns as an agent's step sees them, with mentions. It runs where the project is, over a worker here or in another process. */
export const withMentions = (
  {
    provider,
  }: {
    readonly provider: Turns["Service"];
    /** Issues the prompt of a mention under the mention's id. */
    readonly mention: (
      id: string,
      origin: Origin,
      text: string,
    ) => Effect.Effect<void, NoSession | AgentsUnavailable | AgentsRefused>;
    readonly reply: (reference: string) => Asked<Answer>;
  },
  _project: Mentions,
): Turns["Service"] => provider;
