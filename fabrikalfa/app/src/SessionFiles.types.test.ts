import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";

import type { tracker } from "./Tracker.ts";

type Files = ReturnType<ReturnType<typeof tracker>["files"]>;

it("type: a session is asked for with a commit, and no caller states its job", () => {
  type Given = Parameters<Files["ask"]>[3];
  expectTypeOf<{ commit: CommitId; edits: boolean }>().toExtend<Given>();
  expectTypeOf<{ edits: boolean }>().not.toExtend<Given>();
  expectTypeOf<{ commit: undefined; edits: boolean }>().not.toExtend<Given>();
  expectTypeOf<{ commit: string; edits: boolean }>().not.toExtend<Given>();
  expectTypeOf<keyof Given>().toEqualTypeOf<"commit" | "edits">();
  expectTypeOf<Parameters<Files["ask"]>["length"]>().toEqualTypeOf<5>();
});
