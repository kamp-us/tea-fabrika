#!/usr/bin/env node
import { existsSync } from "node:fs";

import { terminal } from "./ApprovalWords.ts";
import { runMini } from "./Mini.ts";
import { folder } from "./MiniHome.ts";
import { localHome } from "./Personal.ts";
import { up } from "./ProjectConnection.ts";

const [command, ...rest] = process.argv.slice(2);
const personal = !existsSync(folder) && existsSync(localHome());
if (command === "up" && personal) {
  up(rest);
} else if (command === "passkey" && !rest.length && personal) {
  // This home holds only its computer's own key. The person's key is on the laptop they set up first.
  console.log(terminal.noDevice);
  process.exitCode = 1;
} else {
  runMini(process.argv.slice(2));
}
