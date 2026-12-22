// The approval service, driven as a page and a command drive it. Every law runs for two address values.
import { describe, expect, it } from "@effect/vitest";
import { Change, HumanId, type Presence, ProjectId } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import {
  challengeOf,
  draws,
  enter,
  grace,
  line,
  offer,
  passkey,
  policies,
  type Scene,
  scene,
  wait,
} from "./Approval.test-support.ts";
import type { Pages } from "./Approval.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 5, full: 25 }) } };
const many = { arbitrary: { runs: runsFor({ fast: 40, full: 150 }) } };
// An answer runs until it waits for something, so the law knows that the service has it.
const atOnce = { startImmediately: true } as const;
const request = "r1";
const asked = EntryId.make(request);
const Event = Schema.Literals(["claim", "yes", "finish", "no", "close", "reload", "late"]);
// Most orders open the link first, or few would reach the later moves.
const events = Arbitrary.all({
  early: Arbitrary.schema(Schema.Literals([true, true, false])),
  rest: Arbitrary.array(Arbitrary.schema(Event), { minLength: 1, maxLength: 7 }),
}).pipe(Arbitrary.map(({ early, rest }) => (early ? (["claim", ...rest] as const) : rest)));
/** Keeps a page open until the returned scope closes. */
const watch = Effect.fnUntraced(function* (pages: Pages, tab: string) {
  const scope = yield* Scope.make();
  yield* pages.stay(tab).pipe(Scope.provide(scope), Effect.ignore);
  return scope;
});
const unseen = ["\u001b", "\u202e", "\u2066", "\u200b", "\u2028", "\n", "\u0085"] as const;
const saves = (s: Scene, count: number) =>
  Effect.map(s.saved, (rows) => expect(rows).toHaveLength(count));

