import { expectTypeOf, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Layer } from "effect";

import { Tree } from "./index.ts";

it("T1 type: a project tree requires a local Ledger transaction", () => {
  const tree = Tree.layer({
    project: ProjectId.make("project"),
    computer: Process.Place.make("here"),
    senders: [],
  });
  expectTypeOf<Layer.Services<typeof tree>>().toEqualTypeOf<Ledger>();
});
