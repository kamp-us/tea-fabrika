import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import { type ControlDoor, type ControlFailed, type ControlOutcome, control } from "./index.ts";

it("X9 type: a control needs the host's door", () => {
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});

it("P1 type: pause and resume use the installed door and leave exits confirmed", () => {
  type Ask = Parameters<typeof control>[0];
  expectTypeOf<import("./Control.ts").PauseRequest>().toExtend<Ask>();
  expectTypeOf<Omit<import("./Control.ts").ControlRequest, "confirmation">>().not.toExtend<Ask>();
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});

it("F14 type: a job answer is bound and still needs the installed door", () => {
  type Ask = import("./Control.ts").JobRequest;
  expectTypeOf<Ask>().toExtend<Parameters<typeof control>[0]>();
  expectTypeOf<Omit<Ask, "to">>().not.toExtend<Parameters<typeof control>[0]>();
  expectTypeOf<{ _tag: "answer" }>().not.toExtend<Ask["choice"]>();
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});

it("Type an answer names its job, and no control door takes one", () => {
  type Ask = import("./Control.ts").AnswerRequest;
  type Id = import("./Control.ts").JobRequest["to"]["id"];
  expectTypeOf<Ask["to"]["id"]>().toEqualTypeOf<Id>();
  expectTypeOf<Omit<Ask, "to">>().not.toExtend<Ask>();
  expectTypeOf<Omit<Ask, "input">>().not.toExtend<Ask>();
  expectTypeOf<Omit<Ask, "question">>().toExtend<Ask>();
  expectTypeOf<Ask>().not.toExtend<Parameters<typeof control>[0]>();
});
