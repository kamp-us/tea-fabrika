import { lstat, unlink } from "node:fs/promises";
import { join } from "node:path";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import {
  type Cause,
  Deferred,
  Effect,
  Option,
  Predicate,
  Queue,
  Schema,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { Socket } from "effect/socket";

import { storage, strict } from "./ProjectFile.ts";

const Size = { columns: Schema.Natural, rows: Schema.Natural };
const Input = Schema.TaggedUnion({
  open: {
    ...Size,
    room: Schema.NonEmptyString,
    can: Schema.Struct({
      canPrompt: Schema.Boolean,
      canColor: Schema.Boolean,
      canAnimate: Schema.Boolean,
    }),
  },
  key: {
    input: Schema.optionalKey(Schema.String),
    key: Schema.Struct({
      name: Schema.String,
      ctrl: Schema.Boolean,
      meta: Schema.Boolean,
      shift: Schema.Boolean,
    }),
  },
  size: Size,
  end: {},
});
const Output = Schema.TaggedUnion({
  /** Start reading keys. Until then Ctrl-C still belongs to the shell. */
  keys: {},
  display: { text: Schema.String },
  line: { text: Schema.String },
  end: { failed: Schema.Boolean },
});
type Input = typeof Input.Type;
type Output = typeof Output.Type;

// One JSON value on each line. JSON escapes a line break inside a value.
const receive = <A>(socket: Socket.Socket, schema: Schema.Codec<A, unknown>) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema), strict);
  return Socket.toStream(socket).pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.mapEffect((line) => decode(line)),
  );
};
const send = (writer: Socket.Writer) => (message: Input | Output) =>
  writer.write(JSON.stringify(message) + "\n");

/** Runs a prompt for the command. A returned line says why it could not go on. */
export type Prompt<R> = (
  room: string,
  say: (line: string) => Effect.Effect<void>,
  gone: Effect.Effect<void>,
) => Effect.Effect<string | undefined, never, R>;

/** The receiver's end. When the command goes away its input ends, as Ctrl-D ends it. */
export const answer = Effect.fnUntraced(function* <R>(socket: Socket.Socket, prompt: Prompt<R>) {
  const write = send(yield* socket.writer);
  // A command that is gone cannot be told anything. Its input has ended already.
  const tell = (message: Output) => write(message).pipe(Effect.ignore);
  const opened = yield* Deferred.make<typeof Input.cases.open.Type>();
  const gone = yield* Deferred.make<void>();
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.sliding<Terminal.Size, Cause.Done>(1);
  let size: Terminal.Size = { columns: 0, rows: 0 };
  const resize = ({ columns, rows }: Terminal.Size) => {
    size = { columns, rows };
    return Queue.offer(sizes, size);
  };
  const finish = Effect.andThen(Queue.end(keys), Deferred.succeed(gone, undefined));
  yield* receive(socket, Input).pipe(
    // Keep reading past the end of input: letting go of the reader closes the socket.
    Stream.runForEach((message) =>
      Input.match(message, {
        open: (open): Effect.Effect<unknown> =>
          Effect.andThen(resize(open), Deferred.succeed(opened, open)),
        size: resize,
        key: ({ input, key }) => Queue.offer(keys, { input: Option.fromUndefinedOr(input), key }),
        end: () => finish,
      }),
    ),
    // The command closed, or sent something that is not a message. Either way it is done.
    Effect.ignore,
    Effect.andThen(finish),
    Effect.forkScoped,
  );
  const first = yield* Effect.raceFirst(
    Effect.asSome(Deferred.await(opened)),
    Effect.as(Deferred.await(gone), Option.none()),
  );
  if (Option.isNone(first)) return;
  const { room, can } = first.value;
  const terminal = Terminal.make({
    columns: Effect.sync(() => size.columns),
    rows: Effect.sync(() => size.rows),
    size: Effect.succeed(sizes),
    readInput: Effect.as(tell({ _tag: "keys" }), keys),
    readLine: Effect.fail(new Terminal.QuitError({})),
    display: (text) => tell({ _tag: "display", text }),
  });
  const why = yield* prompt(
    room,
    (text) => tell({ _tag: "line", text }),
    Deferred.await(gone),
  ).pipe(
    Effect.provideService(Terminal.Terminal, terminal),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, can),
  );
  if (why !== undefined) yield* tell({ _tag: "line", text: why });
  yield* tell({ _tag: "end", failed: why !== undefined });
}, Effect.scoped);

