import { expectTypeOf, it } from "@effect/vitest";

import type { Asked, JobAsked, MentionAsked } from "./TurnRows.ts";

it("Q1 type: a mention has no ticket, and a job has one", () => {
  type Ticket = "work" | "reservation" | "about" | "person";
  expectTypeOf<Extract<keyof MentionAsked, Ticket | "job">>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof JobAsked, "post" | "session">>().toEqualTypeOf<never>();
  expectTypeOf<MentionAsked & Record<Ticket, string>>().not.toEqualTypeOf<MentionAsked>();
  expectTypeOf<Omit<JobAsked, "work">>().not.toExtend<Asked>();
  expectTypeOf<Omit<JobAsked, "reservation">>().not.toExtend<Asked>();
  expectTypeOf<Omit<MentionAsked, "post">>().not.toExtend<Asked>();
});
