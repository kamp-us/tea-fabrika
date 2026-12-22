import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { type Cause, Effect, Fiber, FileSystem, Option, Queue, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { network } from "./Routing.test-support.ts";
import { inTerminal } from "./Terminal.ts";
import { depth } from "./Tree.test-support.ts";

const key = (name: string, input?: string): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl: false, meta: false, shift: false },
});
const type = (text: string) => key("", text);
const enter = key("return");
const escape = key("escape");
const toggle = key("tab");

it.effect.prop(
  "E9 look-back saves the verified room once without submitting the draft or retaining consent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
      const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
      const frames = yield* Queue.unbounded<string>();
      const send = (...inputs: Terminal.UserInput[]) => Queue.offerAll(keys, inputs);
      yield* Queue.offer(sizes, { columns: 240, rows: 8 });
      const service = Terminal.make({
        rows: Effect.succeed(8),
        columns: Effect.succeed(240),
        size: Effect.succeed(sizes),
        readInput: Effect.succeed(keys),
        readLine: Effect.die("unexpected second reader"),
        display: (bytes) => Queue.offer(frames, bytes).pipe(Effect.asVoid),
      });
      const entered = yield* Queue.unbounded<void>();
      let hold = false;
      let offline = false;
      const lost = interrupt(link, "exportRoom", false);
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          (offline ? lost.link : link)
            .exchange(op)
            .pipe(
              Effect.tap(() =>
                op._tag === "exportRoom" && hold
                  ? Queue.offer(entered, undefined).pipe(Effect.andThen(Effect.never))
                  : Effect.void,
              ),
            ),
      });
      const pin = yield* remote.posts.open("/public");
      const fiber = yield* f.run(inTerminal(f.p.fabsh({ remote }), "/public", Stream.empty)).pipe(
        Effect.provideService(Terminal.Terminal, service),
        Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
          canPrompt: true,
          canColor: false,
          canAnimate: true,
        }),
        Effect.forkScoped,
      );
      const see = (part: string) =>
        Effect.raceFirst(
          Effect.gen(function* () {
            for (;;) {
              const frame = yield* Queue.take(frames);
              if (frame.includes(part)) return frame;
            }
          }),
          Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal ended early"))),
        );
      yield* see("> ");
      const draft = "draft-" + draw.word;
      yield* send(type(draft), key("left"), key("pageup"));
      expect(yield* see("Join for updates")).toContain("e Export history");
      const choose = Effect.fnUntraced(function* (format: "text" | "jsonl") {
        yield* send(type("e"));
        const offered = yield* see("JSON Lines");
        expect(offered).toContain("Text");
        expect(offered).toContain("[ ] Include my private replies");
        yield* send(type(format === "text" ? "t" : "j"));
        yield* see("Save as");
      });
      for (const format of ["text", "jsonl"] as const) {
        yield* choose(format);
        const empty = join(dir, "empty." + format);
        yield* send(type(empty), enter);
        yield* see("Saved through empty history");
        expect(readFileSync(empty, "utf8")).toBe(
          format === "text" ? "public · through empty history\n" : "",
        );
      }
      yield* send(type("j"));
      yield* see("Joined for updates");
      const words = "visible-" + draw.id + draw.text + "\n試";
      yield* remote.posts.submit(pin, delivery("live"), words);
      yield* send(type("h"));
      yield* see("visible-" + draw.id);
      yield* Queue.offer(sizes, { columns: 100, rows: 4 });
      yield* see("> " + draft);
      yield* send(key("pageup"));
      expect(yield* see("e Export history")).toContain("visible-" + draw.id);
      yield* Queue.offer(sizes, { columns: 240, rows: 8 });
      yield* send(key(draw.order ? "up" : "pageup"));
      const pending = A.remote(interrupt(link, "post", false).link).posts;
      yield* pending.submit(pin, delivery("missing"), "private draft");
      yield* A.sync(link);
      const before = yield* history(f.ledger);
      for (const format of ["text", "jsonl"] as const) {
        yield* choose(format);
        yield* send(toggle, escape);
        yield* see("Canceled");
        yield* choose(format);
        const path = join(dir, "saved." + format);
        const expected = yield* remote.posts.exportRoom(pin, { format, includeMine: true });
        expect(expected.body).toContain("Message not posted.");
        expect(expected.body).toContain(JSON.stringify(words).slice(1, -1));
        yield* send(toggle, type(path), enter);
        yield* see("Saved through " + expected.through);
        expect(readFileSync(path, "utf8")).toBe(expected.body);
        yield* choose(format);
        yield* send(type(path), enter);
        yield* see("Could not save");
        expect(readFileSync(path, "utf8")).toBe(expected.body);
        const out = join(dir, "canceled");
        offline = true;
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* see("Could not save");
        offline = false;
        hold = true;
        yield* choose(format);
        yield* send(toggle, type(out), enter);
        yield* Queue.take(entered);
        yield* send(escape);
        yield* see("Canceled");
        expect(existsSync(out)).toBe(false);
        hold = false;
      }
      expect(yield* history(f.ledger)).toEqual(before);
      yield* send(escape, type("X"));
      yield* see(draft.slice(0, -1) + "X" + draft.slice(-1));
      yield* send(key("pageup"));
      yield* see("Joined for updates");
      hold = true;
      yield* choose("jsonl");
      yield* send(toggle, type(join(dir, "closed")), enter);
      yield* Queue.take(entered);
      yield* Queue.end(keys);
      yield* Fiber.join(fiber);
      expect(readdirSync(dir).sort()).toEqual([
        "empty.jsonl",
        "empty.text",
        "saved.jsonl",
        "saved.text",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
