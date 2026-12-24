import dns from "node:dns";
import { realpath, statfs } from "node:fs/promises";

import { AgentId, AgentName, HumanId, ProjectId, Sender } from "@kalfa/identity";
import { Door, Target } from "@kalfa/kernel";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, FileSystem, Path, Schema, Result, Stream } from "effect";
import { vi } from "vitest";

import { acquire } from "./Computer.ts";
import { SendDoor } from "./index.ts";
import { Computer } from "./node.ts";

export const fileOf = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return (yield* Path.Path).join(yield* fs.makeTempDirectoryScoped(), "history.db");
});
/**
 * A new file in memory, for a law that asks nothing of the disk: it saves the disk's time. Where a machine has no such folder, may not write
 * there or has little room there, the file goes to the usual folder. One project needs less than half a megabyte.
 */
export const inMemory = Effect.gen(function* () {
  const directory = "/dev/shm";
  const { bavail, bsize } = yield* Effect.tryPromise(() => statfs(directory));
  if (bavail * bsize < 16 * 1024 * 1024) return yield* Effect.fail("no room");
  const fs = yield* FileSystem.FileSystem;
  return (yield* Path.Path).join(yield* fs.makeTempDirectoryScoped({ directory }), "history.db");
}).pipe(Effect.catch(() => fileOf));
export const disk = Effect.fnUntraced(function* (file: string) {
  const db = yield* acquire(file);
  return yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
});

/** Every row of one ledger, on another, up to and with the write at `last`. A row that is there already stays as it is. */
export const copy = Effect.fnUntraced(function* (
  source: Ledger["Service"],
  ledger: Ledger["Service"],
  last = Infinity,
) {
  const rows = [];
  for (const stream of yield* Stream.runCollect(source.streams("")))
    rows.push(...(yield* Stream.runCollect(source.read(stream, Revision.make(0)))));
  // Keep the order of the writes: a start is proven by the position of its claim.
  for (const row of rows.sort((a, b) => a.position - b.position)) {
    if (row.position > last) break;
    yield* ledger.append(row.stream, row.id, {
      type: row.type,
      body: row.body,
      metadata: row.metadata,
    });
  }
});
export const seed = (file: string, source: Ledger["Service"]) =>
  Effect.flatMap(disk(file), (ledger) => copy(source, ledger)).pipe(Effect.scoped);
export const delivery = Program.DeliveryId.make;
export const started = Schema.decodeUnknownSync(
  Schema.TaggedStruct("started", { id: Process.Id, pid: Process.Pid }),
);
/**
 * Look until a delivery is there. A delivery may go through a real disk, which takes real time and any number of turns, so this waits in real
 * time, also under the test clock. After a failure a property law runs smaller cases and waits again in each. When every case fails they fit
 * inside Vitest's 60 seconds, and the law says what was missing. When only some do, there can be more cases than fit, and it ends as a timeout.
 */
export const waitFor = (done: () => boolean) =>
  Effect.gen(function* () {
    const limit = performance.now() + 5000;
    while (!done()) {
      if (performance.now() > limit) return yield* Effect.die(new Error("missing delivery"));
      yield* Effect.promise(() => new Promise<void>((next) => setImmediate(next)));
    }
  });

const sender = Sender.cases.agent.make({
  id: AgentId.make("test"),
  name: AgentName.make("test"),
  actsFor: HumanId.make("agent"),
});
const project = ProjectId.make("project");
export const allowed = Door.of({ check: () => Effect.succeed({ project, sender }) });
export const target = Target.make({
  room: "room",
  name: Process.Name.make("checks/a"),
  id: delivery("check"),
});
export const Call = Schema.Struct({
  recipient: Process.Id,
  key: Tool.Key,
  token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
});
export const installation = (
  file: string,
  record: (call: typeof Call.Type) => Effect.Effect<void>,
) => {
  const check = Tool.deferred("check", {
    parameters: Schema.Int,
    success: Schema.Int,
    error: Schema.String,
    execute: (_value, key, token) =>
      Effect.gen(function* () {
        const recipient = yield* ProcessLedger.Recipient;
        if (recipient === undefined) return yield* Effect.die("missing process");
        yield* record({ recipient, key, token });
      }),
  });
  const program = Program.make("checks").pipe(
    Program.inputs(Schema.Union([Schema.Int, check.answer]), function* (input) {
      if (typeof input === "number") yield* check(input);
    }),
  );
  const computer = Computer.cases.project.make({ project, place: Process.Place.make("local") });
  return { file, computer, senders: [sender], programs: [program] } as const;
};

// An isolated runner with no project history needs an explicit test door.
export const isolated = SendDoor.of(() =>
  Result.succeed({
    project,
    computer: Process.Place.make("local"),
    senders: [sender],
    gate: { check: () => Result.void },
  }),
);

/** A folder of its own, by its real path. */
export const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped();
  return yield* Effect.promise(() => realpath(path));
});

/** Sends `mini.local` to this machine. */
export const loopback = Effect.acquireRelease(
  Effect.sync(() => {
    const original = dns.lookup;
    return vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
      if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
      Reflect.apply(original, dns, ["127.0.0.1", ...args]);
    });
  }),
  (spy) => Effect.sync(() => spy.mockRestore()),
);
