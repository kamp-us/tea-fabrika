import { readFile } from "node:fs/promises";

import { NodeRuntime } from "@effect/platform-node";
import { Process, type Program } from "@kalfa/program";
import { ConnectWait } from "@kalfa/transport";
import { Console, Effect } from "effect";

import type { Link } from "./Connection.ts";
import type { installFiles } from "./Files.ts";
import { settings } from "./HostSettings.ts";
import { localHome, openPersonal } from "./Personal.ts";
import type { Personal } from "./Preparation.ts";
import { failed } from "./ProjectFile.ts";
import { dial } from "./ProjectTLS.ts";
import { routing } from "./Routing.ts";
import { SendDoor } from "./Tree.ts";
import { diagnostic, type Evidence, once, run } from "./Up.ts";

export function connected(calls: ReturnType<typeof routing>, link: Link) {
  const { binding, submit, serve } = link;
  const remote = calls.remote(link);
  const result = (local: Program.DeliveryId) =>
    calls.result(link, local).pipe(Effect.provideService(SendDoor, calls.door));
  return { binding, submit, serve, sync: calls.sync(link), result, remote, posts: remote.posts };
}

// Third-party clients use the same verified connection and the same personal Ledger.
const open = Effect.fnUntraced(function* (
  input: string | undefined,
  confirmation: Evidence | undefined,
  home: string,
) {
  const config = yield* settings;
  const local = yield* openPersonal(home);
  const link = yield* once(local, input, dial(config.connectWait), confirmation).pipe(
    Effect.provide(ConnectWait.layer(config.connectWait)),
  );
  const { binding } = link;
  const calls = routing({
    ledger: local.ledger,
    computer: {
      project: binding.project,
      place: Process.Place.make("personal"),
      messageBytes: config.messageBytes,
    },
    root: binding.issuer,
    binding,
    senders: [binding.sender],
    programs: [],
    outgoingOnly: true,
  });
  const { submit, serve, result, posts } = connected(calls, link);
  return { binding, submit, serve, file: link.file, result, posts };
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

export function connection(
  local: Personal,
  calls: ReturnType<typeof routing>,
  shares: (link: Link) => ReturnType<Effect.Success<ReturnType<typeof installFiles>>["shares"]>,
  questions: (
    link: Link,
    room: string,
  ) => ReturnType<Effect.Success<ReturnType<typeof installFiles>>["questions"]>,
) {
  /** What a joined terminal needs from a link that is already open. */
  const join = (link: Link) => ({
    ...calls.remote(link),
    questions: (room: string) => questions(link, room),
  });
  const connect = Effect.fnUntraced(function* (input?: string) {
    const config = yield* settings;
    const link = yield* once(local, input, dial(config.connectWait)).pipe(
      Effect.provide(ConnectWait.layer(config.connectWait)),
    );
    // Only the worker can pull mail or acknowledge a saved call.
    const client = connected(calls, link);
    return {
      ...client,
      file: link.file,
      shares: shares(link),
      remote: join(link),
    };
  });
  const serve = Effect.fnUntraced(function* (
    input: string | undefined,
    output: (line: string) => Effect.Effect<void>,
  ) {
    const config = yield* settings;
    return yield* run(
      local,
      input,
      dial(config.connectWait),
      output,
      config,
      undefined,
      calls,
    ).pipe(Effect.provide(ConnectWait.layer(config.connectWait)));
  });
  const { send, status, mount, door, requests } = calls;
  return { send, status, mount, door, requests, join, connect, run: serve };
}
