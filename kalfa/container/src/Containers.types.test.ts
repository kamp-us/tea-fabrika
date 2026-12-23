import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Scope } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import * as Container from "./index.ts";
import type { Containers, Guest, JobState, Refused, Spec, Start } from "./index.ts";

it("type: C1 only open and keep give a guest, and only a guest starts a program", () => {
  expectTypeOf<Containers["open"]>().toEqualTypeOf<
    (spec: Spec) => Effect.Effect<Guest, Refused, Scope.Scope>
  >();
  expectTypeOf<Effect.Success<ReturnType<Containers["make"]>>>().toEqualTypeOf<void>();
  expectTypeOf<Effect.Success<ReturnType<Containers["remove"]>>>().toEqualTypeOf<
    "gone" | "unsure"
  >();
  expectTypeOf<Containers["stop"]>().toEqualTypeOf<(spec: Spec) => Effect.Effect<void, Refused>>();
  expectTypeOf<keyof Containers>().toEqualTypeOf<
    "find" | "keep" | "kept" | "make" | "open" | "remove" | "stop"
  >();
  expectTypeOf<keyof typeof Container>().toEqualTypeOf<
    "HOME" | "Job" | "JobState" | "make" | "Refused" | "Spec" | "Start"
  >();
  // Something with a guest's two parts is not a guest.
  expectTypeOf<Pick<Guest, "spawner" | "read">>().not.toExtend<Guest>();
  expectTypeOf<ChildProcessSpawner.ChildProcessSpawner["Service"]>().not.toExtend<Guest>();
});

it("type: K8 a kept container gives no guest, and only a start of its own is looked at", () => {
  type Kept = ReturnType<Containers["kept"]>;
  expectTypeOf<Parameters<Containers["kept"]>>().toEqualTypeOf<[spec: Spec, start: Start]>();
  expectTypeOf<string>().not.toExtend<Start>();
  expectTypeOf<keyof Kept>().toEqualTypeOf<"look" | "run" | "stop">();
  expectTypeOf<Kept["look"]>().toEqualTypeOf<Effect.Effect<JobState, Refused>>();
  expectTypeOf<JobState["_tag"]>().toEqualTypeOf<"Ended" | "Gone" | "Idle" | "Running">();
});
