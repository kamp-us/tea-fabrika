// The laws of what a stopped agent leaves, and of a container that an earlier process left running. The container tool is a
// stand-in here. `Mac.integration.test.ts` removes the real things.
import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { AgentId, AgentName } from "@kalfa/identity";
import { Unreachable } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Deferred, Effect, Fiber, Redacted, Schema } from "effect";

import { normal } from "./Ledger.test-support.ts";
import { unavailable } from "./ledger/history.ts";
import { homeOf } from "./Mac.test-support.ts";
import type * as Mac from "./mac.ts";
import { apart, minute } from "./MacApart.test-support.ts";
import { calls, first, inputs, runs, second, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

const few = { arbitrary: { runs: 4 } };
const refused = (reason: Refused["reason"]) => new Refused({ reason, detail: "private-detail" });
/** What the saved row of a session says of its work, or why nobody can say. */
const answers = ["no work", "work", "is missing", "project away"] as const;
const Row = Schema.Literals(answers);

/** Three agents of two people, where the third has the first one's name. Each has one job, with a home of its own. */
const world = Effect.fnUntraced(function* (draw: Parameters<typeof apart>[0]) {
  const f = yield* apart(draw);
  const model = { typed: null, resolved: null };
  const by = (signer: typeof first, id: string, name: string) => ({ signer, id, name });
  const mates = yield* Effect.forEach(
    [
      by(first, draw.id, draw.name),
      by(first, "kite" + draw.n, draw.name === "kite" ? "scout" : "kite"),
      by(second, "third" + draw.n, draw.name),
    ],
    Effect.fnUntraced(function* ({ signer, id, name }, i) {
      const agent = AgentId.make(id);
      const own = calls(signer);
      const request = { ...f.request, name: AgentName.make(name), model };
      const start =
        i === 0
          ? f.origin.start
          : (yield* own.summon(request, agent).pipe(Effect.provideService(Turns, f.provider))).id;
      const human = signer === first ? f.human : f.other;
      const origin: Mac.Origin = { ...f.origin, start, work: { ...f.work, agent } };
      return {
        agent,
        human,
        origin,
        address: Process.Name.make(human + "/" + name),
        ...homeOf(origin),
        stop: own.stop(agent).pipe(Effect.provideService(Turns, f.provider), Effect.orDie),
      };
    }),
  );
  type Mate = (typeof mates)[number];
  const mate = (agent: AgentId) => mates.find((one) => one.agent === agent)!;
  f.change.current = (origin) => {
    const { human } = mate(origin.work.agent);
    return { ...f.current(origin), owner: human, payer: human };
  };
  Object.assign(f.callbacks, {
    send: (receipt, message) =>
      Effect.suspend(() => {
        f.replies.push(receipt);
        const { address } = mate(receipt.work.agent);
        return Effect.isSuccess(f.process.send(address, message, { id: receipt.token.id }));
      }),
  } satisfies Partial<typeof f.callbacks>);
  const send = Effect.fnUntraced(function* (m: Mate, text = "first") {
    const reference = yield* f.issue(m.origin.work, text, m.origin);
    yield* f.process.send(m.address, { _tag: "prompt", data: { reference } }, { id: reference });
    return reference;
  });
  const answered = (reference: string) =>
    reach("the answer of the turn", () => f.answers(reference).length > 0);
  const ended = Effect.fnUntraced(function* (m: Mate, text?: string) {
    const reference = yield* send(m, text);
    yield* answered(reference);
    expect(f.answers(reference)).toEqual(["ended"]);
    return reference;
  });
  /** What the project answers about each agent's session, and whom it was asked about. */
  const rows = new Map<AgentId, typeof Row.Type>();
  const asked: AgentId[] = [];
  const said: { readonly name: string; readonly why: string }[] = [];
  /** One look of the newest process at the homes in its book. */
  const look = () =>
    f.door.clear!({
      edits: ({ work: { agent } }) =>
        Effect.suspend(() => {
          asked.push(agent);
          const row = rows.get(agent) ?? "no work";
          return row === "work" || row === "no work"
            ? Effect.succeed(row === "work")
            : unavailable(new Unreachable({ cause: Redacted.make(row) }));
        }),
      say: (left) => Effect.sync(() => void said.push(left)),
    });
  /** Everything with this name on the computer. */
  const there = (name: string) => ({
    box: f.box.names().includes(name),
    labels: f.box.specOf(name)?.labels,
    files: f.box.files(name) && [...f.box.files(name)!],
  });
  return { ...f, mates, send, answered, ended, rows, asked, said, look, there };
});
type World = Effect.Success<ReturnType<typeof world>>;
const gone = { box: false, labels: undefined, files: undefined };
const saved = (f: World, type: string) =>
  Effect.map(all(f.local), (rows) => rows.filter((row) => row.type === type));

const Fate = Schema.Struct({
  stopped: Schema.Boolean,
  row: Row,
  filled: Schema.Boolean,
  lost: Schema.Boolean,
});
for (const row of answers)
  it.effect.prop(
    "R1 the home of a stopped agent goes when its session had no work or it never got its files, and every other one stays: its row says " +
      row,
    { ...inputs, lost: Schema.Boolean, fates: Schema.Tuple([Fate, Fate]), restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const old = yield* f.life();
        // The first one is always the case of the title, and the two beside it are any.
        const fates = [{ stopped: true, row, filled: true, lost: draw.lost }, ...draw.fates];
        const homes = f.mates.map((m, i) => ({ ...m, ...fates[i]! }));
        f.parts.fill = ({ work }) =>
          homes.find((m) => m.agent === work.agent)!.filled ? Effect.void : refused("failed");
        for (const m of homes) {
          f.rows.set(m.agent, m.row);
          if (m.filled) yield* f.ended(m);
          else {
            const reference = yield* f.send(m);
            yield* reach("a refusal", () => f.door.told.some((one) => one.reference === reference));
          }
        }
        for (const m of homes) if (m.stopped) yield* m.stop;
        // The session of a stopped agent stays for a minute, for a cost that comes late.
        yield* minute;
        yield* minute;
        if (draw.restart) {
          old.end();
          yield* f.life();
        }
        for (const m of homes) if (m.lost) f.box.lose(m.name);
        const before = homes.map((m) => f.there(m.name));
        let back = false;
        const goes = (m: (typeof homes)[number]) =>
          m.stopped && (!m.filled || m.row === "no work" || (back && m.row === "project away"));
        const after = () =>
          expect(homes.map((m) => f.there(m.name))).toEqual(
            homes.map((m, i) => (goes(m) ? gone : before[i])),
          );
        yield* f.look();
        after();
        yield* minute;
        yield* f.look();
        after();
        expect(yield* saved(f, "removed")).toHaveLength(homes.filter(goes).length);
        // Only kept work is told, and once.
        const work = homes.filter((m) => m.stopped && m.filled && m.row === "work");
        expect(f.said).toEqual(work.map(({ name }) => ({ name, why: "work" })));
        // The project hears no question about an agent that lives, or about a home without files.
        for (const agent of f.asked)
          expect(homes.find((m) => m.agent === agent)).toMatchObject({
            stopped: true,
            filled: true,
          });
        back = true;
        for (const m of homes) if (m.row === "project away") f.rows.set(m.agent, "no work");
        yield* f.look();
        after();
      }).pipe(Effect.provide(services)),
    few,
  );

