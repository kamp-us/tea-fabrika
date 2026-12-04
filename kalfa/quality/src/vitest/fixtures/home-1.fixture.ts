// RF3's fixture: prints the home this file got and writes a file into it, so a home that stays shows. It checks
// nothing itself.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";

it("prints its home and writes into it", () => {
  console.log(`home: ${process.env.HOME}`);
  writeFileSync(join(process.env.HOME ?? "", "home-1"), "written");
});
