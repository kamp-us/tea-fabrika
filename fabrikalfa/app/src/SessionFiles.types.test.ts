import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";

import type { turnFor } from "./AgentTurns.ts";
import type { Version } from "./RoleBriefs.ts";
import type { tracker } from "./Tracker.ts";

type Files = ReturnType<ReturnType<typeof tracker>["files"]>;

it("type: a session is asked for with a commit, and no caller states its job", () => {
  type Given = Parameters<Files["ask"]>[3];
  expectTypeOf<{ commit: CommitId; edits: boolean; roleBrief: Version | null }>().toExtend<Given>();
  expectTypeOf<{ edits: boolean; roleBrief: null }>().not.toExtend<Given>();
  expectTypeOf<{ commit: undefined; edits: boolean; roleBrief: null }>().not.toExtend<Given>();
  expectTypeOf<{ commit: string; edits: boolean; roleBrief: null }>().not.toExtend<Given>();
  expectTypeOf<keyof Given>().toEqualTypeOf<"commit" | "edits" | "roleBrief">();
  expectTypeOf<Parameters<Files["ask"]>["length"]>().toEqualTypeOf<5>();
});

// Plants: make `roleBrief` optional in `ask`; make it optional in `turnFor`; take any string for a version.
it("A12 type: no session and no turn is asked for without a decision on its role brief", () => {
  type Given = Parameters<Files["ask"]>[3];
  expectTypeOf<{ commit: CommitId; edits: boolean }>().not.toExtend<Given>();
  expectTypeOf<{ commit: CommitId; edits: boolean; roleBrief: undefined }>().not.toExtend<Given>();
  expectTypeOf<{ commit: CommitId; edits: boolean; roleBrief: string }>().not.toExtend<Given>();
  // A paid turn is always one of a role.
  expectTypeOf<Parameters<typeof turnFor>["length"]>().toEqualTypeOf<3>();
  expectTypeOf<Parameters<typeof turnFor>[2]>().toEqualTypeOf<Version>();
});
