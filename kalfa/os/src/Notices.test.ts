/** What one look of an open prompt costs, and that a host which has looked before always tells what a host that reads everything tells. */
import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Position } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Context, Deferred, Effect, Exit, Fiber, Option, Result, Stream } from "effect";

import { counted } from "./PostCost.test-support.ts";
import type { Read } from "./Read.ts";
import { setup as rooms } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { answer, type Chain, rig, until } from "./SendExport.test-support.ts";
import { sentence } from "./SendResult.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { stamped } from "./Writers.ts";

type Rig = Effect.Success<ReturnType<typeof rig>>;
type Store = Ledger["Service"];
const slow = { ...depth, timeout: 60_000 };

/** The saved rows as they stood once `cut` was written, from a host that keeps what it read. `then` runs after each transaction. */
const warm = (ledger: Store, cut: () => number, then: Effect.Effect<void> = Effect.void) => {
  const key = {};
  const seen = until(ledger, cut);
  const at = (then: Effect.Effect<void>) =>
    Ledger.of({
      ...seen,
      transaction: (step) =>
        Effect.tap(
          seen.transaction((tx) =>
            step(tx, (stream) => ({ ledger: key, committed: tx.head(stream).revision })),
          ),
          () => then,
        ),
    });
  return Object.assign(at(then), { at });
};

/** Each message this reader sent, worked out one by one from the whole history, then the ended jobs: what a look must tell. */
const looks = Effect.fnUntraced(function* (f: Rig, source: Store, chain: Chain = [f.guest]) {
  const reader = yield* f.reader(chain, source);
  const { runner } = yield* stamped(Context.make(Ledger, source), chain);
  const p = commands(runner, { project: f.project, place: f.computer }, chain, [], id());
  const each = Effect.map(reader.run(p.find(f.room)), (rows) =>
    rows.flatMap(({ send, outcome }) => (outcome ? [sentence(send, outcome)] : [])),
  );
  return { ...reader, each, p };
});

const settle = <A, E, R>(look: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(look), (exit) => (Exit.isSuccess(exit) ? exit.value : "failed"));

// Plants: keep no outcomes; read a journal from its start; read the handoffs for each job; validate each ending again.
it.effect.prop(
  "NL1 a look reads as many rows after many answered messages and stopped jobs as after a few",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const measure = Effect.fnUntraced(function* (jobs: number) {
        const f = yield* rooms(draw, Effect.void, shared, undefined, {
          mayStop: () => Result.void,
        });
        const { ledger, cost } = counted(f.ledger);
        const host = yield* f.memory(undefined, ledger, [f.host]);
        const mine = yield* host.connect([f.guest]);
        const { tree } = yield* f.bind([f.guest]);
        const pin = (yield* tree.open(f.path)).read;
        const prompt = yield* mine.prompt();
        const look = Effect.gen(function* () {
          const before = cost.rows;
          const told = yield* mine.run(mine.p.notices(pin));
          return { rows: cost.rows - before, told };
        });
        let count = 0;
        const start = Effect.gen(function* () {
          const name = "j" + ++count;
          expect((yield* prompt.line("ci --ticket " + count + " as " + name))._tag).toBe(
            "accepted",
          );
          yield* Effect.repeat(mine.run(mine.p.find()), {
            until: (all) => all.filter((one) => one.outcome).length === count,
            times: 5000,
          });
          return name;
        });
        const stop = Effect.fnUntraced(function* (name: string) {
          expect((yield* prompt.line("stop @" + name + " --yes"))._tag).toBe("ending");
          yield* Effect.repeat(mine.run(mine.p.notices(pin)), {
            until: (all) => all.some(({ text }) => text.startsWith("Ended @" + name)),
            times: 5000,
          });
        });
        for (let n = 0; n < jobs; n++) yield* stop(yield* start);
        yield* look;
        const idle = yield* look;
        expect(idle.told).toHaveLength(2 * jobs);
        const name = yield* start;
        const answered = yield* look;
        expect(answered.told).toHaveLength(2 * jobs + 1);
        yield* stop(name);
        const ended = yield* look;
        expect(ended.told).toHaveLength(2 * jobs + 2);
        return [idle.rows, answered.rows, ended.rows];
      });
      const few = 1 + (draw.id % 3);
      expect(yield* measure(few + 12)).toEqual(yield* measure(few));
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "NL1 a look with a message still open reads as many rows on a job that answered many as on one that answered a few",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const measure = Effect.fnUntraced(function* (messages: number) {
        const f = yield* rig(draw);
        const { ledger, cost } = counted(f.ledger);
        const { told } = yield* f.reader([f.guest], ledger);
        const { send } = yield* f.sender([f.guest]);
        const look = Effect.gen(function* () {
          const before = cost.rows;
          const seen = yield* told;
          return [seen.length, cost.rows - before];
        });
        const to = yield* f.begin();
        const say = Effect.fnUntraced(function* (key: string, act: "ok" | "fail") {
          const sent = yield* send(to, key, act);
          yield* f.settled(to, key, sent, act === "ok" ? "step_ok" : "step_err");
        });
        for (let n = 0; n < messages; n++) yield* say("m" + n, n % 2 ? "fail" : "ok");
        yield* look;
        yield* say("one", "ok");
        const arrived = yield* look;
        yield* send(to, "open", "block");
        yield* f.blocked;
        // The rows of a crashed or started step can still follow, so the job is quiet from the second look on.
        yield* look;
        const waiting = yield* look;
        expect([arrived[0], waiting[0]]).toEqual([messages + 1, messages + 1]);
        yield* f.end(to, "stop");
        yield* look;
        const over = yield* look;
        expect(over[0]).toBeGreaterThan(messages + 1);
        return [arrived[1], waiting[1], over[1]];
      });
      const few = 1 + (draw.id % 3);
      expect(yield* measure(few + 20)).toEqual(yield* measure(few));
    }).pipe(Effect.scoped),
  slow,
);

