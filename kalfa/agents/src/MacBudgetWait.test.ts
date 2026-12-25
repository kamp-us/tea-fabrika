// A question that waits for its project's budget, and what happens to its session meanwhile. The world is that of
// MacMention.test.ts. What its harness spent, and in which session, is counted beside the program.
import { expect, it } from "@effect/vitest";
import { type Entry, Unreachable } from "@kalfa/ledger";
import { Effect, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { SessionId, TurnId } from "./index.ts";
import { memory, normal, zero } from "./Ledger.test-support.ts";
import { rowsOf, unavailable } from "./ledger/history.ts";
import { minute } from "./MacApart.test-support.ts";
import { mentions } from "./MacMention.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { store } from "./program/attempts.ts";
import type { Binding } from "./program/work.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

const few = { arbitrary: { runs: 3 } };
const usd = (amount: number) => ({ amount, currency: "USD" });
const Asks = Schema.Literals(["mention", "prompt"]);
type Asks = typeof Asks.Type;

/** What can happen while a question waits. After each of them it waits again. */
const Move = Schema.Literals([
  "the connection drops",
  "the budget comes and goes",
  "the yes is lost",
  "the process restarts",
]);
type Move = typeof Move.Type;

const waiting = Effect.fnUntraced(function* (draw: Parameters<typeof mentions>[0]) {
  /** The idle connection of the newest session, and nothing once it dropped. */
  let idle: Wire | undefined;
  let price = 1.5;
  /** What the open session cost so far, as a harness says it. */
  let total = 0;
  /** What was spent over all sessions, as far as the program can know it. */
  let spent = 0;
  /** Whether the program can tell what the next prompt costs. After a reopen it knows no total to begin at. */
  let known = true;
  let answer = (wire: Wire) => wire.respond(normal);
  const f: Effect.Success<ReturnType<typeof mentions>> = yield* mentions(
    draw,
    Array.from({ length: 40 }, () => (wire: Wire) => {
      const { method } = f.job.p.calls.at(-1)!;
      if (method === "initialize")
        return wire.respond({
          protocolVersion: 1,
          agentCapabilities: { sessionCapabilities: { resume: {} } },
        });
      if (method !== "session/prompt") {
        idle = wire;
        known = method === "session/new";
        if (known) total = 0;
        return wire.respond({ sessionId: f.job.p.remote });
      }
      total += price;
      if (known) spent += price;
      known = true;
      wire.notify({ sessionUpdate: "usage_update", used: 1, size: 2, cost: usd(total) });
      answer(wire);
    }),
  );
  const { parts } = f.paid;
  const yes = parts.decide;
  const wait: typeof yes = () =>
    Effect.succeed({ _tag: "wait", after: { pauses: 0, turns: 0, budgets: 0 } } as never);
  const no: typeof yes = () => Effect.succeed({ _tag: "no" });
  const lost: typeof yes = () =>
    Effect.fail(unavailable(new Unreachable({ cause: Redacted.make("the yes is lost") })));
  const news: (() => void)[] = [];
  parts.changed = () => Effect.callback<void>((done) => void news.push(() => done(Effect.void)));
  /** The project's answer from now on, and the news that it changed. */
  const says = Effect.fnUntraced(function* (decide: typeof yes) {
    parts.decide = decide;
    for (const tell of news.splice(0)) tell();
    yield* rest;
  });
  const drop = Effect.suspend(() => {
    idle?.respond("eof");
    idle = undefined;
    return rest;
  });
  /** Ask one question. It answers the id of its turn once the project was asked. */
  const ask = Effect.fnUntraced(function* (kind: Asks, words: string) {
    const before = f.paid.asks.length;
    const id = yield* kind === "mention" ? f.mention(words) : f.send(undefined, words);
    yield* reach("the project is asked", () => f.paid.asks.length > before);
    yield* rest;
    return kind === "mention" ? f.turnOf(id) : id;
  });
  let life = yield* f.life();
  const restart = Effect.gen(function* () {
    life.end();
    life = yield* f.life();
    yield* life.host.takeUp;
    yield* rest;
    yield* life.moved;
    yield* minute;
  });
  const move = Effect.fnUntraced(function* (what: Move) {
    if (what === "the connection drops") return yield* drop;
    if (what === "the process restarts") return yield* restart;
    yield* says(what === "the yes is lost" ? lost : wait);
    parts.decide = wait;
    yield* minute;
  });
  /** What everybody holds about one question: the harness, the project and the step that asked. */
  const heard = (reference: string, words: string) => {
    const { ends, cost, counts } = f.paid.shown(reference);
    return {
      prompts: f.texts().filter((text) => text.endsWith(words)).length,
      ends,
      cost,
      costs: counts.length,
      step: [...new Set(f.replies.filter((r) => r.reference === reference).map((r) => r.outcome))],
    };
  };
  /** The sessions that each saved row of a paid question names. They are one, whichever row is read. */
  const together = Effect.gen(function* () {
    const rows = yield* all(f.local);
    const body = (row: Entry | undefined) => Object(row?.body);
    const of = (stream: string) => rows.filter((row) => row.stream === stream);
    for (const dispatch of of("agents/dispatch")) {
      const { reference, attempt } = body(dispatch);
      const ready = body(of("agents/attempts").find((row) => row.id.toString() === attempt));
      const ran = rows.filter((r) => r.type === "claimed" && body(r).turn === ready.turn);
      expect(ran).toHaveLength(1);
      const session = ran[0]!.stream.slice("session/".length);
      const attached = body(of("agents/sessions").find((row) => row.id.toString() === reference));
      const costs = of("agents/costs").filter((row) => body(row).turn === ready.turn);
      expect({
        attempt: ready.session,
        attached: attached.session,
        costs: costs.map((row) => body(row).session),
      }).toEqual({ attempt: session, attached: session, costs: [session] });
    }
    // The project counts what was spent, no less and nothing twice.
    const references = new Set(f.paid.reports.map((r) => r.reference));
    const known = [...references].map((r) => f.paid.shown(r).cost?.amount ?? 0);
    expect(known.reduce((sum, amount) => sum + amount, 0)).toBe(spent);
  });
  return {
    ...f,
    says,
    yes,
    wait,
    no,
    drop,
    ask,
    restart,
    move,
    heard,
    together,
    /** What the next prompt costs. */
    costs: (amount: number) => {
      price = amount;
    },
    /** How the harness answers a prompt from now on. */
    answers: (next: typeof answer) => {
      answer = next;
    },
    dies: Effect.fnUntraced(function* (at: Parameters<typeof f.life>[0]) {
      life.end();
      life = yield* f.life(at);
      return life;
    }),
  };
});
type Waiting = Effect.Success<ReturnType<typeof waiting>>;

/** The values are in the message too, since a failed property prints no difference. */
const told = (what: ReturnType<Waiting["heard"]>) => expect(what, JSON.stringify(what));
const paid = (cost: number | null = 1.5) => ({
  prompts: 1,
  ends: ["end_turn"],
  cost: cost === null ? null : usd(cost),
  costs: 1,
  step: ["ended"],
});
const refused = { prompts: 0, ends: ["refused"], cost: undefined, costs: 0, step: ["refused"] };

/** A second question of the same talk, that nothing holds up. Its cost is null when its session was opened again for it. */
const second = Effect.fnUntraced(function* (w: Waiting, cost: number | null = 2.25) {
  w.costs(2.25);
  yield* w.says(w.yes);
  const reference = yield* w.ask("mention", "the second one");
  yield* minute;
  yield* minute;
  told(w.heard(reference, "the second one")).toEqual(paid(cost));
  yield* w.together;
});

const waits: Record<string, readonly Move[]> = {
  "nothing happens": [],
  "its idle connection drops": ["the connection drops"],
  "the process restarts": ["the process restarts"],
  "its connection drops, then the process restarts": [
    "the connection drops",
    "the process restarts",
  ],
  "the process restarts, then its connection drops": [
    "the process restarts",
    "the connection drops",
  ],
  "its connection drops twice": [
    "the connection drops",
    "the budget comes and goes",
    "the connection drops",
  ],
  "its connection drops, then the budget comes and goes": [
    "the connection drops",
    "the budget comes and goes",
  ],
  "its connection drops, then a yes is lost": ["the connection drops", "the yes is lost"],
};
for (const [name, moves] of Object.entries(waits))
  it.effect.prop(
    "W1 scenario: the first question waits for its budget and is paid once, with its cost: " + name,
    { ...inputs, kind: Asks },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* waiting(draw);
        yield* w.says(w.wait);
        const reference = yield* w.ask(draw.kind, "the first one");
        for (const move of moves) yield* w.move(move);
        yield* w.says(w.yes);
        yield* minute;
        yield* minute;
        told(w.heard(reference, "the first one")).toEqual(paid());
        yield* w.together;
        yield* second(w);
        told(w.heard(reference, "the first one")).toEqual(paid());
      }).pipe(Effect.scoped, Effect.provide(services)),
    few,
  );

