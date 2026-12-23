import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Program } from "@kalfa/program";
import { Console, Effect, Result, Schema } from "effect";

import { open } from "./node.ts";

/** A program that starts and says `running`, unless its start is held back. */
export const programOf = (registration: string, held = false) => {
  const declaration = Program.make("ci", {
    args: { ticket: Schema.NumberFromString },
    inputs: { "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] }) },
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    init: () => (held ? Effect.never : Effect.void),
    inputs: { "@wake": () => Effect.void },
  });
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: registration }),
  );
  return { declaration, program };
};
/** What the test hands to the process: where the project's files are, and what is installed on it. */
export interface Killed {
  readonly computer: Parameters<typeof open>[0]["computer"];
  readonly senders: Parameters<typeof open>[0]["senders"];
  readonly file: string;
  readonly authorityHome: string;
  readonly registration: string;
  readonly room: string;
  readonly version: string;
  readonly held: boolean;
  readonly port: number;
}
export const endpoint = (port: number) => ({
  name: "killed",
  hostname: "mini.local",
  bind: "127.0.0.1",
  port,
});

// The project in a process of its own, so a test can end it by force.
if (import.meta.main) {
  const { registration, room, held, port, version, ...given }: Killed = JSON.parse(
    process.argv[2]!,
  );
  const { declaration, program } = programOf(registration, held);
  Effect.gen(function* () {
    const runner = yield* open({
      ...given,
      programs: [program],
      versions: new Map([[program, version]]),
      shell: { direct: new Map([[registration, { room, version, declaration }]]) },
    } as never);
    yield* Console.log(JSON.stringify(yield* runner.gateway!.listen(endpoint(port))));
    return yield* Effect.never;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