/** One person's messages to two jobs of one name, with every way a message can come out, and a second person's among them. */
const story = Effect.fnUntraced(function* (f: Rig, how: "stop" | "kill" | "normal") {
  const chains: readonly Chain[] = [[f.guest], [f.host]];
  const [mine, theirs] = yield* Effect.forEach(chains, (chain) => f.sender(chain));
  const { p, run } = yield* looks(f, f.ledger);
  // The rig keeps a reader's access for one saved tree, so every grant comes before the first cut.
  const first = (yield* read(f.ledger, "permissions/relationships")).at(-1)!.position;
  yield* f.fresh;
  const to = yield* f.begin();
  const quiet = yield* mine!.send(to, "z");
  yield* f.settled(to, "z", quiet);
  const wrong = yield* mine!.send(to, "y", "fail");
  yield* f.settled(to, "y", wrong, "step_err");
  const other = yield* theirs!.send(to, "z", "die");
  yield* f.settled(to, "z", other);
  // A script answers a message, holds it, and sets it aside later.
  yield* run(
    p.scripts.setAside({ name: to.name, id: to.id! }, Program.DeliveryId.make(quiet.entry)),
  );
  yield* f.operator.control(to, "pause");
  const last = yield* mine!.send(to, "v", how === "normal" ? "finish" : "block");
  yield* mine!.send(to, "a");
  yield* theirs!.send(to, "a");
  yield* f.operator.control(to, "resume");
  if (how !== "normal") yield* f.blocked;
  yield* f.end(to, how);
  yield* f.fresh;
  const next = yield* f.begin();
  yield* f.settled(next, "b", yield* mine!.send(next, "b"));
  yield* mine!.send(next, "c", "block");
  yield* f.blocked;
  return { chains, first, to, last };
});

/** Every saved position from the first message on, in order. */
const positions = Effect.fnUntraced(function* (ledger: Store, first: number) {
  const names = yield* Stream.runCollect(ledger.streams(""));
  const rows = (yield* Effect.forEach(names, (name) => read(ledger, name))).flat();
  return rows
    .map((row) => row.position)
    .filter((at) => at > first)
    .sort((a, b) => a - b);
});

/** The same history, but the last answer of this job is saved after all else, as from a step that outlived its job's end. */
const late = Effect.fnUntraced(function* (ledger: Store, { to, last }: Story) {
  const stream = "journal/" + to.name + "#" + to.id;
  const from = (yield* answer(ledger, to, "step_ok", last.entry))!.position;
  const move = (row: Entry) =>
    row.stream === stream && row.position >= from
      ? { ...row, position: Position.make(row.position + 1_000_000) }
      : row;
  const moved = (yield* read(ledger, stream)).filter((row) => row.position >= from).map(move);
  const history = wrap(ledger, (tx) => ({
    ...tx,
    get: (...args) => Option.map(tx.get(...args), move),
    read: (...args) => {
      const page = tx.read(...args);
      return { ...page, entries: page.entries.map(move) };
    },
  }));
  return { history, cuts: moved.map((row) => row.position) };
});
type Story = Effect.Success<ReturnType<typeof story>>;

