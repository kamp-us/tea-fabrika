// B1, CI's branch: the name the GitHub host gives a build's branch, and the build it reads back from a branch name. Pure, in memory, on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import type { BuildId } from "../Build.ts";
import { BuildId as BuildIdSchema } from "../Build.ts";
import { SEED } from "../BuildHost.test-support.ts";
import { branchTexture, buildIds, isRefName, strangeNames } from "./Branch.test-support.ts";
import * as Branch from "./Branch.ts";
import { goodPrefixes } from "./Settings.test-support.ts";

const asBuild = (text: string): BuildId => Schema.decodeUnknownSync(BuildIdSchema)(text);

const asPrefix = (text: string): Branch.BranchPrefix => Schema.decodeUnknownSync(Branch.BranchPrefix)(text);

// B1. Plant: write `.` as itself: (a) red; drop the `__` escape, so `_c` and `:` meet: (a) red; take any name under the prefix: (b) red; cut no parts:
// (a) red.
it.effect.prop(
  "B1 the branch: build(p, branch(p, b)) is Some(b) for every id and prefix; every branch is a git ref name with no part over 200 characters; every name CI never made is None",
  { drawn: branchTexture },
  ({ drawn }) =>
    Effect.sync(() => {
      const ids = buildIds(drawn);

      expect(
        ids.map((id) => id.length).toSorted((a, b) => a - b),
        "(a) ids of 1, 60 and 255 characters, and one on a part's edge",
      ).toEqual([1, 60, 255, 255]);
      expect(
        ["_", ".", ":", "-", "..", "__", "_c"].every((mark) => ids.some((id) => id.includes(mark))) &&
          ids.some((id) => id.startsWith(".")),
        "(a) the ids hold every mark of the plan's class",
      ).toBe(true);

      const names = new Map<string, string>();

      for (const prefixText of goodPrefixes(drawn)) {
        const prefix = asPrefix(prefixText);

        for (const id of ids) {
          const build = asBuild(id);
          const name = Branch.branch(prefix, build);

          expect(name.startsWith(`${prefixText}/`), `${id}: the branch is under the prefix`).toBe(true);
          expect(isRefName(name), `${id}: ${name} is a ref name git takes, each part at most 200 characters`).toBe(
            true,
          );
          expect(Option.getOrUndefined(Branch.build(prefix, name)), `${id}: read back`).toBe(id);

          const other = names.get(name);
          expect(
            other === undefined || other === `${prefixText} ${id}`,
            `${name} is the branch of one build only`,
          ).toBe(true);
          names.set(name, `${prefixText} ${id}`);
        }

        for (const strange of strangeNames(prefixText, drawn)) {
          expect(
            Option.isNone(Branch.build(prefix, strange.name)),
            `(b) ${strange.label}: ${strange.name} is not CI's`,
          ).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
