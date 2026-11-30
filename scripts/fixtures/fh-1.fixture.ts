// TH3's fixture: prints the fabrika home this file got and writes a file into it, so a home that stays shows. It fails,
// writing nothing, when the setup gave it no fabrika home.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";

it("prints its fabrika home and writes into it", () => {
  const home = process.env.FABRIKA_HOME;

  if (home === undefined) {
    throw new Error("the setup gave this file no FABRIKA_HOME");
  }

  console.log(`fabrika home: ${home}`);
  writeFileSync(join(home, "fh-1"), "written");
});
