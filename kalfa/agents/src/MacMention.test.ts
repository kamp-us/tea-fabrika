// A mention of an agent: one prompt, one answer, in a session that goes on after it was lost. The two halves run as in
// MacApart.test.ts, and the project that knows the posts is a stand-in.
import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { Program } from "@kalfa/program";
import { Effect, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { normal } from "./Ledger.test-support.ts";
import { minute } from "./MacApart.test-support.ts";
import { type Call, fixed, type Mentioned, mentions, speak } from "./MacMention.test-support.ts";
import { inputs, program, runs, services } from "./Program.test-support.ts";
import { Decision, type TurnOperation, Turns } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

const few = { arbitrary: { runs: 3 } };
/** Words that are in no other text of a law, whatever `text` was drawn. */
const marked = (text: string) => "marked-" + SecureRandom.uuidV4Unsafe() + "\n/" + text;
const books = (f: Mentioned) =>
  Effect.map(Effect.all([all(f.local), all(f.book)]), (rows) => JSON.stringify(rows));

/** The next agents process. It takes up the book first, and then gets what the step still asks. */
const next = Effect.fnUntraced(function* (f: Mentioned) {
  const life = yield* f.life();
  yield* life.host.takeUp;
  yield* rest;
  yield* life.moved;
  yield* minute;
  return life;
});
type Life = Effect.Success<ReturnType<Mentioned["life"]>>;

/** Ways to lose the session of a mention, each of which ends with no harness. The first ones lose it after the turn ended. */
const losses = {
  restarted: "ended",
  "restarted twice": "ended",
  "the idle connection dropped": "ended",
  "the connection was cut in the turn": "stuck",
  "the reply was malformed": "malformed",
  "the process died in the turn": "stuck",
} as const;
type Loss = keyof typeof losses;
const Loss = Schema.Literals(Object.keys(losses) as Loss[]);

/** One mention, and the loss of its session. It answers how the turn ended, and the process that lives after it. */
const lose = Effect.fnUntraced(function* (f: Mentioned, loss: Loss, process: Life, words: string) {
  let life = process;
  const before = f.job.wires.length;
  f.harness.prompt = (wire) => {
    if (loss === "the process died in the turn") return;
    if (loss === "the connection was cut in the turn") return wire.respond("eof");
    speak(wire, "I heard you", loss === "the reply was malformed" ? { stopReason: 5 } : normal);
  };
  const reference = yield* f.mention(words);
  yield* reach("the prompt of the mention", () => f.job.wires.length > before);
  yield* minute;
  if (loss === "the idle connection dropped") {
    f.job.wires.at(-1)!.respond("eof");
    yield* rest;
  }
  const restarts = { restarted: 1, "the process died in the turn": 1, "restarted twice": 2 };
  for (let i = 0; i < ((restarts as Partial<Record<Loss, number>>)[loss] ?? 0); i++) {
    life.end();
    life = yield* next(f);
  }
  f.harness.prompt = (wire) => speak(wire, "I heard you");
  return { reference, life };
});

it.effect.prop(
  "Q2 a new mention goes on in the session that was lost, however and however often it was lost",
  {
    ...inputs,
    rounds: Schema.Tuple([Loss]).pipe((one) => Schema.Union([one, Schema.Tuple([Loss, Loss])])),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      let life = yield* f.life();
      for (const [i, loss] of draw.rounds.entries()) {
        const round = yield* lose(f, loss, life, "round " + i);
        life = round.life;
        // A turn that was cut is over, and its prompt is not sent again.
        expect(new Set(f.answers(round.reference)), loss).toEqual(new Set([losses[loss]]));
        expect(f.answered.has(round.reference), loss).toBe(losses[loss] === "ended");
      }
      const last = yield* f.mention("the last one");
      yield* minute;
      expect(f.answers(last)).toEqual(["ended"]);
      expect(f.answered.get(last)).toEqual({
        reason: "end_turn",
        text: "I heard you",
        whole: true,
      });
      const lost = draw.rounds.map((_, i) => "round " + i);
      expect(f.texts()).toEqual([...lost, "the last one"].map((words) => fixed + "\n\n" + words));
      // One session, that was opened again once for each loss, in one home.
      expect(f.opened()[0]).toBe("session/new");
      expect(f.opened().slice(1)).toEqual(lost.map(() => "session/resume"));
      expect(
        new Set(
          (yield* all(f.local)).map(({ stream }) => stream).filter((s) => s.startsWith("session/")),
        ).size,
      ).toBe(1);
      expect(f.box.made).toEqual([f.job.home.name]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);

it.effect.prop(
  "Q2 a harness that cannot open the session again refuses the mention, and never starts one that forgot the talk",
  {
    ...inputs,
    how: Schema.Literals(["it can do neither", "it fails once", "it always fails"]),
    more: Schema.Literals([1, 2]),
  },
  (draw) =>
    Effect.gen(function* () {
      let first = true;
      let failed = false;
      const f: Mentioned = yield* mentions(
        draw,
        Array.from({ length: 40 }, () => (wire) => {
          const { method } = f.p.calls.at(-1)!;
          if (method === "initialize")
            return wire.respond({
              protocolVersion: 1,
              ...(draw.how === "it can do neither"
                ? {}
                : { agentCapabilities: { sessionCapabilities: { resume: {} } } }),
            });
          if (method === "session/prompt") return speak(wire, "I heard you");
          if (first || (draw.how === "it fails once" && failed)) {
            first = false;
            return wire.respond({ sessionId: f.p.remote });
          }
          failed = true;
          wire.reject(-32603);
        }),
      );
      const old = yield* f.life();
      const before = yield* f.mention("before");
      yield* minute;
      expect(f.answers(before)).toEqual(["ended"]);
      old.end();
      yield* next(f);
      const later = [];
      for (let i = 0; i < draw.more + 1; i++) {
        later.push(yield* f.mention("later " + i));
        yield* minute;
      }
      const again = draw.how === "it fails once";
      expect(later.map((one) => f.answers(one))).toEqual(
        later.map((_, i) => [again && i > 0 ? "ended" : "refused"]),
      );
      expect(later.map((one) => f.answered.has(one))).toEqual(later.map((_, i) => again && i > 0));
      expect(f.prompts()).toBe(again ? 1 + draw.more : 1);
      expect(f.opened().filter((method) => method === "session/new")).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 12 } },
);

it.effect.prop(
  "Q2 a session whose turn nobody can account for holds the next mention, and goes on once there is proof",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const old = yield* f.life();
      f.harness.prompt = () => {};
      const cut = yield* f.mention("cut");
      yield* reach("the prompt", () => f.job.wires.length > 0);
      old.end();
      // Nobody can say that the old container stopped.
      const away = new Refused({ reason: "failed", detail: "no answer" });
      f.parts.at = (moment) => (moment === "before open" ? away : Effect.void);
      yield* next(f);
      const held = yield* f.mention("held");
      yield* minute;
      yield* minute;
      expect(f.answers(cut)).toEqual([]);
      expect(f.answers(held)).toEqual([]);
      expect(f.opened()).toEqual(["session/new"]);
      expect(f.prompts()).toBe(1);
      const before: string[][] = [];
      f.harness.prompt = (wire) => {
        before.push([...new Set(f.answers(cut))]);
        speak(wire, "I heard you");
      };
      // The first turn's look fails once more, and then a container opens for whoever asks.
      let left = 1;
      f.parts.at = (moment) => (moment === "before open" && left-- > 0 ? away : Effect.void);
      yield* minute;
      yield* minute;
      expect(before).toEqual([["stuck"]]);
      expect(new Set(f.answers(cut))).toEqual(new Set(["stuck"]));
      expect(f.answers(held)).toEqual(["ended"]);
      expect(f.opened()).toEqual(["session/new", "session/resume"]);
      expect(f.prompts()).toBe(2);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q2 a job keeps its own rule: a new prompt does not open its lost session again",
  { ...inputs, how: Schema.Literals(["restarted", "the idle connection dropped"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const old = yield* f.life();
      const first = yield* f.send();
      yield* minute;
      if (draw.how === "restarted") {
        old.end();
        yield* next(f);
      } else f.job.wires.at(-1)!.respond("eof");
      yield* rest;
      const later = yield* f.send();
      yield* minute;
      expect([f.answers(first), f.answers(later)].map((all) => [...new Set(all)])).toEqual([
        ["ended"],
        ["refused"],
      ]);
      expect(f.opened()).toEqual(["session/new"]);
      expect(f.project).toEqual([]);
    }).pipe(Effect.provide(services)),
  few,
);

/** Where an agents process ends, by what is saved then, and whether the prompt can still be sent after that. */
const kills = {
  "before the turn is asked for": "goes on",
  "after the turn is asked for": "goes on",
  "after the attempt is saved": "goes on",
  "before the words": "goes on",
  "after the words": "goes on",
  "after the claim": "stuck",
  "with the prompt on the wire": "stuck",
  "after the end": "goes on",
  "before the answer": "goes on",
  "after the answer": "goes on",
} as const;
type Kill = keyof typeof kills;
const points: Partial<Record<Kill, Parameters<Mentioned["life"]>[0]>> = {
  "after the attempt is saved": "after ready",
  "after the claim": "after dispatch",
  "after the end": "after ended",
};
const hooks: Partial<Record<Kill, readonly [Call, "before" | "after"]>> = {
  "before the turn is asked for": ["ask", "before"],
  "after the turn is asked for": ["ask", "after"],
  "before the words": ["words", "before"],
  "after the words": ["words", "after"],
  "before the answer": ["answer", "before"],
  "after the answer": ["answer", "after"],
};

for (const kill of Object.keys(kills) as Kill[])
  it.effect.prop(
    "Q1 one mention is one prompt and one answer, also when the agents process dies " + kill,
    { ...inputs, twice: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* mentions(draw);
        const process = yield* f.life(points[kill]);
        let cut = false;
        const die = () => {
          cut = true;
          process.end();
        };
        const point = hooks[kill];
        f.at.hook = (what, when) =>
          Effect.sync(() => {
            if (!cut && what === point?.[0] && when === point[1]) die();
          });
        f.harness.prompt = (wire) => {
          if (kill === "with the prompt on the wire" && !cut) return die();
          wire.notify({
            sessionUpdate: "usage_update",
            used: 1,
            size: 2,
            cost: { amount: draw.n, currency: "USD" },
          });
          speak(wire, "I heard you");
        };
        const reference = yield* f.mention("words");
        yield* reach("the end of the process", () => cut || process.gone());
        yield* rest;
        const { moved } = yield* next(f);
        // The step can also hear again that it is done.
        if (draw.twice) yield* moved;
        yield* minute;
        const stuck = kills[kill] === "stuck";
        expect(new Set(f.answers(reference))).toEqual(new Set([stuck ? "stuck" : "ended"]));
        expect(f.texts()).toEqual(kill === "after the claim" ? [] : [fixed + "\n\nwords"]);
        expect([...f.answered]).toEqual(
          stuck ? [] : [[reference, { reason: "end_turn", text: "I heard you", whole: true }]],
        );
        // Every question about money is about this one turn, and its cost is exact or not known.
        expect(new Set(f.paid.asks.map((ask) => ask.reference))).toEqual(
          new Set([f.turnOf(reference)]),
        );
        const { cost, ends } = f.paid.shown(f.turnOf(reference));
        expect(ends).toEqual([stuck ? "stuck" : "end_turn"]);
        if (cost && !stuck) expect(cost).toEqual({ amount: draw.n, currency: "USD" });
        // The next mention of the same person is answered in the same session.
        const later = yield* f.mention("later");
        yield* minute;
        expect(f.answers(later)).toEqual(["ended"]);
        expect(f.answered.size).toBe(stuck ? 1 : 2);
        // A session that was opened and never heard a prompt holds nothing, so the next process makes another one.
        const empty = ["after the attempt is saved", "before the words", "after the words"];
        expect(f.opened().filter((method) => method === "session/new")).toHaveLength(
          empty.includes(kill) ? 2 : 1,
        );
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "Q1 a call to the project whose answer is lost is made again, and changes nothing the second time",
  { ...inputs, what: Schema.Literals(["ask", "words", "answer"]), times: Schema.Literals([1, 2]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      let left = draw.times;
      f.at.lost = (what) => what === draw.what && left-- > 0;
      const reference = yield* f.mention("words");
      yield* minute;
      yield* minute;
      expect(left).toBeLessThan(0);
      expect(f.project.filter(({ what }) => what === draw.what)).toHaveLength(draw.times + 1);
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.texts()).toEqual([fixed + "\n\nwords"]);
      expect([...f.answered.keys()]).toEqual([reference]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q1 a step goes on while its agent does not count as up yet: it asks for its turn, and it has its answer posted",
  { ...inputs, at: Schema.Literals(["as it asks", "as it answers"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      // A step that runs again after a restart is over before its agent is up, so waiting for that would never end.
      f.door.lost = () => {
        if (f.calls.some((call) => call._tag === "consume")) f.door.up = false;
        return undefined;
      };
      if (draw.at === "as it asks") f.door.up = false;
      const reference = yield* f.mention("words");
      yield* minute;
      if (draw.at === "as it asks") {
        expect(f.calls.map((call) => call._tag)).toEqual(["mention", "prompt"]);
        expect(f.prompts()).toBe(0);
        f.door.up = true;
        yield* minute;
      }
      expect(f.door.up).toBe(false);
      expect([...f.answered.keys()]).toEqual([reference]);
      expect(JSON.stringify(yield* all(f.book))).toContain(
        JSON.stringify({ last: { reference: f.turnOf(reference), outcome: "ended" } }).slice(1, -1),
      );
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q1 a mention that is issued again keeps its first text, and its id is never another request's",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const { host } = yield* f.life();
      const reference = f.write("words");
      f.origins.set(reference, f.origin);
      // Its text comes first in the prompt, so that a post never begins one. And nothing but a mention is issued like one.
      const blank = host.mention(reference, f.origin, " \n");
      const nameless = host.mention("mention-" + draw.n, f.origin, fixed);
      const plain = host.issue(f.origin, { _tag: "prompt", text: fixed, mention: true });
      for (const no of [blank, nameless, plain])
        expect(yield* Effect.flip(Effect.asVoid(no))).toMatchObject({ _tag: "NoSession" });
      yield* host.mention(reference, f.origin, fixed);
      // The fixed text of a newer build is another one.
      yield* host.mention(reference, f.origin, fixed + draw.n);
      const stranger = { ...f.origin, work: f.jobs[1]!.work };
      expect(yield* Effect.flip(host.mention(reference, stranger, fixed))).toMatchObject({
        _tag: "NoSession",
      });
      const job = yield* f.issue();
      expect(yield* Effect.flip(host.mention(job, f.origin, fixed))).toMatchObject({
        _tag: "NoSession",
      });
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      yield* f.deliver(reference);
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.texts()).toEqual([fixed + "\n\nwords"]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q1 the turn of a mention has the mail's own id, and mail under another kind of id starts nothing",
  { ...inputs, named: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const id = draw.named ? SecureRandom.uuidV4Unsafe() : "mail-" + draw.n;
      const { message, delivery } = {
        message: f.letter(f.write("words")),
        delivery: Program.DeliveryId.make(id),
      };
      const calls: TurnOperation[] = [];
      const turns = Turns.of({
        ...f.provider,
        call: (input) => Effect.sync(() => calls.push(input) > 0),
      });
      const over = yield* Stream.make(Program.deliver(message, { id: delivery })).pipe(
        program({ ...f.request, human: f.human, agent: draw.id }),
        Stream.runDrain,
        Effect.provideService(Turns, turns),
        Effect.forkChild,
      );
      yield* minute;
      // Mail that starts nothing is over, and is not tried for ever.
      expect(over.pollUnsafe()?._tag).toBe("Success");
      expect(calls.map(({ _tag, reference, delivery }) => [_tag, reference, delivery])).toEqual(
        draw.named
          ? [
              ["mention", id, id],
              ["prompt", id, id],
            ]
          : [],
      );
      expect(calls[0]).toEqual(
        draw.named
          ? { _tag: "mention", agent: draw.id, delivery, reference: id, ...message.data }
          : undefined,
      );
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q4 a project that cannot give the words is never asked to pay, and no prompt is sent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw, undefined, false);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      const reference = yield* f.mention("words");
      yield* minute;
      expect(f.answers(reference)).toEqual(["refused"]);
      expect(f.paid.asks).toEqual([]);
      expect(f.prompts()).toBe(0);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "Q4 the words are asked for after the yes and before the claim, and never while the project says wait",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const old = yield* f.life();
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      const { decide } = f.paid.parts;
      const after = Schema.decodeUnknownSync(Decision)({
        _tag: "wait",
        after: { pauses: 0, turns: 0, budgets: 0 },
      });
      f.paid.parts.decide = () => Effect.succeed(after);
      const claims: number[] = [];
      f.at.hook = (what) =>
        what === "words"
          ? Effect.map(all(f.local), (rows) => {
              claims.push(rows.filter(({ type }) => type === "claimed").length);
            }).pipe(Effect.orDie)
          : Effect.void;
      const reference = yield* f.mention("words");
      yield* minute;
      expect(f.paid.asks).toHaveLength(1);
      expect(f.project.map(({ what }) => what)).toEqual(["ask"]);
      f.paid.parts.decide = decide;
      // The next process asks the project again.
      old.end();
      yield* next(f);
      expect(new Set(f.answers(reference))).toEqual(new Set(["ended"]));
      expect(claims).toEqual([0, 0]);
      expect(f.project.filter(({ what }) => what === "words")).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "Q4 a post that is gone before its turn starts sends no prompt, and the next mention is answered",
  {
    ...inputs,
    gone: Schema.Literals(["before the mail", "before the words"]),
    first: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      const before = draw.first ? [] : [yield* f.mention("before")];
      yield* minute;
      const reference = f.write("gone");
      if (draw.gone === "before the mail") f.removed.add(reference);
      f.at.hook = (what, when, one) =>
        Effect.sync(() => {
          if (what === "words" && when === "before" && one === reference) f.removed.add(reference);
        });
      yield* f.mail(reference);
      yield* minute;
      // Before the mail there is no turn at all. After the yes the project hears that this one never started.
      const asked = draw.gone === "before the words";
      expect(f.answers(reference)).toEqual(asked ? ["refused"] : []);
      expect(f.paid.shown(f.turnOf(reference)).ends).toEqual(asked ? ["refused"] : []);
      const later = yield* f.mention("later");
      yield* minute;
      expect([...f.answered.keys()]).toEqual([...before, later]);
      expect(f.texts()).toEqual(
        [...before.map(() => "before"), "later"].map((words) => fixed + "\n\n" + words),
      );
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 12 } },
);

it.effect.prop(
  "Q5 the words of a post reach the harness and are in no saved row, however the turn ends",
  {
    ...inputs,
    how: Schema.Literals(["ended", "malformed", "cut", "killed after the words"]),
    echo: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const words = marked(draw.text);
      const secret = words.split("\n")[0]!;
      const process = yield* f.life();
      let killed = draw.how !== "killed after the words";
      f.at.hook = (what, when) =>
        Effect.sync(() => {
          if (killed || what !== "words" || when !== "after") return;
          killed = true;
          process.end();
        });
      let during = "";
      f.harness.prompt = () => {};
      const reference = yield* f.mention(words);
      if (draw.how === "killed after the words") {
        yield* reach("the end of the process", () => killed);
        yield* rest;
        expect(f.texts()).toEqual([]);
        during += yield* books(f);
        yield* next(f);
      }
      yield* reach("the prompt", () => f.job.wires.length > 0);
      expect(f.texts()).toEqual([fixed + "\n\n" + words]);
      during += yield* books(f);
      const wire = f.job.wires.at(-1)!;
      // Some harnesses say the prompt back.
      if (draw.echo)
        wire.notify({
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: f.texts()[0]! },
        });
      if (draw.how === "cut") wire.respond("eof");
      else speak(wire, "I heard you", draw.how === "malformed" ? { stopReason: 5 } : normal);
      yield* minute;
      expect(new Set(f.answers(reference)).size).toBe(1);
      during += yield* books(f);
      expect(during).toContain(fixed);
      expect(during).not.toContain(secret);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 12 } },
);
