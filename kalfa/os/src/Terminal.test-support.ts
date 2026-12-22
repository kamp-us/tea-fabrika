import { type Cause, Effect, Fiber, Option, Queue, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import type { network } from "./Routing.test-support.ts";
import { inTerminal, type Update } from "./Terminal.ts";

export const key = (name: string, input?: string, ctrl = false): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl, meta: false, shift: false },
});
export const enter = key("return");
export const type = (text: string) => key("", text);
export const screen = Effect.fnUntraced(function* (
  f: Pick<Effect.Success<ReturnType<typeof network>>["f"], "run">,
  shell: Parameters<typeof inTerminal>[0],
  path = "/public",
  interactive = true,
  display: number | Parameters<typeof inTerminal>[3] = 6,
  pause: (bytes: string) => Effect.Effect<void> = () => Effect.void,
  run: typeof inTerminal = inTerminal,
) {
  const rows = typeof display === "number" ? display : 6;
  const preferences = typeof display === "number" ? {} : display;
  let last = "";
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const updates = yield* Queue.unbounded<Update>();
  const frames = yield* Queue.unbounded<string>();
  const log: string[] = [];
  const output: string[] = [];
  yield* Queue.offer(sizes, { columns: 100, rows });
  const terminal = Terminal.make({
    rows: Effect.succeed(rows),
    columns: Effect.succeed(100),
    size: Effect.succeed(sizes),
    readInput: Effect.succeed(keys),
    readLine: Effect.die("line"),
    display: (frame) =>
      Effect.gen(function* () {
        output.push(frame);
        last = frame;
        log.push(...frame.split(/\r?\n/u).slice(0, -1));
        yield* Queue.offer(frames, frame);
        yield* pause(frame);
      }),
  });
  const fiber = yield* f.run(run(shell, path, Stream.fromQueue(updates), preferences)).pipe(
    Effect.provideService(Terminal.Terminal, terminal),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
      canPrompt: interactive,
      canColor: false,
      canAnimate: interactive,
    }),
    Effect.forkScoped,
  );
  const see = (part: string) =>
    Effect.raceFirst(
      Effect.gen(function* () {
        for (;;) {
          const frame = yield* Queue.take(frames);
          if (frame.includes(part)) return frame;
        }
      }),
      Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal ended early"))),
    );
  if (interactive) yield* see("> ");
  return {
    log,
    output,
    resize: (columns: number, height = rows) => Queue.offer(sizes, { columns, rows: height }),
    latest: Effect.repeat(Effect.yieldNow, { times: 300 }).pipe(Effect.map(() => last)),
    end: Queue.end(keys),
    see,
    fiber,
    wake: (update?: Update) => Queue.offer(updates, update),
    send: (...keysIn: Terminal.UserInput[]) => Queue.offerAll(keys, keysIn),
  };
});
