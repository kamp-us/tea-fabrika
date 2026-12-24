// What of the Fabrika pack an installed project leaves out, as `kalfa project serve` names it.
import { expect } from "@effect/vitest";

/** The first lines of `serve`, whole and in this order, each time. */
export const leftOut = ["build", "land"].map((script) => ({
  state: "unloaded",
  program: "/packs/fabrika/" + script,
  reason:
    'It names a role with "use @config". This kalfa cannot start such a script. It needs a later kalfa.',
}));

/** The lines for the three programs that make and follow changes, in a project that lacks this. */
export const without = (what: string, todo: string) =>
  ["changerequest", "deliver", "work/read_change_request"].map((path) => ({
    state: "unloaded",
    program: "/packs/fabrika/" + path,
    reason: `${what}. To use ${path.split("/").at(-1)}, ${todo}.`,
  }));
/** The same lines in a project whose file has the jobs alone. */
export const noChanges = without(
  "The project's file lacks ci.local.commands, codehost.rules and codehost.accounts",
  "add them to kalfa.toml",
);
interface Opened {
  readonly ask: (line: string) => Promise<string>;
  readonly said: readonly unknown[];
}
/** Reads those lines, and nothing else, as the next ones of a project that opens. */
export const changesLeftOut = async ({ ask, said }: Opened) => {
  for (const line of noChanges) {
    await ask("");
    expect(said.at(-1)).toEqual(line);
  }
};

/** Opens the project and reads those lines. The caller reads the next one, so one more left out fails there. */
export const serve = async <Project extends Opened>(
  {
    service,
  }: {
    readonly service: (home: string, line: string, state: string) => Promise<Project>;
  },
  home: string,
  line: string,
) => {
  const project = await service(home, line, "unloaded");
  while (project.said.length < leftOut.length) await project.ask("");
  expect(project.said).toEqual(leftOut);
  return project;
};
