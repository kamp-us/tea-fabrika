import { stripVTControlCharacters } from "node:util";

import { expect, it } from "@effect/vitest";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";
import { TestClock } from "effect/testing";

import { depth, fields, service, world, type World } from "./RestartOffer.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const show = Effect.fnUntraced(function* (f: World, who = f.people.member) {
  let wake = Effect.void as Effect.Effect<unknown>;
  const p = yield* f.prompt(who, () => Effect.runFork(wake));
  const s = yield* screen(p, p.shell);
  wake = s.wake();
  const text = () => stripVTControlCharacters(s.output.join("\n"));
  /** Moves the clock a second at a time until the screen says it. */
  const see = (part: string) =>
    Effect.gen(function* () {
      for (let i = 0; i < 40 && !text().includes(part); i++) {
        yield* quiet;
        yield* TestClock.adjust("1 second");
      }
      expect(text()).toContain(part);
    });
  return { ...p, ...s, text, see };
});

// Plants: send the line to the service; draw the rows from the offer of another person's page.
it.effect.prop(
  "M12 a member's prompt asks the question in its log and holds its answer above the line, and that answer opens the page",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const failed = yield* f.exhaust;
      yield* TestClock.adjust("12 minutes");
      const s = yield* show(f);
      const mail = f.stream(InboxLedger.streamOf(service));
      const before = yield* mail;
      yield* s.see("? <tab> @tracker restart   any member may   waiting 12m");
      yield* s.see("restart tracker once?");
      expect(s.text()).toMatch(/\d\d:\d\d {2}tracker {2}\? {2}any member: restart tracker once\?/u);
      expect(s.text().replaceAll(/\s+/gu, " ")).toContain(
        `any member: restart tracker once? tea-fabrika · id ${f.actual.id} · failed pid ${failed}`,
      );
      f.state.broken = false;
      yield* quiet;
      yield* s.send(key("tab"));
      yield* s.see("public> @tracker restart");
      yield* quiet;
      // Enter answers only a question that is on the screen now.
      yield* s.send(enter);
      // The prompt asks the project over its connection first, and a busy machine takes its time.
      for (let i = 0; i < 40 && s.opened.length === 0; i++) {
        yield* quiet;
        yield* TestClock.adjust("1 second");
      }
      expect(s.opened).toHaveLength(1);
      expect(yield* f.rows).toEqual([]);
      yield* Effect.flatMap(f.press(s.opened[0]!, f.people.member.key), ({ answer }) => answer);
      yield* s.see("approved · tracker runs again as pid");
      expect(yield* f.rows).toHaveLength(1);
      expect((yield* f.rows).map(fields)).toMatchObject([{ failed }]);
      expect(yield* mail).toEqual(before);
      // With no question the same words are a message to the service, as they always were.
      yield* until(Effect.sync(() => f.ran.length === 4));
      yield* TestClock.adjust("10 seconds");
      yield* quiet;
      const asked = s.opened.length;
      yield* s.send(type("@tracker restart"), enter);
      yield* quiet;
      yield* TestClock.adjust("2 seconds");
      yield* quiet;
      expect(s.opened).toHaveLength(asked);
      expect(yield* f.rows).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: draw the rows from the held facts and not from what the host can approve.
it.effect.prop(
  "M17 with no approval page, or with a project too old to know the question, a prompt shows no row and its connection stays open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { page: false });
      yield* f.exhaust;
      const s = yield* show(f);
      for (let i = 0; i < 3; i++) {
        yield* TestClock.adjust("10 seconds");
        yield* quiet;
      }
      expect(s.text()).not.toContain("restart");
      expect(s.shared).not.toContain("restarts");
      expect(s.shared.length).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  depth,
);
