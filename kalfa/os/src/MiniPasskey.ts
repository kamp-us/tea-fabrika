/** The passkey and trust commands of an installed laptop: each runs alone, and as a line in the running `kalfa up`. */
import { createInterface } from "node:readline";

import type { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ConnectWait } from "@kalfa/transport";
import { Console, Effect, Option, Schema, Stream } from "effect";

import { type Operation, Reply } from "./ApprovalWire.ts";
import { terminal, trust as trustWords } from "./ApprovalWords.ts";
import { Computer } from "./Computer.ts";
import type { Link } from "./Connection.ts";
import { settings } from "./HostSettings.ts";
import { credential, folder, profile } from "./MiniHome.ts";
import { macTrust } from "./MiniTrust.ts";
import { openLink } from "./Opener.ts";
import type { PageTrust } from "./PageTrust.ts";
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
  mac: PageTrust,
) {
  const computer = Computer.cases.personal.make({
    project,
    owner: human,
    place: Process.Place.make("personal"),
  });
  const home = yield* attachPersonal(ledger, issuer, computer, folder);
  const device = yield* credential(ledger, human, false, "os/device");
  const { connectWait } = yield* settings;
  /** One question over a connection of its own. */
  const exchange = (op: Parameters<Link["exchange"]>[0]) =>
    Effect.gen(function* () {
      const link = yield* once(home, undefined, dial(connectWait)).pipe(
        // The project itself can't be verified. That is no answer about its age.
        Effect.mapError((error) => (error.reason === "trust" ? failed("file")(error) : error)),
      );
      return yield* link.exchange(op);
    }).pipe(Effect.scoped, Effect.provide(ConnectWait.layer(connectWait)));
  const ask = (op: Operation) =>
    Effect.gen(function* () {
      const outcome = yield* exchange(op);
      if (outcome._tag === "failed")
        return yield* (outcome.reason === "unavailable" ? storage : access)();
      return yield* Schema.decodeUnknownEffect(Reply, strict)(outcome).pipe(Effect.mapError(trust));
    });
  return {
    ask,
    exchange,
    address: Effect.flatMap(history(ledger), ({ saved }) =>
      saved ? Effect.succeed(saved.file.address) : storage(),
    ),
    say: (line: string) => Console.log(line),
    open: openLink,
    project,
    device,
    ledger,
    trusted: process.platform === "darwin" ? mac.trusted : undefined,
  };
});

export const refused = Effect.catch(() => Console.log(JSON.stringify({ state: "refused" })));
/** Takes the passkey and trust lines of the running `kalfa up`. What a page may still answer runs beside the other lines. */
export const passkeyLines = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  prepared: Prepared,
) {
  const mac = macTrust(ledger);
  const prompt = passkeyPrompt(yield* prompting(ledger, prepared, mac));
  const scope = yield* Effect.scope;
  const beside = <A, E>(running: Effect.Effect<A, E>) =>
    Effect.asVoid(Effect.forkIn(refused(running), scope));
  // A project that is away now is asked again until it answers.
  const setup = prompt.setup.pipe(
    Effect.retry({ while: ({ reason }) => reason === "temporary" }),
    Effect.ignore,
    Effect.forkIn(scope),
  );
  yield* Effect.ignore(mac.report);
  yield* setup;
  return {
    leave: prompt.leave,
    /** True while the question about trust is open. It takes the next line, whatever that is. */
    asking: mac.asking,
    /** Whether this line was for the page. A word on its own is the page's code while one is asked for. */
    take: Effect.fnUntraced(function* (line: string) {
      if (mac.asking()) {
        if (yield* mac.answer(line)) yield* setup;
      } else if (line === "passkey") {
        yield* prompt.add;
        if (prompt.asking()) yield* beside(prompt.watch);
      } else if (line === "trust") yield* mac.trust;
      else if (line === "trust stop") yield* mac.stop;
      else if (line === "passkey check") yield* beside(prompt.check);
      else if (prompt.asking() && !line.includes(" ")) yield* prompt.code(line);
      else return false;
      return true;
    }),
  };
});

/** This laptop's home. The project computer holds a command key, which may never add a passkey or trust for a person. */
const own = Effect.fnUntraced(function* (refusal: string) {
  const home = yield* profile();
  if (home.intent._tag !== "mini") return home;
  yield* Console.log(refusal);
  return yield* access();
});
/** What the person types in a command that runs on its own. */
const lines = Stream.unwrap(
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => createInterface({ input: process.stdin, terminal: false })),
      (reader) =>
        Effect.sync(() => {
          reader.close();
          process.stdin.pause();
        }),
    ),
    (reader) => Stream.fromAsyncIterable(reader, storage),
  ),
);

/** `kalfa trust` and `kalfa trust stop` on their own. They need this laptop alone, so the project may be away. */
export const trustCommand = Effect.fnUntraced(function* (stopping: boolean) {
  const { ledger } = yield* own(trustWords.noDevice);
  const mac = macTrust(ledger);
  if (stopping) return yield* mac.stop;
  yield* mac.trust;
  // No line at all is no yes.
  if (mac.asking()) yield* mac.answer(Option.getOrElse(yield* Stream.runHead(lines), () => ""));
});

/** `kalfa passkey` and `kalfa passkey check` on their own. */
export const passkeyCommand = Effect.fnUntraced(function* (checking: boolean) {
  const { ledger, issuer, project, human } = yield* own(terminal.noDevice);
  const prompt = passkeyPrompt(
    yield* prompting(ledger, { project, human, issuer }, macTrust(ledger)),
  );
  if (checking) return yield* prompt.check;
  yield* prompt.add;
  if (!prompt.asking()) return;
  const typed = lines.pipe(
    Stream.takeWhile((line) => line !== "stop"),
    Stream.runForEachWhile((line) => Effect.map(prompt.code(line), prompt.asking)),
  );
  yield* Effect.raceFirst(typed, prompt.watch);
});
