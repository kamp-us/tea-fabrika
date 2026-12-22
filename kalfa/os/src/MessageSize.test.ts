// Z1 to Z18: a message has a size limit, 200,000 bytes of its saved JSON unless a setting says otherwise. It holds on every way in, before
// anything is saved. Work its sender already saved is answered once, with a small refusal that carries none of the message.
import { expect, it } from "@effect/vitest";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Layer, Queue, Result, Schema } from "effect";

import { connect } from "./Connection.ts";
import { setup } from "./Fabsh.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { bytesOf, mostBytes, oversize } from "./MessageSize.ts";
import { delivery } from "./node.test-support.ts";
import { history } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { issue, network, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { mail } from "./RoutingLedger.ts";
import { id, lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const LIMIT = 200_000;
const bytes = (value: Schema.Json) => new TextEncoder().encode(JSON.stringify(value)).length;
/** Characters that JSON keeps in one, two, three and six bytes. */
const inputs = {
  ...draws,
  text: Arbitrary.schema(Schema.Literals(["x", "ğ", "名", "\u0001"])),
  under: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  over: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50_000 }))),
};
/** What a test sends besides its draw: one byte over and far over, in plain letters. */
const fixed = [
  { text: "x", over: 1 },
  { text: "x", over: 300_000 },
] as const;
/** `make(text)` counting exactly `size` bytes as saved. */
const sized = <A extends Schema.Json>(make: (text: string) => A, size: number, text: string): A => {
  const room = size - bytes(make(""));
  const each = bytes(text) - 2;
  const value = make(text.repeat(Math.floor(room / each)) + "x".repeat(room % each));
  if (bytes(value) !== size) throw new Error("wrong size");
  return value;
};
const plain = (text: string) => ({ _tag: "work", text });
const reasonOf = <A, E extends { readonly reason: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.match(effect, { onFailure: (error) => error.reason, onSuccess: () => "sent" });

// Plant: count characters, and it is red on the wide ones; check after the first write, and it is red on the rows.
it.effect.prop(
  "Z1 a message over the limit is refused on every direct way in and leaves no row, and one at the limit is accepted",
  inputs,
  ({ text, under, over, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const version = "version" + draw.word;
      const { to } = yield* f.start("public", "text", version);
      const first = yield* f.run(f.p.submit(to, delivery("first"), plain("first")));
      if (first._tag !== "accepted") throw new Error("not accepted");
      const bound = yield* f.p
        .bind("text", version, delivery(first.entry), plain("first"))
        .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
      const fits = sized(plain, LIMIT - under, text);
      const ways = {
        submit: (local: Program.DeliveryId, message: Schema.Json) =>
          reasonOf(f.run(f.p.submit(to, local, message))),
        send: (local: Program.DeliveryId, message: Schema.Json) =>
          reasonOf(f.run(f.p.send({ name: to.name, id: to.id }, local, message))),
        answer: (local: Program.DeliveryId, message: Schema.Json) =>
          reasonOf(bound.answer(local, message)),
      };
      for (const [name, way] of Object.entries(ways)) {
        const before = yield* history(f.ledger);
        const local = delivery(name + draw.id);
        for (const each of [{ text, over }, ...fixed])
          expect(yield* way(local, sized(plain, LIMIT + each.over, each.text)), name).toBe(
            "too-large",
          );
        expect(yield* history(f.ledger), name + " leaves no row").toEqual(before);
        // The refused id was never used, so the same send can go out again with a smaller message.
        expect(yield* way(local, fits), name).toBe("sent");
        expect((yield* history(f.ledger)).length, name).toBeGreaterThan(before.length);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: fail the step instead of saving the refusal, and it is red: the sender stops.
it.effect.prop(
  "Z2 a program that sends a message over the limit is told as for any message its receiver does not take, once, and goes on",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const target = Process.Name.make("sink");
      const answers = yield* Queue.unbounded<string>();
      const sink = Program.make("sink").pipe(Program.inputs(Schema.Json, () => Effect.void));
      const relay = Program.make("relay").pipe(
        Program.inputs(Schema.Int, function* (size) {
          const sent = yield* Effect.result(Process.send(target, sized(plain, size, text)));
          yield* Queue.offer(answers, Result.isFailure(sent) ? sent.failure._tag : "sent");
        }),
      );
      const programs = [relay, sink];
      const { runner, computer: place, p, ledger } = yield* lab(draw, programs);
      const registry = yield* ProcessLedger.recover({ programs, place, sendFrom: p.sendFrom }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
      const room = "public";
      const name = Process.Name.make("relay");
      yield* registry.start({ name: target, program: sink, room }, { id: "sink" });
      yield* registry.start({ name, program: relay, room }, { id: "relay" });
      for (const [i, [size, answer]] of (
        [
          [LIMIT + over, "NoProcess"],
          [LIMIT, "sent"],
        ] as const
      ).entries()) {
        yield* runner.append("inbox/relay", EntryId.make("m" + i), {
          type: "message",
          body: size,
        });
        expect(yield* Queue.take(answers)).toBe(answer);
      }
      const saved = yield* read(ledger);
      expect(saved.map((row) => row.body)).toMatchObject([
        { decision: { _tag: "refused", reason: "invalid" } },
        { decision: { _tag: "accepted" } },
      ]);
      expect(bytes(saved[0]!.body), "the refusal carries none of the message").toBeLessThan(2_000);
      expect(yield* read(ledger, "inbox/sink")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: check after the queue is written, and it is red on the rows; answer queued work with a failure, and it is red: the sync stops.
it.effect.prop(
  "Z3 a message over the limit never enters the queue to another computer, and one queued before the limit is answered once while later ones arrive",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const { f, a, A, first, last, left, one, two, third, project, open, send, input, status } =
        yield* network(draw);
      const large = sized(plain, LIMIT + over, text);
      for (const [owner, to] of [
        [first, one.to],
        [last, two.to],
        [project, third.to],
      ] as const) {
        const before = yield* history(a.ledger);
        const tried = issue(A, A.send(owner, { ...input(to), message: large }));
        expect(yield* reasonOf(tried)).toBe("too-large");
        expect(yield* history(a.ledger), "leaves no row").toEqual(before);
      }
      // An older build queued these.
      const { runner: queue } = yield* stamped(Context.make(Ledger, a.ledger), [left.sender]);
      const queued = [
        [project, third.to, "old-project"],
        [last, two.to, "old-person"],
      ] as const;
      for (const [owner, to, local] of queued)
        yield* mail(queue).put("outgoing", {
          call: {
            origin: first,
            owner,
            send: { issuer: left.issuer, local: delivery(local) },
            senders: [left.sender],
            to,
            message: large,
          },
        });
      const later = delivery("later" + draw.word);
      expect(yield* send(A, project, third.to, later)).toMatchObject({ _tag: "waiting" });
      const link = yield* open(a);
      yield* A.sync(link);
      for (const [, , local] of queued)
        expect(yield* status(A, delivery(local))).toEqual({
          _tag: "decided",
          decision: { _tag: "refused", reason: "invalid" },
        });
      expect(yield* status(A, later)).toMatchObject({ decision: { _tag: "accepted" } });
      const settled = [yield* history(a.ledger), yield* history(f.ledger)];
      yield* A.sync(link);
      expect([yield* history(a.ledger), yield* history(f.ledger)], "never again").toEqual(settled);
      for (const row of settled[1]!) expect(bytes(row.body)).toBeLessThan(LIMIT);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: check the words after the post is prepared, and it is red on the rows.
it.effect.prop(
  "Z4 a post over the limit is refused at the prompt and leaves no row, and one at the limit is posted",
  inputs,
  ({ text, under, over, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const prompt = yield* f.run(f.p.fabsh({}).prompt("/public"));
      const words = (size: number) => "#" + sized((x) => x, size, text);
      const before = yield* history(f.ledger);
      for (const by of new Set([over, ...fixed.map((each) => each.over)]))
        expect(yield* prompt.line(words(LIMIT + by), delivery("over" + by))).toMatchObject(
          tooLarge(LIMIT + by),
        );
      expect(yield* history(f.ledger)).toEqual(before);
      expect(f.postContent.keys()).toEqual([]);
      expect(yield* prompt.line(words(LIMIT - under), delivery("fits"))).toMatchObject({
        _tag: "accepted",
      });
    }).pipe(Effect.scoped),
  depth,
);

const tooLarge = (size: number) => ({
  _tag: "refused",
  fault: {
    code: "too-large",
    explanation: `This message is too large: ${Math.ceil(size / 1000)} KB. The limit is 200 KB. Nothing was sent.`,
  },
});

// Plant: measure the message and not the line, and it is red on the line whose spaces the message drops.
it.effect.prop(
  "Z5 a line over the limit is refused at the prompt with its size and the limit, and leaves no row",
  { ...inputs, padded: Arbitrary.schema(Schema.Boolean) },
  ({ over, padded, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const prompt = yield* f.prompt();
      const line = (size: number) =>
        sized(
          (x) =>
            padded
              ? "@after check" + " ".repeat(x.length) + " --commit c1"
              : "@after check --commit c" + x,
          size,
          "x",
        );
      // The saved message is a few bytes longer than a line without spaces to drop.
      const before = yield* history(f.ledger);
      for (const by of new Set([over, ...fixed.map((each) => each.over)]))
        expect(yield* prompt.line(line(LIMIT + by), delivery("over" + by))).toMatchObject(
          tooLarge(LIMIT + by),
        );
      // This line fits, and the message it makes does not.
      if (!padded)
        expect(yield* prompt.line(line(LIMIT), delivery("whole"))).toMatchObject({
          fault: {
            code: "too-large",
            explanation: expect.stringContaining("The limit is 200 KB. Nothing was sent."),
          },
        });
      expect(yield* history(f.ledger)).toEqual(before);
      expect(yield* prompt.line(line(LIMIT - 100), delivery("fits"))).toMatchObject({
        _tag: "accepted",
      });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: check the size at the prompt before use, and it is red.
it.effect.prop(
  "Z17 a line over the limit from a sender without use of the room is denied, as a small one is, and never says the size",
  { ...draws, over: inputs.over },
  ({ over, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const room = "team" + draw.word;
      yield* f.add("public", room, room, "own");
      yield* f.setup(room);
      yield* f.grant(room, "reader");
      yield* f.grant(room, "user");
      const { to } = yield* f.register("team", f.pair.registration, room);
      const local = (at: string, alias: string) =>
        at === room && alias === "after" ? { ...f.binding, to } : undefined;
      const prompt = yield* f.prompt("/public/" + room, { local });
      expect(yield* prompt.line("@after check --commit c1", delivery("may"))).toMatchObject({
        _tag: "accepted",
      });
      yield* f.grant(room, "user", f.them, "Delete");
      const before = yield* history(f.ledger);
      const line = (size: number) => sized((x) => "@after check --commit c" + x, size, "x");
      // The second line fits, and the message it makes does not.
      for (const size of [LIMIT + over, LIMIT]) {
        const reply = yield* prompt.line(line(size), delivery("large" + size));
        expect(reply).toMatchObject({ _tag: "refused", fault: { code: "denied" } });
        expect(JSON.stringify(reply)).not.toContain("too large");
      }
      expect(yield* history(f.ledger)).toEqual(before);
      expect(yield* prompt.line(line(100), delivery("small"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: raise the most a setting may ask for, and it is red.
it.effect.prop(
  "Z18 a program that keeps each message whole still answers the next one after two of the most bytes a setting allows",
  { ...draws, text: inputs.text },
  ({ text, ...draw }) =>
    Effect.gen(function* () {
      const Kept = State.make("kept", { schema: Schema.Json, defaultValue: () => "" });
      const answers = yield* Queue.unbounded<number>();
      const keeper = Program.make("keeper").pipe(
        Program.inputs(Schema.Json, function* (message) {
          yield* Kept.set(message);
          yield* Queue.offer(answers, bytes(message));
        }),
      );
      const programs = [keeper];
      const f = yield* lab(draw, programs);
      const registry = yield* ProcessLedger.recover({
        programs,
        place: f.computer,
        sendFrom: f.p.sendFrom,
      }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, f.runner),
      );
      const name = Process.Name.make("keeper");
      yield* registry.start({ name, program: keeper, room: "public" }, { id: "keeper" });
      for (const [i, message] of [
        sized(plain, mostBytes, text),
        sized(plain, mostBytes, "y"),
        "small",
      ].entries()) {
        yield* f.runner.append("inbox/keeper", EntryId.make("m" + i), {
          type: "message",
          body: message,
        });
        expect(yield* Queue.take(answers)).toBe(bytes(message));
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plant: fail the send instead of saving the refusal, and it is red: the flow stops on the same action each time it runs.
it.effect.prop(
  "Z6 a script's saved send over the limit is refused once and its next send arrives",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const process = Effect.fnUntraced(function* (alias: string, parent?: Schema.JsonObject) {
        const name = Process.Name.make(alias);
        const key = id();
        const life = {
          id: key,
          process: name,
          journal: name + "#" + key,
          program: "text",
          place: f.computer,
          ...(parent ? { parent } : {}),
        };
        const starting = {
          ...life,
          _tag: "starting",
          room: "public",
          shutdown: 5,
          request: JSON.stringify([parent?.["id"] ?? "app", alias]),
          ...(parent ? {} : { role: "flow" }),
        };
        for (const body of [starting, { ...life, _tag: "started", pid: crypto.randomUUID() }])
          yield* f.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
            type: body._tag,
            body,
          });
        return { name, id: key, room: "public", computer: f.computer };
      });
      const flow = yield* process("flow");
      const to = yield* process("step", {
        process: flow.name,
        pid: crypto.randomUUID(),
        id: flow.id,
      });
      const metadata = { identity: { _tag: "stamped", senders: [f.guest] } };
      const action = (local: string, size: number) => ({
        to,
        local: delivery(local),
        message: sized(plain, size, text),
        metadata,
      });
      const actions = [action("large", LIMIT + over), action("fits", LIMIT)];
      // A flow runs all its saved sends again when it comes back.
      for (const _ of [1, 2])
        for (const next of actions) yield* f.p.scripts.dispatch(flow.id, next);
      expect((yield* read(f.ledger)).map((row) => row.body)).toMatchObject([
        { decision: { _tag: "refused", reason: "invalid" } },
        { decision: { _tag: "accepted" } },
      ]);
      expect(yield* read(f.ledger, "inbox/step")).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: send the new reason over the connection, and it is red: an older computer cannot read it, and its connection ends.
it.effect.prop(
  "Z8 a connected computer that does not check the size itself gets an answer every build can read, and keeps its connection",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const { f, a, third, open, input } = yield* network(draw);
      const link = yield* open(a);
      const before = yield* history(f.ledger);
      for (const each of [{ text, over }, ...fixed]) {
        const message = sized(plain, LIMIT + each.over, each.text);
        expect(yield* link.submit({ ...input(third.to), message })).toEqual({
          _tag: "failed",
          reason: "invalid",
        });
      }
      expect(yield* history(f.ledger), "leaves no row").toEqual(before);
      expect(yield* link.submit(input(third.to))).toMatchObject({ _tag: "accepted" });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: round the size down or to the nearest, and it is red on the sentence; refuse at the limit, and it is red on the first line.
it.effect.prop(
  "Z9 a message of exactly the limit passes and one byte more is refused, and the size a sender reads is always more than the limit beside it",
  {
    text: inputs.text,
    limit: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: LIMIT }))),
    over: inputs.over,
  },
  ({ text, limit, over }) =>
    Effect.sync(() => {
      const message = (size: number) => sized(plain, size, text);
      expect(oversize(message(LIMIT))).toBeUndefined();
      expect(oversize(message(LIMIT + 1))).toBe(
        "This message is too large: 201 KB. The limit is 200 KB. Nothing was sent.",
      );
      for (const most of [limit, 100, 999, 1_000, 1_001, LIMIT - 1, LIMIT]) {
        expect(oversize(message(most), most)).toBeUndefined();
        for (const size of [most + 1, most + over, most + 1_000_000]) {
          const said = [...oversize(message(size), most)!.matchAll(/([\d.]+) KB/gu)].map((found) =>
            Number(found[1]),
          );
          expect(said[0]).toBeGreaterThan(said[1]!);
        }
      }
    }),
  depth,
);

// Plant: check the size when a post is read or sent again, and it is red.
it.effect.prop(
  "Z10 a post saved before the limit was lowered still reads, and sending it again finds its receipt",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const words = text.repeat(over);
      const client = (limit?: number) =>
        projectPosts(
          f.runner,
          f.computer,
          { _tag: "project", project: f.project, root: f.root },
          [f.guest],
          f.postContent,
          {},
          undefined,
          limit,
        ).client;
      const read = yield* f.run(client().open("/public"));
      const first = yield* f.run(client(LIMIT * 6).submit(read, f.local, words));
      expect(first).toMatchObject({ _tag: "posted" });
      const lower = client(bytesOf(words) - 1);
      expect(yield* f.run(lower.submit(read, f.local, words))).toEqual(first);
      expect(yield* f.run(lower.read("public"))).toMatchObject([{ _tag: "posted", words }]);
      expect(yield* reasonOf(f.run(lower.submit(read, delivery("new"), words)))).toBe("too-large");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: give the connection the new reason, skip the project's own check of the words, or lose the project's limit on the way to it.
it.effect.prop(
  "Z12 a post over the project's limit from a computer that does not check it ends once as not posted, keeps none of its words, and the same connection posts the next one",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const { f, a, A } = yield* network(draw);
      const limit = 1_000;
      const low = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer, messageBytes: limit },
        f.root,
        f.programs,
      );
      const saved = yield* a.home.saved;
      const link = yield* connect(yield* wire(low), saved, yield* a.home.signer(saved));
      const { posts } = A.remote(link);
      const room = yield* posts.open("/public");
      const large = sized((x) => x, limit + over, text);
      expect(yield* reasonOf(posts.submit(room, delivery("large"), large))).toBe("invalid");
      expect(yield* posts.submit(room, delivery("next"), "next")).toMatchObject({ _tag: "posted" });
      yield* A.sync(link);
      const settled = yield* history(f.ledger);
      expect(yield* posts.read("public")).toMatchObject([
        { _tag: "posted", words: "next" },
        { _tag: "notPosted", send: { local: "large" } },
      ]);
      expect(JSON.stringify([settled, yield* history(a.ledger)])).not.toContain(
        JSON.stringify(large).slice(1, -1),
      );
      yield* A.sync(link);
      expect(yield* history(f.ledger), "never again").toEqual(settled);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: check the size again for a call that is already queued, and it is red.
it.effect.prop(
  "Z13 a message queued before the limit was lowered is not refused when it is sent or asked for again, on a laptop or on the project",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const { f, a, b, A, B, P, left, last, two, third, project, open, input, mounts } =
        yield* network(draw);
      const message = sized(plain, 1_000 + over, text);
      const limit = { messageBytes: 1_000 };
      const queued = { ...input(third.to), message };
      expect(yield* issue(A, A.send(project, queued))).toMatchObject({ _tag: "waiting" });
      const laptop = routing({
        ledger: a.ledger,
        computer: { project: f.project, place, ...limit },
        root: left.issuer,
        programs: f.programs,
        binding: left,
        inputs: [],
        mounts,
        senders: [left.sender],
      });
      expect(yield* issue(laptop, laptop.send(project, queued))).toMatchObject({ _tag: "waiting" });
      const fresh = { ...queued, local: delivery("fresh") };
      expect(yield* reasonOf(issue(laptop, laptop.send(project, fresh)))).toBe("too-large");
      yield* laptop.sync(yield* open(a));
      expect(yield* issue(laptop, laptop.status(f.local))).toMatchObject({
        decision: { _tag: "accepted" },
      });

      const down = { ...input(two.to, delivery("down")), message };
      expect(yield* issue(P, P.send(last, down))).toMatchObject({ _tag: "waiting" });
      const computer = { project: f.project, place: f.computer, ...limit };
      const lower = routing({
        ledger: f.ledger,
        computer,
        root: f.root,
        programs: f.programs,
        host: yield* projectHost(f.ledger, computer, f.root, f.programs),
        senders: [f.host],
      });
      expect(yield* issue(lower, lower.status(down.local))).toMatchObject({ _tag: "waiting" });
      yield* B.sync(yield* open(b));
      expect(yield* issue(lower, lower.status(down.local))).toMatchObject({
        decision: { _tag: "accepted" },
      });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the refusal unsaved, and it is red: every pull meets the same call again.
it.effect.prop(
  "Z14 a message over the limit that the project itself queued for a person's computer is answered once, on that computer's first pull",
  inputs,
  ({ text, over, ...draw }) =>
    Effect.gen(function* () {
      const { f, b, B, P, last, two, project, open, input } = yield* network(draw);
      const { runner: queue } = yield* stamped(Context.make(Ledger, f.ledger), [f.host]);
      // An older build queued this, and stopped before it was handed on.
      yield* mail(queue).put("outgoing", {
        call: {
          origin: project,
          owner: last,
          send: { issuer: f.root, local: delivery("old") },
          senders: [f.host],
          to: two.to,
          message: sized(plain, LIMIT + over, text),
        },
      });
      const next = input(two.to, delivery("next"));
      expect(yield* issue(P, P.send(last, next))).toMatchObject({ _tag: "waiting" });
      const link = yield* open(b);
      yield* B.sync(link);
      const answers = (yield* read(f.ledger, "os/answers")).map((row) => row.body);
      expect(answers).toMatchObject([
        { call: { send: { local: "old" } }, decision: { _tag: "refused", reason: "invalid" } },
      ]);
      expect(yield* issue(P, P.status(next.local))).toMatchObject({
        decision: { _tag: "accepted" },
      });
      const settled = yield* history(f.ledger);
      yield* B.sync(link);
      expect(yield* history(f.ledger), "never again").toEqual(settled);
    }).pipe(Effect.scoped),
  depth,
);
