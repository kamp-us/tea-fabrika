import { stripVTControlCharacters } from "node:util";

import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import * as Memory from "@kalfa/transport/memory";
import {
  Arbitrary,
  type Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Queue,
  Schema,
  Scope,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { Woken } from "./Connection.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { type Line, prompts, share } from "./RoomPrompt.ts";
import { answer, show, version } from "./RoomSocket.ts";
import { network, register } from "./Routing.test-support.ts";
import type { Operation } from "./RoutingLedger.ts";
import { read } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

const key = (name: string, input?: string, ctrl = false): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl, meta: false, shift: false },
});
const enter = key("return");
const type = (text: string) => key("", text);
const size = Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 120 }));
const draws = {
  ...inputs,
  sizes: Arbitrary.array(Arbitrary.schema(size), { minLength: 1, maxLength: 4 }),
};

/** One signed-in laptop whose receiver answers commands over sockets in memory. */
const laptop = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const net = yield* network(draw);
  const { f, a, b, A, B, open } = net;
  const wakes = new Set<(room?: string) => void>();
  let heard: (tell: () => void) => void = (tell) => tell();
  const wake = (room: string) => heard(() => wakes.forEach((tell) => tell(room)));
  const link = yield* open(a).pipe(Effect.provideService(Woken, wake));
  const receiver = yield* Scope.make();
  yield* Effect.addFinalizer((exit) => Scope.close(receiver, exit));
  let line: Line = { _tag: "live", link };
  const run = prompts({
    line: () => line,
    wakes,
    scope: receiver,
    name: "sample",
    retry: Duration.millis(1),
    // The shell here is the project's own, so it takes the project's proof.
    door: yield* f.run(SendDoor),
    remote: A.remote,
    shell: f.p.fabsh,
  });
  /** The command in its own tab: a keyboard, a window and a screen. */
  const command = Effect.fnUntraced(function* (room = "/public", canPrompt = true) {
    const [client, server] = yield* Memory.pair;
    const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
    const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
    const frames = yield* Queue.unbounded<string>();
    const output: string[] = [];
    const said: string[] = [];
    let reading = false;
    yield* Queue.offer(sizes, { columns: 100, rows: 6 });
    const terminal = Terminal.make({
      rows: Effect.succeed(6),
      columns: Effect.succeed(100),
      size: Effect.succeed(sizes),
      readInput: Effect.sync(() => {
        reading = true;
        return keys;
      }),
      readLine: Effect.die("line"),
      display: (frame) => {
        output.push(frame);
        return Queue.offer(frames, frame);
      },
    });
    const host = yield* Effect.forkScoped(answer(server, run));
    const fiber = yield* show(client, { room, folder: "/tab" }, (text) =>
      Effect.sync(() => {
        said.push(text);
      }),
    ).pipe(
      Effect.provideService(Terminal.Terminal, terminal),
      Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
        canPrompt,
        canColor: false,
        canAnimate: canPrompt,
      }),
      Effect.forkScoped,
    );
    // Real time bounds this, so a frame that never comes is a failure with a name.
    const see = (part: string) =>
      Effect.gen(function* () {
        for (;;) {
          const frame = yield* Queue.take(frames);
          if (frame.includes(part)) return frame;
        }
      }).pipe(
        Effect.raceFirst(
          Fiber.join(fiber).pipe(
            Effect.andThen((end) => Effect.die("the prompt " + end + " before " + part)),
          ),
        ),
        Effect.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Effect.die("never saw " + part + " after " + JSON.stringify(output.at(-1))),
        }),
        TestClock.withLive,
      );
    return {
      client,
      server,
      host,
      fiber,
      output,
      said,
      see,
      reading: () => reading,
      send: (...input: Terminal.UserInput[]) => Queue.offerAll(keys, input),
      resize: (columns: number, rows = 6) => Queue.offer(sizes, { columns, rows }),
    };
  });
  const other = B.remote(yield* open(b)).posts;
  const posted = Effect.gen(function* () {
    const read = yield* other.open("/public");
    return (yield* other.read(read.room)).flatMap((row) =>
      row._tag === "posted" && row.words !== undefined ? [row.words] : [],
    );
  });
  return {
    ...net,
    link,
    command,
    other,
    posted,
    receiver,
    answers: (socket: Socket.Socket) => answer(socket, run),
    connect: (next: Line) => (line = next),
    wakes,
    /** What happens to each wake on its way to the prompts. */
    wire: (next: typeof heard) => (heard = next),
  };
});
type Command = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof laptop>>["command"]>>;
const joinRoom = Effect.fnUntraced(function* (s: Command) {
  yield* s.see("> ");
  yield* s.send(key("pageup"));
  yield* s.see("Join for updates");
  yield* s.send(key("j", "j"));
  yield* s.see("Joined for updates");
  yield* s.send(key("escape"));
  yield* s.see("> ");
  // Let the prompt finish what it was reading, so the next request has a new cause.
  yield* Effect.repeat(Effect.yieldNow, { times: 500 });
});
const times = (s: Command, part: string) => s.output.join("").split(part).length - 1;

