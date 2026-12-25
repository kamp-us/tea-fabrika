import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { defaults, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Fiber, Layer, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { acquire } from "./Computer.ts";
import {
  flowAnswers,
  flowReads,
  flowSaves,
  hears,
  programs,
  track,
  world,
} from "./Connections.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { root } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { mailOf, setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { rules } from "./Writers.ts";

/** Each host opens the file anew, and closes it when it stops. */
const onFile = (file: string): NonNullable<Parameters<typeof world>[1]> => {
  let seeded = false;
  return (source, executable) =>
    Effect.gen(function* () {
      if (!seeded) yield* seed(file, source);
      seeded = true;
      const db = yield* acquire(file);
      const admitted = rules([], undefined, executable);
      return Context.get(
        yield* Layer.build(
          Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, admitted.list).pipe(
            Layer.provide(admitted.layer),
          ),
        ),
        Ledger,
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.orDie);
};

// Memory cannot show that the file's own ledger wakes the room. Plant: sleep the whole recheck between two looks.
it.effect.prop(
  "L36 on a real file a word crosses two connections in under two seconds, before and after the host opens it again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, onFile(yield* fileOf), 1);
      yield* f.step("box", "a");
      yield* f.step("box", "b");
      const c = yield* f.step("box", "c");
      yield* f.wire("ada", "@a: said -> @b.pass");
      yield* f.wire("ada", "@b: said -> @c.check");
      for (const words of [["w1"], ["w1", "w2"], ["w1", "w2", "w3"]]) {
        if (words.length === 3) yield* f.reopen;
        yield* f.type("noor", "@a say --commit " + words.at(-1));
        yield* hears(f, c, words, 2000);
      }
      yield* f.rest(3);
      expect(yield* f.sends).toHaveLength(6);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "L4 a connection on a real file keeps its start and its sends, wherever the host stops",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const f = yield* world(draw, onFile(file));
      const t = track(f);
      /** Open the host again and stop it at one place. It runs a cut step before it is up, so it may never be. */
      const stopAt = Effect.fnUntraced(function* (match: Parameters<typeof f.pause>[0]) {
        const at = yield* f.pause(match);
        const host = yield* Effect.forkScoped(f.open);
        yield* at.reached;
        yield* Fiber.interrupt(host);
        yield* f.close;
      });
      const writes = (place: string) => (stream: string, type: string) =>
        stream === place && type !== "read";
      const t7 = [yield* f.step("box", "t7"), "t7"] as const;
      const after = [yield* f.step("box", "after"), "after"] as const;
      const line = "@t7: done -> @after.check";
      const heard = yield* f.pause(flowSaves);
      const reply = yield* f.type("ada", line);
      if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
      yield* heard.reached;
      yield* f.close;
      // The same host stops again inside the check, and once more just after the row.
      yield* stopAt(flowReads);
      yield* stopAt(flowAnswers);
      yield* f.open;
      const { send } = yield* f.mail(reply.position);
      const answer = yield* f.answered(send);
      expect(answer).toMatchObject({
        since: reply.position,
        number: 1,
        result: { _tag: "connected" },
      });
      expect(yield* f.told("ada", send)).toBe(`connected ${line} · starts with the next done`);
      t.line("ada", t7[0], "done", after[0], "check", reply.position);
      yield* t.say("noor", t7);
      yield* t.say("noor", t7, "end");
      const chosen = yield* f.pause(writes("os/handoffs"));
      const { step } = yield* f.post({ _tag: "look" });
      yield* chosen.reached;
      yield* f.close;
      yield* stopAt(writes("os/sends"));
      yield* f.open;
      yield* f.ended(step);
      expect(yield* t.drain()).toEqual({ sent: 1, refused: 0 });
      expect(yield* f.answers).toHaveLength(1);
      expect(yield* f.sends).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const settle = Effect.repeat(Effect.yieldNow, { times: 300 });
/** A project on a file of its own, opened as the installed command opens it. */
const installed = Effect.fnUntraced(function* (draw: Parameters<typeof setup>[0]) {
  const f = yield* setup(draw);
  const { pack, heard } = yield* programs(1);
  for (const change of pack.changes) yield* f.change(change);
  const { tree, sendDoor } = yield* f.bind(f.chain);
  const plan = yield* Script.prepare(pack, root, "catalog").pipe(Effect.provideService(Tree, tree));
  const file = yield* fileOf;
  let ledger: Ledger["Service"];
  const open = openWith(
    { ...f.installed, file, programs: plan.programs, versions: plan.versions },
    (active) => {
      ledger = active.ledger;
      return Effect.context<Tree>();
    },
  ).pipe(Effect.provideService(Tree, tree));
  yield* Effect.scoped(open);
  yield* seed(file, f.ledger);
  const until = Effect.fnUntraced(function* (what: string, done: Effect.Effect<boolean>) {
    for (let tries = 0; tries < 3000; tries++) {
      if (yield* done) return;
      yield* Effect.promise(() => new Promise((next) => setTimeout(next, 1)));
    }
    return yield* Effect.die(new Error("never saw " + what));
  });
  const rows = (stream: string, count: number) =>
    until(
      `${count} rows of ${stream}`,
      Effect.map(Effect.orDie(read(ledger!, stream)), (all) => all.length >= count),
    );
  const said = (count: number) =>
    until(
      `${count} words`,
      Effect.gen(function* () {
        const [name] = (yield* read(ledger!, "os/steps")).map(
          ({ body }) =>
            Schema.decodeUnknownSync(
              Schema.Struct({
                result: Schema.Struct({
                  to: Schema.Struct({ name: Schema.String, id: Schema.String }),
                }),
              }),
            )(body).result.to,
        );
        const journal = yield* read(ledger!, `journal/${name!.name}#${name!.id}`);
        return (
          journal.filter((row) => JSON.stringify(row.body).includes('"name":"said"')).length >=
          count
        );
      }).pipe(Effect.orDie),
    );
  const inside = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.scoped(work).pipe(
      Effect.provideService(SendDoor, sendDoor),
      Effect.provideService(Tree, tree),
    );
  const round = Effect.andThen(TestClock.adjust(recheck), settle);
  /** Open a prompt in the room. */
  const prompt = Effect.gen(function* () {
    const p = yield* open;
    const prompt = yield* p
      .fabsh({
        packs: new Map([["sample", pack]]),
        script: ({ name }) => Effect.succeed(plan.imports.get(root + "/" + name)!.declaration),
      })
      .prompt(f.path);
    status(yield* prompt.line("from /packs/sample use box"), "local");
    return prompt;
  });
  const saved = (stream: string) => Effect.suspend(() => read(ledger!, stream));
  return {
    f,
    plan,
    heard,
    open,
    prompt,
    until,
    rows,
    said,
    inside,
    round,
    saved,
    ledger: () => ledger!,
  };
});

it.effect.prop(
  "L19 in an installed project a typed line hears the next word of its source once, also when the project closes right after that word",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const p = yield* installed(draw);
      yield* p.inside(
        Effect.gen(function* () {
          const prompt = yield* p.prompt;
          for (const [i, name] of ["a", "b"].entries()) {
            status(yield* prompt.line("box as " + name), "accepted");
            yield* p.rows("os/steps", i + 1);
          }
          status(yield* prompt.line("@a say --commit before"), "accepted");
          yield* p.said(1);
          status(yield* prompt.line("@a: said -> @b.check"), "accepted");
          const answered = Effect.gen(function* () {
            const names = yield* Stream.runCollect(p.ledger().streams("os/connections/"));
            return names.length === 1;
          });
          yield* p.until("the answer to the line", Effect.orDie(answered));
          for (let i = 0; i < 3; i++) yield* p.round;
          status(yield* prompt.line("@a say --commit after"), "accepted");
          yield* p.said(2);
        }),
      );
      expect(p.heard).toEqual([]);
      yield* p.inside(
        Effect.gen(function* () {
          yield* p.open;
          // The clock stands still: the first look comes with the opening.
          yield* p.until(
            "the word",
            Effect.sync(() => p.heard.length > 0),
          );
          for (let i = 0; i < 3; i++) yield* p.round;
          expect(p.heard.map(({ input, commit }) => input + " " + commit)).toEqual(["check after"]);
          // Two starts, two words, the line, one question to the room, and what the room sent.
          expect(yield* p.saved("os/sends")).toHaveLength(7);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plants: give the replayed line to the flow again; turn the words into a number inside the flow.
it.effect.prop(
  "R4 in an installed project a removed connection stays removed over a restart, whatever old line comes again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const p = yield* installed(draw);
      const line = "@a: said -> @b.check";
      const connections = Effect.gen(function* () {
        const names = yield* Stream.runCollect(p.ledger().streams("os/connections/"));
        return names[0] ? yield* p.saved(names[0]) : [];
      }).pipe(Effect.orDie);
      const grown = (count: number) =>
        p.until(
          `${count} rows of the connections`,
          Effect.map(connections, (rows) => rows.length >= count),
        );
      const typed: { source: string; position: number }[] = [];
      yield* p.inside(
        Effect.gen(function* () {
          const prompt = yield* p.prompt;
          for (const [i, name] of ["a", "b"].entries()) {
            status(yield* prompt.line("box as " + name), "accepted");
            yield* p.rows("os/steps", i + 1);
          }
          const type = Effect.fnUntraced(function* (text: string) {
            const reply = yield* prompt.line(text);
            if (reply._tag !== "accepted")
              return yield* Effect.die(new Error(JSON.stringify(reply)));
            typed.push({ source: text, position: reply.position });
          });
          yield* type(line);
          yield* grown(1);
          status(yield* prompt.line("@a say --commit one"), "accepted");
          yield* p.said(1);
          for (let i = 0; i < 3; i++) yield* p.round;
          yield* p.until(
            "the word",
            Effect.sync(() => p.heard.length > 0),
          );
          yield* type("disconnect " + line);
          yield* grown(2);
        }),
      );
      const before = yield* p.inside(
        Effect.gen(function* () {
          yield* p.open;
          const saved = { rows: yield* connections, sends: yield* p.saved("os/sends") };
          // The same two lines come once more, with the ids they had.
          for (const { source, position } of typed) {
            const mail = (yield* p.saved(InboxLedger.streamOf(roomName(p.f.room)))).find(
              (row) => row.position === position,
            )!;
            const { send, to, message } = mailOf(mail);
            const again = commands(
              p.ledger(),
              p.f.installed.computer,
              p.f.chain,
              p.plan.programs,
              send.issuer,
            );
            const { read: room } = yield* (yield* Tree).open(p.f.path);
            const checked = {
              source,
              message,
              room,
              to,
              range: { start: 0, end: source.length },
              selections: [],
              endpoints: [],
              shared: true as const,
            };
            expect(yield* again.admit(to, send.local, message, checked)).toMatchObject({
              _tag: "accepted",
              position,
            });
          }
          expect(yield* connections).toEqual(saved.rows);
          expect(yield* p.saved("os/sends")).toHaveLength(saved.sends.length);
          return saved;
        }),
      );
      yield* p.inside(
        Effect.gen(function* () {
          const prompt = yield* p.prompt;
          status(yield* prompt.line("@a say --commit two"), "accepted");
          yield* p.said(2);
          for (let i = 0; i < 6; i++) yield* p.round;
          expect(yield* connections).toEqual(before.rows);
          expect(before.rows.map(({ type }) => type)).toEqual(["decision", "removed"]);
          // The word is the only new send, and nobody heard it.
          expect(yield* p.saved("os/sends")).toHaveLength(before.sends.length + 1);
          expect(p.heard.map(({ input, commit }) => input + " " + commit)).toEqual(["check one"]);
          expect(yield* prompt.line("disconnect")).toMatchObject({
            _tag: "canceled",
            text: "Nothing is connected in this room.",
          });
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
