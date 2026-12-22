#!/usr/bin/env node
/** The `kalfa` this project installs on its computers. `pnpm build:command` puts the Fabrika pack in it. */
import { runCommand } from "@kalfa/os/command";

import { programs } from "./Programs.ts";

runCommand(process.argv.slice(2), programs);