const ends = [
  "the budget comes",
  "the project says no",
  "its access is lost",
  "its agent stops",
] as const;
it.effect.prop(
  "W2 whatever happens while the first question waits, it is paid once with its cost, or refused with no prompt and none",
  {
    ...inputs,
    kind: Asks,
    moves: Schema.Array(Move).check(Schema.isMaxLength(4)),
    end: Schema.Literals(ends),
  },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* waiting(draw);
      yield* w.says(w.wait);
      const reference = yield* w.ask(draw.kind, "the first one");
      for (const move of draw.moves) yield* w.move(move);
      if (draw.end === "its access is lost")
        w.door.people = (_, usual) => ({ ...usual, payer: w.other });
      if (draw.end === "its agent stops")
        yield* w.stop(w.work.agent).pipe(Effect.provideService(Turns, w.provider), Effect.orDie);
      if (draw.end === "the project says no") yield* w.says(w.no);
      if (draw.end === "the budget comes") yield* w.says(w.yes);
      yield* minute;
      yield* minute;
      w.door.people = undefined;
      const came = draw.end === "the budget comes" ? paid() : refused;
      // The step of a stopped agent is gone, so nobody tells it anything.
      const stopped = draw.end === "its agent stops";
      const expected = stopped ? { ...came, step: [] } : came;
      told(w.heard(reference, "the first one")).toEqual(expected);
      yield* w.together;
      if (!stopped) yield* second(w);
      told(w.heard(reference, "the first one")).toEqual(expected);
    }).pipe(Effect.scoped, Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);

