// Whether a turn's session can go on (ticket 4422), over a scripted agents' side. Every answer here is written from the plan's table. A session
// that is given up too early costs a new container, so whatever can pass has to be a fault and never a no.
import { expect, it } from "@effect/vitest";
import {
  CannotReopen,
  HarnessFailed,
  NoSession,
  NotOffered,
  ServersDiffer,
  SignedOut,
} from "@kalfa/agents";
import { AgentsUnavailable, UnknownTurn } from "@kalfa/agents/ledger";
import type { Summoned } from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { AgentId, AgentName, HumanId, ProjectId } from "@kalfa/identity";
import { Unreachable } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { NotListable } from "@kalfa/program/mcp";
import { Effect, Exit, Option, Redacted } from "effect";

import { resuming } from "./AgentsResume.ts";

const away = new AgentsUnavailable({
  reason: new Unreachable({ cause: Redacted.make("away") }),
});
const agent = AgentId.make("scout-1");
const human = HumanId.make("ada");
const none = { typed: null, resolved: null };
const from: Agent.Origin = {
  start: Process.Id.make("00000000-0000-4000-8000-0000000000aa"),
  work: { agent, starter: human, room: "public", role: "builder", job: "job" },
  caller: "project",
};
const summoned = (life: Summoned["life"], id: string = from.start): Summoned => ({
  life,
  request: {
    project: ProjectId.make("p"),
    name: AgentName.make("scout"),
    harness: "first",
    model: none,
    effort: none,
    human,
    agent,
  },
  started: {
    agent,
    name: Process.Name.make("ada/scout"),
    id: Process.Id.make(id),
    pid: Process.Pid.make("pid"),
  },
});

type Sides = Parameters<typeof resuming>[0];
type State = Effect.Success<ReturnType<Sides["state"]>>["_tag"];
type Life = Summoned["life"] | "nobody" | "another start" | "away";
/** What each question is answered, in order. The last answer stays. */
interface Script {
  readonly life?: readonly Life[];
  readonly state?: readonly (State | "no session" | "away")[];
  readonly reopen?: readonly (ReturnType<Sides["reopen"]> | "opened")[];
}
const run = Effect.fnUntraced(function* ({
  life = ["up"],
  state = ["closed"],
  reopen = ["opened"],
}: Script) {
  const calls: string[] = [];
  const next = <A>(name: string, all: readonly A[]) => {
    const before = calls.filter((one) => one === name).length;
    calls.push(name);
    return all[Math.min(before, all.length - 1)]!;
  };
  const resume = resuming({
    origin: (reference) =>
      reference === "ours" ? Effect.succeed(from) : Effect.fail(new NoSession()),
    summoned: (asked) =>
      Effect.suspend(() => {
        expect(asked).toEqual({ agent });
        const now = next("summoned", life);
        if (now === "away") return Effect.fail(away);
        if (now === "nobody") return Effect.succeedNone;
        return Effect.succeedSome(
          now === "another start"
            ? summoned("up", "00000000-0000-4000-8000-0000000000ab")
            : summoned(now),
        );
      }),
    state: () =>
      Effect.suspend(() => {
        const now = next("state", state);
        if (now === "no session") return Effect.fail(new NoSession());
        return now === "away" ? Effect.die(away) : Effect.succeed({ _tag: now });
      }),
    reopen: (...asked) =>
      Effect.suspend(() => {
        expect(asked).toEqual([from, "ours"]);
        const now = next("reopen", reopen);
        return now === "opened" ? Effect.void : now;
      }),
  });
  const exit = yield* Effect.exit(resume("ours"));
  const said = Exit.match(exit, {
    onSuccess: String,
    onFailure: () =>
      Option.exists(Exit.findErrorOption(exit), (error) => error._tag === "NoSession")
        ? "no session"
        : "a fault",
  });
  return { said, calls, resume };
});
const no = Effect.fail(new NoSession());

it.effect(
  "S1 the agent comes first: one that is gone for good has no session, and one that is only down is a fault before anything else is asked",
  () =>
    Effect.gen(function* () {
      for (const [life, said] of [
        ["nobody", "no session"],
        ["another start", "no session"],
        ["over", "no session"],
        ["down", "a fault"],
        ["away", "a fault"],
      ] as const) {
        const state = ["no session"] as const;
        const got = yield* run({ life: [life], state });
        expect(got, life).toMatchObject({ said, calls: ["summoned"] });
      }
      const { resume } = yield* run({});
      expect(yield* Effect.flip(resume("theirs"))).toBeInstanceOf(NoSession);
    }),
);

it.effect("S2 a session that is open goes on, and nothing is opened", () =>
  Effect.gen(function* () {
    for (const state of ["opening", "idle", "asking", "turn"] as const)
      expect(yield* run({ state: [state] }), state).toMatchObject({
        said: "true",
        calls: ["summoned", "state"],
      });
    expect((yield* run({ state: ["away"] })).said).toBe("a fault");
  }),
);

const finals = {
  CannotReopen: new CannotReopen(),
  InvalidProgram: new Program.InvalidProgram({ reason: "service", path: [] }),
  NotListable: new NotListable({ tag: "x", reason: "bad_name" }),
  NotOffered: new NotOffered({ option: "model" }),
  ServersDiffer: new ServersDiffer(),
};
const passing = {
  HarnessFailed: Effect.fail(new HarnessFailed({ operation: "start" })),
  SignedOut: Effect.fail(new SignedOut()),
  UnknownTurn: Effect.fail(new UnknownTurn()),
  AgentsUnavailable: Effect.fail(away),
  "a defect": Effect.die(new Error("ours")),
};
it.effect("S3 a closed session is opened again, once, whatever comes of it", () =>
  Effect.gen(function* () {
    const once = ["summoned", "state", "reopen"];
    expect(yield* run({})).toMatchObject({ said: "true", calls: once });
    for (const [name, error] of Object.entries(finals))
      expect(yield* run({ reopen: [Effect.fail(error)] }), name).toMatchObject({
        said: "false",
        calls: once,
      });
    for (const [name, failed] of Object.entries(passing))
      expect(yield* run({ reopen: [failed] }), name).toMatchObject({
        said: "a fault",
        calls: once,
      });
  }),
);

it.effect(
  "S4 no session counts only when the agent is there before and after it, and when it comes twice",
  () =>
    Effect.gen(function* () {
      const cases: readonly (readonly [string, Script, string])[] = [
        ["the state", { state: ["no session"] }, "no session"],
        ["the opening", { reopen: [no] }, "false"],
        ["the state, then down", { life: ["up", "down"], state: ["no session"] }, "a fault"],
        ["the opening, then down", { life: ["up", "down"], reopen: [no] }, "a fault"],
        ["the opening, then away", { life: ["up", "away"], reopen: [no] }, "a fault"],
        ["the opening, then over", { life: ["up", "over"], reopen: [no] }, "no session"],
        ["twice, then down", { life: ["up", "up", "down"], reopen: [no] }, "a fault"],
        // The agent was down for a moment between two looks.
        ["the state, once", { state: ["no session", "idle"] }, "true"],
        ["the state, once, then closed", { state: ["no session", "closed"] }, "true"],
        ["the opening, once", { reopen: [no, "opened"] }, "true"],
        // Somebody else opened it first.
        ["the opening, then open", { state: ["closed", "idle"], reopen: [no] }, "true"],
      ];
      for (const [name, script, said] of cases) expect((yield* run(script)).said, name).toBe(said);
    }),
);
