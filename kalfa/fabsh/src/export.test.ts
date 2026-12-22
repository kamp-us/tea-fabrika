import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Fiber, Queue, Stream } from "effect";

import { from, identifier } from "./Line.test-support.ts";
import { back, enter, escape, key, large, open, strip, type } from "./terminal.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 16 }) } };

it.effect.prop(
  "E10 a narrow look-back keeps the whole way out on screen",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const joined of [false, true]) {
        const t = yield* open(
          undefined,
          { label: "room", destination: name, size: { columns: 36, rows: 6 } },
          {},
          undefined,
          {
            membership: { joined, revision: 0 },
            saveHistory: () => Effect.die("unexpected save"),
          },
        );
        yield* t.send(type("draft"), back);
        const lines = strip(yield* t.until(joined ? "Joined for updates" : "Join for updates"));
        expect(lines.split("\r\n").filter((line) => line.includes("Esc Return"))).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  depth,
);

const session = Effect.fnUntraced(function* (
  size: typeof large,
  questions?: import("./terminal.ts").Questions,
) {
  const saves: unknown[] = [];
  const calls: string[] = [];
  const t = yield* open(
    () => Effect.die("unexpected line"),
    { label: "room", destination: "pinned", size },
    {},
    questions,
    {
      saveHistory: (path, format, includeMine) =>
        Effect.sync(() => {
          saves.push([path, format, includeMine]);
          return "one";
        }),
      roomAction: (action) => Effect.sync(() => void calls.push(action)),
      inspect: (job = "") =>
        Effect.sync(() => {
          calls.push("inspect " + job);
          return [{ id: "mine", text: "my-request" }];
        }),
    },
  );
  // A key the screen wrongly swallows paints nothing, so read what settled.
  const press = Effect.fnUntraced(function* (...keys: Parameters<typeof t.send>) {
    yield* t.send(...keys);
    yield* Effect.repeat(Effect.yieldNow, { times: 200 });
    return strip(t.output.at(-1)!);
  });
  return { ...t, press, saves, calls };
});
const tab = key("tab");
const choice = { name: identifier, format: from("t", "j") };
const saved = (name: string, format: string, includeMine: boolean) => [
  [name, format === "t" ? "text" : "jsonl", includeMine],
];

it.effect.prop(
  "E11 the export keys stay ordinary keys while filtering and in the request view",
  choice,
  ({ name, format }) =>
    Effect.gen(function* () {
      const t = yield* session(large);
      const keys = [type("e"), tab, type(format), type(name), enter];
      expect(yield* t.press(back)).toContain("e Export history");
      const typed = "e" + format + name;
      expect(yield* t.press(type("/"), ...keys.slice(0, -1))).toContain("Filter job /" + typed);
      expect(yield* t.press(enter)).toContain("My requests " + typed);
      expect(t.saves).toEqual([]);
      expect(t.calls).toEqual(["inspect " + typed]);
      expect(yield* t.press(...keys)).toContain("my-request");
      expect(t.saves).toEqual([]);
      expect(t.calls).toHaveLength(1);
      // The same keys do export once the reader is back in the room's history.
      expect(yield* t.press(escape, back, ...keys)).toContain("Saved through one");
      expect(t.saves).toEqual(saved(name, format, true));
      expect(t.calls).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E12 the export dialog and an arriving private question take none of each other's keys",
  choice,
  ({ name, format }) =>
    Effect.gen(function* () {
      const change = yield* Queue.unbounded<void>();
      const asked = {
        offer: "offer-" + name,
        reference: "r",
        session: "s",
        requester: "me",
        agent: "scout",
        path: "~/bin/land.fab",
        revision: "v1",
        text: "private-words",
      };
      let items: (typeof asked)[] = [];
      const answers: string[] = [];
      const t = yield* session(
        { columns: 90, rows: 24 },
        {
          changes: Stream.fromQueue(change),
          read: Effect.sync(() => items),
          answer: (offer, action) =>
            Effect.sync(() => {
              answers.push(offer + " " + action);
              return "Closed" as const;
            }),
        },
      );
      expect(yield* t.press(back, type("e"))).toContain("JSON Lines");
      const arrived = t.output.length;
      items = [asked];
      yield* Queue.offer(change, undefined);
      expect(yield* t.press()).toContain("[ ] Include my private replies");
      expect(t.output.length).toBeGreaterThan(arrived);
      const keys = [type("e"), type(format), type(name), key("right"), enter];
      expect(yield* t.press(tab, ...keys.slice(1))).toContain("Saved through one");
      expect(t.saves).toEqual(saved(name, format, true));
      expect(t.output.join("")).not.toContain("private-words");
      expect(answers).toEqual([]);

      expect(yield* t.press(escape)).toContain("@scout");
      expect(yield* t.press(tab)).toContain("private-words");
      expect(yield* t.press(...keys.slice(0, -1))).toContain("Enter to Share once");
      expect(yield* t.press(enter)).toContain("Closed");
      expect(answers).toEqual([asked.offer + " share"]);
      expect(t.saves).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E14 a save that ends any way but success says so, unless its link was already published",
  choice,
  ({ name, format }) =>
    Effect.gen(function* () {
      for (const ending of ["closed", "failed", "broken", "escape"] as const)
        for (const linked of [false, true]) {
          const end = yield* Deferred.make<string, string>();
          const connection = yield* Effect.forkScoped(Deferred.await(end));
          const t = yield* open(undefined, { label: "room", size: large }, {}, undefined, {
            saveHistory: (_path, _format, _mine, published) =>
              Effect.suspend(() => {
                if (linked) published(name);
                return Fiber.join(connection);
              }),
          });
          const settle = Effect.repeat(Effect.yieldNow, { times: 200 });
          const last = () => strip(t.output.at(-1)!);
          yield* t.send(back, type("e"), type(format), type(name), enter);
          yield* settle;
          expect(last()).toContain("Saving history");
          if (ending === "closed") yield* Fiber.interrupt(connection);
          else if (ending === "failed") yield* Deferred.fail(end, "failed");
          else if (ending === "broken") yield* Deferred.die(end, "broken");
          else yield* t.send(escape);
          yield* settle;
          expect(last(), ending).not.toContain("Saving history");
          const notice = ending === "escape" ? "Canceled" : "Could not save history";
          expect(last(), ending).toContain(linked ? "Saved through " + name : notice);
          yield* Deferred.succeed(end, "late");
          yield* t.send(type("e"));
          yield* settle;
          expect(last()).toContain("[ ] Include my private replies");
        }
    }).pipe(Effect.scoped),
  depth,
);
