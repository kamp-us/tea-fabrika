// The disposable trial of ticket 4710: one container for all agents of a person, and one conversation open in it at a time. Its plan
// is https://github.com/kamp-us/tea-fabrika/issues/4710#issuecomment-8050025997. The container, the harness, the project, the files, the login and the clock are
// stand-ins, so these laws show nothing about a real container or a real Claude Code.
import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { newer } from "./Containers.test-support.ts";
import { said } from "./Mac.test-support.ts";
import { BOX, LOGIN, type Name, NAMES, pass, recordOf, trial } from "./MacOne.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

const runs = (count: number) => ({ arbitrary: { runs: count } });
const few = runs(4);
const Who = Schema.Literals(NAMES);
/** The three agents in some order. */
const Order = Schema.Literals([
  "robin scout kite",
  "robin kite scout",
  "scout robin kite",
  "scout kite robin",
  "kite robin scout",
  "kite scout robin",
]);
const named = (order: typeof Order.Type) => order.split(" ") as [Name, Name, Name];
const seconds = (from: number, to: number) =>
  Schema.Int.check(Schema.isBetween({ minimum: from, maximum: to }));
const refusal = (reason: Refused["reason"]) =>
  new Refused({ reason, detail: "a refusal of the law" });

const Move = Schema.Struct({
  what: Schema.Literals([
    "asks",
    "asks",
    "asks for long",
    "asks for long",
    "the same again",
    "an answer ends",
    "a connection breaks",
    "the process ends",
    "the tool refuses once",
    "is stopped",
    "the laptop sleeps",
  ]),
  who: Who,
  time: seconds(0, 90),
});

