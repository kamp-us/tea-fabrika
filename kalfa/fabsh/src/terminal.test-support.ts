import { expect } from "@effect/vitest";
import { type Cause, Effect, Fiber, Option, PlatformError, Queue, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import { runWithCompletion, type Submit } from "./terminal.ts";

export const room = { project: "p", room: "r" };
export const person = { id: "first", name: "Ada", starter: "first" };
export const notice = (id: string, text = id) =>
  ({
    ...room,
    id,
    at: 0,
    text,
    senders: [person],
    _tag: "notice",
  }) as const;
export const small = { columns: 36, rows: 12 };
export const large = { columns: 100, rows: 6 };
/** Output that is no window, such as a file, has no size. */
export const unsized = { columns: 0, rows: 0 };
export const key = (name: string, ctrl = false, input?: string): Terminal.UserInput => ({
  key: { name, ctrl, meta: false, shift: false },
  input: Option.fromUndefinedOr(input),
});
export const type = (input: string) => key("", false, input);
export const clear = key("c", true);
export const eof = key("d", true);
export const enter = key("return");
export const back = key("pageup");
export const escape = key("escape");
export const strip = (s: string) => s.replaceAll(/\p{Cc}\[[\d;?]*[a-z]/giu, "");

// Read the actual bytes as cells. The generated alphabet uses one cell except for
// Han and emoji. Combining accents and joined emoji belong to their base.
export function cells(bytes: string, columns: number) {
  let cursor = 0;
  let line = "";
  const lines: string[] = [];
  for (const token of bytes.match(/\p{Cc}\[[\d;?]*[a-z]|\p{Cc}|\P{Cc}+/giu) ?? []) {
    if (token === "\r") cursor = 0;
    else if (token === "\n") {
      lines.push(line);
      line = "";
      cursor = 0;
    } else if (token.endsWith("K") && token.startsWith("\x1b")) line = "";
    else if (token.startsWith("\x1b")) {
      const n = Number(token.slice(2, -1)) || 1;
      if (token.endsWith("D")) cursor -= n;
      if (token.endsWith("C")) cursor += n;
      if (token.endsWith("G")) cursor = n - 1;
    } else {
      line += token;
      for (const { segment } of new Intl.Segmenter().segment(token)) {
        const width = /[界🌿👩]/u.test(segment) ? 2 : 1;
        if (cursor + width > columns) cursor = 0;
        cursor += width;
      }
    }
  }
  return { line, cursor, lines };
}

/** The rows a person can see: the bytes the terminal wrote, on a screen of this size. One cell for each character. */
export function pane(size: Terminal.Size) {
  let lines = [""];
  let y = 0;
  let x = 0;
  return {
    resize: (next: Terminal.Size) => {
      size = next;
    },
    write: (bytes: string) => {
      for (const token of bytes.match(/\p{Cc}\[[\d;?]*[a-z]|\p{Cc}|\P{Cc}+/giu) ?? []) {
        const n = Number(token.slice(2, -1)) || 1;
        if (token === "\r") x = 0;
        else if (token === "\n") {
          y++;
          x = 0;
          lines[y] ??= "";
        } else if (token.startsWith("\x1b[")) {
          if (token.endsWith("A")) y = Math.max(0, y - n);
          if (token.endsWith("C")) x += n;
          if (token.endsWith("D")) x = Math.max(0, x - n);
          if (token.endsWith("J")) lines = [...lines.slice(0, y), lines[y]!.slice(0, x)];
        } else
          for (const char of token) {
            if (x >= size.columns) {
              y++;
              x = 0;
            }
            const line = lines[y] ?? "";
            lines[y] = line.padEnd(x).slice(0, x) + char + line.slice(x + 1);
            x++;
          }
      }
    },
    rows: () => lines.slice(-size.rows).map((line) => line.trimEnd()),
  };
}

export const open = Effect.fnUntraced(function* (
  submit: Submit = () => Effect.succeed({ _tag: "local" }),
  {
    label = "land-7",
    destination = "",
    reader = "a",
    canPrompt = true,
    canColor = false,
    canAnimate = canPrompt,
    size = canPrompt ? small : unsized,
    /** What each frame waits for before its bytes reach the screen. */
    write = Effect.void,
    /** What each frame waits for after its bytes reached the screen. */
    written = Effect.void,
  }: {
    label?: string;
    destination?: string;
    reader?: string;
    canPrompt?: boolean;
    canColor?: boolean;
    canAnimate?: boolean;
    size?: Terminal.Size;
    write?: Effect.Effect<void>;
    written?: Effect.Effect<void>;
  } = {},
  options: Parameters<typeof runWithCompletion>[0]["preferences"] | Submit = {},
  offers?:
    | Parameters<typeof runWithCompletion<never, never>>[0]["recovered"]
    | import("./terminal.ts").Questions,
  host: Partial<Parameters<typeof runWithCompletion<never, never>>[0]> = {},
) {
  const questions = offers && "read" in offers ? offers : undefined;
  const confirmations = offers && "read" in offers ? undefined : offers;
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const rows =
    yield* Queue.unbounded<Stream.Success<Parameters<typeof runWithCompletion<never, never>>[1]>>();
  const frames = yield* Queue.unbounded<string>();
  const output: string[] = [];
  const ended: string[] = [];
  let broken = false;
  let current = size;
  const done = (name: string) =>
    Effect.sync(() => {
      ended.push(name);
    });
  const terminal = Terminal.make({
    columns: Effect.sync(() => current.columns),
    rows: Effect.sync(() => current.rows),
    size: Effect.acquireRelease(Effect.as(Queue.offer(sizes, size), sizes), () => done("sizes")),
    readInput: Effect.acquireRelease(Effect.succeed(keys), () => done("keys")),
    readLine: Effect.die("unexpected line reader"),
    display: (frame) =>
      Effect.gen(function* () {
        if (broken)
          return yield* PlatformError.badArgument({ module: "Terminal", method: "display" });
        yield* write;
        output.push(frame);
        yield* Queue.offer(frames, frame);
        yield* written;
      }),
  });
  const fiber = yield* runWithCompletion(
    {
      ...room,
      label,
      reader,
      senders: [person],
      submit,
      destination,
      ...(destination ? { membership: { joined: false, revision: 0 } } : {}),
      ...(typeof options === "function" ? { refresh: options } : { preferences: options }),
      questions,
      ...(confirmations ? { recovered: confirmations } : {}),
      ...host,
    },
    Stream.fromQueue(rows).pipe(Stream.ensuring(done("rows"))),
  ).pipe(
    Effect.provideService(Terminal.Terminal, terminal),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
      canPrompt,
      canColor,
      canAnimate,
    }),
    Effect.forkScoped,
  );
  const next = Effect.raceFirst(
    Queue.take(frames),
    Fiber.join(fiber).pipe(Effect.andThen(Effect.die("early terminal close"))),
  );
  const until = Effect.fnUntraced(function* (part: string) {
    for (;;) {
      const frame = yield* next;
      if (strip(frame).includes(part)) return frame;
    }
  });
  if (canPrompt)
    expect(strip(yield* until("> "))).toContain(label === "land-7" ? "land-7> " : "> ");
  return {
    fiber,
    ended,
    output,
    next,
    until,
    send: (...inputs: Terminal.UserInput[]) => Queue.offerAll(keys, inputs),
    resize: (size: Terminal.Size) =>
      Effect.suspend(() => {
        current = size;
        return Queue.offer(sizes, size);
      }),
    show: (...items: Stream.Success<Parameters<typeof runWithCompletion<never, never>>[1]>[]) =>
      Queue.offerAll(rows, items),
    end: Queue.end(keys),
    fail: Effect.sync(() => {
      broken = true;
    }),
  };
});

// The old ASCII edit has already reflowed when the cursor moves up and
// erases down. Keep every physical row above the erase point.
export function reflow(old: ReturnType<typeof cells>, bytes: string, columns: number) {
  const rows: string[] = [];
  for (let i = 0; i < old.line.length; i += columns) rows.push(old.line.slice(i, i + columns));
  let y = Math.min(rows.length - 1, Math.floor(old.cursor / columns));
  rows.unshift("printed");
  y++;
  for (const move of bytes.matchAll(/\p{Cc}\[(\d*)([AJ])/gu)) {
    if (move[2] === "A") y = Math.max(0, y - Number(move[1] || 1));
    else rows.splice(y);
  }
  return [...rows, cells(bytes, columns).line];
}