for (const drops of [false, true]) {
  it.effect.prop(
    "W3 a paid answer that was saved and not told yet is told after a restart, with its cost: dropped before " +
      drops,
    { ...inputs, kind: Asks },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* waiting(draw);
        yield* w.says(w.wait);
        const life = yield* w.dies("after ended");
        const reference = yield* w.ask(draw.kind, "the first one");
        if (drops) yield* w.drop;
        yield* w.says(w.yes);
        yield* reach("the process dies with the end saved", life.gone);
        told(w.heard(reference, "the first one")).toMatchObject({ prompts: 1, ends: [] });
        yield* w.restart;
        yield* minute;
        told(w.heard(reference, "the first one")).toEqual(paid());
        yield* w.together;
        yield* second(w, null);
      }).pipe(Effect.scoped, Effect.provide(services)),
    few,
  );

  it.effect.prop(
    "W3 a prompt that ran as the process died is never told as refused, and its cost is told: dropped before " +
      drops,
    { ...inputs, kind: Asks },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* waiting(draw);
        yield* w.says(w.wait);
        const reference = yield* w.ask(draw.kind, "the first one");
        if (drops) yield* w.drop;
        w.answers(() => {});
        yield* w.says(w.yes);
        yield* reach("the prompt", () => w.texts().length === 1);
        yield* minute;
        w.answers((wire) => wire.respond(normal));
        yield* w.restart;
        yield* minute;
        told(w.heard(reference, "the first one")).toEqual({
          ...paid(),
          ends: ["stuck"],
          step: ["stuck"],
        });
        yield* w.together;
      }).pipe(Effect.scoped, Effect.provide(services)),
    few,
  );
}

