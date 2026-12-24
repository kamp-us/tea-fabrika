import { stripVTControlCharacters } from "node:util";

import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { Offer, type Reply } from "./ApprovalWire.ts";
import { failed } from "./ProjectFile.ts";
import { depth, fields, service, world, type World } from "./RestartOffer.test-support.ts";
import { unknown } from "./RestartPrompt.ts";
import { roomRestarts } from "./RoomRestarts.ts";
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
      // The row goes on under its bar when it is wider than the window.
      expect(s.text().replaceAll(/\s+(?:│\s+)?/gu, " ")).toContain(
        `any member: restart tracker once? tea-fabrika · id ${f.actual.id} · failed pid ${failed}`,
      );
      f.state.broken = false;
      yield* quiet;
      yield* s.send(key("tab"));
      yield* s.see("public> @tracker restart");
      yield* quiet;
      // Enter answers only a question that is on the screen now.
      // One that comes before the prompt has checked it opens nothing, so a person presses it again.
      for (let i = 0; i < 40 && s.opened.length === 0; i++) {
        yield* s.send(enter);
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

const offer = Offer.make({
  project: ProjectId.make("p"),
  computer: Process.Place.make("c"),
  name: service,
  id: Process.Id.make("00000000-0000-4000-8000-000000000000"),
  failed: Process.Pid.make("f"),
  since: 0,
});

// Plant: keep a busy answer as "this project knows no such question".
it.effect("M12 one busy answer hides the question for that look alone", () =>
  Effect.gen(function* () {
    const good: Reply = { _tag: "restarts", name: "p", offers: [offer] };
    let asked = 0;
    const make = roomRestarts(
      () => Effect.sync((): Reply => (asked++ === 0 ? { _tag: "busy" } : good)),
      () => Effect.void,
      yield* Effect.scope,
    );
    const link = { exchange: () => Effect.succeed(good) } as unknown as Parameters<typeof make>[1];
    const remote = {} as unknown as Parameters<typeof make>[2];
    const { restarts } = make({}, link, remote, () => {});
    const seen: number[] = [];
    for (let look = 0; look < 4; look++) seen.push((yield* restarts!.waiting).length);
    expect(seen).toEqual([0, 1, 1, 1]);
  }).pipe(Effect.scoped),
);

// Plant: drop a fault of the connection.
it.effect("M12 a restart that a fault of the connection ends says so in the prompt", () =>
  Effect.gen(function* () {
    const good: Reply = { _tag: "restarts", name: "p", offers: [offer] };
    const make = roomRestarts(
      () => Effect.succeed(good),
      () => Effect.fail(failed("unknown")()),
      yield* Effect.scope,
    );
    const link = {
      binding: { sender: { actsFor: "ada" } },
      exchange: () => Effect.succeed(good),
    } as unknown as Parameters<typeof make>[1];
    const remote = {} as unknown as Parameters<typeof make>[2];
    let told = 0;
    const { restarts, notices } = make({}, link, remote, () => void told++);
    const [row] = yield* restarts!.waiting;
    const answer = yield* Effect.forkChild(restarts!.answer(row!.id));
    yield* quiet;
    expect(told).toBe(1);
    expect(yield* notices!(undefined as never)).toMatchObject([{ text: unknown }]);
    yield* TestClock.adjust("5 seconds");
    expect(yield* Fiber.join(answer)).toEqual({ _tag: "local" });
  }).pipe(Effect.scoped),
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
