#!/usr/bin/env node
import { existsSync } from "node:fs";

import { runMini } from "./Mini.ts";
import { folder } from "./MiniHome.ts";
import { localHome } from "./Personal.ts";
import { up } from "./ProjectConnection.ts";

if (process.argv[2] === "up" && !existsSync(folder) && existsSync(localHome())) {
  up(process.argv.slice(3));
} else {
  runMini(process.argv.slice(2));
}
