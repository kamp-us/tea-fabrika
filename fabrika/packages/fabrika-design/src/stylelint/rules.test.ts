// The design package's six CSS rules, through the root stylelint config: each bad fixture fires its own rule,
// and each good one passes. The part rule's good fixture is read as the tile's stylesheet, the one its part owns.
// It holds from the repo root and from this package's folder alike.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import stylelint from "stylelint";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");

const TILE = "fabrika/packages/tuval/src/window/style.css";

const RULES = [
  "token-exists",
  "no-raw-color",
  "no-primitive-var",
  "part-token-owner",
  "motion-under-guard",
  "font-size-from-scale",
];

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
  it.each(RULES)("%s fails its bad fixture and passes its good one", async (rule) => {
    expect(await fired("bad", rule)).toContain(`fabrika/${rule}`);
    expect(await fired("good", rule, rule === "part-token-owner" ? TILE : undefined)).toEqual([]);
  });
});