// Plants: let a second session start; claim a question before it may enter; close a session although it works.
it.effect.prop(
  "O1 O4 in any order of questions, ends, breaks, stops and restarts: two talks are never open together, no answer is cut, and each question of an agent that stays runs once",
  { ...inputs, moves: Schema.Array(Move).check(Schema.isMinLength(4), Schema.isMaxLength(9)) },
  ({ moves, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const asked = new Map<string, { readonly name: Name; readonly reference: string }>();
      const cut = new Set<string>();
      const gone = new Map<Name, readonly string[]>();
      const answering = () => w.sent.filter((s) => s.open).map((s) => s.text);
      for (const [i, { what, who, time }] of moves.entries()) {
        const last = [...asked].findLast(([, { name }]) => name === who)?.[0];
        if (what === "asks" || what === "asks for long") {
          if (!gone.has(who)) {
            const text = `${who} ${i}`;
            if (what === "asks for long") w.hold.add(text);
            asked.set(text, { name: who, reference: yield* w.ask(text) });
          }
        } else if (what === "the same again") {
          if (last && !gone.has(who)) yield* w.again(last);
        } else if (what === "an answer ends") for (const text of answering()) w.end(text);
        else if (what === "a connection breaks")
          for (const text of answering()) {
            cut.add(text);
            w.end(text, "eof");
          }
        else if (what === "the process ends") {
          for (const text of answering()) cut.add(text);
          yield* w.next();
        } else if (what === "the tool refuses once") {
          let left = 1;
          w.at.moment = (moment) =>
            Effect.suspend(() =>
              moment === "before open" && left-- > 0 ? refusal("failed") : Effect.void,
            );
        } else if (what === "is stopped" && !gone.has(who)) {
          yield* w.stop(who);
          gone.set(who, w.texts());
        } else if (what === "the laptop sleeps") {
          // The clock jumps, and nobody asked for the place in between.
          yield* TestClock.adjust("10 minutes");
          yield* rest;
        }
        yield* pass(time);
      }
      // From here on every answer comes by itself.
      w.hold.clear();
      const stays = [...asked].filter(([, { name }]) => !gone.has(name));
      yield* w.until("the end of every question", () => {
        for (const text of answering()) w.end(text);
        return stays.every(([, { reference }]) => w.outcomes(reference).length > 0);
      });
      for (const [text, { reference }] of stays)
        expect([text, w.outcomes(reference)]).toEqual([text, [cut.has(text) ? "stuck" : "ended"]]);
      yield* pass(30);
      for (const [text, { reference }] of stays)
        expect([text, w.paid.shown(reference).ends]).toEqual([
          text,
          [cut.has(text) ? "stuck" : "end_turn"],
        ]);
      // Whoever was stopped starts nothing after that.
      for (const [name, before] of gone)
        expect(w.texts().filter((text) => text.startsWith(name))).toEqual(
          before.filter((text) => text.startsWith(name)),
        );
      expect(w.faults).toEqual([]);
      expect(w.box.made.length).toBeLessThanOrEqual(1);
      expect(w.box.names().filter((name) => name !== BOX)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(30),
);

// Plants: close the open session although it works; start the next one with the minute for a late cost not over.
it.effect.prop(
  "O2 an answer of 20 minutes is not cut for those who wait, its cost that comes late is still heard, and the next one starts by itself about a minute after it",
  { ...inputs, late: seconds(1, 55) },
  ({ late, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      const scout = yield* w.ask("scout 1");
      yield* pass(1);
      const kite = yield* w.ask("kite 1");
      for (let minute = 0; minute < 20; minute++) {
        yield* pass(60);
        expect([w.texts(), w.box.running(BOX)]).toEqual([["robin 1"], true]);
      }
      // The computer's person hears once who waits for whom, however long that goes on.
      expect(w.waits).toEqual([
        [w.talks.scout.name, w.talks.robin.name],
        [w.talks.kite.name, w.talks.robin.name],
      ]);
      w.end("robin 1");
      yield* w.told(robin);
      yield* pass(late);
      expect(w.texts(), "the minute goes on").toEqual(["robin 1"]);
      w.sent[0]!.wire.notify({
        sessionUpdate: "usage_update",
        used: 1,
        size: 2,
        cost: { amount: draw.n, currency: "USD" },
      });
      yield* w.until("the late cost", () => w.paid.shown(robin).cost?.amount === draw.n);
      expect(late + (yield* w.sees("scout 1"))).toBeLessThanOrEqual(80);
      for (const reference of [scout, kite]) yield* w.told(reference);
      expect(w.outcomes(robin)).toEqual(["ended"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plant: give the place to an agent, and not to one of its talks.
it.effect.prop(
  "O1 O3 one agent in two rooms has two talks: they are never open together, and another agent goes between them",
  { ...inputs, between: Schema.Boolean },
  ({ between, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      w.hold.add("robin 1");
      yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      const scout = between ? yield* w.ask("scout 1") : undefined;
      yield* rest;
      const elsewhere = yield* w.ask("elsewhere 1");
      yield* pass(120);
      expect(w.texts()).toEqual(["robin 1"]);
      w.end("robin 1");
      yield* w.told(elsewhere);
      if (scout) yield* w.told(scout);
      expect(w.texts()).toEqual(["robin 1", ...(between ? ["scout 1"] : []), "elsewhere 1"]);
      // Its person reads why one agent waits for itself.
      if (!between) expect(w.waits).toEqual([[w.talks.robin.name, w.talks.robin.name]]);
      yield* w.talk("robin 2");
      expect(w.opened("robin")).toEqual(["session/new", "session/resume"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plant: count the minute from the moment another agent asks.
it.effect.prop(
  "O2 the minute for a late cost runs from the last answer: a talk that was idle for longer gives its place at once",
  { ...inputs, idle: seconds(61, 600) },
  ({ idle, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      yield* w.talk("robin 1");
      yield* pass(idle);
      expect(
        w.running().map(({ name }) => name),
        "nobody else was asked",
      ).toEqual(["robin"]);
      yield* w.ask("scout 1");
      expect(yield* w.sees("scout 1")).toBeLessThanOrEqual(10);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plant: give the place away before the session is closed.
it.effect.prop(
  "O2 an agent that is asked again while its session closes for another one is not cut, also when that other one was stopped",
  { ...inputs, soon: seconds(0, 40), stopped: Schema.Boolean },
  ({ soon, stopped, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      yield* w.talk("robin 1");
      yield* w.ask("scout 1");
      yield* pass(soon);
      if (stopped) yield* w.stop("scout");
      w.hold.add("robin 2");
      const robin = yield* w.ask("robin 2");
      yield* w.sees("robin 2");
      yield* pass(300);
      expect(w.outcomes(robin)).toEqual([]);
      w.end("robin 2");
      yield* w.told(robin);
      expect(w.outcomes(robin)).toEqual(["ended"]);
      expect(w.isSent("scout 1")).toBe(!stopped);
      expect(w.opened("robin")).toEqual(["session/new", "session/resume"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plants: let the one that is open go first; take the newest that waits.
it.effect.prop(
  "O3 the one that waits longest is next, also before the agent that is open and has more questions",
  { ...inputs, order: Order, gaps: Schema.Tuple([seconds(1, 40), seconds(1, 40), seconds(1, 40)]) },
  ({ order, gaps, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const [open] = named(order);
      w.hold.add(open + " 1");
      yield* w.ask(open + " 1");
      yield* w.sees(open + " 1");
      const others = named(order).slice(1);
      const waiting = [others[0]!, open, others[1]!];
      const references = [];
      for (const [i, name] of waiting.entries()) {
        yield* pass(gaps[i]!);
        references.push(yield* w.ask(name + " 2"));
        yield* rest;
      }
      w.end(open + " 1");
      for (const reference of references) yield* w.told(reference);
      // The open agent asks for the place only once its own answer is over, so both others were there first.
      expect(w.texts()).toEqual([open + " 1", ...[...others, open].map((name) => name + " 2")]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plants: claim before it may enter; forget what waits at a restart.
it.effect.prop(
  "O4 a question that waits runs once: sent again and again, over restarts, and with the place free or not",
  { ...inputs, times: seconds(1, 4), restarts: seconds(0, 2), plain: Schema.Boolean },
  ({ times, restarts, plain, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      yield* w.talk("scout 0");
      yield* w.talk("robin 0");
      w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      // The second talk went on before, so its session has to be opened again, for a mention and for a plain prompt.
      const scout = yield* w.ask("scout 1", !plain);
      for (let i = 0; i < times; i++) {
        if (!plain) yield* w.again("scout 1");
        yield* pass(40);
      }
      expect(w.isSent("scout 1")).toBe(false);
      for (let i = 0; i < restarts; i++) {
        yield* w.next();
        if (!plain) yield* w.again("scout 1");
      }
      if (restarts === 0) w.end("robin 1");
      yield* w.told(scout);
      yield* w.told(robin);
      yield* pass(180);
      expect([w.outcomes(scout), w.outcomes(robin)]).toEqual([
        ["ended"],
        [restarts === 0 ? "ended" : "stuck"],
      ]);
      expect(w.texts()).toEqual(["scout 0", "robin 0", "robin 1", "scout 1"]);
      expect(w.opened("scout").slice(0, 2)).toEqual(["session/new", "session/resume"]);
      expect(w.opened("scout")).not.toContain("session/load");
      expect(w.opened("scout").filter((how) => how === "session/new")).toHaveLength(1);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(8),
);

// Plants: open a new session at a switch; give each talk a volume of its own.
it.effect.prop(
  "O5 back to an earlier talk: its own session goes on beside the same login, in the one container, also after a restart",
  { ...inputs, order: Order, restart: Schema.Boolean },
  ({ order, restart, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const names = named(order);
      yield* w.talk(names[0] + " 1");
      w.box.files(BOX)?.set(LOGIN, "made up " + draw.n);
      for (const name of names.slice(1)) yield* w.talk(name + " 1");
      if (restart) yield* w.next();
      for (const name of names) yield* w.talk(name + " 2");
      for (const name of names) {
        expect(w.opened(name)).toEqual(["session/new", "session/resume"]);
        const { p, home } = w.talks[name];
        expect(w.box.files(BOX)?.get(recordOf(p.remote))).toBe(`${name} 1;${name} 2;`);
        expect(w.box.files(BOX)?.has(home.folder + "/first")).toBe(true);
      }
      expect(w.box.files(BOX)?.get(LOGIN)).toBe("made up " + draw.n);
      expect([w.box.names(), w.box.made]).toEqual([[BOX], [BOX]]);
      expect([w.signIns, w.refusals, w.faults]).toEqual([[], [], []]);
      // The labels name the project and never one session of it.
      expect(Object.keys(w.box.specOf(BOX)!.labels)).not.toContain("kalfa.session");
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plants: never drop who does not ask any more; keep the place of an agent that was stopped.
it.effect.prop(
  "O6 an agent in the line that is stopped, loses its access or waits for its budget holds up nobody behind it",
  {
    ...inputs,
    how: Schema.Literals(["stopped", "no access", "budget"]),
    open: Schema.Literals(["answers", "idle", "stopped in its answer"]),
  },
  ({ how, open, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const { decide } = w.paid.parts;
      const agent = w.talks.scout.origin.work.agent;
      let broke = how === "budget";
      let news = () => {};
      w.paid.parts.decide = (ask) =>
        broke && w.origins.get(ask.reference)?.work.agent === agent
          ? Effect.succeed({ _tag: "wait", after: { pauses: 0, turns: 0, budgets: 0 } } as never)
          : decide(ask);
      w.paid.parts.changed = () =>
        Effect.callback<void>((done) => {
          news = () => done(Effect.void);
        });
      if (open !== "idle") w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      const scout = yield* w.ask("scout 1");
      yield* pass(1);
      const kite = yield* w.ask("kite 1");
      yield* rest;
      if (how === "stopped") yield* w.stop("scout");
      if (how === "no access") w.denied.add(agent);
      yield* pass(20);
      if (open === "answers") w.end("robin 1");
      if (open === "stopped in its answer") yield* w.stop("robin");
      expect(yield* w.sees("kite 1")).toBeLessThanOrEqual(170);
      yield* w.told(kite);
      expect(w.isSent("scout 1")).toBe(false);
      if (how === "budget") {
        // A session was open for it once, and others were open since. It still runs once.
        broke = false;
        news();
        yield* w.told(scout);
        expect(w.outcomes(scout)).toEqual(["ended"]);
        // The project hears the same, once, though the session that first asked for it is closed.
        yield* pass(120);
        expect(w.paid.shown(scout).ends).toEqual(["end_turn"]);
      }
      if (how === "no access") {
        yield* w.told(scout);
        expect(w.outcomes(scout)).toEqual(["refused"]);
        // With its access back, the next question of the same agent runs.
        w.denied.clear();
        expect(yield* w.talk("scout 2")).toBeLessThanOrEqual(170);
      }
      if (open !== "stopped in its answer") expect(w.outcomes(robin)).toEqual(["ended"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(9),
);

// Plants: call a cut answer over with nothing seen; say no while another talk is open.
it.effect.prop(
  "O7 an answer whose connection broke is over once the container was restarted, also while the next talk holds it for long",
  { ...inputs, refused: seconds(0, 2) },
  ({ refused, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      w.hold.add("robin 1").add("scout 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      const scout = yield* w.ask("scout 1");
      yield* rest;
      let left = refused;
      w.at.moment = (moment) =>
        Effect.suspend(() =>
          moment === "before open" && left-- > 0 ? refusal("failed") : Effect.void,
        );
      w.end("robin 1", "eof");
      yield* w.sees("scout 1");
      // The next talk answers on, and does not let go of the container.
      expect(yield* w.told(robin)).toBeLessThanOrEqual(70);
      expect(w.outcomes(robin)).toEqual(["stuck"]);
      expect(w.outcomes(scout)).toEqual([]);
      const again = yield* w.ask("robin 2");
      yield* pass(120);
      expect(w.isSent("robin 2")).toBe(false);
      w.end("scout 1");
      yield* w.told(again);
      expect(w.outcomes(scout)).toEqual(["ended"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(6),
);

// Plants: call a cut answer over with nothing seen; start a talk with no restart before it.
it.effect.prop(
  "O7 O8 after a restart nothing starts and nothing is over while the service is down; then each cut answer is over and whoever waited goes on",
  {
    ...inputs,
    down: seconds(1, 20),
    after: Order,
    wait: Schema.Literals(["in the answer", "in the switch"]),
  },
  ({ down, after, wait, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const service = { up: true };
      w.at.moment = (moment) =>
        Effect.suspend(() =>
          moment === "before open" && !service.up ? refusal("service") : Effect.void,
        );
      if (wait === "in the answer") w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      const scout = yield* w.ask("scout 1");
      yield* pass(20);
      service.up = false;
      yield* w.next();
      const more = [];
      for (const name of named(after)) more.push(yield* w.ask(name + " 2"));
      yield* pass(down * 60);
      const cut = wait === "in the answer";
      expect(w.texts()).toEqual(["robin 1"]);
      expect(w.outcomes(robin)).toEqual(cut ? [] : ["ended"]);
      service.up = true;
      for (const reference of [robin, scout, ...more]) yield* w.told(reference);
      expect(w.outcomes(robin)).toEqual([cut ? "stuck" : "ended"]);
      for (const reference of [scout, ...more]) expect(w.outcomes(reference)).toEqual(["ended"]);
      // Both of one agent's questions run in the order they came.
      expect(w.texts().filter((text) => text.startsWith("scout"))).toEqual(["scout 1", "scout 2"]);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(6),
);

// Plants: open a home in any image; stop the container for whoever is refused while another talk is open; let the end of one job
// remove the container.
it.effect.prop(
  "O8 with the option on, no path opens the container in an image that is not the reviewed one, and a cut answer is over by the stop alone",
  { ...inputs, up: Schema.Boolean },
  ({ up, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      yield* w.talk("scout 1");
      w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      w.settings.image = newer;
      w.box.rebuild(newer);
      w.box.cli.up = up;
      const before = w.box.calls.length;
      yield* w.next();
      const scout = yield* w.ask("scout 2");
      const { origin } = w.talks.robin;
      const home = yield* w.now().home(origin);
      expect((yield* Effect.exit(said(home, "names")))._tag).toBe("Failure");
      expect(yield* w.now().finish(origin)).toEqual({ _tag: "kept", why: "unread" });
      yield* pass(300);
      expect(w.box.calls.slice(before).filter(({ what }) => what !== "stop")).toEqual([]);
      expect(w.outcomes(robin)).toEqual(up ? ["stuck"] : []);
      expect([w.outcomes(scout), w.texts()]).toEqual([[], ["scout 1", "robin 1"]]);
      expect(w.box.running(BOX)).toBe(!up);
      w.box.cli.up = true;
      yield* w.told(robin);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

it.effect.prop(
  "O8 a marked home whose row is no chat's now starts nothing in the container and cuts nobody's answer, before and after its turn in the line",
  { ...inputs, asks: Schema.Literals(["kite", "a new agent"]) },
  ({ asks, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw, { rows: { kite: "second" } });
      if (asks === "kite") yield* w.talk("kite 1");
      w.settings.scripts.add("second");
      yield* w.next();
      w.hold.add("robin 1");
      const robin = yield* w.ask("robin 1");
      yield* w.sees("robin 1");
      yield* w.ask("kite 2");
      yield* pass(180);
      const scout = yield* w.ask("scout 1");
      w.end("robin 1");
      yield* w.told(robin);
      yield* w.told(scout);
      yield* w.talk("robin 2");
      expect([w.outcomes(robin), w.outcomes(scout)]).toEqual([["ended"], ["ended"]]);
      // It never reached a program: not the script of the new row, and not Claude.
      expect([w.entered, w.isSent("kite 2")]).toEqual([[], false]);
      expect(w.refusals.length).toBeGreaterThan(0);
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plants: remove the container at the end of one job; wait for the container that another talk holds.
it.effect.prop(
  "O8 the end of one job, a read of its files and a reopening by hand leave the one container and the open talk alone",
  { ...inputs, open: Schema.Boolean },
  ({ open, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      const reference = yield* w.ask("robin 1");
      yield* w.told(reference);
      if (open) w.hold.add("scout 1");
      const scout = yield* w.ask("scout 1");
      yield* w.sees("scout 1");
      expect(w.box.names()).toEqual([BOX]);
      const files = [...w.box.files(BOX)!.keys()];
      const { origin } = w.talks.robin;
      expect(yield* w.now().finish(origin)).toEqual({ _tag: "kept", why: "unread" });
      const home = yield* w.now().home(origin);
      const read = yield* Effect.exit(said(home, "names"));
      expect(read._tag).toBe("Failure");
      const again = yield* Effect.exit(w.now().reopen(origin, reference));
      expect(again._tag).toBe("Failure");
      expect(w.running().map(({ name }) => name)).toEqual(["scout"]);
      if (open) w.end("scout 1");
      yield* w.told(scout);
      yield* w.next();
      // Nobody is in the container now. A session that is opened past the line would keep it from everybody.
      expect((yield* Effect.exit(w.now().reopen(origin, reference)))._tag).toBe("Failure");
      yield* w.talk("scout 2");
      yield* w.talk("robin 2");
      expect([...w.box.files(BOX)!.keys()]).toEqual(expect.arrayContaining(files));
      expect([w.box.count("remove"), w.faults]).toEqual([0, []]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plant: take the option as given when it is not.
it.effect.prop(
  "O9 with nothing given, the same three agents have a container each, are open together, and nobody waits for another",
  { ...inputs, order: Order },
  ({ order, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw, { on: false });
      const names = named(order);
      for (const name of names) w.hold.add(name + " 1");
      const references = [];
      for (const name of names) {
        references.push(yield* w.ask(name + " 1"));
        yield* w.sees(name + " 1");
      }
      expect(w.running().map(({ name }) => name)).toEqual(names);
      expect(w.box.names()).toEqual(names.map((name) => w.talks[name].home.name));
      for (const name of names)
        expect(w.box.specOf(w.talks[name].home.name)?.labels).toEqual({
          "kalfa.session": w.talks[name].home.digest,
          "kalfa.project": w.request.project,
        });
      for (const name of names) w.end(name + " 1");
      for (const reference of references) yield* w.told(reference);
      expect([w.waits, w.faults]).toEqual([[], []]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

// Plants: make the volume again for the next agent; make none after a first make that was refused.
it.effect.prop(
  "O10 a volume that is gone is not made anew once a talk was in it, for no agent, and a first make that was refused or cut goes on",
  {
    ...inputs,
    begin: Schema.Literals(["well", "refused", "cut"]),
    lose: Schema.Literals(["the volume", "all of it"]),
  },
  ({ begin, lose, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw);
      if (begin === "refused") {
        let left = 1;
        w.at.moment = (moment) =>
          Effect.suspend(() =>
            moment === "after make" && left-- > 0 ? refusal("failed") : Effect.void,
          );
      }
      if (begin === "cut") {
        yield* w.next("after make");
        yield* w.ask("robin 0");
        yield* pass(10);
        yield* w.next();
      }
      yield* w.talk("robin 1");
      yield* pass(120);
      if (lose === "the volume") w.box.lose(BOX);
      else w.box.clear(BOX);
      yield* w.next();
      const scout = yield* w.ask("scout 1");
      const robin = yield* w.ask("robin 2");
      yield* pass(300);
      expect([w.outcomes(scout), w.outcomes(robin)]).toEqual([[], []]);
      expect(w.box.made).toEqual([BOX]);
      expect(w.box.files(BOX)).toBeUndefined();
      expect(new Set(w.refusals)).toContain(
        "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
      );
      expect(w.faults).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  runs(6),
);

// Plants: make the one volume in a project whose agents ran before; call an answer over that was cut in a container of its own.
it.effect.prop(
  "O10 a trial and the installed build never take each other's homes: no volume is made for one that is there, and no cut answer of the other is called over",
  { ...inputs, begins: Schema.Literals(["the installed build", "the trial"]) },
  ({ begins, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* trial(draw, { on: begins === "the trial" });
      const gone =
        "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.";
      yield* w.talk("robin 1");
      w.settings.on = !w.settings.on;
      yield* w.next();
      const robin = yield* w.ask("robin 2");
      yield* pass(180);
      expect([w.outcomes(robin), w.refusals]).toEqual([[], [gone]]);
      expect(w.box.made).toEqual([begins === "the trial" ? BOX : w.talks.robin.home.name]);
      if (begins === "the installed build") return;
      // An answer of the installed build is cut, and the trial goes on over the same book.
      w.hold.add("kite 1");
      const kite = yield* w.ask("kite 1");
      yield* w.sees("kite 1");
      w.settings.on = true;
      yield* w.next();
      yield* w.told(robin);
      yield* pass(180);
      expect(w.box.running(w.talks.kite.home.name)).toBe(true);
      expect([w.outcomes(robin), w.outcomes(kite)]).toEqual([["ended"], []]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);
