import { expect, it } from "@effect/vitest";
import { ActorName } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import {
  type Cause,
  Deferred,
  Effect,
  Fiber,
  Option,
  type PlatformError,
  Queue,
  Schema,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { connect } from "./Connection.ts";
import { setup as setupShell } from "./Fabsh.test-support.ts";
import { requests, picture } from "./Follow.test-support.ts";
import { projectHost } from "./Gateway.ts";
import * as HostSettings from "./HostSettings.ts";
import { SendDoor, type SendFailed } from "./index.ts";
import { setup } from "./Mentions.test-support.ts";
import { terminal } from "./node.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { storage } from "./ProjectFile.ts";
import { missingReply } from "./Requests.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { network, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { read } from "./Send.test-support.ts";
import { inTerminal, type Update } from "./Terminal.ts";
import { depth } from "./Tree.test-support.ts";

const key = (name: string, input?: string, ctrl = false): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl, meta: false, shift: false },
});
const enter = key("return");
const select = { ...key("right"), key: { ...key("right").key, shift: true } };
const type = (text: string) => key("", text);
const screen = Effect.fnUntraced(function* (
  f: Pick<Effect.Success<ReturnType<typeof network>>["f"], "run">,
  shell: Parameters<typeof inTerminal>[0],
  path = "/public",
  interactive = true,
  preferences: Parameters<typeof inTerminal>[3] = {},
) {
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const updates = yield* Queue.unbounded<Update>();
  const frames = yield* Queue.unbounded<string>();
  const log: string[] = [];
  const output: string[] = [];
  let last = "";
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
        last = frame;
        log.push(...frame.split(/\r?\n/u).slice(0, -1));
        yield* Queue.offer(frames, frame);
      }),
  });
  const fiber = yield* f.run(inTerminal(shell, path, Stream.fromQueue(updates), preferences)).pipe(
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
    latest: Effect.repeat(Effect.yieldNow, { times: 300 }).pipe(Effect.map(() => last)),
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
      yield* remote.posts.submit(read, f.local, " marker");
      yield* s.wake();
      yield* s.see("#   marker");
      yield* s.send(key("pageup"), select);
      yield* s.see("[#]");
      const start = s.log.length;
      online = false;
      yield* s.wake(failure);
      yield* Deferred.await(missed);
      expect(s.log.slice(start)).toEqual([]);
      online = true;
      yield* s.send(type("c"), key("escape"));
      yield* s.see("\x1b]52;c;");
      yield* s.see("> ");
      const after = s.log.length;
      yield* s.wake(line);
      yield* s.see("again");
      expect(s.log.slice(after)).toHaveLength(2);
      expect(s.log[after]).toContain("!  failed broken" + draw.id);
      expect(s.log[after + 1]).toContain(">  again" + draw.word);
      yield* s.wake(failure);
      yield* s.wake(line);
      yield* s.wake(update("end", true));
      yield* s.see("end");
      expect(s.log.slice(after)).toHaveLength(3);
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

it.effect.prop(
  "Reusing by old id warns about a renamed target and checks again on Enter",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, source, local, again } = yield* missingReply(draw);
      const { child, recorded, remote } = yield* again;
      const s = yield* screen(local, local.p.fabsh({ remote }), f.path);
      yield* s.send(key("pageup"), type("/"), type(child.to.id), enter, type("r"));
      expect(yield* s.see("> " + source)).toContain("changed");
      expect((yield* local.exec("@after finish"))._tag).toBe("accepted");
      yield* Effect.repeat(local.registry.whereis(child.to.name), { until: Option.isNone });
      expect((yield* local.exec(f.line(draw.id + 2)))._tag).toBe("accepted");
      yield* decisions(f.ledger, 3);
      yield* s.send(enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(
        s.output.filter((frame) => frame.includes("changed") && frame.includes("> " + source))
          .length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        recorded.sent.filter((op) => ["prepare", "commit", "route", "receive"].includes(op._tag)),
      ).toEqual([]);
      expect(f.starts).toEqual([draw.id, draw.id + 1, draw.id + 2]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 public declarations follow the prompt selection and never load handlers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const path = "/packs/demo" + draw.id;
      yield* f.add("packs", "demo", "demo" + draw.id);
      yield* f.installEntry(path, "demo", "child", { ["other" + draw.word]: Schema.String });
      const target = path + "/child";
      const saved = f.direct.get(target)!;
      const s = yield* screen(
        f,
        f.shell({
          actorNames: () => ["after", "missing"],
          packs: new Map([["sample", { ...f.pack, resolve: () => Effect.die("unexpected load") }]]),
        }),
        "/public",
        true,
        { open: "word" },
      );
      yield* s.send(type("child --"));
      expect(yield* s.latest).toContain("--ticket");
      const clear = key("c", undefined, true);
      const builtin = f.direct.get("/bin/child")!;
      yield* s.send(key("tab"), type(" 7"));
      expect(yield* s.latest).toContain("child --ticket 7");
      f.direct.delete("/bin/child");
      yield* s.send(enter);
      yield* s.see("to you");
      expect(f.routeCalls).toEqual([]);
      f.direct.set("/bin/child", builtin);
      yield* s.send(clear, type("from " + path + " use child"), enter, type("child --"));
      expect(yield* s.latest).toContain("--other" + draw.word);
      for (const changed of [
        { ...saved, version: saved.version + draw.id },
        { ...saved, room: "bin" },
        { ...saved, declaration: f.pair.declaration },
      ]) {
        f.direct.set(target, changed);
        yield* s.wake();
        expect(yield* s.latest).not.toMatch(/--ticket|--other/u);
      }
      f.direct.set(target, saved);
      yield* s.send(clear, type("from /gone use child"), enter, type("child --"));
      yield* s.see("to you");
      expect(yield* s.latest).not.toMatch(/--ticket|--other/u);
      yield* s.send(clear, type("@after ch"));
      expect(yield* s.latest).toContain("check");
      yield* s.send(clear, type("stop @"));
      expect(yield* s.latest).toContain("@after");
      expect(yield* s.latest).not.toContain("@missing");
      expect(f.calls).toEqual([]);
      expect(yield* f.mail()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C6 pin and recheck each line while keeping guesses off the wire and ledgers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, open, third } = yield* network(draw);
      const sent: string[] = [];
      const link = interrupt(yield* open(a), "post", false);
      const remote = A.remote(link.link);
      const pin = yield* remote.posts.open("/public");
      const second = yield* B.remote(yield* open(b)).posts.open("/public");
      const s = yield* screen(
        f,
        f.p.fabsh({
          remote,
          control: (line) =>
            Effect.sync(() => {
              sent.push(line.source);
              return {
                _tag: "refused",
                fault: {
                  code: "unknown-actor",
                  explanation: "missing",
                  range: { start: 5, end: line.source.length },
                  related: [],
                },
              };
            }),
        }),
      );
      const source = "stop @test" + draw.id;
      const update = {
        read: pin,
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
              occurrence: "job",
              event: { _tag: "event", name: "passed", data: "job" },
            },
          ],
        },
        describe: () =>
          ({
            kind: "line",
            at: 0,
            senders: [{ name: "user", id: "other" }],
            text: source,
          }) as const,
      } as const;
      for (const read of [
        { ...pin, readers: second.readers },
        { ...pin, project: ProjectId.make(f.project + "x") },
        { ...pin, room: f.room },
      ]) {
        yield* s.wake({ ...update, read, describe: () => expect.fail("different reader") });
      }
      yield* s.wake(update);
      yield* s.see(">  " + source);
      const draft = source.slice(0, -1);
      yield* s.send(type(draft));
      expect(yield* s.see("> " + draft)).toContain("user");
      expect(sent).toEqual([]);
      for (const ledger of [f.ledger, a.ledger])
        expect(JSON.stringify(yield* history(ledger))).not.toContain(draft);
      expect(JSON.stringify(link.sent)).not.toContain(draft);
      yield* s.send(enter);
      yield* s.see("to you");
      expect(sent).toEqual([draft]);
    }).pipe(Effect.scoped),
  depth,
);

