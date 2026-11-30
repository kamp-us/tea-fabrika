// RF4's fixture: writes a file into the home this file got, prints the home, then waits for the law's SIGTERM. It
// checks nothing itself.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { it } from "vitest";

it("writes into its home, prints it, then waits", async () => {
  writeFileSync(join(process.env.HOME ?? "", "stalls"), "written");
  console.log(`home: ${process.env.HOME}`);
  await setTimeout(50_000);
});
