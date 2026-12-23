import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";

import {
  flowReads,
  flowSaves,
  reach,
  type Step,
  track,
  type World,
  world,
} from "./Connections.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Named = readonly [Step, string];
/** What one step heard, in order, each message once. */
const got = (f: World, [step]: Named) =>
  [...new Map(f.heard.map((one) => [one.child + one.id, one])).values()]
    .filter(({ child }) => child === step.id)
    .map(({ input, commit }) => input + " " + commit);
const hears = Effect.fnUntraced(function* (f: World, to: Named, words: readonly string[]) {
  yield* f.until(
    `${words.length} words at ${to[1]}`,
    Effect.sync(() => (got(f, to).length >= words.length ? true : undefined)),
  );
  expect(got(f, to)).toEqual(words);
});
const steps = Effect.fnUntraced(function* <const N extends readonly string[]>(f: World, names: N) {
  const made: Record<string, Named> = {};
  for (const name of names) made[name] = [yield* f.step("box", name), name];
  return made as { readonly [K in N[number]]: Named };
});
/** An action that may wait on the clock, run while the clock goes on. */
const passing = <A, E, R>(f: World, action: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(action);
    return yield* Effect.flatten(
      f.until(
        "the end of it",
        Effect.sync(() => fiber.pollUnsafe()),
      ),
    ).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)));
  });