it.effect.prop(
  "RP4 two prompts on one laptop keep their own drafts and share its one connection",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { command, posted, links, a } = yield* laptop(draw);
      const dials = links.length;
      const one = yield* command();
      const two = yield* command();
      yield* one.see("> ");
      yield* two.see("> ");
      yield* one.send(type("#one" + draw.id));
      yield* two.send(type("#two" + draw.word));
      yield* one.see("#one" + draw.id);
      yield* two.see("#two" + draw.word);
      yield* one.send(enter);
      yield* one.see("#  one" + draw.id);
      expect(yield* posted).toEqual(["one" + draw.id]);
      // Ctrl-C clears a line. Ctrl-D ends one prompt and drops its unfinished words.
      yield* two.send(key("c", undefined, true), type("#three"), key("d", undefined, true));
      yield* two.see("#three");
      yield* two.send(key("c", undefined, true), key("d", undefined, true));
      expect(yield* Fiber.join(two.fiber)).toBe("ended");
      yield* one.send(type("#four"), enter);
      yield* one.see("#  four");
      expect(yield* posted).toEqual(["one" + draw.id, "four"]);
      expect(two.output.join("")).not.toContain("#one");
      expect(one.output.join("")).not.toContain("#two");
      expect(JSON.stringify(yield* history(a.ledger))).not.toContain("#three");
      expect(links).toHaveLength(dials);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP5 the prompt redraws for each new window size",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { command } = yield* laptop(draw);
      const s = yield* command();
      yield* s.see("> ");
      const words = "#" + "word ".repeat(30);
      yield* s.send(type(words));
      yield* s.see("word");
      for (const columns of [100, ...draw.sizes, 29]) {
        yield* s.resize(columns);
        // A long line takes more rows in a narrower window, so its first rows are gone.
        const frame = yield* s.see("word");
        const rows = stripVTControlCharacters(frame).split(/\r?\n/u);
        for (const row of rows) expect(row.length).toBeLessThanOrEqual(columns);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP6 a prompt that goes away with a post on its way leaves the connection, and the post is there once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { command, connect, link, posted } = yield* laptop(draw);
      const words: string[] = [];
      for (const end of ["ctrl-d", "command", "receiver"] as const) {
        const held = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let cut = 0;
        connect({
          _tag: "live",
          link: {
            ...link,
            exchange: (op) =>
              op._tag === "post"
                ? Deferred.succeed(held, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.andThen(link.exchange(op)),
                    // The real link closes when an exchange is interrupted.
                    Effect.onInterrupt(() => Effect.sync(() => cut++)),
                  )
                : link.exchange(op),
          },
        });
        const s = yield* command();
        yield* s.see("> ");
        const word = end + draw.id;
        words.push(word);
        yield* s.send(type("#" + word), enter);
        yield* Deferred.await(held);
        if (end === "ctrl-d") yield* s.send(key("d", undefined, true));
        else yield* Fiber.interrupt(s.fiber);
        // Even a prompt cut off inside the receiver does not own the connection.
        if (end === "receiver") yield* Fiber.interrupt(s.host);
        expect(cut, end).toBe(0);
        yield* Deferred.succeed(release, undefined);
        if (end !== "receiver") yield* Fiber.join(s.host);
        const next = yield* command();
        yield* next.see("#  " + word);
        yield* Fiber.interrupt(next.fiber);
        yield* Fiber.join(next.host);
        expect(yield* posted).toEqual(words);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP7 while the project is away nothing is kept to send, and an ended connection says why",
  { ...draws, reason: Arbitrary.schema(Schema.Literals(["access", "trust", "unknown"])) },
  (draw) =>
    Effect.gen(function* () {
      const { command, connect, link, posted } = yield* laptop(draw);
      connect({ _tag: "away" });
      const early = yield* command();
      yield* Effect.repeat(Effect.yieldNow, { until: () => early.said.length > 0 });
      expect(early.said).toEqual(["Waiting for sample."]);
      // The keyboard is still the shell's, so Ctrl-C there leaves.
      expect(early.reading()).toBe(false);
      const live = { _tag: "live", link } as const;
      connect(live);
      yield* TestClock.adjust("1 second");
      yield* early.see("> ");
      const away = interrupt(link, "preparePost", false);
      connect({ _tag: "live", link: away.link });
      yield* early.send(type("#later"), enter);
      expect(yield* early.see("Offline · nothing sent")).toContain("#later");
      connect(live);
      expect(yield* posted).toEqual([]);
      yield* early.send(enter);
      yield* early.see("#  later");
      expect(yield* posted).toEqual(["later"]);
      connect({ _tag: "ended", error: failed(draw.reason)() });
      yield* early.send(type("#refused"), enter);
      expect(yield* Fiber.join(early.fiber)).toBe("failed");
      expect(early.said).toHaveLength(2);
      const after = yield* command();
      expect(yield* Fiber.join(after.fiber)).toBe("failed");
      expect(after.said).toEqual([early.said[1]]);
      expect(after.said[0]).toContain("[os." + draw.reason + "]");
      expect(yield* posted).toEqual(["later"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP8 a receiver that dies under a prompt gives the window back, and a bad message ends one prompt alone",
  { ...draws, bad: Arbitrary.schema(Schema.Literals(["", "{}", '{"_tag":"key"}', "nope", "[1]"])) },
  (draw) =>
    Effect.gen(function* () {
      const { command } = yield* laptop(draw);
      const kept = yield* command();
      yield* kept.see("> ");
      for (const covered of [false, true]) {
        const s = yield* command();
        yield* s.see("> ");
        if (covered) {
          yield* s.send(key("pageup"));
          yield* s.see("\x1b[?1049h");
        }
        const shown = s.output.length;
        // A dead process writes nothing more, not even its own closing bytes.
        const writer = yield* s.server.writer;
        yield* writer.write(new Socket.CloseEvent(1006));
        expect(yield* Fiber.join(s.fiber)).toBe("stopped");
        expect(s.output.slice(shown).join("")).toBe(
          (covered ? "\x1b[?1049l" : "") + "\x1b[?2004l\r\n",
        );
      }
      const s = yield* command();
      yield* s.see("> ");
      const writer = yield* s.client.writer;
      yield* writer.write(draw.bad + "\n");
      yield* Fiber.join(s.fiber);
      // Its own side in the receiver is over too, and no other prompt noticed.
      yield* Fiber.join(s.host).pipe(
        Effect.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Effect.die("the receiver kept a broken prompt"),
        }),
        TestClock.withLive,
      );
      yield* kept.send(type("#still here"), enter);
      yield* kept.see("#  still here");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP9 only a canceled export tells the shared connection to stop",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { link, other } = yield* laptop(draw);
      const read = yield* other.open("/public");
      const choice = { format: "text", includeMine: draw.order } as const;
      const ops: readonly (readonly [Operation, boolean])[] = [
        [{ _tag: "exportRoom", read, choice, attempt: "one" }, true],
        [{ _tag: "openRoom", path: "/public" }, false],
        [{ _tag: "readPosts", room: read.room }, false],
        [{ _tag: "receive" }, false],
      ];
      for (const [op, stops] of ops) {
        const begun = yield* Deferred.make<void>();
        let stopped = false;
        const held: typeof link = {
          ...link,
          exchange: () =>
            Deferred.succeed(begun, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  stopped = true;
                }),
              ),
            ),
        };
        const exchange = share(() => ({ _tag: "live", link: held }), yield* Effect.scope);
        const fiber = yield* Effect.forkScoped(exchange(op));
        yield* Deferred.await(begun);
        yield* Fiber.interrupt(fiber);
        expect(stopped, op._tag).toBe(stops);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP10 a receiver that stops with a post on its way never shows it as sent",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const landed of [false, true]) {
        const { A, command, connect, link, posted, receiver } = yield* laptop(draw);
        const held = yield* Deferred.make<void>();
        // Either the post never left, or it arrived and its answer never came.
        const wait = Deferred.succeed(held, undefined).pipe(Effect.andThen(Effect.never));
        connect({
          _tag: "live",
          link: {
            ...link,
            exchange: (op) =>
              op._tag === "post"
                ? (landed ? link.exchange(op) : Effect.void).pipe(Effect.andThen(wait))
                : link.exchange(op),
          },
        });
        const s = yield* command();
        yield* s.see("> ");
        yield* s.send(type("#word" + draw.id), enter);
        yield* Deferred.await(held);
        // Give the screen time to draw, and the terminal a look at the room.
        yield* TestClock.adjust("10 seconds");
        yield* Effect.repeat(Effect.yieldNow, { times: 300 });
        const shown = s.output.join("").includes("#  word");
        if (shown) expect(landed).toBe(true);
        yield* Fiber.interrupt(s.host);
        yield* Scope.close(receiver, Exit.void);
        expect(yield* Fiber.join(s.fiber)).toBe("stopped");
        expect(s.output.join("").includes("#  word")).toBe(shown);
        expect(yield* posted).toEqual(landed ? ["word" + draw.id] : []);
        // The next receiver sends nothing by itself.
        yield* A.sync(link);
        expect(yield* posted).toEqual(landed ? ["word" + draw.id] : []);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP13 catch-up leaves a post alone while a prompt sends it, and answers it once nobody does",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { A, command, connect, link, posted } = yield* laptop(draw);
      /** One catch-up. It says how many posts it asked the project to close. */
      const catchUp = Effect.gen(function* () {
        let asked = 0;
        const exchange: typeof link.exchange = (op) => {
          if (op._tag === "settle") asked++;
          return link.exchange(op);
        };
        yield* A.sync({ ...link, exchange });
        return asked;
      });
      const words: string[] = [];
      for (const [end, lands] of [
        ["answered", true],
        ["lost", false],
        ["lost", true],
        ["killed", false],
        ["killed", true],
      ] as const) {
        const at = `${end}, ${lands ? "after" : "before"} it landed`;
        const during = yield* Deferred.make<number>();
        connect({
          _tag: "live",
          link: {
            ...link,
            exchange: (op) =>
              op._tag === "post"
                ? Effect.gen(function* () {
                    // The post is saved here and has not left yet.
                    const asked = yield* catchUp;
                    const answer = lands ? yield* link.exchange(op) : undefined;
                    yield* Deferred.succeed(during, asked);
                    if (end === "killed") return yield* Effect.never;
                    return answer && end === "answered" ? answer : yield* failed("temporary")();
                  })
                : link.exchange(op),
          },
        });
        const word = `${end}${lands ? "late" : "early"}${draw.id}`;
        if (lands) words.push(word);
        const s = yield* command();
        yield* s.see("> ");
        yield* s.send(type("#" + word), enter);
        expect(yield* Deferred.await(during), at).toBe(0);
        if (end === "answered") yield* s.see("#  " + word);
        if (end === "lost") yield* s.see("pending");
        // The tab dies with the post on its way, and its own side in the receiver goes too.
        if (end === "killed") yield* Fiber.interrupt(s.fiber);
        if (end === "killed") yield* Fiber.interrupt(s.host);
        // The next catch-up takes it, and leaves nothing open for the one after.
        expect(yield* catchUp, at).toBe(end === "answered" ? 0 : 1);
        expect(yield* catchUp, at).toBe(0);
        expect(yield* posted, at).toEqual(words);
        yield* Fiber.interrupt(s.fiber);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "RP11 a command from another build is turned away before it reads a key",
  {
    ...draws,
    hello: Arbitrary.schema(
      Schema.Literals(['{"version":"1"}', "{}", '{"version":1}', "[]", "same, with more"]),
    ),
  },
  (draw) =>
    Effect.gen(function* () {
      const { answers } = yield* laptop(draw);
      const [client, server] = yield* Memory.pair;
      const host = yield* Effect.forkScoped(answers(server));
      const reader = yield* client.reader;
      const writer = yield* client.writer;
      const fits = draw.hello.startsWith("same");
      yield* writer.write((fits ? JSON.stringify({ version, later: draw.id }) : draw.hello) + "\n");
      // Everything after the first line is a message this receiver knows.
      const can = { canPrompt: true, canColor: false, canAnimate: true };
      const open = { _tag: "open", room: "/public", folder: "/", can, columns: 80, rows: 6 };
      yield* writer.write(JSON.stringify(open) + "\n");
      if (fits) {
        let text = "";
        while (!text.includes('"_tag":"keys"')) text += (yield* reader.pull).join("");
        yield* Fiber.interrupt(host);
      } else {
        const end = yield* Effect.flip(
          Effect.forever(
            Effect.flatMap(reader.pull, (frames) =>
              Effect.die("the receiver said " + frames.join("")),
            ),
          ),
        );
        expect(end.reason._tag).toBe("SocketCloseError");
        yield* Fiber.join(host);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: depth.arbitrary.runs * 3 } },
);

// Plants: let a prompt's own exchange end with the prompt, and the connection is cut. Ask the project again with a new reference, and a
// second exit is saved.
it.effect.prop(
  "RP14 a stop or kill typed in a command's prompt asks first and ends the job once, also when the tab dies with its answer on the way",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const action of ["stop", "kill"] as const)
        for (const end of ["stays", "before", "after"] as const) {
          const at = action + " " + end;
          const net = yield* laptop(draw);
          const { A, f, third, command, connect, link } = net;
          yield* f.fact({ _tag: "released", process: f.name, id: third.to.id });
          yield* register(net);
          const held = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          let cut = 0;
          const hold = Effect.andThen(Deferred.succeed(held, undefined), Deferred.await(release));
          const exchange: typeof link.exchange = (op) =>
            op._tag !== "decideControl" || end === "stays"
              ? link.exchange(op)
              : (end === "before"
                  ? Effect.andThen(hold, link.exchange(op))
                  : Effect.tap(link.exchange(op), () => hold)
                ).pipe(Effect.onInterrupt(() => Effect.sync(() => cut++)));
          connect({ _tag: "live", link: { ...link, exchange } });
          const signals = read(f.ledger, ProcessLedger.SIGNALS);
          const s = yield* command();
          yield* s.resize(100, 13);
          yield* s.see("> ");
          const line = action + " @" + f.name;
          yield* s.send(type(line), enter);
          yield* s.see("? Tab  " + line + " --yes");
          expect(yield* signals, at).toHaveLength(0);
          yield* s.send(key("tab"), enter);
          if (end === "stays") yield* s.see("Ending @" + f.name);
          else {
            yield* Deferred.await(held);
            yield* Fiber.interrupt(s.fiber);
            yield* Fiber.interrupt(s.host);
            expect(cut, at).toBe(0);
            // A catch-up meets the answer that is still on its way.
            yield* A.sync(link);
            yield* Deferred.succeed(release, undefined);
            const next = yield* command();
            yield* next.see("Ending @" + f.name);
            yield* Fiber.interrupt(next.fiber);
          }
          yield* A.sync(link);
          expect(yield* signals, at).toHaveLength(1);
          expect(yield* read(f.ledger, "os/endings"), at).toHaveLength(1);
        }
    }).pipe(Effect.scoped),
  depth,
);

/** The requests a prompt makes on the connection, by the room each names. */
const counted = (link: Extract<Line, { _tag: "live" }>["link"]) => {
  const asked: { tag: string; room: string | undefined; nothing: boolean }[] = [];
  const exchange: typeof link.exchange = (op) => {
    const read =
      "read" in op ? op.read : "request" in op && "read" in op.request && op.request.read;
    asked.push({
      tag: op._tag,
      room: read ? read.room : "pin" in op ? op.pin.room : undefined,
      nothing: op._tag === "page" && op.request.after === op.request.head,
    });
    return link.exchange(op);
  };
  /** The reads that found nothing new. */
  const empty = () => asked.filter(({ nothing }) => nothing).length;
  return { asked, empty, line: { _tag: "live", link: { ...link, exchange } } as const };
};

it.effect.prop(
  "W1 a post shows on every joined prompt with no time passing, and the slow look is there when a wake is lost",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { command, other, wire } = yield* laptop(draw);
      const one = yield* command();
      const two = yield* command();
      yield* joinRoom(one);
      yield* joinRoom(two);
      const read = yield* other.open("/public");
      yield* other.submit(read, delivery("first"), "first" + draw.id);
      for (const s of [one, two]) yield* s.see("#  first" + draw.id);
      // The next wake is lost, and the one after comes three times.
      wire(() => {});
      yield* other.submit(read, delivery("second"), "second" + draw.id);
      yield* Effect.repeat(Effect.yieldNow, { times: 500 });
      expect(times(one, "#  second")).toBe(0);
      yield* TestClock.adjust("10 seconds");
      for (const s of [one, two]) yield* s.see("#  second" + draw.id);
      wire((tell) => [1, 2, 3].forEach(tell));
      yield* other.submit(read, delivery("third"), "third" + draw.id);
      for (const s of [one, two]) yield* s.see("#  third" + draw.id);
      yield* TestClock.adjust("20 seconds");
      for (const s of [one, two])
        for (const word of ["first", "second", "third"])
          expect(times(s, "#  " + word), word).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W6 a burst of posts during one read shows each post once, and at most two reads find nothing",
  {
    ...draws,
    burst: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 30 }))),
  },
  (draw) =>
    Effect.gen(function* () {
      const { command, connect, link, other, wire } = yield* laptop(draw);
      const { line, empty } = counted(link);
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let hold = false;
      let heard = 0;
      wire((tell) => {
        heard++;
        tell();
      });
      connect({
        _tag: "live",
        link: {
          ...line.link,
          exchange: (op) =>
            hold && op._tag === "page"
              ? line.link.exchange(op).pipe(
                  Effect.tap(() => Deferred.succeed(held, undefined)),
                  Effect.tap(() => Deferred.await(release)),
                )
              : line.link.exchange(op),
        },
      });
      const s = yield* command();
      yield* joinRoom(s);
      const read = yield* other.open("/public");
      const before = empty();
      hold = true;
      yield* other.submit(read, delivery("0"), "word0.");
      yield* Deferred.await(held).pipe(
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die("never woke") }),
        TestClock.withLive,
      );
      const asked = heard;
      for (let i = 1; i <= draw.burst; i++) {
        yield* other.submit(read, delivery(String(i)), "word" + i + ".");
        yield* Effect.repeat(Effect.yieldNow, { until: () => heard >= asked + i });
      }
      yield* Effect.repeat(Effect.yieldNow, { times: 500 });
      hold = false;
      yield* Deferred.succeed(release, undefined);
      yield* s.see("#  word" + draw.burst + ".");
      yield* Effect.repeat(Effect.yieldNow, { times: 3000 });
      for (let i = 0; i <= draw.burst; i++) expect(times(s, "#  word" + i + "."), "" + i).toBe(1);
      expect(empty() - before).toBeLessThanOrEqual(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W8 a wake reaches the tabs in its room alone, on one connection, and a closed tab hears nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, command, connect, link, links, other, wakes } = yield* laptop(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      const { asked, line } = counted(link);
      connect(line);
      const dials = links.length;
      const near = [yield* command(f.path), yield* command(f.path)];
      const far = yield* command();
      for (const s of [...near, far]) yield* joinRoom(s);
      asked.length = 0;
      const read = yield* other.open(f.path);
      yield* other.submit(read, delivery("near"), "near" + draw.id);
      for (const s of near) yield* s.see("#  near" + draw.id);
      yield* Effect.repeat(Effect.yieldNow, { times: 500 });
      expect(new Set(asked.map(({ room }) => room))).toEqual(new Set([read.room]));
      expect(links).toHaveLength(dials);
      expect(wakes.size).toBe(3);
      for (const s of [...near, far]) {
        yield* s.send(key("d", undefined, true));
        yield* Fiber.join(s.host);
      }
      expect(wakes.size).toBe(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W9 an idle joined prompt makes the same few requests with wakes as without",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const idle = Effect.fnUntraced(function* (deaf: boolean) {
        const { command, connect, link, wire } = yield* laptop(draw);
        if (deaf) wire(() => {});
        const { asked, line } = counted(link);
        connect(line);
        yield* joinRoom(yield* command());
        asked.length = 0;
        for (let i = 0; i < 6; i++) {
          yield* TestClock.adjust("10 seconds");
          yield* Effect.repeat(Effect.yieldNow, { times: 1000 });
        }
        return asked.map(({ tag }) => tag);
      });
      const quiet = yield* idle(true);
      expect(yield* idle(false)).toEqual(quiet);
      // Six slow looks, each a handful of requests. That is 24 today.
      expect(quiet.length).toBeGreaterThanOrEqual(6);
      expect(quiet.length).toBeLessThanOrEqual(60);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W10 a connection that comes back makes each joined prompt look once, one after the other",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { command, connect, link, other, wakes, wire } = yield* laptop(draw);
      const tabs = [yield* command(), yield* command(), yield* command()];
      for (const s of tabs) yield* joinRoom(s);
      // The post is made while this laptop is away, so its wake never comes.
      connect({ _tag: "away" });
      wire(() => {});
      yield* other.submit(yield* other.open("/public"), delivery("away"), "away" + draw.id);
      const { asked, line } = counted(link);
      connect(line);
      for (const wake of wakes) wake();
      yield* tabs[0]!.see("#  away" + draw.id);
      yield* Effect.repeat(Effect.yieldNow, { times: 1000 });
      expect(tabs.map((s) => times(s, "#  away"))).toEqual([1, 0, 0]);
      const each = asked.length;
      yield* TestClock.adjust("1 second");
      for (const s of tabs)
        yield* s.see("#  away" + draw.id).pipe(Effect.when(Effect.succeed(s !== tabs[0])));
      yield* Effect.repeat(Effect.yieldNow, { times: 1000 });
      expect(tabs.map((s) => times(s, "#  away"))).toEqual([1, 1, 1]);
      expect(asked).toHaveLength(3 * each);
    }).pipe(Effect.scoped),
  depth,
);
