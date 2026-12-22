/** The passkey commands of an installed laptop: each runs alone, and as a line in the running `kalfa up`. */
import { createInterface } from "node:readline";

import type { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ConnectWait } from "@kalfa/transport";
import { Console, Effect, Schema, Stream } from "effect";

import { type Operation, Reply } from "./ApprovalWire.ts";
import { terminal } from "./ApprovalWords.ts";
import { Computer } from "./Computer.ts";
import { settings } from "./HostSettings.ts";
import { credential, folder, profile } from "./MiniHome.ts";
import { openLink } from "./Opener.ts";
import { passkeyPrompt } from "./PasskeyPrompt.ts";
import { attachPersonal } from "./Personal.ts";
import type { Prepared } from "./Preparation.ts";
import { access, failed, storage, strict, trust } from "./ProjectFile.ts";
import { dial } from "./ProjectTLS.ts";
import { history, once } from "./Up.ts";

/** This laptop's side of the page's questions. Each has a connection of its own, so none waits for a running call. */
export const prompting = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  { project, human, issuer }: Pick<Prepared, "project" | "human" | "issuer">,
) {
  const computer = Computer.cases.personal.make({
    project,
    owner: human,
    place: Process.Place.make("personal"),
  });
  const home = yield* attachPersonal(ledger, issuer, computer, folder);
  const device = yield* credential(ledger, human, false, "os/device");
  const { connectWait } = yield* settings;
  const ask = (op: Operation) =>
    Effect.gen(function* () {
      const { exchange } = yield* once(home, undefined, dial(connectWait)).pipe(
        // The project itself can't be verified. That is no answer about its age.
        Effect.mapError((error) => (error.reason === "trust" ? failed("file")(error) : error)),
      );
      const outcome = yield* exchange(op);
      if (outcome._tag === "failed")
        return yield* (outcome.reason === "unavailable" ? storage : access)();
      return yield* Schema.decodeUnknownEffect(Reply, strict)(outcome).pipe(Effect.mapError(trust));
    }).pipe(Effect.scoped, Effect.provide(ConnectWait.layer(connectWait)));
  return {
    ask,
    address: Effect.flatMap(history(ledger), ({ saved }) =>
      saved ? Effect.succeed(saved.file.address) : storage(),
    ),
    say: (line: string) => Console.log(line),
    open: openLink,
    project,
    device,
    ledger,
  };
});

export const refused = Effect.catch(() => Console.log(JSON.stringify({ state: "refused" })));
/** Takes the passkey lines of the running `kalfa up`. What a page may still answer runs beside the other lines. */
export const passkeyLines = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  prepared: Prepared,
) {
  const prompt = passkeyPrompt(yield* prompting(ledger, prepared));
  const scope = yield* Effect.scope;
  const beside = <A, E>(running: Effect.Effect<A, E>) =>
    Effect.asVoid(Effect.forkIn(refused(running), scope));
  // A project that is away now is asked again until it answers.
  yield* prompt.setup.pipe(
    Effect.retry({ while: ({ reason }) => reason === "temporary" }),
    Effect.ignore,
    Effect.forkIn(scope),
  );
  return {
    leave: prompt.leave,
    /** Whether this line was for a passkey. A word on its own is the page's code while one is asked for. */
    take: Effect.fnUntraced(function* (line: string) {
      if (line === "passkey") {
        yield* prompt.add;
        if (prompt.asking()) yield* beside(prompt.watch);
      } else if (line === "passkey check") yield* beside(prompt.check);
      else if (prompt.asking() && !line.includes(" ")) yield* prompt.code(line);
      else return false;
      return true;
    }),
  };
});

/** `kalfa passkey` and `kalfa passkey check` on their own. */
export const passkeyCommand = Effect.fnUntraced(function* (checking: boolean) {
  const { ledger, issuer, intent, project, human } = yield* profile();
  // The project computer holds a command key, which may never add a passkey.
  if (intent._tag === "mini") {
    yield* Console.log(terminal.noDevice);
    return yield* access();
  }
  const prompt = passkeyPrompt(yield* prompting(ledger, { project, human, issuer }));
  if (checking) return yield* prompt.check;
  yield* prompt.add;
  if (!prompt.asking()) return;
  const lines = yield* Effect.acquireRelease(
    Effect.sync(() => createInterface({ input: process.stdin, terminal: false })),
    (reader) =>
      Effect.sync(() => {
        reader.close();
        process.stdin.pause();
      }),
  );
  const typed = Stream.fromAsyncIterable(lines, storage).pipe(
    Stream.takeWhile((line) => line !== "stop"),
    Stream.runForEachWhile((line) => Effect.map(prompt.code(line), prompt.asking)),
  );
  yield* Effect.raceFirst(typed, prompt.watch);
});
