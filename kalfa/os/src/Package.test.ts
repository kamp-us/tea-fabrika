import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import kernel from "@kalfa/kernel/package.json" with { type: "json" };
import { Effect, FileSystem, Path } from "effect";

import os from "../package.json" with { type: "json" };

it.effect(
  "O7 scenario: the two manifests list their core pieces and OS supplies the command and depends on Kernel",
  () =>
    Effect.gen(function* () {
      const core = ["program", "process", "message", "identity"];
      expect(kernel.kalfa.uses.toSorted()).toEqual(core.toSorted());
      expect(os.kalfa.uses.toSorted()).toEqual([...core, "ledger", "task"].toSorted());
      expect(os.dependencies).toHaveProperty("@kalfa/kernel", "workspace:*");
      for (const [name, group] of Object.entries(kernel)) {
        if (name.toLowerCase().endsWith("dependencies"))
          expect(group).not.toHaveProperty("@kalfa/os");
      }
      expect(os.bin.kalfa).toBe("./src/bin.ts");
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      expect(yield* fs.exists(path.resolve(import.meta.dirname, "..", os.bin.kalfa))).toBe(true);
    }).pipe(Effect.provide(NodeServices.layer)),
);
