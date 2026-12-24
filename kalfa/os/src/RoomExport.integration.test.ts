import { existsSync, readFileSync, readdirSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { TreeRefused } from "@kalfa/kernel";
import { Ledger, Position, type Entry } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Context,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
  type Exit,
} from "effect";
import { TestClock } from "effect/testing";

import { acquire, owner } from "./Computer.ts";
import { connect } from "./Connection.ts";
import { RoomPublication } from "./ExportRows.ts";
import { projectHost } from "./Gateway.ts";
import { Script } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { open } from "./node.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { sqliteContent } from "./PostContent.ts";
import { inputs, interrupt } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { saveHistory } from "./RoomExport.ts";
import { setup as members, setupOwner as setup } from "./RoomFlow.test-support.ts";
import { roomHost, stepDecision } from "./RoomFlow.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { type JobQuery, fingerprint } from "./RoutingLedger.ts";
import { success } from "./ScriptOrder.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { Decision, failure } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";
import { SendDoor, Tree } from "./Tree.ts";

it.effect.prop(
  "E7 publish only the complete approved file once and clean up every attempt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const path = join(dir, "history");
      const body = draw.text + "\n" + "試".repeat(draw.id % 2500);
      const file = { body, room: "public", format: "text", through: "one" } as const;
      const pending = yield* Deferred.make<void>();
      const stop = yield* saveHistory(
        path,
        Deferred.succeed(pending, undefined).pipe(Effect.andThen(Effect.never)),
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(pending);
      expect(existsSync(path)).toBe(false);
      yield* Fiber.interrupt(stop);
      expect(readdirSync(dir)).toEqual([]);
      yield* Effect.flip(saveHistory(path, Effect.fail(failure("denied"))));
      expect(readdirSync(dir)).toEqual([]);
      const loseDirectory = Effect.sync(() => {
        const [stage] = readdirSync(dir);
        rmdirSync(join(dir, stage!));
        return file;
      });
      yield* Effect.flip(saveHistory(path, loseDirectory));
      expect(readdirSync(dir)).toEqual([]);
      const race = Effect.sync(() => {
        writeFileSync(path, "existing");
        return file;
      });
      yield* Effect.flip(saveHistory(path, race));
      expect(readFileSync(path, "utf8")).toBe("existing");
      const fresh = join(dir, "fresh");
      const saved = yield* saveHistory(fresh, Effect.succeed(file));
      expect(saved).toBe(file.through);
      expect(readFileSync(fresh, "utf8")).toBe(body);
      expect(statSync(fresh).mode & 0o777).toBe(0o600);
      yield* Effect.flip(saveHistory(fresh, Effect.succeed({ ...file, body: "replacement" })));
      expect(readFileSync(fresh, "utf8")).toBe(body);
      expect(readdirSync(dir).sort()).toEqual(["fresh", "history"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

const lost =
  "This job's steps cannot be read, because its program version is no longer installed. It may have had none.";

const words = { worker: "nested-words", helper: "helper-words" };
const asks = { worker: "say", helper: "help" };
const jobOf = { worker: "job", helper: "two" };
/**
 * A saved project with a live script. Each step has spoken once. Their folder is restricted,
 * unless `open`. With `inner`, a script inside the live one holds the steps.
 */
const scripted = Effect.fnUntraced(function* (
  draw: Parameters<typeof members>[0],
  steps: readonly (keyof typeof words)[],
  { inner = false, open: readable = false } = {},
) {
  const f = yield* members(draw);
  const { computer } = f.installed;
  const natives = steps.map((name) => {
    const declaration = Program.make(name, {
      args: {},
      inputs: { say: Schema.Struct({}).annotate({ actions: [] }) },
      outputs: {},
      events: { published: RoomPublication },
      startup: { actions: [] },
      needs: [],
    });
    const text = words[name];
    const implementation = Program.implement(declaration, {
      inputs: {
        say: () => Program.emit(declaration, "published", { _tag: "notice", at: 1, text }),
      },
    });
    return native("tools/" + name, { declaration, implementation });
  });
  const pack = yield* build([
    ...natives,
    ...(inner
      ? [
          script(
            "task",
            [
              "from . use inner",
              ...steps.map((name) => "inputs " + asks[name] + " sub." + asks[name]),
              "inner as sub",
              ...steps.map((name) => "@sub: seen-" + name + " -> seen-" + name),
            ].join("\n"),
          ),
        ]
      : []),
    script(
      inner ? "inner" : "task",
      [
        "from ./tools use " + steps.join(", "),
        ...steps.map((name) => "inputs " + asks[name] + " " + jobOf[name] + ".say"),
        ...steps.map((name) => name + " as " + jobOf[name]),
        ...steps.map((name) => "@" + jobOf[name] + ": published -> seen-" + name),
      ].join("\n"),
    ),
  ]);
  for (const change of pack.changes) yield* f.change(change);
  const { tree, sendDoor } = yield* f.bind([f.host]);
  if (!readable) {
    const { room: tools } = (yield* tree.open(root + "/tools")).read;
    yield* f.change({ _tag: "restricted", room: tools });
    yield* f.setup(tools);
  }
  const plan = yield* Script.prepare(pack, root, "task").pipe(Effect.provideService(Tree, tree));
  const file = yield* fileOf;
  const { programs, versions } = plan;
  const options = { ...f.installed, file, programs, versions, senders: [f.host] as const };
  yield* Effect.scoped(open(options)).pipe(Effect.provideService(Tree, tree));
  yield* seed(file, f.ledger);
  const shell = {
    packs: new Map([["sample", pack]]),
    script: () => Effect.succeed(plan.declaration),
  };
  yield* Effect.scoped(
    Effect.gen(function* () {
      const p = yield* open(options);
      const posts = p.posts!;
      const pin = yield* posts.open(f.path);
      yield* posts.submit(pin, delivery("one"), "first");
      const prompt = yield* p.fabsh(shell).prompt(f.path);
      yield* prompt.line("from /packs/sample use task");
      expect(yield* prompt.line("task as after")).toMatchObject({ _tag: "accepted" });
      const [saved] = yield* p.find();
      yield* Effect.repeat(p.step(saved!.send), { until: (step) => !!step });
      for (const name of steps) {
        expect(yield* prompt.line("@after " + asks[name])).toMatchObject({ _tag: "accepted" });
        yield* Effect.repeat(
          posts.exportRoom(pin, { format: "jsonl", includeMine: true }).pipe(Effect.result),
          { until: (file) => Result.isSuccess(file) && file.success.body.includes(words[name]) },
        );
        // Each script the word passes through says so in its own event.
        let seen = 0;
        yield* Effect.repeat(
          Effect.suspend(() =>
            // A script looks for its step's events every ten seconds, so a smaller move of the clock only asks more often.
            Effect.andThen(
              TestClock.adjust("10 seconds"),
              posts.followJobs({
                read: pin,
                follow: delivery("wait-" + name + seen++),
                history: true,
              }),
            ),
          ),
          {
            until: ({ rows }) =>
              rows.filter((row) => row.text.endsWith("seen-" + name)).length === (inner ? 2 : 1),
          },
        );
      }
      yield* posts.submit(pin, delivery("two"), "last");
    }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
  );
  const without = (...names: string[]) =>
    programs.filter((program) => !names.includes(Program.binding(program).name));
  return { f, computer, options, file, shell, without };
});

const receipt = (row: Schema.JsonObject) => String(row.text).startsWith("Your input ");

/** Save both formats, check that they agree, and return the rows. */
const rowsIn = Effect.fnUntraced(function* (
  posts: ReturnType<typeof projectPosts>["client"],
  path: string,
) {
  const pin = yield* posts.open(path);
  const [json, text] = yield* Effect.forEach(["jsonl", "text"] as const, (format) =>
    posts.exportRoom(pin, { format, includeMine: true }),
  );
  const rows = json!.body
    .trimEnd()
    .split("\n")
    .map((line) => object(JSON.parse(line)));
  const lines = text!.body.trimEnd().split("\n").slice(1);
  expect(lines.map((line) => line.split(" · ")[0])).toEqual(rows.map((row) => row.occurrence));
  for (const [i, row] of rows.entries()) expect(lines[i]).toContain(": " + String(row.text));
  return rows;
});

it.effect.prop(
  "E20 a nested step without its version leaves its own row, and a script's row covers its steps",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, computer, options, file, shell, without } = yield* scripted(draw, ["worker"]);
      const { programs } = options;
      const db = yield* acquire(file);
      const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))));
      const id = yield* owner(ledger, computer);
      const step = stepDecision((yield* read(ledger, "os/steps"))[0]!);
      if (step.result._tag !== "started") return yield* Effect.die("missing job");
      const outer = step.result.to;
      const [started] = yield* read(ledger, "processes/" + outer.name);
      const [inner] = yield* read(ledger, "processes/" + Script.childName(outer.id, 0));
      const { id: child } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(
        inner!.body,
      );
      const files = Effect.fnUntraced(function* (
        sender: typeof f.host | typeof f.guest,
        held: typeof programs,
      ) {
        const rooms = roomHost(
          { build: undefined, ...options, programs: held },
          ledger,
          id,
          Context.make(Ledger, ledger),
        );
        const origin = { _tag: "project", project: f.project, root: id } as const;
        const content = sqliteContent(db);
        const { client } = projectPosts(
          ledger,
          computer.place,
          origin,
          [sender],
          content,
          shell,
          rooms,
        );
        const { sendDoor } = yield* f.bind([sender]);
        return yield* rowsIn(client, f.path).pipe(Effect.provideService(SendDoor, sendDoor));
      });
      const job = { starter: f.owner, author: "job", job: child };
      const gap = { ...job, _tag: "gap", text: lost };
      const whole = yield* files(f.host, programs);
      // The starter's file also holds a receipt for each input, theirs and the ones sent for them.
      const Sent = Schema.Struct({
        send: Schema.Struct({ issuer: Schema.String, local: Schema.String }),
        to: Schema.Struct({ id: Schema.String }),
      });
      // What a job sends to itself is its host's wake-up. Nobody typed it, so it has no receipt.
      const texts = (yield* read(ledger, "os/sends"))
        .map(({ body }) => Schema.decodeUnknownSync(Sent)(body))
        .filter(({ send, to }) => send.issuer !== to.id)
        .map(({ send }) => "Your input " + send.local + " was answered.");
      const receipts = whole.filter(receipt);
      expect(receipts.map((row) => row.text).sort()).toEqual(texts.sort());
      expect(new Set(receipts.map((row) => row.occurrence)).size).toBe(4);
      const mine = Effect.fnUntraced(function* (held: typeof programs) {
        const rows = yield* files(f.host, held);
        expect(rows.filter(receipt)).toEqual(receipts);
        return rows.filter((row) => !receipt(row));
      });
      const shared = whole.filter((row) => !receipt(row));
      // The script's own rows: its first work, and its own event by its bare name.
      const own = shared.filter((row) => row.job === outer.id);
      expect(own).toMatchObject([
        { starter: f.owner, author: "after", text: "running" },
        { starter: f.owner, author: "after", text: "seen-worker" },
      ]);
      const [begun, seen] = own;
      const first = shared[0];
      const last = shared.at(-1);
      expect(shared).toMatchObject([
        { text: "first" },
        begun!,
        { ...job, text: "running" },
        { ...job, text: "nested-words" },
        seen!,
        { text: "last" },
      ]);
      const worker = root + "/tools/worker";
      expect(yield* mine(without(worker))).toEqual([
        first,
        { ...gap, at: inner!.arrivedAt, occurrence: expect.any(String) },
        begun,
        seen,
        last,
      ]);
      const covered = { ...gap, author: "after", job: outer.id, at: started!.arrivedAt };
      for (const held of [without(root + "/task"), without(root + "/task", worker)])
        expect(yield* mine(held)).toEqual([
          first,
          { ...covered, occurrence: expect.any(String) },
          last,
        ]);
      // This reader may not open the nested step's folder.
      for (const held of [programs, without(worker), without(root + "/task"), []])
        expect(yield* files(f.guest, held)).toEqual(
          held.some((program) => Program.binding(program).name === root + "/task")
            ? [first, begun, seen, last]
            : [first, last],
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Half of the cases each, since every case opens the project a dozen times.
for (const order of [false, true])
  it.effect.prop(
    `E23 after a restart only the step without its version leaves a row, and the live script stays, order ${order}`,
    { id: inputs.id, word: inputs.word, text: inputs.text },
    (drawn) =>
      Effect.gen(function* () {
        const draw = { ...drawn, order };
        const { f, options, shell, without } = yield* scripted(draw, ["worker", "helper"]);
        const reopened = Effect.fnUntraced(function* (
          sender: typeof f.host | typeof f.guest,
          programs: typeof options.programs,
          line?: string,
        ) {
          const { tree, sendDoor } = yield* f.bind([sender]);
          return yield* Effect.scoped(
            Effect.gen(function* () {
              const p = yield* open({ ...options, programs, senders: [sender] });
              const rows = yield* rowsIn(p.posts!, f.path);
              if (sender !== f.host) return rows;
              // Everything but the export still waits for the missing version.
              const [saved] = yield* p.find();
              const step = yield* p.step(saved!.send);
              if (step?.result._tag !== "started") return yield* Effect.die("missing job");
              const { name, id: target } = step.result.to;
              const id = delivery("follow");
              const followed = yield* Effect.result(p.follow({ _tag: "open", id, name, target }));
              if (programs === options.programs) expect(followed._tag).toBe("Success");
              else
                expect(Result.isFailure(followed) && followed.failure.reason).toBe("unavailable");
              if (!line) return rows;
              const prompt = yield* p.fabsh(shell).prompt(f.path);
              expect(yield* prompt.line(line)).toMatchObject({ _tag: "pending" });
              return rows;
            }),
          ).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor));
        });
        const ran = (name: keyof typeof words) => ({ author: jobOf[name], text: "running" });
        const row = (name: keyof typeof words) => ({ author: jobOf[name], text: words[name] });
        const own = (text: string) => ({ author: "after", text });
        const gap = (name: keyof typeof words) => ({
          _tag: "gap",
          author: jobOf[name],
          text: lost,
        });
        const [first, last] = [{ text: "first" }, { text: "last" }];
        const tools = (name: string) => root + "/tools/" + name;
        // The start reaches the room's flow and the script. Each input reaches the script and its step.
        const receipts = (yield* reopened(f.host, options.programs)).filter(receipt);
        expect(new Set(receipts.map((row) => row.occurrence)).size).toBe(6);
        expect(receipts.every((row) => String(row.text).endsWith(" was answered."))).toBe(true);
        const mine = Effect.fnUntraced(function* (programs: typeof options.programs) {
          const whole = yield* reopened(f.host, programs);
          expect(whole.filter(receipt)).toEqual(receipts);
          return whole.filter((row) => !receipt(row));
        });
        for (const [programs, held] of [
          [without(tools("worker")), { worker: false, helper: true }],
          [without(tools("helper")), { worker: true, helper: false }],
          [without(tools("worker"), tools("helper")), { worker: false, helper: false }],
          [options.programs, { worker: true, helper: true }],
        ] as const) {
          // The script itself stays. A gap stands where its step started, before any work.
          const begun = own("running");
          const names = ["worker", "helper"] as const;
          const seen = names.map((name) => own("seen-" + name));
          expect(yield* reopened(f.guest, programs)).toEqual(
            [first, begun, ...seen, last].map((row) => expect.objectContaining(row)),
          );
          const gaps = names.filter((name) => !held[name]).map(gap);
          const told = names.flatMap((name) => [
            ...(held[name] ? [ran(name), row(name)] : []),
            own("seen-" + name),
          ]);
          expect(yield* mine(programs)).toEqual(
            [first, ...gaps, begun, ...told, last].map((row) => expect.objectContaining(row)),
          );
        }
        const alone = without(root + "/task");
        expect(yield* reopened(f.guest, alone)).toMatchObject([first, last]);
        const whole = [first, { ...gap("worker"), author: "after" }, last];
        expect(yield* mine(alone)).toMatchObject(whole);
        yield* reopened(f.host, without(tools("worker")), "@after help");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    { arbitrary: { runs: runsFor({ fast: 3, full: 3 }) } },
  );

for (const readable of [true, false])
  it.effect.prop(
    `E26 a nested script without its version needs every folder it chose from, the step's folder ${readable ? "open" : "closed"} to the reader`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, options, without } = yield* scripted(draw, ["worker"], {
          inner: true,
          open: readable,
        });
        const files = Effect.fnUntraced(function* (
          sender: typeof f.host | typeof f.guest,
          programs: typeof options.programs,
        ) {
          const { tree, sendDoor } = yield* f.bind([sender]);
          return yield* Effect.scoped(
            Effect.flatMap(open({ ...options, programs, senders: [sender] }), (p) =>
              rowsIn(p.posts!, f.path),
            ),
          ).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor));
        });
        const [first, last] = [{ text: "first" }, { text: "last" }];
        const own = (author: string, text: string) => ({ author, text });
        const outer = [own("after", "running")];
        const seen = own("after", "seen-worker");
        const step = [
          own("sub", "running"),
          own("job", "running"),
          own("job", words.worker),
          own("sub", "seen-worker"),
        ];
        const gap = { _tag: "gap", author: "sub", text: lost };
        let mine: Schema.JsonObject[] | undefined;
        for (const [programs, inside] of [
          [options.programs, [...outer, ...step]],
          [without(root + "/inner"), [gap, ...outer]],
          [without(root + "/inner", root + "/tools/worker"), [gap, ...outer]],
        ] as const)
          for (const [sender, sees] of [
            [f.host, true],
            [f.guest, readable],
          ] as const) {
            const all = yield* files(sender, programs);
            const rows = all.filter((each) => !receipt(each));
            // The outer script and the one inside it are readable. Only the step's own folder is not.
            const shown = sees
              ? inside
              : programs === options.programs
                ? inside.filter((row) => row.author !== "job")
                : outer;
            expect(rows).toEqual(
              [first, ...shown, seen, last].map((row) => expect.objectContaining(row)),
            );
            // The host sent the script's inputs. Its own results stay, whichever version is missing, and are only in its file.
            const receipts = all.filter(receipt);
            mine ??= receipts;
            expect(mine.length).toBeGreaterThan(0);
            expect(receipts).toEqual(sender === f.host ? mine : []);
          }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    depth,
  );