const connected = Effect.fnUntraced(function* (f: Effect.Success<ReturnType<typeof setup>>) {
  const host = yield* projectHost(
    f.ledger,
    f.computer,
    f.root,
    f.programs,
    { rooms: f.rooms, options: f.options },
    f.content,
  );
  const { home, ledger } = yield* laptop(f.member);
  const prepared = yield* home.prepare(f.project, f.member, f.other);
  const binding = yield* host.register(prepared);
  const client = routing({
    ledger,
    computer: { project: f.project, place },
    root: binding.issuer,
    binding,
    programs: [],
    senders: [binding.sender],
    outgoingOnly: true,
  });
  const open = Effect.gen(function* () {
    const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
    const recorded = interrupt(link, "receive", false);
    const remote = client.remote(recorded.link);
    const s = yield* screen(f, f.p.fabsh({ remote }));
    return { ...s, remote, sent: recorded.sent };
  });
  return open;
});

it.effect.prop(
  "M8 private results refresh without a room change or a second Enter",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      yield* f.grant(f.room, "user");
      const actor = yield* f.start("ready", f.room);
      const open = yield* connected(f);
      const s = yield* open;
      const text = "case" + draw.word;
      yield* s.send(type("# " + text + " @ready @ready @unknown"), enter);
      yield* s.see("#   " + text);
      yield* s.see("@unknown waiting");
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      expect(s.log.filter((line) => line.includes("@ready waiting"))).toHaveLength(2);
      expect(s.log.filter((line) => line.includes("@unknown waiting"))).toHaveLength(1);
      const post = s.sent.find((o) => o._tag === "post")!.request;
      const recover = (i: number) => f.worker().recover(post.send, post.mentions[i]!.send);
      yield* recover(0);
      yield* recover(2);
      const reads = () => s.sent.filter((op) => op._tag === "readPosts").length;
      const before = reads();
      yield* TestClock.adjust("11 seconds");
      expect(reads()).toBeGreaterThan(before);
      expect(yield* s.see("@ready received")).toContain("> draft");
      yield* s.see("@unknown refused.");
      expect(s.log.filter((line) => line.includes("@ready received"))).toHaveLength(1);
      expect(
        s.log.filter((line) => line.includes("@unknown refused. No recipient. Check the name.")),
      ).toHaveLength(1);
      yield* s.wake();
      yield* s.wake();
      expect(yield* recover(1)).toMatchObject({ _tag: "received" });
      yield* s.wake();
      expect(yield* s.see("@ready received")).toContain("> draft");
      expect(s.log.filter((line) => line.includes("@ready received"))).toHaveLength(2);
      expect(s.log.filter((line) => line.includes("#   " + text))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("to you"))).toHaveLength(6);
      expect(s.sent.filter((o) => o._tag === "post")).toHaveLength(1);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
      expect(yield* read(f.ledger, actor.inbox)).toHaveLength(2);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      yield* s.wake();
      expect(yield* s.see("Mention 2 received")).toContain("> draft");
      yield* s.send(key("c", undefined, true), key("d", undefined, true));
      yield* Fiber.join(s.fiber);
      const next = yield* open;
      yield* next.see("@unknown refused");
      expect(next.log.filter((line) => line.includes("@ready received"))).toHaveLength(0);
      expect(next.log.filter((line) => line.includes("to you"))).toHaveLength(3);
      yield* next.remote.posts.remove("public", post.send);
      yield* next.wake();
      yield* next.see("Mention 3 refused");
      yield* next.end;
      yield* Fiber.join(next.fiber);
      const removed = yield* open;
      yield* removed.see("Mention 3 refused");
      expect(removed.log.join("")).not.toContain(text);
      expect(removed.log.join("")).not.toContain("@unknown");
      expect(removed.sent.some((o) => o._tag === "post")).toBe(false);
      yield* removed.end;
      yield* Fiber.join(removed.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 a temporary first read after posting recovers without another submission",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, A, open } = yield* network(draw);
      const link = yield* open(a);
      const outage = interrupt(link, "readPosts", false);
      const missed = yield* Deferred.make<void>();
      let posts = 0;
      let reads = 0;
      const remote = A.remote({
        ...link,
        exchange: (op) =>
          Effect.suspend(() => {
            if (op._tag === "post")
              return link.exchange(op).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    posts++;
                  }),
                ),
              );
            if (op._tag === "readPosts" && posts > 0 && ++reads === 1)
              return Deferred.succeed(missed, undefined).pipe(
                Effect.andThen(outage.link.exchange(op)),
              );
            return link.exchange(op);
          }),
      });
      const s = yield* screen(f, f.p.fabsh({ remote }));
      const text = "case" + draw.id + " @missing";
      yield* s.send(type("# " + text), enter);
      yield* Deferred.await(missed);
      expect(reads).toBe(1);
      expect(s.log).toEqual([]);
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      yield* TestClock.adjust("11 seconds");
      expect(reads).toBeGreaterThan(1);
      expect(yield* s.see("@missing waiting")).toContain("> draft");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(posts).toBe(1);
      expect(s.log.filter((line) => line.includes("#   " + text))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("@missing waiting"))).toHaveLength(1);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 a contributor sees only the later refusal without another room change",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.start("ready");
      const author = yield* f.session([f.host, f.guest]);
      const { request } = yield* author.post("@ready @missing" + draw.text);
      const open = yield* connected(f);
      const s = yield* open;
      yield* s.see("#  @ready @missing");
      expect(s.log.filter((line) => line.includes("to you"))).toEqual([]);
      const reads = () => s.sent.filter((op) => op._tag === "readPosts").length;
      const before = reads();
      yield* s.send(type("draft"));
      yield* s.see("> draft");
      expect(yield* f.settle(request)).toMatchObject([
        { _tag: "received" },
        { _tag: "refused", reason: "NoProcess" },
      ]);
      yield* TestClock.adjust("11 seconds");
      expect(reads()).toBeGreaterThan(before);
      expect(yield* s.see("@missing refused")).toContain("> draft");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(s.log.filter((line) => line.includes("to you"))).toHaveLength(1);
      expect(s.log.filter((line) => line.includes("#  @ready @missing"))).toHaveLength(1);
      expect(s.sent.some((op) => op._tag === "post")).toBe(false);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C4 Right rechecks room and accepted own aliases on every binding change",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const { pin } = yield* f.run((yield* f.prompt()).display);
      let occupied = true;
      const own = "own" + draw.id;
      const s = yield* screen(
        f,
        f.shell({
          local: (room, name) =>
            occupied && room === "public" && (name === "after" || name === own)
              ? f.binding
              : undefined,
        }),
      );
      const source = "child --ticket 7 as after";
      const summon = "summon " + f.name + " as " + own;
      yield* s.wake({
        read: pin,
        reply: {
          _tag: "updated",
          id: f.local,
          through: f.local,
          target: f.actor.to.id,
          steps: [],
          changes: [
            {
              _tag: "event",
              source: f.actor.to.id,
              occurrence: "job",
              event: { _tag: "event", name: "passed", data: "job" },
            },
          ],
        },
        describe: () => ({
          kind: "line",
          at: 0,
          senders: [{ name: "user", id: "other" }],
          text: source,
        }),
      });
      yield* s.see(">  " + source);
      const clear = key("c", undefined, true);
      yield* s.send(type(summon), enter, type("sum"));
      yield* s.see("mon " + f.name);
      yield* s.latest;
      expect(yield* f.mail("root")).toHaveLength(1);
      for (const taken of [true, false, true]) {
        occupied = taken;
        yield* s.wake();
        yield* s.latest;
        for (const word of [source, summon]) {
          yield* s.send(clear, type(word.slice(0, 3)), key("right"));
          const result = taken ? word.slice(0, word.lastIndexOf(" ")) : word;
          expect((yield* s.latest).split("> ").at(-1)).toBe(result);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "C6 the Node terminal carries a settings failure through SendFailed before opening a prompt",
  () =>
    Effect.gen(function* () {
      const connection = storage();
      const setting = vi
        .spyOn(HostSettings, "settings", "get")
        .mockReturnValue(Effect.fail(connection));
      const shell = { prompt: () => Effect.die("unexpected prompt") };
      const call: Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor> =
        terminal(shell, "/work", Stream.empty);
      const failure = yield* call.pipe(
        Effect.provideService(SendDoor, () => expect.fail("unexpected admission")),
        Effect.flip,
        Effect.ensuring(Effect.sync(() => setting.mockRestore())),
      );
      expect(failure).toMatchObject({ _tag: "SendFailed", reason: "unavailable", connection });
    }),
);

it.effect.prop(
  "C6 the previous three-argument terminal accepts a display without a projection",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      const current = f.shell();
      const legacy = {
        prompt: (path: string) =>
          current.prompt(path).pipe(
            Effect.map((prompt) => ({
              ...prompt,
              display: Effect.map(prompt.display, ({ pin, read, issuer, answered }) => ({
                pin,
                read,
                issuer,
                answered,
              })),
            })),
          ),
      };
      for (const shell of [current, legacy]) {
        const call: Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor> =
          terminal(shell, "/public", Stream.empty);
        expect(Effect.isEffect(call)).toBe(true);
      }
      const s = yield* screen(f, legacy);
      const post = "sent" + draw.id;
      yield* s.send(type("# " + post), enter);
      expect(yield* s.see("#   " + post)).toContain("public> ");
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 generic ActorName lists every visible binding in a mixed room",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupShell(draw);
      yield* f.installEntry("/bin", "bin", "land", {
        ticket: Schema.Int,
        builder: ActorName,
        note: Schema.String,
      });
      const visible = ["scout", "forge", "t7", "t8", "t9"];
      const hidden = "hidden" + draw.id;
      const s = yield* screen(
        f,
        f.shell({
          actorNames: () => [...visible, hidden],
          local: (room, name) =>
            name === hidden
              ? { ...f.binding, to: { ...f.binding.to, room: "other" } }
              : room === "public" && visible.includes(name)
                ? f.binding
                : undefined,
        }),
        "/public",
        true,
        { open: "at" },
      );
      const clear = key("c", undefined, true);
      yield* s.send(type("land --ticket 7 --builder @"));
      const frame = yield* s.latest;
      expect(frame).toContain("@forge  @scout  @t7  @t8  @t9  (5)");
      expect(frame).not.toContain(hidden);
      yield* s.send(clear, type("stop @t"));
      expect(yield* s.latest).toContain("@t7  @t8  @t9  (3)");
      yield* s.send(clear, type("land --ticket 7 --note @"));
      expect(yield* s.latest).not.toContain("@forge");
      expect(f.routeCalls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Ordinary history rechecks the selected occurrence, source and current job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, local, again } = yield* missingReply(draw);
      const { remote } = yield* again;
      const to = (yield* local.rooms.local(f.room, "after"))!.to;
      const read = yield* remote.posts.open(f.path);
      const follow = requests(to);
      const first = picture(yield* local.run(local.p.follow(follow.open)));
      const text = "@after verify";
      expect((yield* local.exec(text))._tag).toBe("accepted");
      yield* Effect.repeat(local.registry.whereis(to.name), { until: Option.isNone });
      const reply = picture(yield* local.run(local.p.follow(follow.next(first.through))));
      expect((yield* local.exec(f.line(draw.id + 2)))._tag).toBe("accepted");
      yield* decisions(f.ledger, 3);
      let visible = true;
      const s = yield* screen(
        local,
        local.p.fabsh({
          remote: {
            ...remote,
            inspect: (query) =>
              remote
                .inspect(query)
                .pipe(
                  Effect.map((snapshot) =>
                    visible
                      ? snapshot
                      : { ...snapshot, team: snapshot.team.filter((item) => item.job !== to.id) },
                  ),
                ),
          },
        }),
        f.path,
      );
      yield* s.wake({
        read,
        reply,
        describe: () => ({
          kind: "line",
          at: 0,
          senders: [{ id: "person", name: "person" }],
          text,
        }),
      });
      yield* s.see(">  " + text);
      yield* s.send(key("pageup"), select, type("c"), type("r"));
      expect(yield* s.see("> " + text)).toContain("changed");
      expect(s.output.join("").split("\x1b]52;c;")).toHaveLength(2);
      yield* s.send(key("c", undefined, true), key("pageup"), select);
      yield* s.see("[@]");
      visible = false;
      yield* s.send(type("c"), type("r"), key("escape"));
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(s.output.join("").split("\x1b]52;c;")).toHaveLength(2);
      expect(s.output.filter((frame) => frame.includes("> " + text))).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);
