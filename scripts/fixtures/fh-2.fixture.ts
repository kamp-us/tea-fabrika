// TH3's fixture: prints the fabrika home this file got and writes a file into it, so a home that stays shows. It
// checks nothing itself.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";

it("prints its fabrika home and writes into it", () => {
  console.log(`fabrika home: ${process.env.FABRIKA_HOME}`);
  writeFileSync(join(process.env.FABRIKA_HOME ?? "", "fh-2"), "written");
});
