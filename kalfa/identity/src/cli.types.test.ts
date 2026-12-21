// TY2, the `identity` command's needs: past the sites' layers it is given, it needs exactly `Membership`, `Device` and `Diagnostics`, so it cannot reach a
// file system or Secrets, and cannot write a file. Checked by the compiler (`tsc`, and the root `typecheck`), not by a test run; the `it` only names the law,
// so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import type { Command } from "effect/cli";

import type { command } from "./cli.ts";
import type { Device } from "./Device.ts";
import type { Membership } from "./Membership.ts";

// TY2. Plant: the handler yields `FileSystem.FileSystem` to write a run log (the line fails).
const commandTypes = (identity: ReturnType<typeof command>) => {
  expectTypeOf<Command.Services<typeof identity>>().toEqualTypeOf<
    Membership | Device | Diagnostics.Diagnostics
  >();
  expectTypeOf(identity.name).toEqualTypeOf<"identity">();
};

it("TY2 type: the identity command needs exactly Membership, Device and Diagnostics, past the sites it is given, so it reaches no file system and no Secrets", () => {
  // type: the compiler is the generator; this only names the law under vitest.
  expectTypeOf(commandTypes).toBeFunction();
});