const object = Schema.decodeUnknownSync(Schema.JsonObject);
const published = Schema.Struct({
  name: Schema.Literals(["published", "said"]),
  data: RoomPublication,
});
const faults = [
  "same turn",
  "already queued",
  "reuse",
  "wrong question",
  "wrong head",
  "lost head",
  "second answer",
  "content",
  "send",
  "version",
  "writer",
  "stamp",
  "inbox stamp",
] as const;
type Fault = (typeof faults)[number];
/** The ones about the link from an answer to its question. */
const answers: readonly Fault[] = [
  "same turn",
  "already queued",
  "reuse",
  "wrong question",
  "wrong head",
  "lost head",
  "second answer",
];

function changePublication(
  event: Schema.Json,
  fault: Fault,
  question: string,
  name: "published" | "said",
): Schema.Json[] {
  if (!Schema.is(published)(event)) return [event];
  const { data } = event;
  if (RoomPublication.guards.line(data)) {
    if (fault === "same turn")
      return [
        event,
        {
          ...object(event),
          name,
          data: { _tag: "answer", at: data.at, question, head: "c4", text: "Yes" },
        },
      ];
    const { submission } = data;
    if (fault === "content")
      return [
        {
          ...object(event),
          data: { ...data, submission: { ...submission, content: fingerprint(["other"]) } },
        },
      ];
    if (fault === "send")
      return [
        {
          ...object(event),
          data: {
            ...data,
            submission: { ...submission, send: { ...submission.send, local: delivery("other") } },
          },
        },
      ];
  }
  if (RoomPublication.guards.answer(data) && data.question === question) {
    if (fault === "same turn") return [];
    if (fault === "reuse")
      return [event, { ...object(event), data: { ...data, _tag: "question", text: "Proceed?" } }];
    if (fault === "wrong question")
      return [{ ...object(event), data: { ...data, question: "other" } }];
    if (fault === "wrong head") return [{ ...object(event), data: { ...data, head: "other" } }];
    if (fault === "lost head")
      return [
        {
          ...object(event),
          data: { _tag: "answer", question: data.question, text: data.text, at: data.at },
        },
      ];
    if (fault === "second answer") return [event, event];
  }
  return [event];
}

