import { expectTypeOf, it } from "@effect/vitest";
import type { NoSession } from "@kalfa/agents";
import type { AgentsUnavailable } from "@kalfa/agents/ledger";
import type { Host, make, Origin, SessionHome, Sessions } from "@kalfa/agents/mac";
import type { makeTurns } from "@kalfa/agents/program";
import type { Containers, Guest, Refused, Spec } from "@kalfa/container";
import type { HumanId, Membership } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import type { Process, Program } from "@kalfa/program";
import type { Effect, Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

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
  expectTypeOf<Omit<Answers, "home">>().toEqualTypeOf<
    Effect.Success<ReturnType<typeof makeTurns>>
  >();
  expectTypeOf<Exclude<keyof Turns, keyof Given>>().toEqualTypeOf<"exited">();
  expectTypeOf<
    Exclude<keyof ReturnType<Turns["open"]>, keyof ReturnType<Given["open"]>>
  >().toEqualTypeOf<"folder">();
  expectTypeOf<keyof Sessions>().toEqualTypeOf<
    "current" | "mayUse" | "containers" | "spec" | "harnesses" | "fill"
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

it("type: C5 a read of the last message is told a final no or look again, and nothing else", () => {
  type Said = Effect.Success<ReturnType<typeof make>>["said"];
  expectTypeOf<Effect.Error<ReturnType<Said>>>().toEqualTypeOf<NoSession | AgentsUnavailable>();
});
