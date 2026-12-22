import { createHash } from "node:crypto";
import { lstat, unlink } from "node:fs/promises";
import { join, relative } from "node:path";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import {
  type Cause,
  Deferred,
  Effect,
  Fiber,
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
    /** Where the command runs. A file name typed at the prompt starts here. */
    folder: Schema.NonEmptyString,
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

/**
 * A command can meet a receiver left running from another build. The command says this first,
 * alone on its line, and a receiver that would say something else ends the prompt there.
 * It comes from the messages themselves, so changing one always changes it.
 */
export const version = createHash("sha256")
  .update(JSON.stringify([Input, Output].map((schema) => Schema.toJsonSchemaDocument(schema))))
  .digest("hex");
// Another build may say more on this line, but always this.
const Hello = Schema.fromJsonString(Schema.Struct({ version: Schema.Literal(version) }));

// One JSON value on each line. JSON escapes a line break inside a value.
const lines = (socket: Socket.Socket) =>
  Socket.toStream(socket).pipe(Stream.decodeText(), Stream.splitLines);
const reader = <A>(schema: Schema.Codec<A, unknown>) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(schema), strict);
const send = (writer: Socket.Writer) => (message: Input | Output | typeof Hello.Type) =>
  writer.write(JSON.stringify(message) + "\n");

/** Runs a prompt for the command. A returned line says why it could not go on. */
export type Prompt<R> = (
  asked: { readonly room: string; readonly folder: string },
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
  const decode = reader(Input);
  const greet = Schema.decodeUnknownEffect(Hello);
  let greeted = false;
  yield* lines(socket).pipe(
    Stream.filterEffect((line) => {
      if (greeted) return Effect.succeed(true);
      greeted = true;
      return Effect.as(greet(line), false);
    }),
    Stream.mapEffect((line) => decode(line)),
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
  const { room, folder, can } = first.value;
  const terminal = Terminal.make({
    columns: Effect.sync(() => size.columns),
    rows: Effect.sync(() => size.rows),
    size: Effect.succeed(sizes),
    readInput: Effect.as(tell({ _tag: "keys" }), keys),
    readLine: Effect.fail(new Terminal.QuitError({})),
    display: (text) => tell({ _tag: "display", text }),
  });
  const why = yield* prompt(
    { room, folder },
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
  asked: { readonly room: string; readonly folder: string },
  say: (line: string) => Effect.Effect<void>,
) {
  const terminal = yield* Terminal.Terminal;
  const { canPrompt, canColor, canAnimate } = yield* TerminalCapabilities.TerminalCapabilities;
  const write = send(yield* socket.writer);
  const sizes = yield* terminal.size;
  yield* Effect.gen(function* () {
    const can = { canPrompt, canColor, canAnimate };
    const { room, folder } = asked;
    yield* write({ version });
    yield* write({ _tag: "open", room, folder, can, ...(yield* Queue.take(sizes)) });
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
  const decode = reader(Output);
  yield* lines(socket).pipe(
    Stream.mapEffect((line) => decode(line)),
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

const name = "room.sock";
const place = (folder: string) => join(folder, name);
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
  // A socket's path has room for about 100 bytes, and a home folder can be longer. The receiver
  // stays in its home folder, and from there the path is short.
  const near = relative(process.cwd(), path);
  const server = yield* NodeSocketServer.make({
    path: near.length < path.length ? near : path,
  }).pipe(Effect.mapError(storage));
  yield* Effect.tryPromise({
    try: async () => {
      if (!(await live(folder))) throw new Error("Private socket required");
    },
    catch: storage,
  });
  const tabs = new Map<NodeSocket.NetSocket["Service"], Fiber.Fiber<unknown, unknown>>();
  yield* Effect.forkScoped(
    server.run((socket) =>
      Effect.withFiber((fiber) =>
        Effect.gen(function* () {
          // The server gives each handler its connection, which its type does not say.
          const tab = Option.getOrThrow(yield* Effect.serviceOption(NodeSocket.NetSocket));
          tabs.set(tab, fiber);
          tab.once("close", () => tabs.delete(tab));
          yield* answer(socket, prompt);
        }),
      ),
    ),
  );
  // Closing waits until each tab has read its last text, and a frozen tab never does. All tabs
  // are told at once, so none waits behind a frozen one, and what is left after a second is cut off.
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      setTimeout(() => {
        for (const tab of tabs.keys()) tab.destroy();
      }, 1000).unref();
      return Fiber.interruptAll(tabs.values());
    }),
  );
});

/**
 * The receiver's socket, or nothing when no receiver has left one. It moves this process into
 * the folder, because only the bare name always fits. Note the person's own folder first.
 */
export const reach = Effect.fnUntraced(function* (folder: string) {
  const socket = yield* Effect.tryPromise({ try: () => live(folder), catch: storage });
  if (!socket) return undefined;
  yield* Effect.try({ try: () => process.chdir(folder), catch: storage });
  return yield* NodeSocket.makeNet({ path: name });
});