function changeJournal(row: Entry, fault: Fault, question: string, name: "published" | "said") {
  const { body } = row;
  if (!Schema.is(success)(body)) return row;
  const { record } = body;
  const { msg } = record;
  const { value } = msg;
  if (!value.events) return row;
  const events = value.events.flatMap((event) => changePublication(event, fault, question, name));
  const next = { ...msg, value: { ...value, events } };
  return { ...row, body: { ...object(body), record: { ...record, msg: next } } };
}

// The same rows and the same faults for both ways to declare them. Words put on an event with `say` name no sender and carry no time: the
// answer's name comes from the saved input, and the time is when the project saved the event.
// Plant: take the answer's name from the words; skip the check of the question for `say`; skip it for the prompt.
for (const [way, name] of [
  ["RoomPublication", "published"],
  ["W10 Program.say", "said"],
] as const)
  it.effect.prop(
    "E8 installed room jobs retain failures, questions and answers through reopen and exclude stale echoes (" +
      way +
      ")",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        const { computer } = f.installed;
        const file = yield* fileOf;
        const local = delivery("echo");
        const words = "deleted-" + draw.word;
        const rootOf = Effect.fnUntraced(function* () {
          const db = yield* acquire(file);
          const ledger = yield* Ledger.pipe(
            Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))),
          );
          return { db, ledger, root: yield* owner(ledger, computer) };
        });
        const send = { issuer: f.root, local };
        const at = draw.id;
        const question = "q42";
        const links = [
          { question, head: "c4" },
          { question: "q43", head: "c5" },
          { question: "permission-" + draw.word },
        ];
        const emitted = yield* Queue.unbounded<Exit.Exit<void>>();
        const declaration = Program.make("ci", {
          args: { ticket: Schema.NumberFromString },
          inputs: { check: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }) },
          outputs: {},
          startup: { actions: [] },
          needs: [],
          events: {
            published: RoomPublication,
            said: Program.say(RoomPublication, (data) => {
              // Only a publication echoes a line.
              if (RoomPublication.guards.line(data)) return "quiet";
              const { at: _, ...words } = data;
              return words;
            }),
            internal: Schema.JsonObject,
          },
        });
        const implementation = Program.implement(declaration, {
          inputs: {
            check: ({ commit }) =>
              Effect.gen(function* () {
                if (commit === "ask") {
                  yield* Program.emit(declaration, name, {
                    _tag: "step",
                    at,
                    result: "failed",
                    text: "old failure",
                    head: "first",
                  });
                  yield* Program.emit(declaration, "internal", {
                    _tag: "notice",
                    at,
                    text: "transcript-sentinel",
                    path: "worktree-sentinel",
                  });
                  for (const link of links)
                    yield* Program.emit(declaration, name, {
                      _tag: "question",
                      at,
                      ...link,
                      text: "Proceed?",
                    });
                  yield* Program.emit(declaration, "published", {
                    _tag: "line",
                    at,
                    submission: { send, content: fingerprint([send, words]) },
                  });
                } else {
                  for (const link of links)
                    yield* Program.emit(declaration, name, {
                      _tag: "answer",
                      at,
                      ...link,
                      text: "Yes",
                    });
                  yield* Program.emit(declaration, name, {
                    _tag: "step",
                    at: 0,
                    result: "passed",
                    text: "later success",
                    head: "second",
                  });
                }
              }).pipe(Effect.onExit((exit) => Queue.offer(emitted, exit))),
          },
        });
        const program = Result.getOrThrow(
          Program.bind({ declaration, implementation }, { name: f.registration }),
        );
        // Both builds can run. Only the version chosen by the saved launch belongs to this job.
        const other = Result.getOrThrow(
          Program.bind({ declaration, implementation }, { name: f.registration }),
        );
        const alternate = version(draw.word + 2);
        const programs = [program, other] as const;
        const options = {
          ...f.installed,
          file,
          programs,
          senders: [f.host] as const,
          versions: new Map([
            [program, f.release],
            [other, alternate],
          ]),
        };
        const shell = { direct: new Map([[f.registration, { ...f.selected, declaration }]]) };
        yield* Effect.scoped(open(options));
        yield* seed(file, f.ledger);
        send.issuer = yield* Effect.scoped(Effect.map(rootOf(), (s) => s.root));
        const { sendDoor } = yield* f.bind([f.host]);
        const a = yield* laptop(f.owner);
        const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
        const choice = { format: "jsonl", includeMine: true } as const;
        const answered: { _tag: "reply"; text: string }[] = [];
        const binding = yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open(options);
            const posts = p.posts!;
            const pin = yield* posts.open(f.path);
            yield* posts.submit(pin, local, words);
            const prompt = yield* p.fabsh(shell).prompt(f.path);
            expect(yield* prompt.line(f.first)).toMatchObject({ _tag: "accepted" });
            const [saved] = yield* p.find();
            yield* Effect.repeat(p.step(saved!.send), { until: (r) => !!r });
            // Each accepted input leaves its sender one private reply where its answer was saved.
            const settle = Effect.gen(function* () {
              const { send } = (yield* p.find()).at(-1)!;
              const done = yield* Effect.repeat(p.result(send), { until: (r) => !!r, times: 5000 });
              expect(done).toMatchObject({ _tag: "answered" });
              answered.push({ _tag: "reply", text: "Your input " + send.local + " was answered." });
            });
            yield* settle;
            for (const commit of ["ask", "answer"]) {
              expect(yield* prompt.line("@after check --commit " + commit)).toMatchObject({
                _tag: "accepted",
              });
              const exit = yield* Queue.take(emitted);
              yield* exit;
              const expected = commit === "ask" ? "Proceed?" : "later success";
              yield* Effect.repeat(posts.exportRoom(pin, choice), {
                until: (file) => file.body.includes(expected),
              });
              yield* settle;
            }
            return yield* p.gateway!.register(prepared);
          }).pipe(Effect.provideService(SendDoor, sendDoor)),
        );
        const remote = yield* Effect.scoped(
          Effect.gen(function* () {
            const { db, ledger, root } = yield* rootOf();
            const rooms = roomHost(
              { ...options, build: undefined },
              ledger,
              root,
              Context.make(Ledger, ledger),
            );
            const paged = wrap(ledger, (tx) => ({
              ...tx,
              read: (name, after) => tx.read(name, after, { limit: draw.order ? 1 : 2 }),
            }));
            const host = yield* projectHost(
              paged,
              computer,
              root,
              programs,
              { rooms, options: shell },
              sqliteContent(db),
            );
            const link = yield* connect(
              yield* wire(host),
              prepared,
              yield* a.home.signer(prepared),
            );
            const calls = routing({
              ledger: a.ledger,
              computer: { project: f.project, place },
              root: binding.issuer,
              binding,
              programs: [],
              senders: [binding.sender],
              outgoingOnly: true,
            });
            const posts = calls.remote(link).posts;
            const pin = yield* posts.open(f.path);
            const client = (source: Ledger["Service"]) =>
              projectPosts(
                source,
                computer.place,
                { _tag: "project", project: f.project, root },
                [f.host],
                sqliteContent(db),
                shell,
                rooms,
              ).client;
            const localPosts = client(paged);
            const before = yield* read(ledger, "os/steps");
            const step = stepDecision(before[0]!);
            if (step.result._tag !== "started") return yield* Effect.die("missing job");
            const job = { job: step.result.to.id, starter: f.owner, author: "after" };
            // The two turns of the job, in order: what it asked, and what it answered.
            const times = (yield* read(
              ledger,
              (yield* Stream.runCollect(ledger.streams("journal/steps/")))[0]!,
            )).flatMap((row) =>
              Schema.is(success)(row.body) && row.body.record.msg.value.events
                ? [row.arrivedAt]
                : [],
            );
            expect(times).toHaveLength(2);
            const when = (turn: 0 | 1, own: number) => (name === "said" ? times[turn]! : own);
            const trace = Effect.fnUntraced(function* (live: boolean) {
              const jsonl = yield* posts.exportRoom(pin, choice);
              const text = yield* posts.exportRoom(pin, { ...choice, format: "text" });
              expect(text.through).toEqual(jsonl.through);
              const rows = jsonl.body
                .trimEnd()
                .split("\n")
                .map((line) =>
                  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(line),
                );
              expect(rows).toMatchObject([
                ...(live ? [{ _tag: "post", text: words, author: f.owner }] : []),
                answered[0],
                { ...job, _tag: "notice", text: "running" },
                {
                  ...job,
                  _tag: "step",
                  result: "failed",
                  head: "first",
                  at: when(0, at),
                  text: "old failure",
                },
                // Its bare name, and nothing of its data.
                { ...job, _tag: "notice", at: times[0], text: "internal" },
                ...links.map((link) => ({
                  ...job,
                  _tag: "question",
                  ...link,
                  at: when(0, at),
                  text: "Proceed?",
                })),
                ...(live ? [{ ...job, _tag: "line", at, text: words, author: f.owner }] : []),
                answered[1],
                ...links.map((link) => ({
                  ...job,
                  _tag: "answer",
                  ...link,
                  at: when(1, at),
                  text: "Yes",
                  author: f.owner,
                })),
                {
                  ...job,
                  _tag: "step",
                  result: "passed",
                  head: "second",
                  at: when(1, 0),
                  text: "later success",
                },
                answered[2],
                ...(!live ? [{ _tag: "reply", text: "Message not posted." }] : []),
              ]);
              expect(new Set(rows.map((r) => r.occurrence)).size).toBe(rows.length);
              expect(text.body.split("\n").slice(1, -1)).toEqual(
                rows.map(
                  (r) =>
                    [
                      r.occurrence,
                      r.at,
                      r._tag,
                      r.author,
                      r.job,
                      r.starter && "started by " + r.starter,
                      r.question,
                      r.head,
                    ]
                      .filter((value) => value !== undefined)
                      .join(" · ") +
                    ": " +
                    // A line reads on from its result, with no colon between them.
                    (r.result ? r.result + " " : "") +
                    r.text,
                ),
              );
              for (const file of [jsonl, text]) {
                expect(file.body).not.toContain("sentinel");
                expect(file.body).not.toContain("@after");
                if (!live) expect(file.body).not.toContain(words);
              }
              return [jsonl, text];
            });
            yield* trace(true);
            const prompted = (posts: typeof localPosts, key: string) =>
              posts
                .followJobs({
                  read: pin,
                  follow: delivery("prompt-" + key.replaceAll(" ", "-")),
                  history: true,
                })
                .pipe(Effect.provideService(SendDoor, sendDoor));
            // The joined prompt names the same person, from the same saved input. The name in the words of an event is never read.
            // It also shows what this very person typed to the job, each line above what came of it, once at each opening. The file has neither.
            const typed = ["@after check --commit ask", "@after check --commit answer"] as const;
            for (const opening of ["whole", "whole again"]) {
              const shown = yield* prompted(localPosts, opening);
              expect(
                shown.rows.map((row) => row.text),
                opening,
              ).toEqual([
                typed[0],
                "running",
                "old failure",
                "internal",
                ...links.map(() => "Proceed?"),
                typed[1],
                ...links.map(() => f.owner + ": Yes"),
                "later success",
              ]);
            }
            const inbox = "inbox/" + step.result.to.name;
            const [ask, reply] = yield* read(ledger, inbox);
            // A reply submitted before the question can be taken after it. Move the inbox
            // entry and the matching receipt reference together, leaving the taken input alone.
            const queued = Position.make(ask!.position + 2);
            const accepted: string[] = [];
            for (const fault of faults) {
              const change = (row: Entry) => {
                if (fault === "already queued" && row.stream === inbox && row.id === reply!.id)
                  return { ...row, position: queued };
                if (row.stream === "os/steps") {
                  if (fault === "writer")
                    return { ...row, metadata: { ...row.metadata, writer: { _tag: "client" } } };
                  // Same human, different signed-in client. The readers and the inbox stamp still agree.
                  if (fault === "stamp")
                    return { ...row, body: { ...step, senders: [binding.sender] } };
                }
                if (
                  fault === "version" &&
                  row.stream.startsWith("processes/steps/") &&
                  Schema.is(Schema.JsonObject)(row.body) &&
                  row.body._tag === "starting"
                )
                  return { ...row, body: { ...object(row.body), version: alternate } };
                return row.stream.startsWith("journal/steps/")
                  ? changeJournal(row, fault, question, name)
                  : row;
              };
              const broken = client(
                wrap(paged, (tx) => ({
                  ...tx,
                  head: (name) =>
                    fault === "already queued" && name === inbox
                      ? { ...tx.head(name), position: queued }
                      : tx.head(name),
                  get: (name, id) => {
                    const found = tx.get(name, id);
                    if (fault === "already queued" && name === "os/sends")
                      return Option.map(found, (row) => {
                        const body = object(row.body);
                        const decision = Schema.decodeUnknownSync(Decision)(body.decision);
                        if (
                          decision._tag !== "accepted" ||
                          decision.stream !== inbox ||
                          decision.entry !== reply!.id
                        )
                          return row;
                        return {
                          ...row,
                          body: { ...body, decision: { ...decision, position: queued } },
                        };
                      });
                    if (
                      fault !== "inbox stamp" ||
                      !name.startsWith("inbox/rooms/") ||
                      id !== step.entry
                    )
                      return found;
                    const identity = { _tag: "stamped", senders: [binding.sender] };
                    return Option.map(found, (row) => ({
                      ...row,
                      metadata: { ...row.metadata, identity },
                    }));
                  },
                  read: (name, after, options) => {
                    const page = tx.read(name, after, options);
                    return { ...page, entries: page.entries.map(change) };
                  },
                })),
              );
              for (const format of ["text", "jsonl"] as const) {
                const attempt = yield* broken
                  .exportRoom(pin, { ...choice, format })
                  .pipe(Effect.provideService(SendDoor, sendDoor), Effect.result);
                if (Result.isSuccess(attempt)) accepted.push(fault + " " + format);
                else expect(attempt.failure.reason).toBe("unavailable");
              }
              // A job whose answer cannot be checked tells the prompt nothing, as the file is not given. What its person typed is no word of the job.
              if (answers.some((one) => one === fault)) {
                const { rows } = yield* prompted(broken, fault);
                // This fault gives the message of the second line another place than its receipt names, so that line is left out.
                expect(
                  rows.map((row) => row.text),
                  fault,
                ).toEqual(fault === "already queued" ? [typed[0]] : typed);
              }
            }
            expect(accepted, accepted.join(", ")).toEqual([]);
            const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
            const resume = yield* Deferred.make<void>();
            const saves = [];
            for (const format of ["text", "jsonl"] as const) {
              const held = yield* Deferred.make<void>();
              let inspections = 0;
              const source = Ledger.of({
                ...paged,
                transaction: (step) =>
                  Effect.suspend(() =>
                    inspections++ === 1
                      ? Deferred.succeed(held, undefined).pipe(
                          Effect.andThen(Deferred.await(resume)),
                        )
                      : Effect.void,
                  ).pipe(Effect.andThen(paged.transaction(step))),
              });
              const exportFile = client(source)
                .exportRoom(pin, { ...choice, format })
                .pipe(Effect.provideService(SendDoor, sendDoor));
              const job = yield* saveHistory(join(directory, format), exportFile).pipe(
                Effect.result,
                Effect.forkScoped,
              );
              yield* Effect.raceFirst(
                Deferred.await(held),
                Fiber.join(job).pipe(Effect.andThen(Effect.die("skipped release check"))),
              );
              saves.push(job);
            }
            yield* posts.remove(f.room, send);
            yield* Deferred.succeed(resume, undefined);
            for (const job of saves) expect((yield* Fiber.join(job))._tag).toBe("Failure");
            expect(readdirSync(directory)).toEqual([]);
            const pending = calls.remote(interrupt(link, "post", false).link).posts;
            yield* pending.submit(pin, delivery("pending"), "draft-sentinel");
            yield* calls.sync(link);
            const result = yield* trace(false);
            expect(yield* read(ledger, "os/steps")).toEqual(before);
            for (const format of ["text", "jsonl"] as const) {
              let inspected = false;
              const door = SendDoor.of((tx) =>
                Result.map(sendDoor(tx), (proof) => {
                  const lost = inspected;
                  inspected = true;
                  return {
                    ...proof,
                    gate: {
                      ...proof.gate,
                      check: (id, action) =>
                        lost && id === "bin"
                          ? Result.fail(new TreeRefused({ reason: "denied" }))
                          : proof.gate.check(id, action),
                    },
                  };
                }),
              );
              yield* Effect.flip(
                localPosts
                  .exportRoom(pin, { ...choice, format })
                  .pipe(Effect.provideService(SendDoor, door)),
              );
            }
            return result;
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open(options);
            const posts = p.posts!;
            const pin = yield* posts.open(f.path);
            for (const file of remote)
              expect(yield* posts.exportRoom(pin, { ...choice, format: file.format })).toEqual(
                file,
              );
          }).pipe(Effect.provideService(SendDoor, sendDoor)),
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    depth,
  );

