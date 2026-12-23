#!/usr/bin/env node
/** The `kalfa` this project installs on its computers. `pnpm build:command` puts the Fabrika pack in it. */
import { runCommand } from "@kalfa/os/command";

import { agentsProcess } from "./AgentsCommand.ts";
import { buildProcess, cancelBuild } from "./BuildCommand.ts";
import { programs } from "./Programs.ts";

// Each key is the word a person types: `kalfa project serve builds`, `kalfa project serve agents`, and `kalfa project cancel build BUILD`.
runCommand(
  process.argv.slice(2),
  programs,
  { builds: buildProcess, agents: agentsProcess },
  { build: cancelBuild },
);
