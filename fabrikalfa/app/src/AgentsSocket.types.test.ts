import { expectTypeOf, it } from "@effect/vitest";
import type { NoSession } from "@kalfa/agents";
import type * as Mac from "@kalfa/agents/mac";
import type { makeTurns, Turns } from "@kalfa/agents/program";
import type { Effect } from "effect";

import type { askAgents, askProject, serveProject } from "./AgentsSocket.ts";
import type { agentTurns } from "./AgentTurns.ts";
import type { tracker } from "./Tracker.ts";

type Host = Parameters<typeof makeTurns>[1];
type Project = Effect.Success<ReturnType<typeof askProject>>;
type Answers = Parameters<typeof serveProject>[0];
type Agents = Effect.Success<ReturnType<typeof askAgents>>;
type Error<F extends (...args: never) => unknown> =
  ReturnType<F> extends Effect.Effect<unknown, infer E> ? E : never;

it("type: the turns take the asking end as their project", () => {
  expectTypeOf<Pick<Project, "admit" | "changed" | "record" | "words">>().toExtend<
    Host["project"]
  >();
  expectTypeOf<Project["lookup"]>().toExtend<Host["lookup"]>();
  type Send = Parameters<Project["send"]>[0];
  expectTypeOf<Parameters<Host["send"]>>().toExtend<[Send["receipt"], Send["message"]]>();
});
it("type: the asking end is the whole project side of an agents process, and the answering end takes it", () => {
  expectTypeOf<Pick<Project, keyof Mac.ProjectSide>>().toExtend<Mac.ProjectSide>();
  expectTypeOf<Mac.ProjectSide>().toExtend<Pick<Answers, keyof Mac.ProjectSide>>();
});
it("type: the project's own answers fit the answering end", () => {
  expectTypeOf<ReturnType<typeof agentTurns>>().toExtend<
    Pick<Answers, "admit" | "changed" | "record">
  >();
  type Files = ReturnType<ReturnType<typeof tracker>["files"]>["of"];
  expectTypeOf<Parameters<Answers["files"]>>().toEqualTypeOf<Parameters<Files>>();
  expectTypeOf<Effect.Success<ReturnType<Answers["files"]>>>().toEqualTypeOf<
    Effect.Success<ReturnType<Files>>
  >();
});
it("type: the project asks for what the agents process has", () => {
  type Issue = Effect.Success<ReturnType<typeof Mac.make>>["issue"];
  type Asked = Parameters<Agents["issue"]>[0];
  expectTypeOf<Parameters<Issue>>().toEqualTypeOf<[Asked["origin"], Asked["request"]]>();
  expectTypeOf<Parameters<Agents["call"]>>().toEqualTypeOf<Parameters<Turns["Service"]["call"]>>();
  type Mentions = Effect.Success<ReturnType<typeof Mac.make>>;
  type Named = Parameters<Agents["mention"]>[0];
  expectTypeOf<[Named["reference"], Named["origin"], Named["text"]]>().toExtend<
    Parameters<Mentions["mention"]>
  >();
  expectTypeOf<Effect.Success<ReturnType<Mentions["reply"]>>>().toExtend<
    Effect.Success<ReturnType<Agents["reply"]>>
  >();
  type Retire = Parameters<Agents["retire"]>[0];
  expectTypeOf<Parameters<Turns["Service"]["retire"]>>().toEqualTypeOf<
    [Retire["start"], Retire["how"]]
  >();
});
it("type: only these calls can say no, and waiting for a change cannot fail", () => {
  type No<F extends (...args: never) => unknown> = NoSession extends Error<F> ? true : false;
  expectTypeOf<{ [K in keyof Project]: No<Project[K]> }>().toEqualTypeOf<{
    admit: false;
    changed: false;
    record: false;
    words: true;
    lookup: true;
    allowed: true;
    summoned: false;
    refuse: false;
    files: false;
    send: false;
  }>();
  expectTypeOf<{ readonly [K in keyof Agents]: No<Agents[K]> }>().toEqualTypeOf<{
    readonly call: false;
    readonly retire: false;
    readonly issue: true;
    readonly mention: true;
    readonly reply: true;
    readonly resume: true;
  }>();
  expectTypeOf<Error<Project["changed"]>>().toEqualTypeOf<never>();
});