it.effect.prop(
  "W4 a later question that waits goes on in the one session of its talk, whatever happens meanwhile",
  { ...inputs, moves: Schema.Array(Move).check(Schema.isMaxLength(3)) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* waiting(draw);
      const first = yield* w.ask("mention", "the first one");
      yield* minute;
      told(w.heard(first, "the first one")).toEqual(paid());
      w.costs(2.25);
      yield* w.says(w.wait);
      const later = yield* w.ask("mention", "the later one");
      for (const move of draw.moves) yield* w.move(move);
      yield* w.says(w.yes);
      yield* minute;
      yield* minute;
      const again = draw.moves.some((move) => /drops|restarts/u.test(move));
      told(w.heard(later, "the later one")).toEqual(paid(again ? null : 2.25));
      expect(w.opened().filter((method) => method === "session/new")).toHaveLength(1);
      yield* w.together;
    }).pipe(Effect.scoped, Effect.provide(services)),
  { arbitrary: { runs: 12 } },
);

it.effect.prop(
  "W4 a person's later prompt is refused when its connection drops, with no prompt and no cost, as a person opens that session again",
  { ...inputs, drops: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* waiting(draw);
      const first = yield* w.ask("prompt", "the first one");
      yield* minute;
      told(w.heard(first, "the first one")).toEqual(paid());
      w.costs(2.25);
      yield* w.says(w.wait);
      const later = yield* w.ask("prompt", "the later one");
      if (draw.drops) yield* w.drop;
      yield* w.says(w.yes);
      yield* minute;
      yield* minute;
      told(w.heard(later, "the later one")).toEqual(draw.drops ? refused : paid(2.25));
      expect(w.opened()).toEqual(["session/new"]);
      yield* w.together;
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

it.effect.prop(
  "W5 an attempt names one session, and only that one can claim it",
  {
    ...inputs,
    order: Schema.NonEmptyArray(Schema.Literals([0, 1, 2])).check(Schema.isMaxLength(6)),
  },
  (draw) =>
    Effect.gen(function* () {
      const book = yield* memory();
      const log = store(book, draw.n);
      yield* log.look;
      yield* log.begin;
      const turn = TurnId.make("turn-" + draw.n);
      const work = { starter: draw.human, agent: draw.id, room: "room", role: "role", job: "job" };
      const uuid = SecureRandom.uuidV4Unsafe;
      const b = { start: uuid(), work, reference: uuid(), turn };
      const binding = b as unknown as Binding;
      const sessions = [0, 1, 2].map(() => SessionId.make(uuid()));
      const rows = yield* rowsOf(turn);
      const body = { _tag: "claimed", job: "job", caller: "caller", text: "text", turn } as const;
      const claim = (attempt: string, session: SessionId) =>
        log.claim(binding, attempt, session, zero, rows, body);
      const saved: { readonly id: string; readonly at: number }[] = [];
      for (const at of draw.order) {
        const ready = yield* log.save(binding, sessions[at]!);
        if (typeof ready === "string") return expect.fail(ready);
        // The same session keeps its attempt, so nobody is asked twice for it. Another one gets a new attempt.
        const last = saved.at(-1);
        if (last) expect(ready.id === last.id).toBe(at === last.at);
        saved.push({ id: ready.id, at });
      }
      const last = saved.at(-1)!;
      for (const { id } of saved)
        for (const [at, session] of sessions.entries())
          if (id !== last.id || at !== last.at) expect(yield* claim(id, session)).toBe("moved");
      expect(yield* claim(last.id, sessions[last.at]!)).toBe("claimed");
      const { attempts } = yield* log.view;
      expect([...attempts.values()]).toMatchObject([
        { id: last.id, session: sessions[last.at], state: "claimed" },
      ]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);
