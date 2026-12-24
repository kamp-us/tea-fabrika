import { it } from "@effect/vitest";
import { Effect } from "effect";
import { expect } from "vitest";
import { Brief } from "../programs/brief.ts";
import { Notes } from "../programs/notes.ts";
import { Watch } from "../programs/watch.ts";
import { peek } from "./app.ts";
import { host, pack } from "./pack.ts";
import { tmpFile } from "./util.ts";

const reset = () => {
  host.changes = [];
  host.asked = [];
  host.slow = Effect.void;
};
const wait = (ms: number) => Effect.sleep(`${ms} millis`);

it.live("Watch, Brief and the connections: found and changed reach Brief, Brief says matched, unmatched, repeated", () =>
  Effect.gen(function* () {
    reset();
    const notes = (yield* Notes.client)("mine");
    const watch = (yield* Watch.client)("repo");
    yield* notes.save({ key: "1", text: "fix a.md headings" });
    yield* notes.find({ key: "2", text: "" }); // says found: the full list goes to Brief
    host.changes = [{ path: "a.md", change: "modified" }, { path: "b.md", change: "added" }];
    expect((yield* watch.scan({ key: "3" })).changes.length).toBe(2); // scan says `scanned`, nothing is connected to it
    yield* watch.start({ key: "4", everyMillis: 150 });
    yield* wait(700);
    expect(yield* peek("Log/log/lines")).toEqual(["matched a.md modified [1]", "unmatched b.md added"]); // once each
    // the same change is told again by hand: Brief says `repeated`
    const brief = (yield* Brief.client)("brief");
    expect(yield* brief.changed({ key: "by-hand", path: "a.md", change: "modified" })).toBe("repeated");
    // a new change is told once
    host.changes = [...host.changes, { path: "c.md", change: "deleted" }];
    yield* wait(500);
    expect(yield* peek("Log/log/lines")).toEqual([
      "matched a.md modified [1]",
      "unmatched b.md added",
      "repeated a.md modified",
      "unmatched c.md deleted",
    ]);
    expect(host.asked.length).toBeGreaterThan(5); // it kept scanning by itself
  }).pipe(Effect.provide(pack(tmpFile()))));

it.live("Connections: the receiver's program is not on this runner at all", () => {
  reset();
  const file = tmpFile();
  let outcome = "";
  const first = Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    yield* notes.save({ key: "1", text: "about a.md" });
    const started = Date.now();
    const find = yield* notes.find({ key: "2", text: "" }).pipe(Effect.timeoutOption("2 seconds"));
    const other = yield* notes.save({ key: "3", text: "later" }).pipe(Effect.timeoutOption("1 seconds"));
    outcome = `find ${find._tag} after ${Date.now() - started} ms, a later save ${other._tag}`;
  }).pipe(Effect.provide(pack(file, { withoutBrief: true })), Effect.timeoutOption("12 seconds"));
  const second = Effect.gen(function* () {
    const notes = (yield* Notes.client)("mine");
    host.changes = [{ path: "a.md", change: "modified" }];
    yield* (yield* Watch.client)("repo").start({ key: "4", everyMillis: 100_000 });
    yield* wait(900);
    const found = yield* notes.find({ key: "2", text: "" }).pipe(Effect.timeoutOption("2 seconds"));
    yield* wait(300);
    console.log(`Receiver absent: ${outcome}. With Brief back: find ${found._tag}, log ${JSON.stringify(yield* peek("Log/log/lines"))}`);
  }).pipe(Effect.provide(pack(file)));
  return Effect.andThen(first, second);
}, 60_000);

it.live("T12: time across a restart. The overdue tick fires once, missed periods are not made up", () => {
  reset();
  const file = tmpFile();
  host.changes = [{ path: "a.md", change: "modified" }];
  const first = Effect.gen(function* () {
    yield* (yield* Watch.client)("repo").start({ key: "1", everyMillis: 300 });
    yield* wait(750); // ticks at about 0, 300, 600
  }).pipe(Effect.provide(pack(file)));
  let before = 0;
  let down = 0;
  const second = Effect.gen(function* () {
    yield* wait(450);
    const during = host.asked.filter((t) => t > down).length;
    console.log(`T12: ${before} scans before the stop, ${during} in the first 450 ms after 1 s down`);
    expect(before).toBe(3);
    expect(during).toBeGreaterThanOrEqual(1);
    expect(during).toBeLessThanOrEqual(2); // the overdue one, then at most one regular one. Not the 3 or 4 missed.
    expect(yield* peek("Log/log/lines")).toEqual(["unmatched a.md modified"]); // told once, not again after the restart
  }).pipe(Effect.provide(pack(file)));
  return Effect.gen(function* () {
    yield* first;
    before = host.asked.length;
    yield* wait(1000);
    down = Date.now();
    yield* second;
  });
});

it.live("T5: the runner stops while the host scans. The host is asked again and the change is told once", () => {
  reset();
  const file = tmpFile();
  host.changes = [{ path: "a.md", change: "modified" }];
  host.slow = Effect.never; // the host never answers in the first life
  const first = Effect.gen(function* () {
    yield* (yield* Watch.client)("repo").start({ key: "1", everyMillis: 100_000 });
    yield* wait(400);
    expect(host.asked.length).toBe(1);
  }).pipe(Effect.provide(pack(file)), Effect.timeoutOption("15 seconds"));
  const second = Effect.gen(function* () {
    yield* wait(600);
    expect(host.asked.length).toBe(2); // asked again: the first answer never came and nothing of that step was kept
    expect(yield* peek("Watch/repo/told")).toEqual(host.changes);
    expect(yield* peek("Log/log/lines")).toEqual(["unmatched a.md modified"]);
  }).pipe(Effect.provide(pack(file)));
  return Effect.gen(function* () {
    const started = Date.now();
    yield* first;
    console.log(`T5: closing the runner with a step stuck at the host took ${Date.now() - started - 400} ms`);
    host.slow = Effect.void;
    yield* second;
  });
}, 40_000);