it.effect.prop(
  "L11 a review goes out after every result saved before the room asked for it, and before the next one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const cases = reach("earlier results", "later results", "a second review");
      const { a, b, c } = yield* steps(f, ["a", "b", "c"]);
      yield* f.wire("ada", "@a: said -> @b.review");
      yield* f.wire("noor", "@c: said -> @b.check");
      // Words are numbered c0, c1 and so on, in the order they are saved. The room asks for the first review in its first look.
      let serial = 0;
      const says = Effect.fnUntraced(function* (from: Named) {
        yield* t.say(draw.order ? "ada" : "noor", from);
        return "c" + serial++;
      });
      const pattern = draw.order ? [c, a, c] : [a, c, c];
      const batch = Effect.fnUntraced(function* (size: number) {
        const words: (readonly [Named, string])[] = [];
        for (const from of pattern.slice(0, size)) words.push([from, yield* says(from)] as const);
        const of = (one: Named) => words.flatMap(([from, word]) => (from === one ? [word] : []));
        return { checks: of(c).map((w) => "check " + w), reviews: of(a).map((w) => "review " + w) };
      });
      const first = yield* says(a);
      const earlier = yield* batch(1 + (draw.word % 3));
      yield* f.look();
      expect(yield* f.sends).toEqual([]);
      const later = yield* batch(1 + (draw.id % 3));
      if (draw.word % 2) yield* f.reopen;
      expect(yield* f.watched()).toBe("nothing");
      yield* hears(f, b, [
        ...earlier.checks,
        "review " + first,
        ...later.checks,
        ...earlier.reviews,
        ...later.reviews,
      ]);
      cases.hit("earlier results");
      cases.hit("later results");
      // The room did not stop for good: it takes a new step and a new word, and its next review has nothing to wait for.
      yield* f.step("box", "z");
      const alone = yield* says(a);
      const twice = yield* says(a);
      const last = yield* says(c);
      expect(yield* f.watched()).toBe("nothing");
      expect(got(f, b).slice(-3)).toHaveLength(3);
      yield* f.until(
        "the last review",
        Effect.sync(() => got(f, b).includes("review " + twice) || undefined),
      );
      expect(got(f, b).slice(-3)).toEqual(["check " + last, "review " + alone, "review " + twice]);
      cases.hit("a second review");
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L11 an event that both informs and asks for a review informs at once, and its review goes out after that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const { a, b } = yield* steps(f, ["a", "b"]);
      yield* f.wire("ada", "@a: failed -> @b.review");
      yield* f.wire("ada", "@a: failed -> @b.check");
      yield* t.say("noor", a, "fail");
      const word = "c0";
      yield* f.look();
      expect(yield* f.sends).toHaveLength(1);
      yield* f.until(
        "the word that needs no review",
        Effect.sync(() => got(f, b).includes("check " + word) || undefined),
      );
      expect(got(f, b)).not.toContain("review " + word);
      expect(yield* f.watched()).toBe("nothing");
      yield* f.until(
        "its review",
        Effect.sync(() => got(f, b).at(-1) === "review " + word || undefined),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L12 a step whose program this host does not have holds its own connections alone, in every room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const cases = reach(
        "another connection of one source",
        "a review beside it",
        "a review it may still inform",
        "a new line",
        "a line that joins it",
        "nothing waits for it",
        "a line it had not answered yet",
        "back",
      );
      const setUp = Effect.fnUntraced(function* (told: boolean) {
        const names = yield* steps(f, ["a", "b", "c", "d"]);
        const r = [yield* f.step("relay", "r"), "r"] as const;
        const lines = [
          "@a: said -> @r.go",
          "@a: said -> @c.check",
          "@r: told -> @b.note { why: commit }",
          "@d: said -> @b.review",
          "@d: said -> @c.review",
          "@d: failed -> @c.note { why: commit }",
        ];
        for (const line of draw.order ? lines : lines.toReversed())
          expect((yield* f.wire(draw.word % 2 ? "ada" : "noor", line)).result).toMatchObject({
            _tag: "connected",
          });
        // What the relay said before it went away is a result the room has not heard.
        if (told) {
          yield* f.type("noor", "@r go --commit early");
          yield* f.events(r[0], 1);
        }
        return { ...names, r };
      });
      const says = Effect.fnUntraced(function* (name: string, commit: string, verb = "say") {
        expect(yield* f.type("noor", `@${name} ${verb} --commit ${commit}`)).toMatchObject({
          _tag: "accepted",
        });
      });
      const one = { told: draw.id % 2 === 0, ...(yield* setUp(draw.id % 2 === 0)) };
      const rooms = yield* f.second;
      const two = { told: !one.told, ...(yield* setUp(!one.told)) };
      const both = [
        { ...one, at: rooms[0] },
        { ...two, at: rooms[1] },
      ];
      // The room has taken this line and not answered it when the host stops. It answers once, with what it can read then.
      const [text, key] = ["@b: failed -> @c.check", delivery("once")];
      const busy = yield* f.pause(flowSaves);
      const prompt = yield* f.promptAs("ada");
      const line = yield* prompt.line(text, key);
      if (line._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(line)));
      yield* busy.reached;
      const checking = yield* f.pause(flowReads);
      yield* busy.release;
      yield* checking.reached;
      yield* f.without("relay");
      const cut = yield* f.answered((yield* f.mail(line.position)).send);
      expect(cut.result).toEqual({ _tag: "refused", reason: "unread", actor: "r" });
      const explanation = "not connected · @r can't be read right now · type the line again";
      expect(yield* f.told("ada", cut.send)).toBe(explanation);
      // The same line again, from the prompt that sent it: the same receipt, and the same answer.
      expect(yield* prompt.line(text, key)).toEqual(line);
      for (const { at, a, b, c, d, told } of draw.order ? both : both.toReversed()) {
        f.enter(at);
        // Nothing but what it said itself can wait for the relay yet.
        expect(yield* f.watched()).toBe(told ? "blocked" : "nothing");
        if (!told) cases.hit("nothing waits for it");
        yield* says("a", "x1");
        yield* says("d", "x2");
        yield* says("d", "x3", "fail");
        yield* f.events(d[0], 2);
        yield* f.events(a[0], 1);
        // `a` said a word for the relay and for `c`. `c` hears it now, and the relay will when it is back.
        expect(yield* f.watched()).toBe("blocked");
        yield* f.until(
          "every word at c",
          Effect.sync(() => (got(f, c).length >= 3 ? true : undefined)),
        );
        expect(got(f, c).toSorted()).toEqual(["check x1", "note x3", "review x2"]);
        cases.hit("another connection of one source");
        cases.hit("a review beside it");
        // The relay may still have an earlier result for `b`, or it never said a word.
        if (told) {
          for (let i = 0; i < 200; i++) yield* Effect.yieldNow;
          expect(got(f, b)).toEqual([]);
          cases.hit("a review it may still inform");
        } else yield* hears(f, b, ["review x2"]);
        yield* f.step("box", "z");
        const y = [yield* f.step("box", "y"), "y"] as const;
        expect((yield* f.wire("ada", "@z: said -> @y.check")).result).toMatchObject({
          _tag: "connected",
        });
        yield* says("z", "x5");
        yield* f.until(
          "the word of a new line",
          Effect.gen(function* () {
            yield* f.look();
            return got(f, y).length ? true : undefined;
          }),
        );
        cases.hit("a new line");
        // A line that joins the relay's connections cannot be checked without it.
        expect(yield* f.type("ada", "@a: failed -> @c.check")).toMatchObject({
          _tag: "refused",
          fault: { code: "unread", explanation },
        });
        const { send } = yield* f.post({
          _tag: "edge",
          from: { actor: "a", id: a[0].id, event: "failed" },
          to: { _tag: "send", actor: "c", id: c[0].id, input: "check" },
        });
        expect((yield* f.answered(send)).result).toMatchObject({
          _tag: "refused",
          reason: "unread",
        });
        expect(yield* f.told("noor", send)).toBe(explanation);
        cases.hit("a line that joins it");
      }
      yield* f.without();
      f.enter(rooms[1]);
      expect(yield* prompt.line(text, key)).toEqual(line);
      expect((yield* f.answers).filter(({ since }) => since === cut.since)).toEqual([cut]);
      cases.hit("a line it had not answered yet");
      for (const { at, a, b, c, r, told } of both) {
        f.enter(at);
        yield* f.watched();
        // Each word it was owed arrives once, and what it says about that word goes on.
        yield* f.events(r[0], told ? 2 : 1);
        expect(yield* f.watched()).toBe("nothing");
        yield* hears(
          f,
          b,
          told ? ["note early", "review x2", "note x1"] : ["review x2", "note x1"],
        );
        expect(got(f, c)).toHaveLength(3);
        yield* says("a", "x6");
        yield* f.events(a[0], 2);
        yield* f.watched();
        yield* f.events(r[0], told ? 3 : 2);
        yield* f.watched();
        yield* f.until(
          "the next word through the relay",
          Effect.sync(() => got(f, b).at(-1) === "note x6" || undefined),
        );
        expect(got(f, c).at(-1)).toBe("check x6");
        cases.hit("back");
      }
      cases.all();
    }).pipe(Effect.scoped),
  // Two rooms and three hosts in each run.
  { ...depth, timeout: 240_000 },
);