const enter = "\x1b[?1049h";
const leave = "\x1b[?1049l";
/** The command's end. It says `stopped` when the receiver went away without an end. */
export const show = Effect.fnUntraced(function* (
  socket: Socket.Socket,
  room: string,
  say: (line: string) => Effect.Effect<void>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor, canAnimate } = yield* TerminalCapabilities.TerminalCapabilities;
  const write = send(yield* socket.writer);
  const sizes = yield* terminal.size;
  yield* Effect.gen(function* () {
    const can = { canPrompt, canColor, canAnimate };
    yield* write({ _tag: "open", room, can, ...(yield* Queue.take(sizes)) });
    yield* Stream.fromQueue(sizes).pipe(
      Stream.runForEach(({ columns, rows }) => write({ _tag: "size", columns, rows })),
    );
  }).pipe(Effect.ignore, Effect.forkScoped);
  const type = Effect.gen(function* () {
    const keys = yield* terminal.readInput;
    yield* Stream.fromQueue(keys).pipe(
      Stream.runForEach(({ input, key: { name, ctrl, meta, shift } }) =>
        write({
          _tag: "key",
          key: { name, ctrl, meta, shift },
          ...(Option.isSome(input) ? { input: input.value } : {}),
        }),
      ),
    );
    yield* write({ _tag: "end" });
  }).pipe(Effect.ignore, Effect.forkScoped);
  const result: { end: "ended" | "failed" | "stopped" } = { end: "stopped" };
  let started = false;
  let covered = false;
  yield* receive(socket, Output).pipe(
    Stream.takeUntil((message) => message._tag === "end"),
    // What the socket ends with adds nothing: without an end message the receiver stopped.
    Stream.catch(() => Stream.empty),
    Stream.runForEach((message) =>
      Output.match(message, {
        keys: () =>
          Effect.suspend(() => {
            started = true;
            return Effect.asVoid(type);
          }),
        display: ({ text }) => {
          const last = Math.max(text.lastIndexOf(enter), text.lastIndexOf(leave));
          if (last >= 0) covered = text.startsWith(enter, last);
          return terminal.display(text);
        },
        line: ({ text }) => say(text),
        end: ({ failed }) =>
          Effect.sync(() => {
            result.end = failed ? "failed" : "ended";
          }),
      }),
    ),
  );
  // A stopped receiver may not have closed its screen. Turn off what it turned on.
  if (result.end === "stopped" && started && canPrompt)
    yield* terminal.display((covered ? leave : "") + "\x1b[?2004l\r\n");
  return result.end;
}, Effect.scoped);

const place = (folder: string) => join(folder, "room.sock");
const mine = ({ uid, mode }: { readonly uid: number; readonly mode: number }) =>
  uid === process.geteuid?.() && (mode & 0o077) === 0;
const stat = (path: string) =>
  lstat(path).catch((error: unknown) => {
    if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") return undefined;
    throw error;
  });
/**
 * File rights are what keep another account out: Node cannot ask who is at the other end.
 * The folder is the wall. Some systems ignore the socket's own mode, so it is only a second one.
 */
const find = async (folder: string) => {
  const info = await stat(folder);
  if (!info) return undefined;
  if (!info.isDirectory() || !mine(info)) throw new Error("Private folder required");
  const socket = await stat(place(folder));
  if (socket && (!socket.isSocket() || socket.uid !== info.uid))
    throw new Error("Own socket required");
  return socket;
};
const live = async (folder: string) => {
  const socket = await find(folder);
  if (socket && !mine(socket)) throw new Error("Private socket required");
  return socket;
};

/**
 * Listens in the receiver's private folder. The caller must hold the lock on the
 * receiver's history: that makes any socket already here a dead one.
 */
export const listen = Effect.fnUntraced(function* <R>(folder: string, prompt: Prompt<R>) {
  const path = place(folder);
  yield* Effect.tryPromise({
    try: async () => {
      if (await find(folder)) await unlink(path);
    },
    catch: storage,
  });
  const server = yield* NodeSocketServer.make({ path }).pipe(Effect.mapError(storage));
  yield* Effect.tryPromise({
    try: async () => {
      if (!(await live(folder))) throw new Error("Private socket required");
    },
    catch: storage,
  });
  yield* Effect.forkScoped(server.run((socket) => answer(socket, prompt)));
});

/** The receiver's socket, or nothing when no receiver has left one. */
export const reach = Effect.fnUntraced(function* (folder: string) {
  const socket = yield* Effect.tryPromise({ try: () => live(folder), catch: storage });
  return socket ? yield* NodeSocket.makeNet({ path: place(folder) }) : undefined;
});
