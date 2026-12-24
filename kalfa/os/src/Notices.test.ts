/** What one look of an open prompt costs, and that a host which has looked before always tells what a host that reads everything tells. */
import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Position } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Context, Deferred, Effect, Exit, Fiber, Option, Result, Stream } from "effect";

import { controls } from "./Control.ts";
import { nameOf } from "./Pause.test-support.ts";
import type { Read } from "./Read.ts";
import { decisions, setup as rooms } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { counted, id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { answer, asker, type Chain, rig, until } from "./SendExport.test-support.ts";
import { sentence } from "./SendResult.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { SendDoor, Tree } from "./Tree.ts";
import { stamped } from "./Writers.ts";

type Rig = Effect.Success<ReturnType<typeof rig>>;
type Store = Ledger["Service"];
const slow = { ...depth, timeout: 120_000 };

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

/** Each message this reader sent, worked out one by one from the whole history: what a look must tell, all but the ones that went well. */
const looks = Effect.fnUntraced(function* (f: Rig, source: Store, chain: Chain = [f.guest]) {
  const reader = yield* f.reader(chain, source);
  const { runner } = yield* stamped(Context.make(Ledger, source), chain);
  const home = { project: f.project, place: f.computer };
  const bound = yield* controls(home, chain);
  const none = undefined;
  const p = commands(runner, home, chain, [], id(), none, none, none, none, bound);
  const each = Effect.map(reader.run(p.find(f.room)), (rows) =>
    rows.flatMap(({ send, outcome }) =>
      outcome
        ? [
            {
              well: outcome._tag === "answered",
              text: sentence(send, outcome),
              risks: outcome.risks,
            },
          ]
        : [],
    ),
  );
  const told = reader.run(Effect.flatMap(reader.posts.open(f.path), p.notices));
  return { ...reader, told, each, p };
});

const settle = <A, E, R>(look: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(look), (exit) => (Exit.isSuccess(exit) ? exit.value : "failed"));

// Plants: keep no outcomes; read a journal from its start; read the handoffs for each job; keep an ended job's rows; validate each ending again.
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
        // `start` waited for each answer, and a look tells only of the jobs that ended.
        expect(idle.told).toHaveLength(jobs);
        const name = yield* start;
        const answered = yield* look;
        expect(answered.told).toEqual(idle.told);
        yield* stop(name);
        const ended = yield* look;
        expect(ended.told).toHaveLength(jobs + 1);
        return [idle.rows, answered.rows, ended.rows];
      });
      const few = 1 + (draw.id % 3);
      expect(yield* measure(few + 6)).toEqual(yield* measure(few));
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
        // It reads past the count, so it can say how far the messages are and cost the look nothing.
        const { results } = yield* f.reader([f.guest]);
        const { send } = yield* f.sender([f.guest]);
        const look = Effect.gen(function* () {
          const { rows, heads } = { ...cost };
          const seen = yield* told;
          return [seen.length, cost.rows - rows, cost.heads - heads];
        });
        // Jobs that answered and ended: their rows are let go, so a look asks nothing of them.
        for (let n = 0; n < messages / 4; n++) {
          const over = yield* f.begin();
          yield* send(over, "over" + n, "ok");
          yield* look;
          yield* f.settled(over, "done" + n, yield* send(over, "done" + n, "finish"));
          yield* f.end(over, "normal");
          yield* look;
        }
        const over = 2 * Math.ceil(messages / 4);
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
        const wrong = Math.floor(messages / 2);
        const all = yield* results;
        expect(all).toHaveLength(over + messages + 1);
        expect(all.filter((how) => how === "refused")).toHaveLength(wrong);
        expect([arrived[0], waiting[0]]).toEqual([wrong, wrong]);
        yield* f.end(to, "stop");
        yield* look;
        const last = yield* look;
        expect(last[0]).toBeGreaterThan(wrong);
        return [arrived, waiting, last].map(([, ...cost]) => cost);
      });
      const few = 1 + (draw.id % 3);
      expect(yield* measure(few + 16)).toEqual(yield* measure(few));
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
  // A step that hands work on: what it left running is told with its message once a person stops the job.
  const relay = yield* f.begin(f.room, nameOf("relay"));
  yield* f.settled(relay, "r", yield* mine!.send(relay, "r", "ok", "note"));
  yield* f.end(relay, "stop");
  const ask = (how: string) => ({ _tag: "ask", data: { how } });
  const one = yield* f.begin(f.room, asker);
  const refused = yield* mine!.send(one, "q", "ok", ask("denied"));
  yield* f.settled(one, "q", refused);
  yield* f.end(one, "normal");
  const elsewhere = yield* f.begin("public", asker);
  yield* f.settled(elsewhere, "t", yield* mine!.send(elsewhere, "t", "ok", ask("answer")));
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
  return { chains, first, late: { to, last }, refusedLate: { to: one, last: refused } };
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
const late = Effect.fnUntraced(function* (ledger: Store, { to, last }: Story["late"]) {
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

const ways = {
  stop: "a job is stopped",
  kill: "a job is killed",
  normal: "a job finishes",
  late: "an answer is saved after its job's end",
  refusedLate: "a refusal is saved after its job's end",
};
// Plants: tell of an input that went well; leave out a refusal too; leave out all of a message that went well, with the work it left running.
// Plants: take an answer as final; take a late answer or refusal as final; tell another room's messages; leave out what a job left running; skip an open message for good; count a message as checked against rows it was not; keep one list for all people.
for (const how of ["stop", "kill", "normal", "late", "refusedLate"] as const)
  it.effect.prop(
    "NL2 at every saved row a look tells every result but a good one, also on a host that looked before: " +
      ways[how],
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const told = yield* story(f, how === "stop" || how === "kill" ? how : "normal");
        const { history, cuts: after } =
          how === "late" || how === "refusedLate"
            ? yield* late(f.ledger, told[how])
            : { history: f.ledger, cuts: [] };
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
        const well = new Set<string>();
        for (const [n, at] of cuts.entries()) {
          cut = at;
          // The rows moved to the end are the point of two of these histories, so everyone looks at each of the last few.
          const often = n % stride === 0 || n >= cuts.length - 4;
          for (const [person, { cold, kept }] of readers.entries()) {
            if (person && !often) continue;
            const all = yield* settle(cold.told);
            if (all !== "failed" && often) {
              const each = yield* cold.each;
              const own = all.filter(({ id }) => !/^(?:\["|)end:/u.test(id));
              expect(own.map(({ text }) => text)).toEqual(
                each.flatMap(({ well, text, risks = [] }) => [...(well ? [] : [text]), ...risks]),
              );
              expect(new Set(all.map((one) => one.id)).size).toBe(all.length);
              for (const { text } of own) seen.add(person + text);
              for (const one of each) if (one.well) well.add(person + one.text);
            }
            for (const { every, look } of kept)
              if (every === 1 || often)
                expect(yield* settle(look.told), "row " + at + " every " + every).toEqual(all);
          }
        }
        const among = (texts: ReadonlySet<string>) => (word: string) =>
          [...texts].some((text) => text.endsWith(word));
        const [heard, went] = [among(seen), among(well)];
        expect(heard("was answered.")).toBe(false);
        // It went well first, and nothing said so. Its later refusal is told.
        expect(went("z was answered.") && heard("z was refused.")).toBe(true);
        expect(heard("y was refused.") && heard("a was never taken.")).toBe(true);
        const ended = how === "stop" || how === "kill";
        expect(went("v was answered.")).toBe(!ended);
        expect(heard("v was interrupted. Its result is unknown.")).toBe(ended || how === "late");
        expect(heard("you may not do this here.")).toBe(true);
        expect(heard("q was interrupted. Its result is unknown.")).toBe(how === "refusedLate");
        expect(heard("Admitted work may continue.")).toBe(true);
        expect(went("t was answered.")).toBe(false);
      }).pipe(Effect.scoped),
    slow,
  );

// Plants: work the ended jobs out for each message; work them out when no message has an outcome; tell every message what the first one's job left running.
it.effect.prop(
  "NL5 a list of sent messages reads the tree and the endings as often for many as for a few, and tells each what it tells alone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { ledger, cost } = counted(f.ledger);
      const { p, run } = yield* looks(f, ledger);
      const { send } = yield* f.sender([f.guest]);
      const spent = Effect.fnUntraced(function* <A, E>(look: Effect.Effect<A, E, SendDoor>) {
        cost.reads.clear();
        const sent = yield* run(look);
        return { sent, reads: [Tree.stream, "os/endings"].map((at) => cost.reads.get(at) ?? 0) };
      });
      const list = spent(p.find(f.room));
      const quiet = yield* f.begin();
      yield* f.end(quiet, "stop");
      yield* list;
      const none = yield* list;
      expect(none.sent).toEqual([]);
      expect(none.reads[1]).toBe(0);
      // The relay hands its note to this job.
      const to = yield* f.begin();
      const relay = yield* f.begin(f.room, nameOf("relay"));
      yield* f.settled(relay, "r", yield* send(relay, "r", "ok", "note"));
      yield* f.end(relay, "stop");
      const few = yield* list;
      // The message, and the note it had the relay hand on.
      expect(few.sent).toHaveLength(2);
      expect(few.reads.every((count) => count > 0)).toBe(true);
      const more = 2 + (draw.id % 4);
      for (let n = 0; n < more; n++) yield* f.settled(to, "m" + n, yield* send(to, "m" + n));
      const many = yield* list;
      expect(many.sent).toHaveLength(2 + more);
      const alone = yield* Effect.forEach(many.sent, (row) => spent(p.result(row.send)));
      expect(many.sent.map(({ outcome }) => outcome)).toEqual(alone.map((one) => one.sent));
      expect(many.sent.map(({ outcome }) => outcome?.risks)).toEqual([
        ["Admitted work may continue."],
        ...Array.from({ length: 1 + more }, () => undefined),
      ]);
      for (const one of [few, ...alone]) expect(many.reads).toEqual(one.reads);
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
            if (n % 13 !== step) continue;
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

// Plants: show one row for two failures; leave out a refusal; take an input that went well out of My requests; tell of one that still waits.
it.effect.prop(
  "NL6 the room has a row for each failure and none for what went well or waits, and My requests has every input",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { send } = yield* f.sender([f.guest]);
      const { p, run, told, posts } = yield* looks(f, f.ledger);
      const to = yield* f.begin();
      // Two different inputs, the same one twice, and the same failure twice.
      const typed = [
        ["one", "ok"],
        ["two", "die"],
        ["same", "ok"],
        ["same-again", "ok"],
        ["bad", "fail"],
        ["bad-again", "fail"],
      ] as const;
      for (const [key, act] of typed) {
        const sent = yield* send(to, key, act);
        yield* f.settled(to, key, sent, act === "fail" ? "step_err" : "step_ok");
      }
      const mine = Effect.map(
        run(Effect.flatMap(posts.open(f.path), (read) => p.inspect({ read }))),
        ({ team }) => team.map(({ send: { local } }) => local).toSorted(),
      );
      const keys: string[] = typed.map(([key]) => key);
      const bad = ["Your input bad was refused.", "Your input bad-again was refused."];
      const texts = Effect.map(told, (all) => all.map(({ text }) => text));
      expect(yield* texts).toEqual(bad);
      expect(yield* mine).toEqual(keys.toSorted());
      yield* send(to, "open", "block");
      yield* f.blocked;
      yield* send(to, "waiting");
      keys.push("open", "waiting");
      expect(yield* texts).toEqual(bad);
      expect(yield* mine).toEqual(keys.toSorted());
      yield* f.end(to, "stop");
      const rows = yield* told;
      expect(rows.map(({ text }) => text).filter((text) => text.startsWith("Your input"))).toEqual([
        ...bad,
        "Your input open was interrupted. Its result is unknown.",
        "Your input waiting was never taken.",
      ]);
      expect(rows.at(-1)!.text).toMatch(/^Ended @/u);
      expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
      expect(yield* mine).toEqual(keys.toSorted());
    }).pipe(Effect.scoped),
  slow,
);

// Plants: tell of a good input that has no saved take; tell of one that an earlier build saved; forget a refusal from before this host.
it.effect.prop(
  "NL7 a room of an earlier build, closed between a receipt and its notice, opens with its refusals and none of its good inputs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rooms(draw);
      const lines = ["@after check --commit c1", "@after refuse", "@after check --commit c2"];
      const receipts = Effect.map(read(f.ledger, "os/sends"), (rows) => rows.length);
      // Nobody looks at the notices while this host is up, so each of them is owed when it closes.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory(undefined, undefined, undefined, "1.0.0");
          const prompt = yield* host.prompt();
          expect((yield* prompt.line(f.first))._tag).toBe("accepted");
          yield* decisions(f.ledger, 1);
          for (const line of lines) expect((yield* prompt.line(line))._tag).toBe("accepted");
          yield* f.received(2);
          yield* Effect.repeat(host.run(host.p.find()), {
            until: (all) => all.length === 4 && all.every(({ outcome }) => outcome),
            times: 5000,
          });
        }),
      );
      const saved = yield* receipts;
      // The first builds saved no take. The job's own journal says that it took the message.
      for (const takes of [true, false]) {
        const source = takes
          ? f.ledger
          : wrap(f.ledger, (tx) => ({
              ...tx,
              get: (stream, key) => (stream === "os/takes" ? Option.none() : tx.get(stream, key)),
            }));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const host = yield* f.memory(undefined, source, undefined, "2.0.0");
            const { tree } = yield* f.bind(f.chain);
            const pin = (yield* tree.open(f.path)).read;
            const all = yield* host.run(host.p.find());
            expect(all.map(({ outcome }) => outcome?._tag)).toEqual([
              "answered",
              "answered",
              "refused",
              "answered",
            ]);
            const refusal = "Your input " + all[2]!.send.local + " was refused.";
            for (let look = 0; look < 2; look++)
              expect((yield* host.run(host.p.notices(pin))).map(({ text }) => text)).toEqual([
                refusal,
              ]);
          }),
        );
      }
      expect(yield* receipts).toBe(saved);
    }).pipe(Effect.scoped),
  slow,
);
