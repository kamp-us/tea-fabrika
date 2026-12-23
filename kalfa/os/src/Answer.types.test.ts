import { expectTypeOf, it } from "@effect/vitest";
import type { Result } from "effect";

import type { answerKind, Verdict } from "./Answer.ts";
import type { Kind, settle } from "./Confirmation.ts";

it("Type a kind of question names its facts, what was shown, how it is shown and what an answer does", () => {
  type Any = Kind<{ readonly facts: string }, "out">;
  expectTypeOf<Omit<Any, "now">>().not.toExtend<Any>();
  expectTypeOf<Omit<Any, "shown">>().not.toExtend<Any>();
  expectTypeOf<Omit<Any, "display">>().not.toExtend<Any>();
  expectTypeOf<Omit<Any, "commit">>().not.toExtend<Any>();
  expectTypeOf<
    Parameters<typeof settle<{ readonly facts: string }, "out">>[2]
  >().toEqualTypeOf<Any>();
  // The one frame takes no facts that a kind left out.
  // @ts-expect-error
  type _Bare = Kind<{ readonly question: string }, "out">;
});

it("Type an answer can only show the question, refuse, or place the message its host placed", () => {
  type Placed = Result.Result<"placed", "failed">;
  type Out = ReturnType<ReturnType<typeof answerKind<Placed>>["commit"]>;
  expectTypeOf<Out>().toEqualTypeOf<Verdict | Placed | undefined>();
});
