import { expect, it } from "@effect/vitest";
import { type Cause, Deferred, Effect, Fiber, Option, Queue, Stream, Terminal } from "effect";
import { TerminalCapabilities } from "effect/cli";

import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { missingReply } from "./Requests.test-support.ts";
import { network } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { inTerminal, type Update } from "./Terminal.ts";
import { depth } from "./Tree.test-support.ts";

const key = (name: string, input?: string, ctrl = false): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl, meta: false, shift: false },
});
const enter = key("return");
const type = (text: string) => key("", text);
const screen = Effect.fnUntraced(function* (
  f: Pick<Effect.Success<ReturnType<typeof network>>["f"], "run">,
  shell: Parameters<typeof inTerminal>[0],
  path = "/public",
  interactive = true,
) {
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const updates = yield* Queue.unbounded<Update>();
  const frames = yield* Queue.unbounded<string>();
  const log: string[] = [];
  const output: string[] = [];
  yield* Queue.offer(sizes, { columns: 100, rows: 6 });
  const terminal = Terminal.make({
    rows: Effect.succeed(6),
    columns: Effect.succeed(100),
    size: Effect.succeed(sizes),
    readInput: Effect.succeed(keys),
    readLine: Effect.die("line"),
    display: (frame) =>
      Effect.gen(function* () {
        output.push(frame);
        log.push(...frame.split(/\r?\n/u).slice(0, -1));
        yield* Queue.offer(frames, frame);
      }),
  });
  const fiber = yield* f.run(inTerminal(shell, path, Stream.fromQueue(updates))).pipe(
    Effect.provideService(Terminal.Terminal, terminal),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
      canPrompt: interactive,
      canColor: false,
      canAnimate: interactive,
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
  if (interactive) yield* see("> ");
  return {
    log,
    output,
    resize: (columns: number, rows: number) => Queue.offer(sizes, { columns, rows }),
    end: Queue.end(keys),
    see,
    fiber,
    wake: (update?: Update) => Queue.offer(updates, update),
    send: (...keysIn: Terminal.UserInput[]) => Queue.offerAll(keys, keysIn),
  };
});

it.effect.prop(
  "T8 two posters, offline retry, both lost replies and a live job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, left, third } = yield* network(draw);
      const link = yield* open(a);
      const other = B.remote(yield* open(b)).posts;
      const room = yield* other.open("/public");
      const words = " post" + draw.id;
      const line = "#" + words;
      const recorded = interrupt(link, "receive", false);
      const offline = interrupt(recorded.link, "preparePost", false);
      const before = interrupt(recorded.link, "post", false);
      const after = interrupt(recorded.link, "post", true);
      let active = offline.link;
      const hold = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const remote = A.remote({
        ...link,
        exchange: (op) => Effect.suspend(() => active.exchange(op)),
      });
      const controls: string[] = [];
      const s = yield* screen(
        f,
        f.p.fabsh({
          remote,
          control: (line) =>
            Effect.sync(() => {
              controls.push(line.source);
              return { _tag: "confirmationRequired" };
            }),
        }),
      );
      const draft = "stop @t" + draw.word;
      yield* s.send(type(draft));
      yield* s.see(draft);
      for (const ledger of [a.ledger, f.ledger])
        expect(JSON.stringify(yield* history(ledger))).not.toContain(draft);
      yield* s.send(key("c", undefined, true), type(line), enter);
      expect(yield* s.see("Offline")).toContain("> " + line);
      expect(recorded.sent.some((op) => op._tag === "post")).toBe(false);
      active = {
        ...recorded.link,
        exchange: (op) =>
          recorded.link
            .exchange(op)
            .pipe(
              Effect.tap(() =>
                op._tag === "post"
                  ? Deferred.succeed(hold, undefined).pipe(Effect.andThen(Deferred.await(release)))
                  : Effect.void,
              ),
            ),
      };
      yield* s.send(enter);
      yield* Deferred.await(hold);
      yield* s.wake();
      yield* s.see("#  " + words);
      yield* Deferred.succeed(release, undefined);
      yield* other.submit(room, f.local, words);
      yield* s.wake();
      yield* s.see("#  " + words);
      active = after.link;
      yield* s.send(type(line), enter);
      yield* s.see("#  " + words);
      yield* A.sync(link);
      active = before.link;
      yield* s.send(type(line), enter);
      yield* s.see("pending");
      yield* A.sync(link);
      active = recorded.link;
      yield* s.wake();
      yield* s.see("not posted");
      const retry = before.sent.find((op) => op._tag === "post")!.request;
      expect(yield* remote.posts.submit(retry.read, retry.send.local)).toMatchObject({
        _tag: "notPosted",
      });
      yield* s.wake();
      yield* s.send(type("// quiet"), enter, type("stop @x"), enter);
      yield* s.see("confirm");
      yield* s.send(type("use bad"), enter);
      yield* s.see("to you");
      yield* s.send(
        type(draft),
        key("escape"),
        key("c", undefined, true),
        key("d", undefined, true),
      );
      yield* Fiber.join(s.fiber);
      expect(controls).toEqual(["stop @x"]);
      expect(s.log.filter((row) => row.includes("to you"))).toHaveLength(4);
      expect(s.log.filter((row) => row.includes("#  "))).toHaveLength(3);
      expect(s.log.join("")).not.toContain(left.sender.key);
      expect(s.log.join("")).not.toContain("accepted");
      expect(recorded.sent.filter((op) => op._tag === "openRoom")).toHaveLength(1);
      expect(after.sent.filter((op) => op._tag === "post")).toHaveLength(1);
      expect(before.sent.filter((op) => op._tag === "post")).toHaveLength(1);
      expect(recorded.sent.filter((op) => op._tag === "post")).toHaveLength(2);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(3);
      expect(yield* f.run(f.p.submit(third.to, f.local, { value: draw.id }))).toMatchObject({
        _tag: "accepted",
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 a bound reader sees each event and private refusal once until access ends",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, third } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      const remote = A.remote(yield* open(a));
      const pin = yield* remote.posts.open(f.path);
      const other = B.remote(yield* open(b)).posts;
      const second = yield* other.open(f.path);
      const s = yield* screen(f, f.p.fabsh({ remote }), f.path);
      yield* s.send(type("# refused" + draw.id), enter);
      yield* s.see("to you");
      const reply = {
        _tag: "updated",
        id: f.local,
        target: third.to.id,
        through: f.local,
        steps: [],
        changes: ["one", "two"].map(
          (occurrence) =>
            ({
              _tag: "event",
              source: third.to.id,
              occurrence,
              event: { _tag: "event", name: "passed", data: occurrence },
            }) as const,
        ),
      } as const;
      const update = {
        read: pin,
        reply,
        describe: ({ occurrence }: { occurrence: string }) => ({
          at: 0,
          senders: [{ name: "flow", id: "job" }] as const,
          text: occurrence,
        }),
      } as const;
      yield* s.wake({ ...update, read: second, describe: () => expect.fail("wrong reader") });
      yield* s.wake(update);
      yield* s.wake(update);
      yield* s.see("·  two");
      yield* other.submit(second, f.local, " marker");
      yield* s.wake();
      yield* s.see("marker");
      expect(s.log.filter((row) => row.includes("to you"))).toHaveLength(1);
      expect(s.log.filter((row) => row.includes("flow")).map((row) => row.slice(-6))).toEqual([
        "·  one",
        "·  two",
      ]);
      yield* s.wake({
        ...update,
        reply: { ...reply, changes: [{ ...reply.changes[0]!, occurrence: "typed" }] },
        describe: (event) => ({ ...update.describe(event), kind: "line" as const }),
      });
      expect(yield* s.see("typed")).toContain(">  typed");
      expect((yield* other.read(f.room)).map((row) => row._tag)).toEqual(["posted"]);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* s.wake();
      expect(yield* Effect.flip(Fiber.join(s.fiber))).toMatchObject({ reason: "denied" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 installed posts reach redirected output before EOF closes the prompt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* network(draw);
      for (const interactive of [true, false]) {
        const s = yield* screen(f, f.p.fabsh({}), "/public", interactive);
        const source = "# post" + draw.word;
        yield* s.send(type(source), enter, type(source), enter, type("tail"));
        yield* s.end;
        yield* Fiber.join(s.fiber);
        const count = interactive ? 2 : 4;
        expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(count);
        expect(s.log).toHaveLength(count);
        for (const row of s.log) expect(row).toContain("#   post" + draw.word);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 a post without a reply stays pending across a temporary read outage",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const lost = interrupt(link, "post", true);
      const offline = interrupt(link, "readPosts", false);
      const missed = yield* Deferred.make<void>();
      let online = false;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.suspend(() => {
            if (
              !online &&
              op._tag === "readPosts" &&
              lost.sent.some((input) => input._tag === "post")
            ) {
              return Deferred.succeed(missed, undefined).pipe(
                Effect.andThen(offline.link.exchange(op)),
              );
            }
            return lost.link.exchange(op);
          }),
      });
      const s = yield* screen(f, f.p.fabsh({ remote }));
      const text = "saved" + draw.id;
      yield* s.send(type("# " + text), enter);
      yield* s.see(text);
      yield* s.see("> ");
      yield* Deferred.await(missed);
      expect(yield* s.see("> ")).toContain("pending");
      yield* s.send(type("next"));
      expect(yield* s.see("> next")).toContain("pending");
      online = true;
      yield* s.wake();
      expect(yield* s.see("#   " + text)).not.toContain("pending");
      yield* s.send(key("c", undefined, true), key("d", undefined, true));
      yield* Fiber.join(s.fiber);
      expect(s.log).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "T8 a restored read shows missed outcomes before the next permitted typed line",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open, third } = yield* network(draw);
      const link = yield* open(a);
      const outage = interrupt(link, "readPosts", false);
      const read = yield* A.remote(link).posts.open("/public");
      const initial = yield* Deferred.make<void>();
      const missed = yield* Deferred.make<void>();
      let online = true;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.suspend(() => {
            if (op._tag !== "readPosts") return link.exchange(op);
            return online
              ? link.exchange(op).pipe(Effect.tap(() => Deferred.succeed(initial, undefined)))
              : Deferred.succeed(missed, undefined).pipe(Effect.andThen(outage.link.exchange(op)));
          }),
      });
      const s = yield* screen(f, f.p.fabsh({ remote }));
      yield* Deferred.await(initial);
      const update = (occurrence: string, typed: boolean) => {
        const fields = { at: 0, senders: [{ id: "job", name: "flow" }] as const, text: occurrence };
        return {
          read,
          reply: {
            _tag: "updated",
            id: f.local,
            target: third.to.id,
            through: f.local,
            steps: [],
            changes: [
              {
                _tag: "event",
                source: third.to.id,
                occurrence,
                event: { _tag: "event", name: "passed", data: occurrence },
              },
            ],
          },
          describe: () => {
            expect(online).toBe(true);
            return typed
              ? { ...fields, kind: "line" as const }
              : { ...fields, result: "failed" as const };
          },
        } as const;
      };
      const failure = update("broken" + draw.id, false);
      const line = update("again" + draw.word, true);
      online = false;
      yield* s.wake(failure);
      yield* Deferred.await(missed);
      expect(s.log).toEqual([]);
      online = true;
      yield* s.wake(line);
      yield* s.see("again");
      expect(s.log).toHaveLength(2);
      expect(s.log[0]).toContain("!  failed broken" + draw.id);
      expect(s.log[1]).toContain(">  again" + draw.word);
      yield* s.wake(failure);
      yield* s.wake(line);
      yield* s.wake(update("end", true));
      yield* s.see("end");
      expect(s.log).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "The replacement prompt finds a lost reply without resending",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, source, local, again } = yield* missingReply(draw);
      const { recorded, remote } = yield* again;
      const s = yield* screen(local, local.p.fabsh({ remote }), f.path);
      const draft = "draft" + draw.word;
      yield* s.send(type(draft), key("pageup"));
      expect(yield* s.see("\x1b[?1049h")).toContain("My requests");
      yield* s.resize(36, 12);
      yield* s.send(type("m"), type("/"), type("after"), enter);
      yield* s.see(source);
      const pin = yield* remote.posts.open(f.path);
      yield* remote.posts.submit(pin, f.key, draw.text);
      yield* s.wake();
      yield* s.resize(100, 6);
      yield* s.send(key("escape"));
      expect(yield* s.see("> " + draft)).toContain("> " + draft);
      yield* s.send(key("pageup"), type("m"), type("r"));
      const line = yield* s.see("> " + source);
      expect(line).toContain("changed");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(recorded.sent.filter((op) => op._tag === "inspect").length).toBeGreaterThanOrEqual(4);
      expect(
        recorded.sent.filter((op) => ["prepare", "commit", "route", "receive"].includes(op._tag)),
      ).toEqual([]);
      expect(f.starts).toEqual([draw.id, draw.id + 1]);
      expect(f.inputs).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
