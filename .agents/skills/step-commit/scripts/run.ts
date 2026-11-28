import { homedir } from "node:os"; // edge: the home folder as the system says it, where HOME is unset
// run.ts: the commands stepcommit.ts runs, and the refusal it ends with. Today's lead tooling, run on our own laptop; it is not product.
//
//   capture   a command run to its end, its output read whole as text (git, gh, the formatter, the linter): the lead
//             scripts' own `run` (../../lead/scripts/pr/command.ts)
//   blob      one file of the index, as the bytes git holds
//   share     a command that writes to this process's own output (the commit, the signer, the publisher)
//   refuse    a line `stepcommit: <reason>` on stderr and an exit code, with nothing committed
import { Array as Arr, Effect, Schema, Stream, String as Str } from "effect";
import { ChildProcess } from "effect/process";
import { run, type Ran } from "../../lead/scripts/pr/command.ts";

/** A refusal: the line `stepcommit: <reason>` and the exit code the script ends with. */
export class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>()("Refusal", {
  reason: Schema.String,
  code: Schema.Int,
}) {}

/** A refusal with its reason, to fail with. Code 1 is the one with no meaning of its own. */
export const refuse = (reason: string, code = 1) => Refusal.make({ reason, code });

/** Where a command runs, and the environment it gets over this process's own. */
export type Given = { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> };

/** The user's home folder. */
export const home: string = homedir();

/** The words of a command named in an environment setting (a test's stub, or main's own signer); none when it is empty. */
export const words = (setting: string | undefined): ReadonlyArray<string> =>
  Arr.filter(Str.split(Str.trim(setting ?? ""), /\s+/), (word) => word !== "");

/** A command that may be missing: its run, or none when it could not start. */
export const attempt = (cmd: string, args: ReadonlyArray<string>, given: Given = {}) =>
  Effect.option(run(cmd, args, given.cwd ?? process.cwd(), given.env === undefined ? {} : { env: given.env }));

/** git, with its output read whole; it refuses when git itself cannot start. */
export const git = (...args: ReadonlyArray<string>) =>
  Effect.mapError(run("git", args, process.cwd()), () => refuse("git could not start"));

/** The NUL-separated names of a git `-z` list. */
export const names = (ran: Ran): ReadonlyArray<string> => Arr.filter(Str.split(ran.out, "\0"), (name) => name !== "");

/**
 * One file of the index as the bytes git holds, or none when the index has no such file. It reads bytes, not text, because the
 * formatter checks the index's own bytes: a read as text would change a byte that is not UTF-8.
 */
export const blob = Effect.fnUntraced(
  function* (path: string) {
    const handle = yield* ChildProcess.make("git", ["show", `:${path}`], { stdin: "ignore", stderr: "ignore" });

    const [bytes, code] = yield* Effect.all([Stream.mkUint8Array(handle.stdout), handle.exitCode], { concurrency: 2 });

    return Number(code) === 0 ? bytes : null;
  },
  Effect.scoped,
  (read) => Effect.mapError(read, () => refuse("git could not start")),
);

/** One command that shares this process's input and output, run to its end; its exit code. Refuses when it cannot start. */
export const share = Effect.fnUntraced(
  function* (cmd: string, args: ReadonlyArray<string>) {
    const handle = yield* ChildProcess.make(cmd, [...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });

    return Number(yield* handle.exitCode);
  },
  Effect.scoped,
  (command, cmd) => Effect.mapError(command, () => refuse(`${cmd} could not start`)),
);
