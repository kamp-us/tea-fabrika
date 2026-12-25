#!/usr/bin/env node
/** A `kalfa` for one disposable trial, and never the installed one: that is `command.ts`. `../TRIAL.md` says how it is built. */
import { runCommand } from "@kalfa/os/command";

import { programs } from "./Programs.ts";
import { trialProcess } from "./TrialAgents.ts";

runCommand(process.argv.slice(2), programs, { agents: trialProcess }, {});
