import { compile, type Compiled } from "../compile.ts";
import type { Declarations } from "../data.ts";
import askFirst from "../landing/ask_first.fab";
import caller from "../landing/check_after_land.fab";
import land from "../landing/land.fab";
import missingInput from "../landing/missing_input.fab";
import { programs, landArgs } from "../landing/programs.ts";
import repair from "../landing/repair.fab";
import wrongRoute from "../landing/wrong_route.fab";

export { programs };

export interface Scenario {
  readonly label: string;
  readonly note: string;
  readonly name: string;
  readonly source: string;
  readonly args: Readonly<Record<string, string>>;
  readonly importedSource?: string;
}

export const scenarios: readonly Scenario[] = [
  {
    label: "Ask on first review",
    note: "Proposed spelling. The first request for changes asks for human notes.",
    name: "land",
    source: askFirst,
    args: landArgs,
  },
  {
    label: "Current guide",
    note: "The current land.fab fixes twice automatically. The third review asks for human notes.",
    name: "land",
    source: land,
    args: landArgs,
  },
  {
    label: "Rename the reply",
    note: "The public reply is now repair. It still reaches builder.fix.",
    name: "land",
    source: repair,
    args: landArgs,
  },
  {
    label: "Wrong destination",
    note: "journal.write accepts notes too. The compiler rejects it because it cannot answer builder.fix.",
    name: "land",
    source: wrongRoute,
    args: landArgs,
  },
  {
    label: "Missing reply",
    note: "Without a public reply for builder.fix, nobody can answer its question.",
    name: "land",
    source: missingInput,
    args: landArgs,
  },
  {
    label: "Nested caller",
    note: "The current guide's caller forwards its own fix to t7.fix, which reaches builder.fix inside land.fab.",
    name: "check_after_land",
    source: caller,
    args: {},
    importedSource: land,
  },
];

export interface Compilation {
  readonly result: Compiled;
  readonly registry: Declarations;
  readonly imported?: Compiled;
}

export function compileScenario(scenario: Scenario, source: string): Compilation {
  if (scenario.importedSource === undefined)
    return { result: compile(scenario.name, source, programs, scenario.args), registry: programs };

  const imported = compile("land", scenario.importedSource, programs, landArgs);
  const registry = { ...programs, land: imported.visible };
  return { result: compile(scenario.name, source, registry, scenario.args), registry, imported };
}
