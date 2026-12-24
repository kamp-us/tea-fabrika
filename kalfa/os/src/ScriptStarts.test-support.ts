import { stripVTControlCharacters } from "node:util";

import { ProgramSelection } from "@kalfa/fabsh";
import { Ledger, RemoteLedger, StorageFailed } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Option, Redacted, Result, Schema, Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { assemble } from "./build-pack.ts";
import { none } from "./Given.test-support.ts";
import { type Fabsh, Script, Tree } from "./index.ts";
import { native, root, script, version } from "./Pack.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { comes, observeOn } from "./ScriptOrder.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
type Runtime = {
  readonly prepare: typeof Script.prepare;
  readonly assemble: typeof assemble;
  readonly Program: typeof Program;
};

/** Every script here has a count the test can work out without the product's own checker. */
export const startsPack = Effect.fnUntraced(function* (
  draw: Draw,
  runtime: Runtime = { prepare: Script.prepare, assemble, Program },
  installed?: Pick<Effect.Success<ReturnType<typeof fixture>>, "change" | "browser">,
) {
  const count = 2 + (draw.word % 5);
  const own = 1 + (draw.id % 3);
  const calls: string[] = [];
  const empty = Schema.Struct({});
  const input = empty.annotate({ actions: [] });
  const declaration = runtime.Program.make("worker", {
    args: {},
    inputs: { retry: input, fail: input, stop: input },
    events: { failed: empty, fresh: empty, done: empty },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = runtime.Program.implement(declaration, {
    inputs: {
      retry: () =>
        Effect.sync(() => {
          calls.push("retry");
        }),
      fail: () => runtime.Program.emit(declaration, "failed", {}),
      stop: () => runtime.Program.emit(declaration, "done", {}),
    },
  });
  const events = (name: string, failed: string) => [
    `@${name}: failed -> ${failed}`,
    `@${name}: fresh -> fresh`,
    `@${name}: done -> stopped!`,
  ];
  const task = (limit = 0, refill = "") =>
    [
      "from /packs/sample/private use worker",
      "inputs fail left.fail",
      "       stop left.stop",
      "outputs stopped {}",
      "worker as left",
      ...(refill ? ["worker as right", ...events("right", "failed")] : []),
      ...events("left", limit ? `@left.retry max ${limit}${refill} then -> failed` : "failed"),
    ].join("\n");
  const nested = (name: string, failed: string) => [
    `@${name}: failed -> ${failed}`,
    `@${name}: fresh -> fresh`,
    `@${name}: stopped -> stopped!`,
  ];
  const repeat = [
    "from . use task",
    "inputs stop a.stop",
    "outputs stopped {}",
    "task as a",
    "task as b",
    ...nested("a", `@b.fail max ${own} then -> failed`),
    ...nested("b", "failed"),
  ].join("\n");
  // One failure is heard twice by the job that starts this: once as a notice, once as the ending beside it.
  const teller = [
    "from /packs/sample/private use worker",
    "inputs fail left.fail",
    "outputs closed {}",
    "worker as left",
    "@left: failed -> notice",
    "@left: failed -> closed!",
    "@left: fresh -> fresh",
    "@left: done -> fresh",
  ].join("\n");
  const told = [
    "from . use teller",
    "from /packs/sample/private use worker",
    "inputs fail child.fail",
    "teller as child",
    "worker as other",
    "@child: notice -> @other.retry max 1 then -> fresh",
    "@child: closed -> @other.retry max 1 then -> fresh",
    ...["child: fresh", "other: failed", "other: fresh", "other: done"].map(
      (event) => `@${event} -> fresh`,
    ),
  ].join("\n");
  // Its role has no program when it loads, so only a caller's own step says what its limit counts.
  const passes = [
    "from /packs/sample/private use worker",
    "use @from",
    "worker as to",
    ...events("to", "failed").slice(0, 2),
    "@to: done -> fresh",
    `@from: failed -> @to.fail max ${own} then -> @to.stop`,
  ].join("\n");
  const lends = [
    "from . use passes",
    "from /packs/sample/private use worker",
    "inputs fail left.fail",
    "worker as left",
    ...["failed", "fresh", "done"].map((event) => `@left: ${event} -> fresh`),
    "passes with { from: @left } as a",
    "passes with { from: @left } as b",
    ...["a", "b"].flatMap((name) =>
      ["failed", "fresh"].map((event) => `@${name}: ${event} -> fresh`),
    ),
  ].join("\n");
  // It lends a step of its own to a script that has a line on that role.
  const borrower = [
    "from /packs/sample/private use worker",
    "use @side",
    "inputs fail own.fail",
    "worker as own",
    "@own: failed -> @side.retry max 2 then -> fresh",
    "@own: fresh -> fresh",
    "@own: done -> fresh",
  ].join("\n");
  const lender = [
    "from . use borrower",
    "from /packs/sample/private use worker",
    "inputs fail child.fail",
    "worker as mine",
    "borrower with { side: @mine } as child",
    ...["mine: failed", "mine: fresh", "mine: done", "child: fresh"].map(
      (event) => `@${event} -> fresh`,
    ),
  ].join("\n");
  const names = "once, task, repeat, unlimited, plain, told, passes, lends, lender";
  const pack = yield* runtime
    .assemble("sample", [
      native("private/worker", { declaration, implementation }),
      script("once", task(1)),
      script("task", task(count)),
      script("repeat", repeat),
      script("unlimited", task(count, " per @right: fresh")),
      script("plain", task()),
      script("teller", teller),
      script("told", told),
      script("passes", passes),
      script("lends", lends),
      script("borrower", borrower),
      script("lender", lender),
      script("catalog", "from . use " + names),
    ])
    .pipe(Effect.provide(Digest.layerWebCrypto));
  // The plan saves which rooms its reader opened, so it is prepared for the caller that starts it.
  const view = installed ?? (yield* fixture(draw));
  for (const change of pack.changes) yield* view.change(change);
  const plan = yield* runtime
    .prepare(pack, root, "catalog")
    .pipe(Effect.provideService(Tree, yield* view.browser()));
  const options: Fabsh = {
    packs: new Map([["sample", pack]]),
    script: ({ name }) => Effect.succeed(plan.imports.get(root + "/" + name)!.declaration),
  };
  return {
    plan,
    pack,
    options,
    count,
    own,
    /** The root's own cap, and one whole cap for each of its two tasks. */
    repeated: own + 2 * count,
    /** One whole limit in each of the two calls. */
    lent: 2 * own,
    calls,
    use: "from /packs/sample use " + names,
  };
});

/** Only the start lines, without their clock and column padding. */
export const startLines = (log: readonly string[]) =>
  log
    .filter((line) => line.includes("worst case"))
    .map((line) => {
      const [, text] = /^\d\d:\d\d {2}(\S.*)$/u.exec(stripVTControlCharacters(line).trim()) ?? [];
      if (!text) throw new Error("not a start line: " + JSON.stringify(line));
      return text.replace(/\s+/gu, " ");
    });
export const known = (name: string, rounds: number) =>
  `${name} · worst case ${rounds} automatic round${rounds === 1 ? "" : "s"}`;
export const unknown = (name: string) => `${name} · worst case unknown`;

/** One project host in memory. The prompt reads through a ledger the test can hold or break. */
export const startsHost = Effect.fnUntraced(function* (draw: Draw) {
  const sample = yield* startsPack(draw);
  const { plan, pack } = sample;
  // A checked literal carries the script's name to a native program. It starts no script.
  const later = Program.make("later", {
    args: { job: ProgramSelection },
    inputs: {},
    events: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const release = version(9);
  const program = Result.getOrThrow(
    Program.bind(
      { declaration: later, implementation: Program.implement(later, { inputs: {} }) },
      { name: "/bin/later" },
    ),
  );
  const f = yield* lab(draw, [...plan.programs, program, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  yield* f.change({
    _tag: "added",
    parent: "bin",
    entry: { kind: "program", id: release, name: "later" },
  });
  const controls = { hidden: false, lose: false };
  const lossy = (ledger: Ledger["Service"]) =>
    Ledger.of({
      ...ledger,
      transaction: (step) =>
        Effect.gen(function* () {
          let wrote = false;
          const result = yield* ledger.transaction((tx) =>
            step({
              ...tx,
              append: (name, id, row, ...rest) => {
                if (name === "os/sends") wrote = true;
                return tx.append(name, id, row, ...rest);
              },
              get: (name, id) =>
                controls.hidden && name === "os/steps" ? Option.none() : tx.get(name, id),
            }),
          );
          // The start is saved. Only its receipt is lost.
          if (!wrote || !controls.lose) return result;
          controls.lose = false;
          return yield* Effect.fail(new StorageFailed({ cause: Redacted.make("lost reply") }));
        }),
    });
  const raw = Context.make(Ledger, f.ledger);
  const computer = { project: f.project, place: f.computer };
  const rooms = roomHost(
    {
      build: undefined,
      programs: [...plan.programs, program],
      versions: new Map([...plan.versions, [program, release]]),
      computer,
    },
    f.runner,
    f.root,
    raw,
  );
  const p = commands(
    lossy(f.runner),
    computer,
    [f.guest],
    rooms.programs,
    f.root,
    raw,
    rooms,
    rooms.executable,
    (options) =>
      projectPosts(
        f.runner,
        f.computer,
        { _tag: "project", project: f.project, root: f.root },
        [f.guest],
        f.postContent,
        options,
        rooms,
      ).client,
  );
  const open = rooms
    .recover(p.sendFrom, p.scripts, { ...none, installer: Context.make(Tree, yield* f.browser()) })
    .pipe(
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, f.runner),
    );
  const scope = yield* Scope.fork(yield* Effect.scope);
  yield* open.pipe(Scope.provide(scope));
  const observe = observeOn(f.ledger);
  const steps = read(f.ledger, "os/steps");
  /** Wait for the room's saved answers, never for the prompt. */
  const decided = (count: number) => observe("os/steps", steps, (rows) => rows.length >= count);
  const job = (alias: string) =>
    rooms
      .local("public", alias)
      .pipe(
        Effect.flatMap((found) =>
          found ? Effect.succeed(found.to) : Effect.die("no job named " + alias),
        ),
      );
  // A script reads its children's events on the recheck clock.
  const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
  const retried = (count: number) =>
    comes(
      "call " + count,
      Effect.sync(() => Option.liftPredicate(sample.calls, (calls) => calls.length >= count)),
      TestClock.adjust(recheck),
    );
  type Named = { readonly name: typeof Process.Name.Type };
  /** What a stop that never ends a job left behind: the screen, its question, its answer and the job's last facts. */
  const left = ({ name }: Named, screen: Effect.Effect<string>) =>
    Effect.gen(function* () {
      const from = ["os/confirmations", "os/controls", "os/endings", ProcessLedger.streamOf(name)];
      const facts = yield* Effect.forEach(from, (stream) =>
        Effect.map(
          read(f.ledger, stream),
          (rows) => `\n${stream}, the last of ${rows.length}: ${JSON.stringify(rows.slice(-2))}`,
        ),
      );
      return `\nthe screen: ${yield* screen}${facts.join("")}`;
    }).pipe(Effect.orDie);
  const released = (
    { name }: Named,
    screen: Effect.Effect<string> = Effect.succeed("not looked at"),
  ) => {
    const stream = ProcessLedger.streamOf(name);
    return comes(
      "the release of " + name,
      Effect.map(
        read(f.ledger, stream),
        Option.liftPredicate((rows) => rows.some((row) => row.type === "released")),
      ),
      TestClock.adjust(recheck),
      left({ name }, screen),
    );
  };
  return {
    ...f,
    ...sample,
    options: {
      ...sample.options,
      direct: new Map([["/bin/later", { room: "bin", version: release, declaration: later }]]),
    } satisfies Fabsh,
    rooms,
    p,
    controls,
    decided,
    job,
    retried,
    released,
    left,
    reopen: Effect.andThen(Scope.close(scope, Exit.void), open),
  };
});
