// The states of starts with no answer share the rows above the prompt with a waiting question.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Queue, Stream } from "effect";
import { CliOutput } from "effect/cli";
import { TestClock } from "effect/testing";

import { from, integer } from "./Line.test-support.ts";
import { enter, notice, open, strip, type } from "./terminal.test-support.ts";
import type { RoomFrame, Sent } from "./terminal.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 12, full: 60 }) } };
const width = CliOutput.displayWidth;
const word = "sent, waiting for an answer";
const settle = Effect.repeat(Effect.yieldNow, { times: 200 });
/** The rows above the prompt in one frame, with the prompt's own row last. */
const rowsOf = (frame: string) =>
  strip(frame)
    .split("\r\n")
    .map((line) => line.replaceAll("\r", ""));

// Plants: put the typed line before the words; give the states the question's rows; say a count that is off by one.
it.effect.prop(
  "U9 property: in any window the question keeps its row, each state is one row that loses only its end, and the rest are counted",
  {
    columns: integer(20, 80),
    rows: integer(1, 6),
    count: integer(1, 6),
    most: integer(1, 4),
    letters: Arbitrary.array(from("a", " ", "界", "👩‍💻", "é", "\u202e"), { maxLength: 60 }),
    asked: from("a question", "none"),
  },
  ({ columns, rows, count, most, letters, asked }) =>
    Effect.gen(function* () {
      const question = { id: "q", line: "stop @t7 --yes", details: ["Stops t7."] as const };
      const s = yield* open(
        undefined,
        { size: { columns, rows } },
        { guess: "off", place: "below", open: "tab", waiting: most, sentAfter: 700 },
        asked === "a question" ? Effect.succeed([question]) : undefined,
      );
      yield* settle;
      const source = "x " + letters.join("");
      const sent = Array.from({ length: count }, (_, i): Sent => ({
        id: "s" + i,
        source: i + source,
        since: i,
        text: word,
      }));
      const before = rowsOf(s.output.at(-1)!);
      yield* s.show({ sent });
      yield* settle;
      expect(s.output.at(-1)).not.toContain("sent,");
      yield* TestClock.adjust(1000);
      yield* s.show({ sent });
      yield* settle;
      const lines = rowsOf(s.output.at(-1)!);
      const kept = before.slice(0, -1).filter((line) => line.length);
      const asks = asked === "none" ? [] : kept;
      for (const line of asks) expect(lines).toContain(line);
      const states = lines.filter((line) => word.startsWith(line.slice(0, 5)) && line);
      const space = Math.max(0, rows - asks.length - 1);
      const shown = Math.min(count, most, space);
      expect(states).toHaveLength(shown);
      for (const [i, line] of states.entries()) {
        expect(width(line)).toBeLessThan(columns);
        const rest = i === shown - 1 && count > shown ? ` +${count - shown} more` : "";
        expect(line.endsWith(rest)).toBe(true);
        const text = line.slice(0, line.length - rest.length).replace(/…$/u, "");
        const whole = `${word} · ${i}${source.replaceAll("\u202e", "\\u202e")}`;
        expect(whole.startsWith(text)).toBe(true);
        expect(text.length).toBeGreaterThan(0);
      }
      expect(lines.length).toBeLessThanOrEqual(rows);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: let an older list bring a state back; print a row and drop its state in two paints.
it.effect.prop(
  "U13 property: a state that was answered never comes back from an older list, whichever of the reply, the list and the row comes first",
  {
    order: from(
      "reply list row",
      "reply row list",
      "list reply row",
      "list row reply",
      "row reply list",
      "row list reply",
    ),
  },
  ({ order }) =>
    Effect.gen(function* () {
      const replies = yield* Queue.unbounded<Sent>();
      const frames = yield* Queue.unbounded<RoomFrame<never, never>>();
      let typed = "";
      const s = yield* open(
        (_, id) => {
          typed = id;
          return Effect.map(Queue.take(replies), (sent) => ({ _tag: "pending", sent }) as const);
        },
        {},
        {},
        undefined,
        { followsStarts: true, frames: Stream.fromQueue(frames) },
      );
      const item = () =>
        ({ id: "s", entry: typed, source: "land", since: 0, text: word }) as unknown as Sent;
      yield* s.send(type("land"), enter);
      yield* settle;
      yield* TestClock.adjust(1000);
      yield* settle;
      expect(strip(s.output.at(-1)!)).toContain("sending · land");
      const from = s.output.length;
      let answered = false;
      for (const step of [...order.split(" "), "list"]) {
        if (step === "reply") yield* Queue.offer(replies, item());
        else if (step === "list") yield* s.show({ sent: [item()] });
        else {
          answered = true;
          yield* Queue.offer(frames, {
            membership: { joined: false, revision: 0 },
            rows: [notice("other"), notice("job", "running"), notice("last")],
            peers: new Set<string>(),
            answers: new Map([["job", "s"]]),
            current: Effect.succeed(true),
            applied: () => Effect.void,
          });
        }
        yield* settle;
        const states = strip(s.output.at(-1)!).match(/sending|sent,/gu) ?? [];
        if (!answered) expect(states).toHaveLength(1);
      }
      const last = strip(s.output.at(-1)!);
      expect(last).not.toMatch(/sending|sent,| pending/u);
      let heard = false;
      for (const frame of s.output.slice(from).map(strip)) {
        if (frame.includes("running")) heard = true;
        if (heard) expect(frame).not.toContain("sent,");
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: say how the start ended before the reply does.
it.effect.prop(
  "U22 property: an end that the list names before the reply waits for it, and a final reply says it alone",
  { reply: from("pending", "final"), lists: integer(1, 3) },
  ({ reply, lists }) =>
    Effect.gen(function* () {
      const go = yield* Queue.unbounded<void>();
      let typed = "";
      const item = () =>
        ({
          id: "s",
          entry: typed,
          source: "land",
          since: 0,
          text: word,
          end: { text: "land not started" },
        }) as unknown as Sent;
      const s = yield* open(
        (_, id) => {
          typed = id;
          return Effect.map(Queue.take(go), () =>
            reply === "pending"
              ? ({ _tag: "pending", sent: item() } as const)
              : ({ _tag: "canceled", id: "s", text: "refused", sent: item() } as const),
          );
        },
        {},
        {},
        undefined,
        { followsStarts: true },
      );
      yield* s.send(type("land"), enter);
      yield* settle;
      const told = () => s.output.map(strip).join("").split("land not started").length - 1;
      for (let i = 0; i < lists; i++) {
        yield* s.show({ sent: [item()] });
        yield* settle;
      }
      expect(told()).toBe(0);
      yield* Queue.offer(go, undefined);
      yield* settle;
      yield* s.show({ sent: [item()] });
      yield* settle;
      expect(told()).toBe(reply === "pending" ? 1 : 0);
      yield* TestClock.adjust(2000);
      yield* settle;
      expect(strip(s.output.at(-1)!)).not.toMatch(/sending|sent,/u);
    }).pipe(Effect.scoped),
  depth,
);
