import { homedir } from "node:os"; // edge: the home folder as the system says it, where HOME is unset
// run.ts: the commands stepcommit.ts runs, and the refusal it ends with. Today's lead tooling, run on our own laptop; it is not product.
//
//   capture   a command run to its end, its output read whole (git, gh, the formatter, the linter)
//   share     a command that writes to this process's own output (the commit, the signer, the publisher)
//   refuse    a line `stepcommit: <reason>` on stderr and an exit code, with nothing committed
import { Array as Arr, Effect, Schema, Stream, String as Str } from "effect";
import { ChildProcess } from "effect/process";

/** A refusal: the line `stepcommit: <reason>` and the exit code the script ends with. */
export class Refusal extends Schema.TaggedError<Refusal, { readonly brand: unique symbol }>()("Refusal", {
  reason: Schema.String,
  code: Schema.Int,
}) {}

/** A refusal with its reason, to fail with. Code 1 is the one with no meaning of its own. */
export const refuse = (reason: string, code = 1) => Refusal.make({ reason, code });

/** What one command left: its stdout and stderr as bytes, and its exit code. */
export type Ran = { readonly out: Uint8Array; readonly err: Uint8Array; readonly code: number };

/** Where a command runs, and the environment it gets over this process's own. */
export type Given = { readonly cwd?: string; readonly env?: Readonly<Record<string, string>> };

export const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

/** The user's home folder. */
export const home: string = homedir();

/** The words of a command named in an environment setting (a test's stub, or main's own signer); none when it is empty. */
export const words = (setting: string | undefined): ReadonlyArray<string> =>
  Arr.filter(Str.split(Str.trim(setting ?? ""), /\s+/), (word) => word !== "");

/** One command run to its end with its output read whole; it fails when the command cannot start. */
const capture = Effect.fnUntraced(function* (cmd: string, args: ReadonlyArray<string>, given: Given = {}) {
  const handle = yield* ChildProcess.make(cmd, [...args], {
    stdin: "ignore",
    ...(given.cwd === undefined ? {} : { cwd: given.cwd }),
    ...(given.env === undefined ? {} : { env: given.env, extendEnv: true }),
  });

  const [out, err, code] = yield* Effect.all(
    [Stream.mkUint8Array(handle.stdout), Stream.mkUint8Array(handle.stderr), handle.exitCode],
    { concurrency: 3 },
  );

  return { out, err, code: Number(code) } satisfies Ran;
}, Effect.scoped);

/** A command that may be missing: its run, or none when it could not start. */
export const attempt = (cmd: string, args: ReadonlyArray<string>, given: Given = {}) =>
  Effect.option(capture(cmd, args, given));

/** One command that shares this process's input and output, run to its end; its exit code. Refuses when it cannot start. */
export const share = Effect.fnUntraced(
  function* (cmd: string, args: ReadonlyArray<string>) {
    const handle = yield* ChildProcess.make(cmd, [...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" });

    return Number(yield* handle.exitCode);
  },
  Effect.scoped,
  (run, cmd) => Effect.mapError(run, () => refuse(`${cmd} could not start`)),
);

/** git, with its output read whole; it refuses when git itself cannot start. */
export const git = (...args: ReadonlyArray<string>) =>
  Effect.mapError(capture("git", args), () => refuse("git could not start"));

/** The NUL-separated names of a git `-z` list. */
export const names = (ran: Ran): ReadonlyArray<string> =>
  Arr.filter(Str.split(decode(ran.out), "\0"), (name) => name !== "");

/** A command's output as text. */
export const text = (ran: Ran): string => decode(ran.out);
