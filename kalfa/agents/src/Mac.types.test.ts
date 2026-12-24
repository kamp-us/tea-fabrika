import { expectTypeOf, it } from "@effect/vitest";
import type { Harness, NoSession } from "@kalfa/agents";
import type { AgentsUnavailable } from "@kalfa/agents/ledger";
import type {
  Host,
  Local,
  make,
  makeApart,
  Origin,
  projectSide,
  ProjectSide,
  SessionHome,
  Sessions,
} from "@kalfa/agents/mac";
import type { makeTurns } from "@kalfa/agents/program";
import type { Containers, Guest, Refused, Spec } from "@kalfa/container";
import type { HumanId, Membership } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import type { Process, Program } from "@kalfa/program";
import { Effect, type Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import type { ChatGuest, check } from "./internal/chat.ts";
import type { guard, guardApart } from "./mac/guard.ts";

type Turns = Parameters<typeof makeTurns>[1];
type Answers = Effect.Success<ReturnType<typeof make>>;

it("type: M1 the Mac entry needs host authority and containers, and nobody hands it a place", () => {
  type RequiredServices =
    | Membership
    | Process
    | Ledger
    | ChildProcessSpawner.ChildProcessSpawner
    | Scope.Scope;
  type Given = Host<Program.Declaration, unknown>;
  expectTypeOf<Parameters<typeof make>>().toEqualTypeOf<[Ledger["Service"], Given, Sessions]>();
  expectTypeOf<ReturnType<typeof make>>().toEqualTypeOf<
    Effect.Effect<Answers, NoSession, RequiredServices>
  >();
  // Only `finish` closes a session, so the call that does it stays inside.
  expectTypeOf<Omit<Answers, "home" | "finish" | "kept">>().toEqualTypeOf<
    Omit<Effect.Success<ReturnType<typeof makeTurns>>, "release">
  >();
  expectTypeOf<Exclude<keyof Turns, keyof Given>>().toEqualTypeOf<"exited">();
  expectTypeOf<
    Exclude<keyof ReturnType<Turns["open"]>, keyof ReturnType<Given["open"]>>
  >().toEqualTypeOf<"folder">();
  expectTypeOf<keyof Sessions>().toEqualTypeOf<
    "current" | "mayUse" | "containers" | "spec" | "harnesses" | "fill" | "unpublished"
  >();
  expectTypeOf<keyof Effect.Success<ReturnType<Sessions["current"]>>>().toEqualTypeOf<
    "refuse" | "origin" | "senders" | "owner" | "payer"
  >();
  expectTypeOf<Sessions["containers"]>().toEqualTypeOf<Containers>();
  expectTypeOf<keyof Sessions["spec"]>().toEqualTypeOf<"image" | "size" | "cpus" | "memory">();
  expectTypeOf<Pick<Spec, "image">>().toExtend<Sessions["spec"]>();
});

it("type: M1 a session home is two folders and one way to read, given to fill, sign-in and the app", () => {
  type Read<E> = (...args: Parameters<Guest["read"]>) => Effect.Effect<Uint8Array, E>;
  expectTypeOf<SessionHome>().toEqualTypeOf<{
    readonly folder: string;
    readonly scratch: string;
    readonly read: Read<Refused>;
  }>();
  expectTypeOf<Sessions["fill"]>().toEqualTypeOf<
    (origin: Origin, home: SessionHome) => Effect.Effect<void, NoSession | Refused>
  >();
  expectTypeOf<NonNullable<Sessions["harnesses"][string]["signIn"]>>().toEqualTypeOf<
    (
      home: SessionHome,
      who: { readonly origin: Origin; readonly owner: HumanId },
    ) => Effect.Effect<void, NoSession | Refused>
  >();
  expectTypeOf<Answers["home"]>().toEqualTypeOf<
    (origin: Origin) => Effect.Effect<SessionHome<Refused | NoSession>, NoSession>
  >();
});

it("type: K5 a chat row holds nothing, only the check makes a chat's guest, and its start takes nothing", () => {
  type Row = Local["harnesses"][string];
  expectTypeOf<{ readonly chat: true }>().toExtend<Row>();
  expectTypeOf<{ readonly harness: Harness }>().toExtend<Row>();
  // A whole object, since a union takes any property of any of its members in a literal.
  const start: Harness["start"] = () => Effect.die("never");
  // @ts-expect-error a chat row names no program
  const withProgram: Row = { chat: true, harness: { start } };
  // @ts-expect-error a chat row has no sign-in
  const withSignIn: Row = { chat: true, signIn: () => Effect.void };
  // @ts-expect-error a chat row has no folder and no image
  const withImage: Row = { chat: true, image: "x" };
  // @ts-expect-error a row is a chat or it is not
  const neither: Row = { chat: false };
  // @ts-expect-error nobody but the check makes one
  const byHand: ChatGuest = { start: Effect.never };
  expectTypeOf([withProgram, withSignIn, withImage, neither, byHand]).toBeArray();
  // Not a function: there is nowhere to give it a command, a folder or a variable.
  expectTypeOf<ChatGuest["start"]>().toExtend<Effect.Effect<unknown, unknown, Scope.Scope>>();
  expectTypeOf<ChatGuest["start"]>().not.toBeFunction();
  expectTypeOf<keyof Omit<ChatGuest, "start">>().toExtend<symbol>();
  // The check asks nothing of whoever runs it, so there is no service that could hold another value.
  expectTypeOf<Effect.Services<ReturnType<typeof check>>>().toEqualTypeOf<never>();
  // Whoever puts it to use hands it nothing either.
  expectTypeOf<Parameters<typeof guard>["length"]>().toEqualTypeOf<3>();
  expectTypeOf<Parameters<typeof guardApart>["length"]>().toEqualTypeOf<4>();
  expectTypeOf<Parameters<typeof check>>().toEqualTypeOf<[selected: string]>();
});

it("type: S7 finish says removed or why the home stays, and kept gives what finish takes", () => {
  type Leftover = "commits" | "changes" | "branches" | "unread";
  type Finished =
    | { readonly _tag: "removed" }
    | { readonly _tag: "kept"; readonly why: Leftover | Refused["reason"] | "open" };
  expectTypeOf<Sessions["unpublished"]>().toEqualTypeOf<
    (origin: Origin, home: SessionHome) => Effect.Effect<Leftover | undefined, Refused>
  >();
  expectTypeOf<Answers["finish"]>().toEqualTypeOf<
    (origin: Origin) => Effect.Effect<Finished, NoSession | AgentsUnavailable>
  >();
  expectTypeOf<Answers["kept"]>().toEqualTypeOf<
    Effect.Effect<readonly Origin[], AgentsUnavailable>
  >();
});

it("type: C5 a read of the last message is told a final no or look again, and nothing else", () => {
  type Said = Effect.Success<ReturnType<typeof make>>["said"];
  expectTypeOf<Effect.Error<ReturnType<Said>>>().toEqualTypeOf<NoSession | AgentsUnavailable>();
});

it("type: A1 an agents process of its own needs nothing of the project but its three answers", () => {
  type Apart = Effect.Success<ReturnType<typeof makeApart>>;
  type Given = Host<Program.Declaration, unknown>;
  expectTypeOf<Parameters<typeof makeApart>>().toEqualTypeOf<
    [Ledger["Service"], Given, Local, ProjectSide]
  >();
  // No Ledger, no Membership and no Process: this process has none of the project's.
  expectTypeOf<Effect.Services<ReturnType<typeof makeApart>>>().toEqualTypeOf<
    ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >();
  expectTypeOf<Effect.Services<ReturnType<Apart["reopen"]>>>().toEqualTypeOf<never>();
  expectTypeOf<Effect.Services<ReturnType<Answers["reopen"]>>>().toEqualTypeOf<Process>();
  expectTypeOf<Omit<Apart, "reopen">>().toEqualTypeOf<Omit<Answers, "reopen">>();
  expectTypeOf<keyof ProjectSide>().toEqualTypeOf<"allowed" | "summoned" | "refuse">();
  expectTypeOf<Exclude<keyof Sessions, keyof Local>>().toEqualTypeOf<"current" | "mayUse">();
  // The project's half is where the project is, and reads all three there.
  expectTypeOf<Effect.Services<ReturnType<typeof projectSide>>>().toEqualTypeOf<
    Ledger | Membership | Process
  >();
  expectTypeOf<Effect.Success<ReturnType<typeof projectSide>>>().toEqualTypeOf<
    Omit<ProjectSide, "refuse">
  >();
});
