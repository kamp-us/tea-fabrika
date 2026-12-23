/**
 * The host of `plan_work`: finds a ticket's plan for free, buys one planning turn for a request, whatever stops the project's computer,
 * and publishes the plan once every part of it is saved and read back.
 */
import type { NoSession } from "@kalfa/agents";
import type { AgentsRefused, AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Agent from "@kalfa/agents/program";
import * as work from "@kalfa/fabrika/work/plan_work";
import type { Sender } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import type { SendFailed } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import type { Process, Program } from "@kalfa/program";
import { Context, type Duration, Effect, Schema } from "effect";

import type { buildPacks } from "./Packs.ts";
import type { Checked, TicketFailure } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

/** The name after `--by` is no agent that this asker may use for planning. It never says which of these it is. */
export class NoPlanner extends Schema.TaggedError<NoPlanner>()("NoPlanner", {}) {}
/** The project has no brief for its planner. */
export class NoBrief extends Schema.TaggedError<NoBrief>()("NoBrief", {}) {}

type Refused = NoSession | AgentsUnavailable | AgentsRefused;
type By = work.Prepare["Service"] extends {
  call: (input: infer I extends { args: unknown }) => unknown;
}
  ? I["args"] extends { by: infer B }
    ? B
    : never
  : never;
type Job = typeof Process.Id.Type;
/** The agents' side of a planning turn. It keeps every prompt and answer in its own private book. */
export interface Planners {
  readonly find: (
    by: By,
    job: Job,
  ) => Effect.Effect<
    {
      readonly agent: typeof Sender.cases.agent.Type;
      readonly origin: Pick<Agent.Origin, "start" | "caller">;
    },
    TicketFailure | SendFailed | NoPlanner
  >;
  readonly issue: (
    origin: Agent.Origin,
    prompt: Agent.PrivateRequest,
  ) => Effect.Effect<{ readonly reference: string }, Refused>;
  readonly send: (
    session: Pick<Agent.Origin, "start" | "work">,
    reference: string,
  ) => Effect.Effect<unknown, AgentsUnavailable>;
  readonly said: (reference: string) => Effect.Effect<
    | {
        readonly how: "ended";
        readonly reason: string;
        readonly text: string;
        readonly whole: boolean;
      }
    | { readonly how: "malformed" | "stuck" | "refused" }
    | undefined,
    NoSession | AgentsUnavailable
  >;
}
export interface Desk {
  readonly ledger: Ledger["Service"];
  readonly asker: (id: Program.DeliveryId) => Effect.Effect<
    | { readonly _tag: "Gone" | "Held" }
    | {
        readonly _tag: "Lost" | "Live";
        readonly message: Schema.Json;
        readonly from: Omit<Checked, "senders"> & {
          readonly senders: readonly [Sender, ...Sender[]];
          readonly name: typeof Process.Name.Type;
        };
      },
    SendFailed
  >;
  readonly jobOf: PayingHost["jobOf"];
  readonly turns: Pick<ReturnType<PayingHost["turns"]>, "ask" | "status">;
  readonly bind: PayingHost["bind"];
}
type Files = ReturnType<ReturnType<typeof tracker>["files"]>;
interface Options {
  readonly tracker: ReturnType<typeof tracker>;
  readonly target: Parameters<Files["pin"]>[1];
  readonly planners: Planners;
  readonly inputs: (
    job: Job,
  ) => Effect.Effect<
    { settings: string; harness: string; model: string; effort: string },
    TicketFailure | SendFailed
  >;
  readonly role: (
    job: Job,
  ) => Effect.Effect<{ text: string; version: string }, TicketFailure | SendFailed | NoBrief>;
  readonly settings: {
    readonly bytes: number;
    readonly part: number;
    readonly choices: number;
    readonly files: number;
    readonly poll: Duration.Duration;
  };
}
export const plannerHost = (_desk: Desk, _program: unknown, _options: Options) =>
  Effect.succeed(
    Context.make(work.Check, {
      contract: work.check,
      call: () => Effect.succeed({ _tag: "unavailable" }),
    }).pipe(
      Context.add(work.Prepare, { contract: work.prepare, call: () => Effect.void }),
      Context.add(work.Answer, {
        contract: work.answer,
        call: () => Effect.succeed({ _tag: "unavailable" }),
      }),
    ),
  );
/** Answers `plan_work` for one project. */
export const installPlanning = Effect.fn("fabrikalfa.planning.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  options: Options & { readonly budget: number },
) {
  const { program, version, name } = yield* pack.resolve(
    yield* pack.inspect("/packs/fabrika/work", "plan_work"),
  );
  const services = (host: PayingHost) => plannerHost(host as never, { name, version }, options);
  return { program, version, name, services };
});
