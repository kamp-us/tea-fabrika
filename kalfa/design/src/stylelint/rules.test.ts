// The design package's six CSS rules, through the root stylelint config: each bad fixture fires its own rule,
// and each good one passes. The part rule's good fixture is read as the tile's stylesheet, the one its part owns.
// It holds from the repo root and from this package's folder alike.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..");

const TILE = "kalfa/design/src/stylelint/fixtures/good/part-token-owner.css";

/** Each rule, and how many times its bad fixture breaks it. */
const RULES = [
  ["token-exists", 4],
  ["no-raw-color", 23],
  ["no-primitive-var", 3],
  ["part-token-owner", 2],
  ["motion-under-guard", 12],
  ["font-size-from-scale", 7],
] as const;

const fired = async (side: "bad" | "good", rule: string, as?: string) => {
  const path = join(import.meta.dirname, "fixtures", side, `${rule}.css`);
  const { results } = await stylelint.lint({
    code: readFileSync(path, "utf8"),
    codeFilename: as === undefined ? path : join(ROOT, as),
    configFile: join(ROOT, "stylelint.config.ts"),
  });

  return results.flatMap((result) => result.warnings.map((warning) => warning.rule));
};

describe("the design package's CSS rules", () => {
  it.each(RULES)(
    "%s fires %i times on its bad fixture and passes its good one",
    async (rule, times) => {
      const bad = await fired("bad", rule);
      expect(bad.filter((name) => name === `fabrika/${rule}`)).toHaveLength(times);
      expect(await fired("good", rule, rule === "part-token-owner" ? TILE : undefined)).toEqual([]);
    },
  );
});