const starts = [
  "after making",
  "before make",
  "after make",
  "after began",
  "after filled",
] as const;
const ends = ["after removing", "before remove", "after remove", "after removed"] as const;
for (const at of [...starts, ...ends])
  it.effect.prop(
    "R2 a process that ends " +
      at +
      " leaves nothing of a stopped agent's home to the ones after it",
    { ...inputs, again: Schema.Literals(["nowhere", ...ends]) },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const m = f.mates[0]!;
        const old = yield* f.life(at);
        const early = starts.some((one) => one === at);
        if (early) yield* f.send(m);
        else {
          yield* f.ended(m);
          yield* m.stop;
          yield* minute;
          yield* minute;
          yield* Effect.forkDetach(f.look(), { startImmediately: true });
        }
        yield* reach("the end of the process " + at, old.gone);
        yield* rest;
        const next = yield* f.life(draw.again === "nowhere" ? undefined : draw.again);
        if (early) yield* m.stop;
        yield* Effect.forkDetach(f.look(), { startImmediately: true });
        yield* rest;
        next.end();
        yield* f.life();
        yield* rest;
        yield* f.look();
        expect(f.there(m.name)).toEqual(gone);
        expect(yield* saved(f, "removed")).toHaveLength(1);
        expect(f.box.made.length).toBeLessThan(2);
        const asked = f.box.calls.length;
        yield* f.look();
        expect(f.box.calls).toHaveLength(asked);
        expect(f.said).toEqual([]);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "R3 nothing but our own homes is asked for or touched, also when something else has the name of one",
  { ...inputs, theirs: Schema.Literals(["none", "one missing", "one different"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const old = yield* f.life();
      const [ours, taken] = [f.mates[0]!, f.mates[1]!];
      for (const m of [ours, taken]) {
        yield* f.ended(m);
        yield* m.stop;
      }
      old.end();
      yield* f.life();
      const { project } = f.request;
      const digest = "d".repeat(64);
      const others = ["another-project", "a-build", "not-in-our-book", "by-hand", "a-login"];
      f.box.put(others[0]!, { "kalfa.session": digest, "kalfa.project": "another" });
      f.box.put(others[1]!, { "kalfa.build": "b1", "kalfa.project": project });
      f.box.put(others[2]!, { "kalfa.session": digest, "kalfa.project": project });
      f.box.put(others[3]!, {});
      f.box.put(others[4]!, {}, true);
      f.box.clear(taken.name);
      f.box.put(
        taken.name,
        {
          none: {},
          "one missing": { "kalfa.session": taken.digest },
          "one different": { "kalfa.session": taken.digest, "kalfa.project": "another" },
        }[draw.theirs],
      );
      const all = [...others, taken.name];
      const now = () => all.map((name) => ({ ...f.there(name), running: f.box.running(name) }));
      const before = now();
      f.box.calls.length = 0;
      for (let i = 0; i < 3; i++) {
        yield* f.look();
        yield* minute;
      }
      expect(f.there(ours.name)).toEqual(gone);
      expect(now()).toEqual(before);
      expect(f.said).toEqual([{ name: taken.name, why: "foreign" }]);
      expect(new Set(f.box.calls.map(({ name }) => name))).toEqual(
        new Set([ours.name, taken.name]),
      );
    }).pipe(Effect.provide(services)),
  few,
);

for (const how of ["the tool refuses", "the tool never answers"] as const)
  for (const at of ["before stop", "before remove"] as const)
    it.effect.prop(
      "R4 a home that cannot go yet holds up no other home and no turn, is told once, and goes once it can: " +
        how +
        " " +
        at,
      {
        ...inputs,
        reason: Refused.fields.reason,
        failing: Schema.Literals([0, 1]),
        times: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
      },
      (draw) =>
        Effect.gen(function* () {
          const f = yield* world(draw);
          const old = yield* f.life();
          const [bad, good, living] = [
            f.mates[draw.failing]!,
            f.mates[1 - draw.failing]!,
            f.mates[2]!,
          ];
          for (const m of f.mates.slice(0, 2)) {
            yield* f.ended(m);
            yield* m.stop;
          }
          old.end();
          yield* f.life();
          // It has gone through the removals that were cut, of which there are none.
          yield* rest;
          let left: number = draw.times;
          f.parts.at = (moment, name) => {
            if (moment !== at || name !== bad.name || left === 0) return Effect.void;
            left--;
            if (how === "the tool refuses") return refused(draw.reason);
            // The package gives up on a command by itself after 33 seconds.
            return Effect.andThen(Effect.sleep("33 seconds"), refused("failed"));
          };
          for (let nth = 1; nth <= draw.times; nth++) {
            const looking = yield* Effect.forkDetach(f.look(), { startImmediately: true });
            yield* rest;
            yield* f.ended(living, "turn " + nth);
            if (how === "the tool never answers") expect(looking.pollUnsafe()).toBeUndefined();
            yield* minute;
            yield* Fiber.join(looking);
            expect(f.there(good.name)).toEqual(gone);
            expect(f.there(bad.name).box, "look " + nth).toBe(true);
          }
          const why = how === "the tool refuses" ? draw.reason : "failed";
          expect(f.said).toEqual([{ name: bad.name, why }]);
          yield* f.look();
          expect(f.there(bad.name)).toEqual(gone);
          expect(f.said).toHaveLength(1);
          expect(f.box.running(living.name)).toBe(true);
        }).pipe(Effect.provide(services)),
      few,
    );

const prompts = (f: World) => f.p.calls.filter((c) => c.method === "session/prompt").length;
for (const has of ["nothing", "an open session", "a session that opens"] as const)
  it.effect.prop(
    "R6 a container that an earlier process left running is stopped, and one that a session uses is not: it has " +
      has,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const old = yield* f.life();
        const [idle, busy, over] = [f.mates[0]!, f.mates[1]!, f.mates[2]!];
        const reference = yield* f.ended(idle);
        yield* f.ended(over);
        f.harness.prompt = () => {};
        const before = prompts(f);
        yield* f.send(busy);
        yield* reach("the prompt", () => prompts(f) > before);
        yield* over.stop;
        old.end();
        const running = () => f.mates.filter(({ name }) => f.box.running(name)).map((m) => m.name);
        expect(running()).toEqual(f.mates.map((m) => m.name));
        const files = f.there(idle.name);
        const { host } = yield* f.life();
        const go = Deferred.makeUnsafe<void>();
        let opening = false;
        if (has !== "nothing") {
          if (has === "a session that opens")
            f.parts.signIn = () =>
              Effect.suspend(() => {
                opening = true;
                return Deferred.await(go);
              });
          const reopened = yield* Effect.forkDetach(host.reopen(idle.origin, reference), {
            startImmediately: true,
          });
          yield* reach("the session", () => opening || reopened.pollUnsafe() !== undefined);
        }
        // It waits for no start.
        const looking = yield* Effect.forkDetach(f.look(), { startImmediately: true });
        yield* rest;
        expect(looking.pollUnsafe()).toMatchObject({ _tag: "Success" });
        expect(running()).toEqual(has === "nothing" ? [] : [idle.name]);
        yield* Deferred.succeed(go, undefined);
        yield* rest;
        if (has === "nothing") yield* host.reopen(idle.origin, reference);
        // A later look cuts no turn either.
        const sent = prompts(f);
        const wires = f.job.wires.length;
        const next = yield* f.send(idle, "next");
        yield* reach("the next prompt", () => prompts(f) > sent);
        yield* f.look();
        expect(running()).toEqual([idle.name]);
        f.job.wires.slice(wires).forEach((wire) => wire.respond(normal));
        yield* f.answered(next);
        expect(f.answers(next)).toEqual(["ended"]);
        expect(f.there(idle.name)).toEqual(files);
        // It is the same session, and nothing was made anew.
        const opened = (yield* saved(f, "opened")).filter(
          (row) => Object(row.body).session.folder === idle.folder,
        );
        expect(opened).toHaveLength(1);
        expect(new Set(f.box.made).size).toBe(f.box.made.length);
        expect(f.there(over.name)).toEqual(gone);
        expect(f.there(busy.name).box).toBe(true);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "R6 a living agent's container that cannot be stopped yet is tried again, and nobody hears that a stopped agent left it",
  {
    ...inputs,
    reason: Refused.fields.reason,
    times: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const old = yield* f.life();
      const m = f.mates[0]!;
      yield* f.ended(m);
      old.end();
      yield* f.life();
      // It has gone through the removals that were cut, of which there are none.
      yield* rest;
      let left: number = draw.times;
      f.parts.at = (moment) =>
        moment === "before stop" && left-- > 0 ? refused(draw.reason) : Effect.void;
      const before = f.there(m.name);
      for (let nth = 1; nth <= draw.times; nth++) {
        yield* f.look();
        expect(f.box.running(m.name), "look " + nth).toBe(true);
        yield* minute;
      }
      yield* f.look();
      expect(f.box.running(m.name)).toBe(false);
      expect(f.there(m.name)).toEqual(before);
      expect(f.said).toEqual([]);
      // The private log hears why, and once.
      expect(f.errors.flatMap((cause) => cause.reasons)).toMatchObject([
        { _tag: "Fail", error: { reason: draw.reason, detail: "private-detail" } },
      ]);
      const asked = f.box.calls.length;
      yield* f.look();
      expect(f.box.calls).toHaveLength(asked);
    }).pipe(Effect.provide(services)),
  runs,
);