// Plants: take an answer as final; skip an open message for good; count a message as checked against rows it was not; keep one list for all people.
for (const how of ["stop", "kill", "normal", "late"] as const)
  it.effect.prop(
    "NL2 at every saved row a host that looked before tells what a full read tells, for a job that ends by " +
      how,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const told = yield* story(f, how === "late" ? "normal" : how);
        const { history, cuts: after } =
          how === "late" ? yield* late(f.ledger, told) : { history: f.ledger, cuts: [] };
        const cuts = [...(yield* positions(f.ledger, told.first)), ...after];
        let cut = 0;
        const whole = until(history, () => cut);
        const stride = 2 + (draw.id % 5);
        // One host looks after every row, the other after a few at a time. Both people share each host.
        const hosts = [1, stride].map((every) => ({ every, source: warm(history, () => cut) }));
        const readers = yield* Effect.forEach(told.chains, (chain) =>
          Effect.gen(function* () {
            const cold = yield* looks(f, whole, chain);
            const kept = yield* Effect.forEach(hosts, ({ every, source }) =>
              Effect.map(looks(f, source, chain), (look) => ({ every, look })),
            );
            return { cold, kept };
          }),
        );
        const seen = new Set<string>();
        for (const [n, at] of cuts.entries()) {
          cut = at;
          for (const [person, { cold, kept }] of readers.entries()) {
            const all = yield* settle(cold.told);
            const texts = all === "failed" ? all : all.map(({ text }) => text);
            if (all !== "failed" && texts !== "failed") {
              const each = yield* cold.each;
              expect(texts.filter((text) => !text.startsWith("Ended @"))).toEqual(each);
              expect(new Set(all.map((one) => one.id)).size).toBe(all.length);
              for (const text of each) seen.add(person + text);
            }
            for (const { every, look } of kept)
              if (n % every === 0 || n === cuts.length - 1)
                expect(yield* settle(look.told), "row " + at + " every " + every).toEqual(all);
          }
        }
        const heard = (word: string) => [...seen].some((text) => text.endsWith(word));
        expect(heard("z was answered.") && heard("z was refused.")).toBe(true);
        expect(heard("y was refused.") && heard("a was never taken.")).toBe(true);
        expect(heard("v was answered.")).toBe(how === "normal" || how === "late");
        expect(heard("v was interrupted. Its result is unknown.")).toBe(how !== "normal");
      }).pipe(Effect.scoped),
    slow,
  );

// Plants: keep the answer to who may read; keep the list of a person who lost the room and show it.
it.effect.prop(
  "NL3 a person who loses the room is told nothing at the next look, and all of it again once back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      yield* story(f, draw.order ? "stop" : "normal");
      const source = warm(f.ledger, () => Infinity);
      const { p } = yield* looks(f, source);
      const { sendDoor, tree } = yield* f.bind([f.guest], source);
      const cold = yield* looks(f, f.ledger);
      const told = (pin: Read) =>
        p.notices(pin).pipe(Effect.provideService(SendDoor, sendDoor), Effect.result);
      const pin = (yield* tree.open(f.path)).read;
      const before = yield* told(pin);
      expect(before).toEqual(Result.succeed(yield* cold.told));
      expect(Result.getOrThrow(before).length).toBeGreaterThan(3);
      const roles = ["reader", "writer", "user"];
      for (const role of roles) yield* f.grant(f.room, role, undefined, "Delete");
      expect(yield* told(pin)).toMatchObject({ _tag: "Failure", failure: { reason: "denied" } });
      for (const role of roles) yield* f.grant(f.room, role);
      // The old pin stays over. A new one shows the same as before.
      expect(yield* told(pin)).toMatchObject({ _tag: "Failure", failure: { reason: "denied" } });
      expect(yield* told((yield* tree.open(f.path)).read)).toEqual(before);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: count a message as checked before its answer is worked out; keep an answer worked out before the message was opened again.
it.effect.prop(
  "NL4 a look that is cut off, or that another look overtakes, loses no notice",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { first } = yield* story(f, draw.order ? "stop" : "kill");
      const cuts = yield* positions(f.ledger, first);
      let cut = 0;
      const cold = yield* looks(
        f,
        until(f.ledger, () => cut),
      );
      for (const way of ["cut off", "overtaken"] as const)
        for (let step = 1; step <= 5; step++) {
          let source = warm(f.ledger, () => cut);
          let next = yield* looks(f, source);
          for (const [n, at] of cuts.entries()) {
            if (n % 7 !== step) continue;
            cut = at;
            // The overtaken look is its host's first, so all it works out is new.
            if (way === "overtaken") {
              source = warm(f.ledger, () => cut);
              next = yield* looks(f, source);
            }
            let left = step;
            const reached = yield* Deferred.make<void>();
            const resume = yield* Deferred.make<void>();
            const stop = Effect.suspend(() =>
              --left === 0
                ? Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(resume))
                : Effect.void,
            );
            const slowLook = yield* looks(f, source.at(stop));
            const pin = yield* Effect.result(cold.run(cold.posts.open(f.path)));
            if (Result.isFailure(pin)) continue;
            const running = yield* Effect.forkChild(
              Effect.exit(slowLook.run(slowLook.p.notices(pin.success))),
            );
            yield* Effect.raceFirst(Deferred.await(reached), Fiber.await(running));
            if (way === "cut off") yield* Fiber.interrupt(running);
            else {
              cut = cuts[n % 2 ? cuts.length - 1 : Math.min(n + 5, cuts.length - 1)]!;
              yield* settle(next.told);
              yield* Deferred.succeed(resume, undefined);
              yield* Fiber.await(running);
            }
            expect(yield* settle(next.told), way + " " + step).toEqual(yield* settle(cold.told));
          }
        }
    }).pipe(Effect.scoped),
  slow,
);
