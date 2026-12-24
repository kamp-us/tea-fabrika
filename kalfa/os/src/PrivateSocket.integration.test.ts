import { spawn } from "node:child_process";
import { once } from "node:events";
// Who may connect to a private socket, at both of its ends (ticket 4422). The room's own laws say the same of the room's socket, and
// that another account is turned away.
import {
  chmod,
  chown,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { dial, listen } from "./PrivateSocket.ts";

const NAME = "agents.sock";
const root = process.geteuid?.() === 0;
const nobody = 65534;
const home = process.cwd();
const place = Effect.acquireRelease(
  Effect.promise(async () => {
    const outer = await realpath(await mkdtemp(join(tmpdir(), "way-")));
    const folder = join(outer, "private");
    await mkdir(folder, { mode: 0o700 });
    return { outer, folder, path: join(folder, NAME) };
  }),
  ({ outer }) =>
    Effect.promise(() => {
      process.chdir(home);
      return rm(outer, { recursive: true, force: true });
    }),
);
const umask = Effect.acquireRelease(
  Effect.sync(() => process.umask(0o077)),
  (old) => Effect.sync(() => process.umask(old)),
);
/** Listens and sends back what it hears. */
const echo = Effect.fnUntraced(function* (folder: string) {
  const server = yield* listen(folder, NAME);
  yield* Effect.forkScoped(
    server.run((socket) =>
      Effect.gen(function* () {
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        return yield* Effect.forever(Effect.flatMap(reader.pull, writer.writeAll));
      }).pipe(Effect.scoped, Effect.ignore),
    ),
  );
});
/** One new connection over the asking end: what came back for one word. */
const say = (socket: Effect.Success<ReturnType<typeof dial>>) =>
  Effect.gen(function* () {
    const reader = yield* socket.reader;
    yield* (yield* socket.writer).write("hello");
    return Buffer.from((yield* reader.pull)[0]).toString();
  }).pipe(Effect.scoped);
const refusal = (folder: string) =>
  Effect.map(Effect.flip(Effect.scoped(listen(folder, NAME))), ({ reason }) => reason);
const kind = (path: string) => Effect.promise(() => lstat(path));

// Plants: leave out the check of the folder; leave out the check of the socket; check only at the first connection.
it.live("W6 neither end uses a folder or a socket that others can open, at any connection", () =>
  Effect.gen(function* () {
    yield* umask;
    const { outer, folder, path } = yield* place;
    const near = yield* dial(folder, NAME);
    // Nobody listens yet. The same end works once somebody does.
    expect((yield* Effect.flip(say(near)))._tag).toBe("SocketError");
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* echo(folder);
        expect(yield* say(near)).toBe("hello");
        for (const [what, mode, back] of [
          [folder, 0o755, 0o700],
          [folder, 0o711, 0o700],
          [folder, 0o770, 0o700],
          [path, 0o660, 0o600],
          [path, 0o602, 0o600],
        ] as const) {
          yield* Effect.promise(() => chmod(what, mode));
          expect((yield* Effect.flip(say(near)))._tag, `${what} ${mode}`).toBe("SocketError");
          if (what === folder) expect(yield* refusal(folder)).toBe("storage");
          yield* Effect.promise(() => chmod(what, back));
          expect(yield* say(near)).toBe("hello");
        }
        const link = join(outer, "link");
        yield* Effect.promise(() => symlink(folder, link));
        expect((yield* Effect.flip(say(yield* dial(link, NAME))))._tag).toBe("SocketError");
        expect(yield* refusal(link)).toBe("storage");
        if (root)
          for (const [what, mode] of [
            [path, 0o600],
            [folder, 0o700],
          ] as const) {
            yield* Effect.promise(() => chown(what, nobody, nobody));
            expect((yield* Effect.flip(say(near)))._tag).toBe("SocketError");
            expect(yield* refusal(folder)).toBe("storage");
            yield* Effect.promise(async () => {
              await chown(what, 0, 0);
              await chmod(what, mode);
            });
          }
      }),
    );
    // A process that lets others in by default is caught after it listens.
    process.umask(0);
    expect(yield* refusal(folder)).toBe("storage");
  }).pipe(Effect.scoped),
);

// Plants: leave a dead socket in the way; remove whatever has the name.
it.live("W6 the socket of a dead process is replaced, and anything else under the name stays", () =>
  Effect.gen(function* () {
    yield* umask;
    const { outer, folder, path } = yield* place;
    const other = join(outer, "other");
    yield* Effect.promise(async () => {
      const child = spawn(process.execPath, [
        "-e",
        'require("node:net").createServer().listen(process.argv[1],()=>console.log("up"))',
        path,
      ]);
      await once(child.stdout, "data");
      child.kill("SIGKILL");
      await once(child, "close");
    });
    expect((yield* kind(path)).isSocket()).toBe(true);
    const near = yield* dial(folder, NAME);
    expect((yield* Effect.flip(say(near)))._tag).toBe("SocketError");
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* echo(folder);
        expect(yield* say(near)).toBe("hello");
      }),
    );
    const server = createServer();
    yield* Effect.promise(async () => {
      server.listen(other);
      await once(server, "listening");
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => server.close()));
    for (const make of [
      () => writeFile(path, "mine", { mode: 0o600 }),
      () => mkdir(path, { mode: 0o700 }),
      // Even a link to a good socket.
      () => symlink(other, path),
    ]) {
      yield* Effect.promise(() => rm(path, { recursive: true, force: true }).then(make));
      const before = yield* kind(path);
      expect(yield* refusal(folder)).toBe("storage");
      expect((yield* Effect.flip(say(near)))._tag).toBe("SocketError");
      const after = yield* kind(path);
      expect([after.ino, after.mode, after.size]).toEqual([before.ino, before.mode, before.size]);
    }
  }).pipe(Effect.scoped),
);

// Plant: give the system the whole path, wherever the process is.
it.live("W6 a path too long for the system is refused, and works from inside the folder", () =>
  Effect.gen(function* () {
    yield* umask;
    const { outer } = yield* place;
    const folder = join(outer, "a".repeat(120));
    yield* Effect.promise(() => mkdir(folder, { mode: 0o700 }));
    expect(yield* refusal(folder)).toBe("storage");
    expect(yield* Effect.promise(() => lstat(join(folder, NAME)).catch(() => "none"))).toBe("none");
    expect((yield* Effect.flip(say(yield* dial(folder, NAME))))._tag).toBe("SocketError");
    process.chdir(folder);
    yield* echo(folder);
    expect(yield* say(yield* dial(folder, NAME))).toBe("hello");
    // Neither end moved the process.
    expect(process.cwd()).toBe(folder);
  }).pipe(Effect.scoped),
);
