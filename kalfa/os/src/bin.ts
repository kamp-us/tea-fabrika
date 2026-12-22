#!/usr/bin/env node
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { computer, configure } from "./ProjectLines.ts";

if (import.meta.main) {
  if (
    process.argv[2] === computer ||
    process.argv.slice(2, 4).join(" ") === configure ||
    (process.argv[2] === "up" && existsSync(join(homedir(), ".kalfa-mini")))
  ) {
    const { runMini } = await import("./Mini.ts");
    runMini(process.argv.slice(2));
  } else if (process.argv[2] === "up") {
    const { up } = await import("./ProjectConnection.ts");
    up(process.argv.slice(3));
  } else {
    const { run } = await import("@kalfa/cli/bin");
    run();
  }
}
