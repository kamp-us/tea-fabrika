/**
 * One person approves one request with a passkey, on a page this project serves.
 *
 * The service shows the request and hands the caller a proof. The caller checks that proof inside its own Ledger
 * transaction, against what it reads there, and the caller's answer is what the person sees. A request waits in memory
 * alone: after a restart `look` says `gone`, and the caller finds its saved answer or opens a new page.
 */
import type {
  HumanId,
  PasskeyId,
  Presence,
  PresenceRefused,
  Project,
  ProjectId,
} from "@kalfa/identity";
import type { EntryId, Ledger } from "@kalfa/ledger";
import { Context, type Duration, Effect, type Result, Schema, type Scope } from "effect";

import type { Told, Words } from "./ApprovalWords.ts";

/** What a person is asked to approve. The body names the project, and the asker's own request makes each signature fresh. */
export interface Approvable {
  readonly project: ProjectId;
  readonly request: EntryId;
}
/** The caller could not tell what its transaction saved. */
export class DecideFailed extends Schema.TaggedError<DecideFailed>()("DecideFailed", {
  cause: Schema.Redacted(Schema.Unknown),
}) {}
export class ApprovalRefused extends Schema.TaggedError<ApprovalRefused>()("ApprovalRefused", {
  reason: Schema.Literals(["project", "conflict", "noPasskey", "invalid", "unavailable"]),
}) {}

/** A signed answer to one request. It holds no yes: only `check`, inside the caller's transaction, gives one. */
export interface Proof<A> {
  /** Pure and synchronous. Give it the value read again in the transaction, never the one from before the page opened. */
  readonly check: (project: Project, value: A) => Result.Result<Presence.Present, PresenceRefused>;
  /** Keep this with the row, so a reader can check it again. Nothing in it is for the caller to read. */
  readonly kept: Schema.Json;
}
export interface Ask<A extends Approvable, I extends Schema.Json, R> {
  /** The one person this link is for. */
  readonly human: HumanId;
  /** The exact row `decide` will write. Two people who approve the same thing name the same row. */
  readonly stream: string;
  readonly id: EntryId;
  readonly schema: Schema.Codec<A, I>;
  readonly value: A;
  readonly words: (value: A) => Words;
  readonly decide: (proof: Proof<A>) => Effect.Effect<R, DecideFailed>;
  readonly result: (answer: R) => Told;
}
export interface Opened {
  readonly link: string;
  readonly code: string;
  /** When nobody can answer any more, in milliseconds since 1970. */
  readonly until: number;
  /** When each passkey the page accepts was added, by the Ledger's own clock. */
  readonly added: readonly number[];
}
type Over = { readonly told: Told };
export type State =
  | { readonly _tag: "waiting" }
  | ({ readonly _tag: "done" } & Over)
  | ({ readonly _tag: "declined" } & Over)
  | ({ readonly _tag: "closed" } & Over)
  | ({ readonly _tag: "expired" } & Over)
  | ({ readonly _tag: "unknown" } & Over)
  | { readonly _tag: "gone" };
export type End = Exclude<State, { readonly _tag: "waiting" | "gone" }>;

export class Approvals extends Context.Service<
  Approvals,
  {
    readonly open: <A extends Approvable, I extends Schema.Json, R>(
      ask: Ask<A, I, R>,
    ) => Effect.Effect<Opened, ApprovalRefused>;
    readonly look: (human: HumanId, request: EntryId) => Effect.Effect<State>;
  }
>()("@kalfa/os/Approvals") {}

/** What one page shows. Every field is data for the page's own script. */
export type View = { readonly name: string; readonly rpId: string } & (
  | ({
      readonly kind: "approve";
      readonly code: string;
      readonly added: readonly number[];
      readonly stream: string;
      readonly id: string;
      readonly body: string;
      readonly credentials: readonly string[];
    } & Words)
  | {
      readonly kind: "add";
      readonly challenge: string;
      readonly user: { readonly id: string; readonly name: string };
    }
);
type Nothing = { readonly _tag: "nothing" };
type Shown = { readonly _tag: "view"; readonly view: View };
/** What a browser may do with a link or with the secret its tab holds. */
export interface Pages {
  /** Trades a link for a tab's secret, once. */
  readonly claim: (
    link: string,
  ) => Effect.Effect<
    (Shown & { readonly tab: string }) | { readonly _tag: "used" } | End | Nothing
  >;
  readonly view: (tab: string) => Effect.Effect<Shown | End | Nothing>;
  /** Says the page is open for as long as the scope lives, and gives how the request ended. */
  readonly stay: (tab: string) => Effect.Effect<Effect.Effect<End>, void, Scope.Scope>;
  /** Hands over what the browser signed. A second answer gets the first one's end. */
  readonly answer: (
    tab: string,
    payload: Schema.Json,
  ) => Effect.Effect<End | Nothing | { readonly _tag: "invalid" }>;
  readonly decline: (tab: string) => Effect.Effect<End | Nothing>;
}

export interface Options {
  /** The only place that knows an address. */
  readonly policy: Presence.Policy;
  readonly project: ProjectId;
  /** The project's name, as people read it. */
  readonly name: string;
  readonly ledger: Ledger["Service"];
  readonly wait: Duration.Duration;
  /** How long a closed page may take to come back, so a reload survives. */
  readonly grace: Duration.Duration;
}
/** Each passkey of one person that is in now, with the Ledger's own time for it. */
export interface Held {
  readonly key: PasskeyId;
  readonly credential: string;
  readonly added: number;
}

export const approvals = (
  _options: Options,
): Effect.Effect<
  { readonly service: Approvals["Service"]; readonly pages: Pages },
  never,
  Scope.Scope
> => Effect.die(new Error("approvals are not built"));
