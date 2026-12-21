import { readFile } from "node:fs/promises";

import { NodeRuntime } from "@effect/platform-node";
import { ConnectWait } from "@kalfa/transport";
import { Console, Effect } from "effect";

import { settings } from "./HostSettings.ts";
import { localHome, openPersonal } from "./Personal.ts";
import { failed } from "./ProjectFile.ts";
import { dial } from "./ProjectTLS.ts";
import { diagnostic, type Evidence, once, run } from "./Up.ts";

// Third-party clients use the same verified connection and the same personal Ledger.
const open = Effect.fnUntraced(function* (
  input: string | undefined,
  confirmation: Evidence | undefined,
  home: string,
) {
  const config = yield* settings;
  const local = yield* openPersonal(home);
  return yield* once(local, input, dial(config.connectWait), confirmation).pipe(
    Effect.provide(ConnectWait.layer(config.connectWait)),
  );
});
export const connectProject = (input?: string, home = localHome()) => open(input, undefined, home);
// Only a separate trusted handoff can supply this record. Ordinary start never reads it.
export const confirmTrust = (input: string, confirmation: Evidence, home = localHome()) =>
  open(input, confirmation, home);

export function up(args: readonly string[]) {
  const program = Effect.gen(function* () {
    if (args.length > 1) return yield* failed("file")();
    const config = yield* settings;
    const path = args[0];
    const input =
      path === undefined
        ? undefined
        : yield* Effect.tryPromise({ try: () => readFile(path, "utf8"), catch: failed("file") });
    const local = yield* openPersonal(localHome());
    return { config, input, local };
  }).pipe(
    Effect.tapError((error) => Console.error(diagnostic(error, "the project"))),
    Effect.flatMap(({ config, input, local }) =>
      run(local, input, dial(config.connectWait), (line) => Console.log(line), config).pipe(
        Effect.provide(ConnectWait.layer(config.connectWait)),
      ),
    ),
    Effect.scoped,
  );
  NodeRuntime.runMain(program, { disableErrorReporting: true });
}
