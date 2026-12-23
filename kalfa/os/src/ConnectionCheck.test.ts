import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { reach, type Step, track, type World, world } from "./Connections.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Actor = readonly [step: Step, name: string];
interface Wire {
  readonly from: Actor;
  readonly event: string;
  readonly to: Actor;
  readonly input: string;
}
const spell = ({ from, event, to, input }: Wire, end = "") =>
  `@${from[1]}: ${event} -> @${to[1]}.${input}${end}`;
/** Put the same line in the room without the prompt, as a host that skipped its check would. */
const slip = Effect.fnUntraced(function* (f: World, { from, event, to, input }: Wire) {
  const { send } = yield* f.post({
    _tag: "edge",
    from: { actor: from[1], id: from[0].id, event },
    to: { _tag: "send", actor: to[1], id: to[0].id, input },
  });
  return yield* f.answered(send);
});
const explained = Schema.decodeUnknownSync(
  Schema.Struct({
    _tag: Schema.Literal("refused"),
    fault: Schema.Struct({ code: Schema.String, explanation: Schema.String }),
  }),
);

it.effect.prop(
  "L8 the prompt and the room refuse the same line for the same reason",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      yield* f.step("box", "z");
      const go = [yield* f.step("relay", "go"), "go"] as const;
      const refuses = Effect.fnUntraced(function* (wire: Wire, code: string, text: string) {
        const before = (yield* f.answers).length;
        const { fault } = explained(yield* f.type("ada", spell(wire)));
        expect(fault).toEqual({ code, explanation: "not connected · " + text });
        expect(yield* f.answers).toHaveLength(before);
        const answer = yield* slip(f, wire);
        expect(answer.result).toEqual({ _tag: "refused", reason: code });
        expect(yield* f.told("noor", answer.send)).toBe(fault.explanation);
      });
      yield* refuses(
        { from: a, event: "nosuch", to: b, input: "check" },
        "fields",
        "@a has no event nosuch.",
      );
      yield* refuses(
        { from: a, event: "said", to: b, input: "nosuch" },
        "fields",
        "@b takes no nosuch.",
      );
      yield* refuses(
        { from: a, event: "stopped", to: b, input: "check" },
        "fields",
        "@b.check needs commit, and stopped does not carry it. Map a field, as in { commit: head }, or pick another event.",
      );
      // The search below is the test's own: a line closes a loop when its source is reachable from its target.
      const cases = reach("no loop", "loop", "loop through a script", "long loop");
      const all = [a, b, go] as const;
      const word = (one: Actor) =>
        one === go ? { event: "told", input: "go" } : { event: "said", input: "pass" };
      const arcs: [Actor, Actor][] = [];
      const leads = (from: Actor, to: Actor, seen = new Set<Actor>()): boolean =>
        from === to ||
        arcs.some(
          ([x, y]) => x === from && !seen.has(y) && leads(y, to, new Set([...seen, from, y])),
        );
      const pairs = all.flatMap((from) => all.map((to) => [from, to] as const));
      const start = draw.word % pairs.length;
      const order = [...pairs.slice(start), ...pairs.slice(0, start)];
      for (const [from, to] of draw.order ? order : order.toReversed()) {
        const wire = { from, event: word(from).event, to, input: word(to).input };
        if (leads(to, from)) {
          yield* refuses(
            wire,
            "cycle",
            "this can repeat without an end. Add a limit, such as max 1.",
          );
          const through = from === go || to === go || leads(to, go);
          cases.hit(through ? "loop through a script" : "loop");
        } else {
          expect((yield* f.wire("ada", spell(wire))).result).toMatchObject({ _tag: "connected" });
          arcs.push([from, to]);
          cases.hit("no loop");
        }
      }
      // The loop of all five steps is only seen from every connection of the room at once.
      const chain = [...all].toSorted((x, y) => (leads(x, y) ? -1 : 1));
      const far = [yield* f.step("box", "c"), "c"] as const;
      const farther = [yield* f.step("box", "d"), "d"] as const;
      const row = [chain[2]!, far, farther, chain[0]!] as const;
      for (const i of [0, 1, 2] as const) {
        const [from, to] = [row[i], row[i + 1]!];
        const wire = { from, event: word(from).event, to, input: word(to).input };
        if (i < 2) {
          expect((yield* f.wire("ada", spell(wire))).result).toMatchObject({ _tag: "connected" });
          continue;
        }
        yield* refuses(
          wire,
          "cycle",
          "this can repeat without an end. Add a limit, such as max 1.",
        );
        cases.hit("long loop");
      }
      // The same loop with a limit is one the room can carry.
      const [last] = arcs.slice(-1) as [[Actor, Actor]];
      const back = {
        from: last[1],
        event: word(last[1]).event,
        to: last[0],
        input: word(last[0]).input,
      };
      const limited = yield* f.wire("ada", spell(back, " max 2 then -> @z.note { why: commit }"));
      expect(limited.result).toMatchObject({ _tag: "connected", rounds: expect.any(Number) });
      // Only steps of this room, and only an input of one, can be an end.
      for (const line of [
        "@a: said -> over!",
        "@a: said -> told",
        "@a: said -> ? ada: go on",
        "@a: said -> @b.check max 1 then -> over!",
      ])
        expect((yield* f.type("ada", line))._tag).toBe("refused");
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L9 the total a line shows is what is left, in the room and in the scripts it joins",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const script = yield* f.step("retry", "t");
      const spent = 1 + (draw.id % f.rounds);
      const total = (rounds: number) =>
        rounds > 0 ? ` · up to ${rounds} round${rounds === 1 ? "" : "s"} without asking` : "";
      const shown = Effect.fnUntraced(function* (line: string) {
        const answer = yield* f.wire("ada", line);
        expect(answer.result).toMatchObject({ _tag: "connected" });
        return { rounds: answer.result.rounds, text: yield* f.told("ada", answer.send) };
      });
      const line = "@a: failed -> @t.go";
      expect(yield* shown(line)).toEqual({
        rounds: f.rounds,
        text: `connected ${line} · starts with the next failed` + total(f.rounds),
      });
      // The script spends its own rounds on words that failed.
      for (let i = 0; i < spent; i++) {
        yield* f.type("noor", `@t fail --commit f${i}`);
        yield* f.until(
          "one round of the script",
          Effect.sync(() =>
            f.heard.filter(({ input, commit }) => input === "check" && commit === "f" + i).at(0),
          ),
        );
      }
      const left = f.rounds - spent;
      const other = "@b: failed -> @t.go";
      expect(yield* shown(other)).toEqual({
        rounds: left,
        text: `connected ${other} · starts with the next failed` + total(left),
      });
      expect(script.id).not.toBe(a[0].id);
      // A connection's own limit is spent by the events it carried, and the next line that joins it says so. That line
      // joins the script too, so what is left of both counts.
      const limit = 2 + (draw.word % 2);
      const c = [yield* f.step("box", "c"), "c"] as const;
      const d = [yield* f.step("box", "d"), "d"] as const;
      const capped = `@c: said -> @d.check max ${limit} then -> @d.note { why: commit }`;
      expect((yield* shown(capped)).rounds).toBe(limit);
      yield* t.say("noor", c);
      yield* f.look();
      expect((yield* shown("@b: stopped -> @c.quit")).rounds).toBe(limit - 1 + left);
      for (let i = 1; i < limit; i++) yield* t.say("noor", c);
      if (draw.order) yield* f.reopen;
      yield* t.say("noor", c);
      for (let i = 0; i < limit; i++) yield* f.look();
      expect((yield* shown("@b: stopped -> @c.crash")).rounds).toBe(left);
      // A word of the source named after per gives the limit back. Its total is not known, so the line shows none.
      const refilled = "@c: failed -> @d.check max 1 per @b: said then -> @d.note { why: commit }";
      expect(yield* shown(refilled)).toEqual({
        rounds: undefined,
        text: `connected ${refilled} · starts with the next failed`,
      });
      yield* t.say("noor", c, "fail");
      yield* t.say("noor", c, "fail");
      yield* t.say("noor", b);
      yield* t.say("noor", c, "fail");
      for (let i = 0; i < 4; i++) yield* f.look();
      const got = yield* f.until(
        "every send",
        Effect.sync(() => {
          const once = f.heard.filter(({ child }) => child === d[0].id);
          return once.length >= limit + 4 ? once.map(({ input }) => input) : undefined;
        }),
      );
      expect(got).toEqual([
        ...Array<string>(limit).fill("check"),
        "note",
        "check",
        "note",
        "check",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "a line of an earlier build still loads, and one that room cannot carry holds nothing up",
  () =>
    Effect.gen(function* () {
      const f = yield* world({ id: 1, word: 1, order: true });
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const from = { actor: "a", id: a[0].id, event: "said" };
      for (const to of [
        { _tag: "event", event: "told" },
        { _tag: "ending", event: "over" },
        { _tag: "question", actor: "b", id: b[0].id, input: "check" },
      ]) {
        const { send } = yield* f.post({ _tag: "edge", from, to });
        expect((yield* f.answered(send)).result).toEqual({
          _tag: "refused",
          reason: "NoProcess",
        });
      }
      yield* f.reopen;
      yield* t.wire("ada", a, b);
      yield* t.say("ada", a);
      expect((yield* t.drain()).sent).toBe(1);
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "L15 a count written another way is the same count, in the check, the record and an equal line",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const a = [yield* f.step("box", "a"), "a"] as const;
      yield* f.step("box", "b");
      yield* f.step("box", "c");
      const largest = Number.MAX_SAFE_INTEGER;
      const count = [1 + (draw.word % 3), 10, largest][draw.id % 3]!;
      const line = (event: string, text: string) =>
        `@a: ${event} -> @b.check max ${text} then -> @b.note { why: commit }`;
      const padded = "0".repeat(1 + (draw.word % 20)) + count;
      const [first, second] = draw.order ? [padded, String(count)] : [String(count), padded];
      const saved = yield* f.wire("ada", line("said", first));
      expect(saved.result).toMatchObject({
        _tag: "connected",
        edge: { cap: { count: String(count) } },
      });
      expect(yield* f.told("ada", saved.send)).toContain(
        `connected ${line("said", String(count))} · starts with the next said`,
      );
      const equal = yield* f.wire("noor", line("said", second));
      expect(equal.result).toEqual({ _tag: "present", connection: saved.number });
      const other = yield* f.wire("noor", line("said", "0" + (count - 1 || 2)));
      expect(other.result).toEqual({ _tag: "overlap", connection: saved.number });
      // A loop that this count ends is one the room can carry, and a count of nothing is none.
      const loop = yield* f.wire("ada", `@b: said -> @b.pass max ${padded} then -> @c.quit {}`);
      expect(loop.result).toMatchObject({ _tag: "connected" });
      expect((yield* f.type("ada", line("failed", "00")))._tag).toBe("refused");
      const turns = Math.min(count, 3);
      for (let i = 0; i <= turns; i++) yield* t.say("noor", a);
      for (let i = 0; i <= turns; i++) yield* f.look();
      const got = yield* f.until(
        "every word",
        Effect.sync(() => (f.heard.length > turns ? f.heard.map(({ input }) => input) : undefined)),
      );
      expect(got).toEqual([
        ...Array<string>(turns).fill("check"),
        count > turns ? "check" : "note",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L16 a connection as the first line of a room is refused, saves nothing, and the room starts as always",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const before = yield* f.starting;
      for (const line of draw.order
        ? ["@a: said -> @b.check", "@a: said -> @a.check max 1 then -> @b.check"]
        : ["@a: ended -> @b.quit"]) {
        const { fault } = explained(yield* f.type(draw.word % 2 ? "ada" : "noor", line));
        expect(fault.code).toBe("unknown-actor");
      }
      expect(yield* f.starting).toEqual(before);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      expect(yield* f.answers).toEqual([]);
      const t = track(f);
      yield* t.wire("ada", a, b);
      yield* t.say("noor", a);
      expect((yield* t.drain()).sent).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);