it.effect.prop(
  "F7 a job whose step lost its version says so once, as the job, and is told whole when it is back",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, options, without } = yield* scripted(draw, ["worker", "helper"]);
      const rows = Effect.fnUntraced(function* (
        sender: typeof f.host | typeof f.guest,
        programs: typeof options.programs,
        after?: JobQuery["after"],
      ) {
        const { tree, sendDoor } = yield* f.bind([sender]);
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const { posts } = yield* open({ ...options, programs, senders: [sender] });
            const read = yield* posts!.open(f.path);
            const follow = delivery("rows");
            return yield* posts!.followJobs({
              read,
              follow,
              history: true,
              ...(after ? { after } : {}),
            });
          }),
        ).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor));
      });
      const gone = without(root + "/tools/worker");
      const lone = yield* rows(f.host, gone);
      // What its own person typed to it is no step of the job, so it still stands there.
      const typed = ["@after say", "@after help"];
      expect(lone.rows.map((row) => row.text)).toEqual([lost, ...typed]);
      expect(lone.rows[0]).toMatchObject({ job: { name: "after" } });
      const back = yield* rows(f.host, options.programs, lone.after);
      // The two lines were shown already, so they are not told again.
      expect(back.rows.map((row) => row.text)).toEqual([
        "running",
        "job: running",
        "job: nested-words",
        "seen-worker",
        "two: running",
        "two: helper-words",
        "seen-helper",
      ]);
      // This reader may not open the folder of the missing step.
      const shown = JSON.stringify((yield* rows(f.guest, gone)).rows);
      expect(shown).not.toMatch(/job|two|nested|helper/u);
      for (const line of typed) expect(shown).not.toContain(line);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