for (const kind of ["send", "review"] as const)
  it.effect.prop(
    `L13 a ${kind} that waited is refused once when somebody behind it lost use since the event, also after a new grant`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const t = track(f);
        const cases = reach("sender", "contributor", "nobody lost it");
        const { a, b, d } = yield* steps(f, ["a", "b", "d"]);
        const regain = draw.word % 2 === 0;
        const refusals = Effect.map(f.sends, (rows) =>
          rows.flatMap(({ to, decision }) => (decision._tag === "accepted" ? [] : [to.id])),
        );
        const broken = Effect.andThen(f.lose, regain ? f.regain : Effect.void);
        const refused: string[] = [];
        const review = kind === "review";
        const input = review ? "review" : "check";
        const turns = draw.order ? (["ada", "noor"] as const) : (["noor", "ada"] as const);
        for (const who of turns) {
          // Ada caused the event, or she typed the line. The other one is Noor, who keeps use.
          const author = who === "ada" ? "noor" : "ada";
          const event = review ? "failed" : "said";
          const wired = yield* f.wire(author, `@a: ${event} -> @b.${input}`);
          expect(wired.result).toMatchObject({ _tag: "connected" });
          const safe = yield* f.wire("noor", `@d: ${event} -> @b.${input}`);
          const before = got(f, b).length;
          if (!review) yield* f.away(b[0]);
          const verb = review ? "fail" : "say";
          yield* t.say(who, a, verb);
          if (review) yield* f.look();
          else expect(yield* f.watched()).toBe("blocked");
          const sent = (yield* f.sends).length;
          yield* t.say("noor", d, verb);
          yield* broken;
          if (!review) yield* f.back(b[0]);
          if (draw.id % 2) yield* f.reopen;
          expect(yield* f.watched()).toBe("nothing");
          refused.push(b[0].id);
          expect(yield* refusals).toEqual(refused);
          expect(yield* f.sends).toHaveLength(sent + 2);
          yield* f.until(
            "the word nobody lost",
            Effect.sync(() => (got(f, b).length > before ? true : undefined)),
          );
          expect(got(f, b)).toHaveLength(before + 1);
          cases.hit("nobody lost it");
          cases.hit(who === "ada" ? "sender" : "contributor");
          if (!regain) yield* f.regain;
          // A grant changes nothing for what was refused. The refusal is saved once.
          yield* f.look();
          expect(yield* f.sends).toHaveLength(sent + 2);
          yield* f.remove(wired.number);
          yield* f.remove(safe.number);
        }
        expect(yield* refusals).toEqual(refused);
        cases.all();
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "L14 a source that cannot be read refuses the line within a bound, saves no connection, and the room goes on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      const { a, b, c } = yield* steps(f, ["a", "b", "c"]);
      const who = draw.order ? "ada" : "noor";
      const text = "@a: said -> @b.check";
      const told = "not connected · @a can't be read right now · type the line again";
      const end = draw.word % 2 === 0;
      const cases = reach(
        "prompt",
        "room",
        "same answer again",
        end ? "its last word" : "a new line",
      );
      // The word is saved, and the step that saved it stands still before the project can prove it.
      const journal = `journal/${a[0].name}#${a[0].id}`;
      let taken = 0;
      const held = yield* f.pause(
        (stream, type) => stream === journal && type === "applied" && ++taken === 2,
      );
      const line = end ? text.replace("said", "done") : text;
      yield* f.type("noor", `@a ${end ? "end" : "say"} --commit early`);
      yield* held.reached;
      yield* f.events(a[0], 1);
      const reply = yield* passing(f, f.type(who, line));
      expect(reply).toMatchObject({
        _tag: "refused",
        fault: { code: "unread", explanation: told },
      });
      expect(yield* f.answers).toEqual([]);
      cases.hit("prompt");
      // A host that skipped the prompt's check gets the same answer from the room, and so does the same message again.
      const { send } = yield* f.post({
        _tag: "edge",
        from: { actor: "a", id: a[0].id, event: end ? "done" : "said" },
        to: { _tag: "send", actor: "b", id: b[0].id, input: "check" },
      });
      const answer = yield* f.answered(send);
      expect(answer.result).toMatchObject({ _tag: "refused", reason: "unread" });
      expect(yield* f.told("noor", send)).toBe(told);
      expect(yield* f.type("ada", "@c: said -> @b.note { why: commit }")).toMatchObject({
        _tag: "accepted",
      });
      yield* f.until(
        "the answer to the next line",
        Effect.map(f.answers, (all) => (all.length === 2 ? true : undefined)),
      );
      cases.hit("room");
      yield* held.release;
      yield* f.until(
        "the source to be read again",
        Effect.map(passing(f, f.type(who, line)), (r) =>
          r._tag === "accepted" || (r._tag === "refused" && r.fault.code === "finished")
            ? true
            : undefined,
        ),
      );
      yield* f.until(
        "the answer to every line",
        Effect.map(f.answers, (all) => (all.length === (end ? 2 : 3) ? true : undefined)),
      );
      yield* f.reopen;
      yield* f.watched();
      const rows = yield* f.answers;
      expect(rows[0]).toEqual(answer);
      expect(yield* f.told("noor", send)).toBe(told);
      cases.hit("same answer again");
      if (end) {
        expect(yield* f.type(who, line)).toMatchObject({
          _tag: "refused",
          fault: { code: "finished" },
        });
        expect(got(f, b)).toEqual([]);
        cases.hit("its last word");
      } else {
        // Typed again it is one connection, from its own place on.
        const again = rows.slice(2);
        expect(again).toHaveLength(1);
        expect(again[0]!.result).toMatchObject({ _tag: "connected" });
        expect(again[0]!.since).toBeGreaterThan(answer.position);
        expect((yield* f.wire(who, line)).result).toEqual({
          _tag: "present",
          connection: again[0]!.number,
        });
        expect(got(f, b)).toEqual([]);
        for (const n of [1, 2]) {
          yield* f.type("noor", `@a say --commit next${n}`);
          yield* f.events(a[0], 1 + n);
          yield* f.watched();
        }
        yield* hears(f, b, ["check next1", "check next2"]);
        cases.hit("a new line");
      }
      yield* t.say("noor", c);
      yield* f.watched();
      yield* f.until(
        "the word of the other line",
        Effect.sync(() => got(f, b).at(-1) === "note c0" || undefined),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L17 the end of a source is sent on as the people behind the connection, and as nobody else",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { a, b, c } = yield* steps(f, ["a", "b", "c"]);
      const chains = ["ada", "noor", "byAda", "byNoor"] as const;
      const first = chains[draw.word % 4]!;
      const second = chains[(draw.word + 1 + (draw.id % 3)) % 4]!;
      yield* f.wire(first, "@a: ended -> @b.quit {}");
      yield* f.wire(second, "@a: ended -> @c.quit {}");
      // Whoever ends the source is not behind what the room sends.
      yield* f.away(a[0]);
      expect(yield* f.watched()).toBe("nothing");
      yield* f.over(a[0], draw.order ? "ada" : "noor");
      if (draw.id % 2) yield* f.reopen;
      expect(yield* f.watched()).toBe("nothing");
      const behind = (who: (typeof chains)[number]) =>
        f.people[who].map(({ actsFor }) => ({ _tag: "human", id: actsFor }));
      const edges = (yield* f.sends).filter(({ to }) =>
        [b[0].id, c[0].id].includes(to.id as never),
      );
      expect(edges).toHaveLength(2);
      for (const [to, who] of [
        [b, first],
        [c, second],
      ] as const)
        expect(edges.find((row) => row.to.id === to[0].id)).toMatchObject({
          decision: { _tag: "accepted" },
          senders: behind(who),
        });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L25 a word nobody can answer for is refused where the people of the line can read it, reaches no step, and the next word is carried",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { a, b, c } = yield* steps(f, ["a", "b", "c"]);
      const lines = ["@a: said -> @b.check", "@a: said -> @c.review"];
      const who = draw.word % 2 ? "ada" : "noor";
      for (const line of draw.order ? lines : lines.toReversed())
        expect((yield* f.wire(who, line)).result).toMatchObject({ _tag: "connected" });
      const early = draw.id % 2;
      if (early) {
        yield* f.type("noor", "@a say --commit early");
        yield* f.events(a[0], 1);
      }
      // What a step says on its own timer names no sender. https://github.com/kamp-us/tea-fabrika/issues/4470 will name one, and this law
      // then needs another such word.
      yield* f.type("noor", "@a later");
      expect((yield* f.events(a[0], 1 + early)).at(-1)!.data).toEqual({ commit: "timed" });
      expect(yield* f.watched()).toBe("nothing");
      const refused = Effect.map(f.seen(who), (all) =>
        all.flatMap(({ to, decision }) => (decision._tag === "refused" ? [to.id!] : [])).toSorted(),
      );
      const both = [b[0].id, c[0].id].toSorted();
      expect(yield* refused).toEqual(both);
      if (draw.order) yield* f.reopen;
      yield* f.type("noor", "@a say --commit next");
      yield* f.events(a[0], 2 + early);
      expect(yield* f.watched()).toBe("nothing");
      const words = [...(early ? ["early"] : []), "next"];
      for (const [to, input] of [
        [b, "check "],
        [c, "review "],
      ] as const) {
        const heard = words.map((word) => input + word);
        yield* hears(f, to, heard);
      }
      expect(yield* refused).toEqual(both);
    }).pipe(Effect.scoped),
  depth,
);
