/**
 * The live check of the Claude Code row: the shared suite, once, against the real harness in a container of its own. It takes
 * a login and eight turns, so a person starts it, and no test does with a real one. Run as a program:
 *
 *   <the login, as one JSON text> | KALFA_CONTAINER_TOOL=container node kalfa/agents/src/ClaudeCheck.test-support.ts
 *
 * from the root of the checkout. Node is started directly: a package manager around it ends it at the third Ctrl-C, and the
 * container stays. If the container service keeps its data in another folder than the usual one, start the service first:
 * the check would start it over the usual one.
 *
 * The login is what Claude Code keeps in `.credentials.json`, or in the keychain on a Mac. Without one the check has to end
 * as signed out, with no turn taken, so that is the free try to do first. An image that is already built, as
 * `name@sha256:...`, may follow the command.
 *
 * What it prints may be shown to anyone. It never holds a prompt, an answer, an error's message, a word of the container
 * tool, the login or a word of the account, and no full path of this computer. Two things hold that. `Own`, in
 * `ClaudeCheck.run.test-support.ts`, is the only text the check can say. And this file takes standard output and standard
 * error away from everything else before it loads any other code, so it imports nothing at the top but types.
 */
import type { Own } from "./ClaudeCheck.run.test-support.ts";

const write = process.stdout.write.bind(process.stdout);
/** The one way out. */
const say = (line: Own | (typeof LINES)[keyof typeof LINES]) => void write(line + "\n");
const LINES = {
  broke: "stopping: something broke outside the check. The container is removed first",
  stopped: "stopping: the container is removed first",
  failed: "FAILED: something broke outside the check",
  lost: "FAILED: the check ended before it was done. Its container may still be there with a login. Run the check again",
} as const;

/** Takes what a library writes, and says that it is written. */
const nowhere = (...args: ReadonlyArray<unknown>) => {
  const done = args.at(-1);
  if (typeof done === "function") process.nextTick(done);
  return true;
};
for (const stream of [process.stdout, process.stderr]) {
  // `console` writes through these too, also for a library that kept its functions.
  Object.assign(stream, { write: nowhere, end: nowhere });
  // Whoever reads this may be gone, and the container still has to go.
  stream.on("error", () => {});
}
// Node's own warnings go past the streams.
process.removeAllListeners("warning");
Object.assign(process, { _rawDebug: nowhere });

let stop = () => {};
let broke = false;
const broken = () => {
  if (!broke) say(LINES.broke);
  broke = true;
  stop();
};
// Without these Node prints the error with its message and paths, and is gone before the container is.
process.on("uncaughtException", broken);
process.on("unhandledRejection", broken);
let done = false;
process.on("exit", () => {
  if (!done) say(LINES.lost);
});

// Not at the top level: Node would name this file in full if such a wait never ended.
const main = async () => {
  process.exitCode = 1;
  let passed = false;
  try {
    const { program } = await import("./ClaudeCheck.run.test-support.ts");
    const running = program(say);
    stop = running.stop;
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(signal, () => {
        say(LINES.stopped);
        stop();
      });
    if (broke) stop();
    passed = await running.passed;
  } catch {
    broken();
  }
  done = true;
  if (broke) say(LINES.failed);
  process.exit(passed && !broke ? 0 : 1);
};
void main();
