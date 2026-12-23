#!/usr/bin/env node
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { computer } from "./ProjectLines.ts";

if (import.meta.main) {
  if (
    process.argv[2] === computer ||
    (process.argv[2] === "program" && process.argv[3] === "restart") ||
    (process.argv[2] === "up" && existsSync(join(homedir(), ".kalfa-mini")))
  ) {
    const { runMini } = await import("./Mini.ts");
    runMini(process.argv.slice(2));
  } else if (process.argv[2] === "program" && process.argv[3] === "fabsh") {
    const { runRoom } = await import("./RoomCommand.ts");
    runRoom(process.argv.slice(3), join(homedir(), ".kalfa-mini"));
  } else if (process.argv[2] === "up") {
    const { up } = await import("./ProjectConnection.ts");
    up(process.argv.slice(3));
  } else {
    const { run } = await import("@kalfa/cli/bin");
    run();
  }
}