describe.each(policies)("P9 the address $origin", (policy) => {
  // Plants: let the timer end `checking`; run decide for every yes; end a closed page without the grace.
  it.effect.prop(
    "P1 any order of link, yes, no, close, reload and time out has one end, and decide runs once at most, only for a yes before the end",
    { draw: Arbitrary.all(draws), events },
    ({ draw, events }) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const person = s.people[0];
        const gate = yield* Deferred.make<void>();
        let runs = 0;
        const opened = yield* service.open(
          s.ask(person.human, request, {
            decide: (proof) => {
              runs++;
              return Deferred.await(gate).pipe(
                Effect.andThen(s.commit(person.human, request, proof)),
              );
            },
          }),
        );
        // What must be true, kept apart from the service.
        let expected = "waiting";
        let decides = 0;
        let page: Effect.Success<ReturnType<typeof enter>> | undefined;
        let open: Scope.Closeable | undefined;
        const answers: Fiber.Fiber<{ readonly _tag: string }>[] = [];
        for (const event of events) {
          // An end stays for as long again as the limit, then the service forgets it.
          if ((yield* service.look(person.human, asked))._tag === "gone") {
            expect(expected).not.toMatch(/waiting|open|checking/u);
            if (page) expect(yield* pages.view(page.tab)).toEqual({ _tag: "nothing" });
            break;
          }
          if (event === "claim" && !page && expected === "waiting") {
            page = yield* enter(pages, opened.link);
            open = yield* watch(pages, page.tab);
            expected = "open";
          } else if (event === "yes" && page) {
            answers.push(
              yield* Effect.forkScoped(
                pages.answer(page.tab, page.signed(person.passkey, policy)),
                atOnce,
              ),
            );
            if (expected === "open") {
              expected = "checking";
              decides = 1;
            }
          } else if (event === "finish" && expected === "checking") {
            yield* Deferred.succeed(gate, undefined);
            // Every answer, the first and the late ones, waits for the one end.
            yield* Fiber.joinAll(answers);
            expected = "done";
          } else if (event === "no" && page) {
            answers.push(yield* Effect.forkScoped(pages.decline(page.tab), atOnce));
            if (expected === "open") expected = "declined";
          } else if ((event === "close" || event === "reload") && page && open) {
            yield* Scope.close(open, Exit.void);
            const back = event === "reload";
            yield* TestClock.adjust(back ? "14 seconds" : grace);
            open = back ? yield* watch(pages, page.tab) : undefined;
            if (!back && expected === "open") expected = "closed";
          } else if (event === "late") {
            yield* TestClock.adjust(wait);
            if (expected === "waiting" || expected === "open") expected = "expired";
          }
          const now = (yield* service.look(person.human, asked))._tag;
          if (now !== "gone")
            expect(now).toBe(["open", "checking"].includes(expected) ? "waiting" : expected);
          expect(runs).toBe(decides);
        }
        yield* Deferred.succeed(gate, undefined);
        const last = expected === "checking" ? "done" : expected;
        for (const answer of answers) expect((yield* Fiber.join(answer))._tag).toBe(last);
        yield* saves(s, last === "done" ? 1 : 0);
      }).pipe(Effect.scoped),
    many,
  );

  // Plant: call decide before the request leaves `open`.
  it.effect.prop(
    "P2 a yes and the time out at the same tick: the first one wins, a late proof is out of time and writes nothing",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const person = s.people[0];
        const run = Effect.fnUntraced(function* (order: "yes" | "timeout" | "same-tick") {
          const id = "race-" + order;
          const gate = yield* Deferred.make<void>();
          const before = s.decided.length;
          const ask = s.ask(person.human, id);
          const opened = yield* service.open({
            ...ask,
            decide: (proof) => Deferred.await(gate).pipe(Effect.andThen(ask.decide(proof))),
          });
          const page = yield* enter(pages, opened.link);
          yield* watch(pages, page.tab);
          const yes = pages.answer(page.tab, page.signed(person.passkey, policy));
          const answer = yield* Effect.forkScoped(
            order === "yes" ? yes : Effect.delay(yes, order === "same-tick" ? wait : "6 minutes"),
            atOnce,
          );
          yield* TestClock.adjust(wait);
          yield* Deferred.succeed(gate, undefined);
          yield* TestClock.adjust("1 minute");
          const end = yield* Fiber.join(answer);
          expect((yield* service.look(person.human, EntryId.make(id)))._tag).toBe(end._tag);
          expect(s.decided.length - before).toBe(end._tag === "done" ? 1 : 0);
          return end._tag;
        });
        expect(yield* run("timeout")).toBe("expired");
        yield* saves(s, 0);
        expect(["done", "expired"]).toContain(yield* run("same-tick"));
        expect(yield* run("yes")).toBe("done");
        yield* saves(s, 1);
      }).pipe(Effect.scoped),
    depth,
  );

  // Plant: have the service check the proof against the value it was opened with.
  it.effect.prop(
    "P3 a value that changed while the page was open is refused in the transaction, and both sides show the caller's words",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const person = s.people[0];
        const opened = yield* service.open(s.ask(person.human, request));
        const page = yield* enter(pages, opened.link);
        s.world.value = (id) => offer({ ...draw, n: draw.n + 1 }, s.f.project, id);
        const end = yield* pages.answer(page.tab, page.signed(person.passkey, policy));
        expect(line(end)).toBe("too late");
        expect(yield* service.look(person.human, asked)).toEqual(end);
        yield* saves(s, 0);
      }).pipe(Effect.scoped),
    depth,
  );

  // Plants, one each: skip the check of the body, the id, the stream, the project, the address, the person, the key's state.
  it.effect.prop(
    "P4 a proof that passes stops passing when any one thing changes",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const [person, other] = s.people;
        let serial = 0;
        const attempt = Effect.fnUntraced(function* (
          how: {
            readonly sign?: (view: { stream: string; id: string; body: string }) => string;
            readonly at?: Presence.Policy;
            readonly by?: ReturnType<typeof passkey>;
            readonly flags?: number;
          } = {},
          value?: (request: string) => ReturnType<typeof offer>,
        ) {
          const id = "try" + serial++;
          const opened = yield* service.open(s.ask(person.human, id));
          const page = yield* enter(pages, opened.link);
          const original = s.world.value;
          if (value) s.world.value = value;
          const at = how.at ?? policy;
          const signed = (how.by ?? person.passkey).approve(
            (how.sign ?? (({ stream, id, body }) => challengeOf(stream, id, body)))(page.view),
            { ...at, ...(how.flags === undefined ? {} : { flags: how.flags }) },
          );
          const end = yield* pages.answer(page.tab, signed);
          s.world.value = original;
          return line(end);
        });
        for (const bad of [
          { sign: ({ stream, id, body }) => challengeOf(stream, id, body.replace("}", " }")) },
          { sign: ({ stream, id, body }) => challengeOf(stream, id + "x", body) },
          { sign: ({ stream, id, body }) => challengeOf(stream + "x", id, body) },
          { at: { ...policy, origin: policy.origin + "1" } },
          { at: { ...policy, origin: "https://x." + new URL(policy.origin).host } },
          { at: { ...policy, rpId: "other.example" } },
          { by: other.passkey },
          { by: passkey() },
          { flags: 25 },
          { flags: 28 },
        ] satisfies Parameters<typeof attempt>[0][])
          expect(yield* attempt(bad)).toBe("too late");
        const elsewhere = ProjectId.make("other");
        expect(yield* attempt({}, (id) => offer(draw, elsewhere, id))).toBe("too late");
        yield* saves(s, 0);
        for (const [patch, reason] of [
          [{ value: offer(draw, elsewhere, "p") }, "project"],
          [{ human: HumanId.make("nobody") }, "noPasskey"],
        ] as const)
          expect((yield* Effect.flip(service.open(s.ask(person.human, "p", patch)))).reason).toBe(
            reason,
          );
        const revoke = Change.Revoked.make({ project: s.f.project, key: person.passkey.key });
        const opened = yield* service.open(s.ask(person.human, "revoked"));
        const page = yield* enter(pages, opened.link);
        yield* s.f.submit(revoke, person.signer);
        expect(line(yield* pages.answer(page.tab, page.signed(person.passkey, policy)))).toBe(
          "too late",
        );
        yield* saves(s, 0);
        // The same person's exact proof, from the same start, is the one that passes.
        const mine = yield* service.open(s.ask(other.human, "good"));
        const good = yield* enter(pages, mine.link);
        expect(line(yield* pages.answer(good.tab, good.signed(other.passkey, policy)))).toBe(
          "pid 8",
        );
        yield* saves(s, 1);
      }).pipe(Effect.scoped),
    depth,
  );

  // Plant: key the caller's row by the proof.
  it.effect.prop(
    "P5 the same proof a second time, and after the project restarts, gives the same answer and one row",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const person = s.people[0];
        const life = yield* Scope.make();
        const { service, pages } = yield* s.start().pipe(Scope.provide(life));
        const opened = yield* service.open(s.ask(person.human, request));
        const page = yield* enter(pages, opened.link);
        const signed = page.signed(person.passkey, policy);
        const first = yield* pages.answer(page.tab, signed);
        expect(line(first)).toBe("pid 8");
        expect(yield* pages.answer(page.tab, signed)).toEqual(first);
        expect(s.decided).toHaveLength(1);
        const answer = yield* s.commit(person.human, request, s.decided[0]!);
        yield* Scope.close(life, Exit.void);
        const again = yield* s.start();
        expect(yield* again.service.look(person.human, asked)).toEqual({ _tag: "gone" });
        const next = yield* again.service.open(s.ask(person.human, request));
        const back = yield* enter(again.pages, next.link);
        expect(yield* again.pages.answer(page.tab, signed)).toEqual({ _tag: "nothing" });
        expect(line(yield* again.pages.answer(back.tab, signed))).toBe("pid 8");
        expect(yield* s.commit(person.human, request, s.decided[1]!)).toEqual(answer);
        yield* saves(s, 1);
      }).pipe(Effect.scoped),
    depth,
  );

  // Plants: make the row's id from the request: two rows; end every page of the row; skip the signer's own check.
  it.effect.prop(
    "P11 two people with their own links to one failure get one row and one answer, and neither ends the other's page",
    {
      draw: Arbitrary.all(draws),
      ends: Arbitrary.array(
        Arbitrary.schema(Schema.Literals(["yes", "yes", "yes", "no", "close", "late"])),
        {
          minLength: 2,
          maxLength: 2,
        },
      ),
    },
    ({ draw, ends }) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const [first, second] = draw.order ? s.people : s.people.toReversed();
        if (!first || !second) return expect.fail("two people");
        const open = Effect.fnUntraced(function* (who: typeof first) {
          const opened = yield* service.open(s.ask(who.human, request));
          const page = yield* enter(pages, opened.link);
          return { who, opened, page, scope: yield* watch(pages, page.tab) };
        });
        const one = yield* open(first);
        const two = yield* open(second);
        expect(one.opened.link).not.toBe(two.opened.link);
        const end = Effect.fnUntraced(function* (which: typeof one, how: string) {
          const { page, who } = which;
          if (how === "yes") yield* pages.answer(page.tab, page.signed(who.passkey, policy));
          if (how === "no") yield* pages.decline(page.tab);
          if (how === "close") yield* Scope.close(which.scope, Exit.void);
          if (how === "close") yield* TestClock.adjust(grace);
          return yield* service.look(who.human, asked);
        });
        const names = { yes: "done", no: "declined", close: "closed", late: "waiting" } as const;
        const a = yield* end(one, ends[0]!);
        expect(a._tag).toBe(names[ends[0]!]);
        expect((yield* service.look(second.human, asked))._tag).toBe("waiting");
        const b = yield* end(two, ends[1]!);
        expect(b._tag).toBe(names[ends[1]!]);
        const yes = ends.filter((how) => how === "yes").length;
        yield* saves(s, yes ? 1 : 0);
        for (const state of [a, b]) if (state._tag === "done") expect(line(state)).toBe("pid 8");
        yield* TestClock.adjust(wait);
        for (const [who, how] of [
          [first, ends[0]],
          [second, ends[1]],
        ] as const)
          if (how === "late") expect((yield* service.look(who.human, asked))._tag).toBe("expired");
        yield* saves(s, yes ? 1 : 0);
      }).pipe(Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 12, full: 40 }) } },
  );

  // Plants: make a new link on every open; keep the older page of the same row.
  it.effect.prop(
    "P6 a lost reply costs nothing: the same request gets the same link, another body is refused, and a new request ends the older page",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const person = s.people[0];
        const opened = yield* service.open(s.ask(person.human, request));
        expect(yield* service.open(s.ask(person.human, request))).toEqual(opened);
        const page = yield* enter(pages, opened.link);
        expect(yield* service.open(s.ask(person.human, request))).toEqual(opened);
        const other = { value: offer({ ...draw, n: draw.n + 1 }, s.f.project, request) };
        expect((yield* Effect.flip(service.open(s.ask(person.human, request, other)))).reason).toBe(
          "conflict",
        );
        expect(yield* pages.claim(opened.link.split("#")[1]!)).toEqual({ _tag: "used" });
        const next = yield* service.open(s.ask(person.human, "r2"));
        expect(next.link).not.toBe(opened.link);
        expect((yield* service.look(person.human, asked))._tag).toBe("closed");
        const late = yield* pages.answer(page.tab, page.signed(person.passkey, policy));
        expect(late._tag).toBe("closed");
        yield* saves(s, 0);
        const good = yield* enter(pages, next.link);
        const end = yield* pages.answer(good.tab, good.signed(person.passkey, policy));
        for (const again of [
          yield* pages.answer(good.tab, good.signed(person.passkey, policy)),
          yield* pages.view(good.tab),
          yield* service.look(person.human, EntryId.make("r2")),
          yield* service.look(person.human, EntryId.make("r2")),
        ])
          expect(again).toEqual(end);
        yield* saves(s, 1);
      }).pipe(Effect.scoped),
    depth,
  );

  // Plants, one each: send the title, a line, the project's name or the caller's result unmarked.
  it.effect.prop(
    "P1 the page and the terminal get each text with a mark for an unseen character, and the body as it is signed",
    { draw: Arbitrary.all(draws), char: Arbitrary.schema(Schema.Literals(unseen)) },
    ({ draw, char }) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const text = (name: string) => `${name}${char}!`;
        const mark = (name: string) =>
          `${name}⟨U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩!`;
        const { service, pages } = yield* s.start(policy, text("name"));
        const person = s.people[0];
        const opened = yield* service.open(
          s.ask(person.human, request, {
            words: () => ({ title: text("title"), lines: [text("one"), text("two")] }),
            result: () => ({
              page: { title: text("done"), lines: [text("how")] },
              line: text("line"),
            }),
          }),
        );
        const page = yield* enter(pages, opened.link);
        expect(page.view).toMatchObject({
          name: mark("name"),
          title: mark("title"),
          lines: [mark("one"), mark("two")],
        });
        expect(JSON.parse(page.view.body)).toEqual(offer(draw, s.f.project, request));
        const end = yield* pages.answer(page.tab, page.signed(person.passkey, policy));
        expect(end).toEqual({
          _tag: "done",
          told: { page: { title: mark("done"), lines: [mark("how")] }, line: mark("line") },
        });
      }).pipe(Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 12, full: 40 }) } },
  );

  // Plant: let the page go on after decide failed, or show a yes.
  it.effect.prop(
    "P6 scenario: a caller that can't tell what was saved leaves the request unknown, and asking again opens a new page",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const s = yield* scene(draw, policy);
        const { service, pages } = yield* s.start();
        const person = s.people[0];
        const lost = s.ask(person.human, request);
        const opened = yield* service.open({
          ...lost,
          decide: draw.order
            ? () => Effect.die(new Error("storage"))
            : (proof) =>
                lost.decide(proof).pipe(Effect.andThen(Effect.die(new Error("reply lost")))),
        });
        const page = yield* enter(pages, opened.link);
        const end = yield* pages.answer(page.tab, page.signed(person.passkey, policy));
        expect(end).toMatchObject({
          _tag: "unknown",
          told: {
            page: {
              title: "Can't tell yet",
              lines: ["Run the same line again in your terminal to see."],
            },
          },
        });
        const next = yield* service.open(lost);
        expect(next.link).not.toBe(opened.link);
        const back = yield* enter(pages, next.link);
        expect(line(yield* pages.answer(back.tab, back.signed(person.passkey, policy)))).toBe(
          "pid 8",
        );
        yield* saves(s, 1);
      }).pipe(Effect.scoped),
    depth,
  );
});
