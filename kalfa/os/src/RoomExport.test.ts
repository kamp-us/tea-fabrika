import { expect, it } from "@effect/vitest";
import { ProjectId, type Sender } from "@kalfa/identity";
import { type Entry, Ledger, Position, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import {
  Arbitrary,
  Clock,
  Context,
  Deferred,
  Effect,
  Equal,
  Fiber,
  Logger,
  Option,
  Queue,
  References,
  Result,
  Scheduler,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { RoomPublication } from "./ExportRows.ts";
import { bare } from "./Given.test-support.ts";
import { setup as mentions } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { builds, decisions, jobIds, setup as jobs, Told } from "./RoomFlow.test-support.ts";
import { shared, stepDecision, type Rooms } from "./RoomFlow.ts";
import { network, wire } from "./Routing.test-support.ts";
import { type JobQuery, type Outcome } from "./RoutingLedger.ts";
import { accessReads, counted, id, lab, read, wrap } from "./Send.test-support.ts";
import { digest, type SendFailed } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const formats = ["jsonl", "text"] as const;
const choice = { format: "jsonl", includeMine: false } as const;
const parse = (body: string) =>
  body === ""
    ? []
    : body
        .split("\n")
        .slice(0, -1)
        .map((line) => Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(line));

const setup = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw);
  const content = memoryContent();
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const build = (ledger = f.runner, store = content) =>
    projectPosts(ledger, f.computer, origin, [f.guest], store).client;
  const posts = build();
  const pin = yield* f.run(posts.open("/public"));
  return { ...f, build, content, posts, pin };
});

it.effect.prop(
  "E2 both files follow the permitted ledger prefix across pages and preserve repeats",
  { ...inputs, words: Arbitrary.array(inputs.text, { maxLength: 7 }) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { posts, run, pin } = f;
      const paged = f.build(
        wrap(f.runner, (tx) => ({
          ...tx,
          read: (name, after) => tx.read(name, after, { limit: draw.order ? 1 : 2 }),
        })),
      );
      const expected: string[] = [];
      for (const words of [[], [...draw.words, draw.text, draw.text]]) {
        for (const text of words) {
          yield* run(posts.submit(pin, delivery("p" + expected.length), text));
          expected.push(text);
        }
        const before = yield* history(f.ledger);
        const json = yield* run(paged.exportRoom(pin, choice));
        const text = yield* run(posts.exportRoom(pin, { ...choice, format: "text" }));
        expect(json.through).toEqual(text.through);
        expect(text.body).toContain(json.through);
        const rows = parse(json.body);
        expect(rows.map((r) => r.text)).toEqual(expected);
        expect(new Set(rows.map((r) => r.occurrence)).size).toBe(expected.length);
        expect(json.through).toContain(String(rows.at(-1)?.occurrence ?? "empty"));
        const lines = text.body.split("\n").slice(1, -1);
        expect(lines).toHaveLength(rows.length);
        for (const [i, row] of rows.entries()) {
          expect(lines[i]).toContain(String(row.occurrence));
          expect(lines[i]).toContain(JSON.stringify(expected[i]).slice(1, -1));
        }
        expect(yield* history(f.ledger)).toEqual(before);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E3 broken pages, stamps, receipts or live content release nothing, deleted words stay gone",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { posts, run, pin, runner, build, content, local, root } = yield* setup(draw);
      yield* run(posts.submit(pin, local, draw.text));
      yield* run(posts.submit(pin, delivery("second"), "other"));
      expect((yield* run(posts.exportRoom(pin, choice))).body).toContain("unique-sentinel-");
      const rooms = "os/rooms/public";
      for (const format of formats) {
        const read = (client: typeof posts) =>
          run(client.exportRoom(pin, { format, includeMine: false }));
        for (const stream of [rooms, "os/post-decisions", "os/post-prepared"]) {
          for (const fault of ["gap", "end", "stuck", "wrong", "stamp", "link"]) {
            const ledger = wrap(runner, (tx) => ({
              ...tx,
              read: (name, after, options) => {
                if (name !== stream) return tx.read(name, after, options);
                const page = tx.read(name, after, { limit: 1 });
                if (fault === "end") return { ...page, next: Option.none() };
                if (fault === "stuck") return { ...page, next: Option.some(after) };
                return {
                  ...page,
                  entries: page.entries.map((row) => ({
                    ...row,
                    ...(fault === "gap" ? { revision: Revision.make(row.revision + 1) } : {}),
                    ...(fault === "wrong" ? { stream: "another" } : {}),
                    ...(fault === "stamp" ? { metadata: {} } : {}),
                    ...(fault === "link" ? { position: Position.make(row.position + 1) } : {}),
                  })),
                };
              },
            }));
            if (fault === "link" && stream !== rooms) continue;
            yield* Effect.flip(read(build(ledger)));
          }
        }
        for (const words of [undefined, "altered", "other"]) {
          const error = yield* Effect.flip(read(build(runner, { ...content, get: () => words })));
          expect(JSON.stringify(error)).not.toContain("unique-sentinel");
        }
      }
      yield* run(posts.remove(pin.room, { issuer: root, local }));
      for (const format of formats)
        expect(
          JSON.stringify(yield* run(posts.exportRoom(pin, { ...choice, format }))),
        ).not.toContain("unique-sentinel");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E4 only this reader's chosen replies affect the point and text is safe and complete",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      const pa = yield* open(a);
      const pb = yield* open(b);
      const posts = A.remote(pa).posts;
      const pin = yield* posts.open("/public");
      const text = draw.text + "\u001b[2J\n\r\u0000" + "界".repeat(180);
      yield* posts.submit(pin, delivery("start"), text);
      const read = (includeMine: boolean) =>
        Effect.forEach(formats, (format) => posts.exportRoom(pin, { format, includeMine }));
      const before = yield* read(true);
      const other = B.remote(interrupt(pb, "post", false).link).posts;
      const otherPin = yield* other.open("/public");
      yield* other.submit(otherPin, delivery("other"), "private-other");
      yield* B.sync(pb);
      expect(yield* read(true)).toEqual(before);
      const lost = A.remote(interrupt(pa, "post", false).link).posts;
      yield* lost.submit(pin, f.local, "private-mine");
      yield* A.sync(pa);
      expect(yield* read(false)).toEqual(before);
      const mine = yield* read(true);
      expect(mine[0]!.through).not.toBe(before[0]!.through);
      expect(mine[0]!.through).toBe(mine[1]!.through);
      yield* posts.submit(pin, delivery("last"), "done");
      const [json, plain] = yield* read(true);
      expect(parse(json!.body)).toMatchObject([
        { _tag: "post", text },
        { _tag: "reply" },
        { _tag: "post", text: "done" },
      ]);
      expect(plain!.body).toContain(JSON.stringify(text).slice(1, -1));
      expect(plain!.body).not.toContain("\u001b");
      for (const file of [json, plain]) {
        expect(JSON.stringify(file)).not.toMatch(
          /private-|fingerprint|senders|identity|grant|metadata|position/u,
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E5 release checks the same access period and contributing words while independent appends wait",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { run, posts, grant, room, them, path } = f;
      yield* f.add("public", room, path.slice(8), "own");
      yield* f.setup(room);
      for (const relation of ["reader", "writer"]) yield* grant(room, relation);
      const role = "role:" + room + "/team";
      const roleGrant = (relation: string, subject: string, type = "Write") =>
        f.send(Permissions.STREAM, { type, body: { object: role, relation, subject } });
      yield* roleGrant("owner", f.me, "First");
      yield* grant(room, "readRole", role);
      let n = 0;
      for (const format of formats) {
        for (const change of ["append", "alternate", "delete", "restore", "revoke"]) {
          const pin = yield* run(posts.open(path));
          const local = delivery("item" + n++);
          yield* run(posts.submit(pin, local, draw.text));
          const value = { format, includeMine: draw.order };
          const expected = yield* run(posts.exportRoom(pin, value));
          const between = Effect.gen(function* () {
            if (change === "append")
              return yield* run(posts.submit(pin, delivery("later" + n), "later"));
            if (change === "delete")
              return yield* run(posts.remove(room, { issuer: f.root, local }));
            if (change === "alternate") yield* roleGrant("member", them);
            yield* grant(room, "reader", them, "Delete");
            if (change !== "revoke") yield* grant(room, "reader");
            if (change === "alternate") yield* roleGrant("member", them, "Delete");
          });
          let checks = 0;
          const reader = f.build(
            Ledger.of({
              ...f.runner,
              transaction: (step) =>
                Effect.suspend(() => (checks++ === 1 ? Effect.orDie(between) : Effect.void)).pipe(
                  Effect.andThen(f.runner.transaction(step)),
                ),
            }),
          );
          const output = run(reader.exportRoom(pin, value));
          if (change === "append" || change === "alternate")
            expect(yield* output).toEqual(expected);
          else yield* Effect.flip(output);
          if (change === "revoke") yield* grant(room, "reader");
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E6 verified prompts bind one attempt, keep the pin and forget private consent",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, left, right, host, open } = yield* network(draw);
      const link = yield* open(a);
      const posts = A.remote(link).posts;
      const pin = yield* posts.open("/public");
      const pending = A.remote(interrupt(link, "post", false).link).posts;
      yield* pending.submit(pin, f.local, draw.text);
      yield* A.sync(link);
      const op = { _tag: "exportRoom", read: pin, choice, attempt: crypto.randomUUID() } as const;
      for (const patch of [
        { project: ProjectId.make("other") },
        { computer: Process.Place.make("other") },
        { room: "bin" },
        { route: ["root"] as const },
        { since: Position.make(pin.since + 1) },
        { readers: [...pin.readers, ...pin.readers] as const },
      ])
        expect(yield* host.exchange(left, { ...op, read: { ...pin, ...patch } })).toMatchObject({
          _tag: "failed",
        });
      for (const patch of [{ rows: [] }, { recipient: f.owner }, { path: "elsewhere" }]) {
        const forged = { ...op, ...patch };
        expect(yield* host.exchange(left, forged)).toMatchObject({ _tag: "failed" });
      }
      expect(yield* host.exchange(right, op)).toMatchObject({ _tag: "failed" });
      yield* Effect.flip(B.remote(link).posts.exportRoom(pin, choice));
      yield* Effect.flip(A.remote(yield* open(b)).posts.exportRoom(pin, choice));
      let previous: Outcome | undefined;
      let replay = false;
      let delay = false;
      const arrived = yield* Deferred.make<void>();
      const proceed = yield* Deferred.make<void>();
      const remote = A.remote({
        ...link,
        exchange: (request) =>
          Effect.gen(function* () {
            if (request._tag !== "exportRoom") return yield* link.exchange(request);
            if (replay && previous) return previous;
            const result = yield* link.exchange(request);
            previous = result;
            if (delay) {
              delay = false;
              yield* Deferred.succeed(arrived, undefined);
              yield* Deferred.await(proceed);
            }
            return result;
          }),
      });
      const p = yield* f.run(f.p.fabsh({ remote }).prompt("/public"));
      const before = yield* history(f.ledger);
      expect(parse((yield* p.exportHistory("jsonl", true)).body)).toMatchObject([
        { _tag: "reply" },
      ]);
      replay = true;
      yield* Effect.flip(p.exportHistory("jsonl"));
      replay = false;
      expect((yield* p.exportHistory("jsonl")).body).toBe("");
      delay = true;
      const late = yield* Effect.forkScoped(Effect.result(p.exportHistory("jsonl", true)));
      yield* Deferred.await(arrived);
      expect((yield* p.exportHistory("jsonl")).body).toBe("");
      yield* Deferred.succeed(proceed, undefined);
      expect((yield* Fiber.join(late))._tag).toBe("Failure");
      const once = p.exportHistory("jsonl", true);
      expect(parse((yield* once).body)).toHaveLength(1);
      yield* Effect.flip(once);
      const closed = yield* Effect.scoped(f.run(f.p.fabsh({ remote }).prompt("/public")));
      yield* Effect.flip(closed.exportHistory("jsonl", true));
      expect(yield* history(f.ledger)).toEqual(before);
      yield* f.revoke;
      yield* Effect.flip(p.exportHistory("text"));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E4 private mention results follow each contributor and uninterrupted detail access",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      const grant = (action: "Write" | "Delete") => f.grant(f.room, "reader", f.them, action);
      yield* grant("Write");
      yield* f.start("scoped", f.room);
      const mixed = yield* f.session([f.guest, f.host]);
      const contributor = yield* f.session([f.host]);
      const stranger = yield* f.session([yield* f.summon]);
      const { request } = yield* mixed.post("@scoped @unknown" + draw.text);
      const exportBoth = (session: typeof mixed, includeMine = true) =>
        session.run(
          Effect.gen(function* () {
            const pin = yield* session.client.open("/public");
            return yield* Effect.forEach(formats, (format) =>
              session.client.exportRoom(pin, { format, includeMine }),
            );
          }),
        );
      const publicFiles = yield* exportBoth(f, false);
      expect(yield* exportBoth(stranger)).toEqual(publicFiles);
      yield* f.settle(request);
      const files = yield* exportBoth(f);
      const replies = [
        "@scoped refused. Use denied. Ask the owner for access.",
        "@unknown refused. No recipient. Check the name.",
      ];
      expect(parse(files[0]!.body).map((r) => r.text)).toEqual([
        "@scoped @unknown" + draw.text,
        ...replies,
      ]);
      for (const reply of replies) expect(files[1]!.body).toContain(reply);
      expect(files[0]!.through).toEqual(files[1]!.through);
      for (const session of [f, mixed, contributor]) {
        expect(yield* exportBoth(session)).toEqual(files);
        expect(yield* exportBoth(session, false)).toEqual(publicFiles);
      }
      expect(yield* exportBoth(stranger)).toEqual(publicFiles);
      for (const format of formats) {
        for (const restore of [false, true]) {
          let checks = 0;
          const change = restore
            ? Effect.andThen(grant("Delete"), grant("Write"))
            : grant("Delete");
          const broken = yield* f.session(
            [f.guest],
            Ledger.of({
              ...f.ledger,
              transaction: (step) =>
                Effect.suspend(() => (checks++ === 1 ? Effect.orDie(change) : Effect.void)).pipe(
                  Effect.andThen(f.ledger.transaction(step)),
                ),
            }),
          );
          const pin = yield* f.run(f.client.open("/public"));
          yield* Effect.flip(
            broken.run(broken.client.exportRoom(pin, { format, includeMine: true })),
          );
          if (!restore) {
            const hidden = yield* exportBoth(f);
            for (const file of hidden) {
              expect(file.body).toContain("@scoped refused. No recipient. Check the name.");
              expect(file.body).not.toContain("Use denied");
            }
            yield* grant("Write");
          }
        }
      }
      yield* f.run(f.client.remove(request.room, request.send));
      for (const file of yield* exportBoth(f))
        expect(file.body).not.toMatch(/@scoped|@unknown|unique-sentinel/u);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E13 later reads work after a canceled export answered in time, late or not yet",
  {
    ...inputs,
    wait: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))),
  },
  (draw) =>
    Effect.gen(function* () {
      const { a, A, host } = yield* network(draw);
      const waiting = yield* Queue.unbounded<void>();
      const release = yield* Queue.unbounded<void>();
      const sent: boolean[] = [];
      let held = false;
      const socket = yield* wire({
        ...host,
        exchange: (binding, op) =>
          Effect.gen(function* () {
            if (op._tag === "exportRoom") {
              sent.push(op.choice.includeMine);
              if (held) {
                yield* Queue.offer(waiting, undefined);
                yield* Queue.take(release);
              }
            }
            return yield* host.exchange(binding, op);
          }),
      });
      const prepared = yield* a.home.saved;
      const link = yield* connect(socket, prepared, yield* a.home.signer(prepared));
      const ended = yield* Effect.forkScoped(Effect.result(link.serve));
      const { posts } = A.remote(link);
      const pin = yield* posts.open("/public");
      const mine = { ...choice, includeMine: true };
      const read = Effect.result(posts.open("/public"));
      const temporary = { failure: { reason: "unavailable", connection: { reason: "temporary" } } };
      for (const when of ["in time", "late", "not yet"]) {
        yield* posts.submit(pin, delivery(when.replace(" ", "-")), draw.text);
        const expected = yield* posts.exportRoom(pin, choice);
        sent.length = 0;
        held = true;
        const canceled = yield* Effect.forkScoped(posts.exportRoom(pin, mine));
        yield* Queue.take(waiting);
        yield* TestClock.adjust(draw.wait * 1000);
        yield* Fiber.interrupt(canceled);
        held = false;
        const queued = yield* Effect.forkScoped(read);
        // The connection waits ten seconds for an answer.
        if (when !== "in time") yield* TestClock.adjust((10 - draw.wait) * 1000);
        if (when === "not yet") {
          yield* TestClock.adjust("10 seconds");
          expect(yield* Fiber.join(queued)).toMatchObject(temporary);
        }
        yield* Queue.offer(release, undefined);
        if (when !== "not yet") expect(yield* Fiber.join(queued)).toEqual(Result.succeed(pin));
        expect(yield* read).toEqual(Result.succeed(pin));
        expect(yield* posts.exportRoom(pin, choice)).toEqual(expected);
        expect(sent).toEqual([true, false]);
        expect(ended.pollUnsafe()).toBeUndefined();
      }
    }).pipe(Effect.scoped),
  depth,
);

for (const owed of ["openRoom", "exportRoom"] as const)
  for (const longer of [false, true])
    it.effect.prop(
      "E13 an export canceled behind a late " +
        owed +
        " is never sent, " +
        (longer ? "even past its own limit" : "once that reply comes"),
      inputs,
      (draw) =>
        Effect.gen(function* () {
          const { a, A, host } = yield* network(draw);
          const release = yield* Deferred.make<void>();
          const sent: string[] = [];
          const socket = yield* wire({
            ...host,
            exchange: (binding, op) =>
              Effect.suspend(() => {
                sent.push(op._tag);
                return sent.length === 2 ? Deferred.await(release) : Effect.void;
              }).pipe(Effect.andThen(host.exchange(binding, op))),
          });
          const prepared = yield* a.home.saved;
          const link = yield* connect(socket, prepared, yield* a.home.signer(prepared));
          const ended = yield* Effect.forkScoped(Effect.result(link.serve));
          const { posts } = A.remote(link);
          const read = posts.open("/public");
          const pin = yield* read;
          const slow: Effect.Effect<unknown, SendFailed> =
            owed === "openRoom" ? read : posts.exportRoom(pin, choice);
          const first = yield* Effect.forkScoped(Effect.result(slow));
          yield* Effect.repeat(Effect.yieldNow, { until: () => sent.length === 2 });
          yield* TestClock.adjust("10 seconds");
          expect(yield* Fiber.join(first)).toMatchObject({ failure: { reason: "unavailable" } });
          const queued = yield* Effect.forkScoped(
            posts.exportRoom(pin, { format: "text", includeMine: true }),
          );
          yield* TestClock.adjust("1 second");
          yield* Fiber.interrupt(queued);
          if (longer) yield* TestClock.adjust("10 seconds");
          yield* Deferred.succeed(release, undefined);
          expect(yield* read).toEqual(pin);
          expect(sent).toEqual(["openRoom", owed, "openRoom"]);
          expect(yield* posts.exportRoom(pin, choice)).toMatchObject({ body: "" });
          expect(ended.pollUnsafe()).toBeUndefined();
        }).pipe(Effect.scoped),
      depth,
    );

for (const next of ["read", "submit"] as const)
  it.effect.prop(
    "E13 a " + next + " after an unsent export was canceled takes no longer than without it",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const ends = [];
        for (const queued of [false, true]) {
          const { f, a, A, host, third } = yield* network(draw);
          const release = yield* Deferred.make<void>();
          const sent: string[] = [];
          const socket = yield* wire({
            ...host,
            exchange: (binding, op) =>
              Effect.suspend(() => {
                sent.push(op._tag);
                return sent.length === 2 ? Deferred.await(release) : Effect.void;
              }).pipe(Effect.andThen(host.exchange(binding, op))),
          });
          const prepared = yield* a.home.saved;
          const link = yield* connect(socket, prepared, yield* a.home.signer(prepared));
          const { posts } = A.remote(link);
          const pin = yield* posts.open("/public");
          yield* Effect.forkScoped(Effect.result(posts.open("/public")));
          yield* Effect.repeat(Effect.yieldNow, { until: () => sent.length === 2 });
          const save = queued ? yield* Effect.forkScoped(posts.exportRoom(pin, choice)) : undefined;
          yield* TestClock.adjust("11 seconds");
          if (save) yield* Fiber.interrupt(save);
          const work = { to: third.to, local: f.local, message: { work: draw.word } };
          const following: Effect.Effect<unknown, unknown> =
            next === "read" ? posts.open("/public") : link.submit(work);
          const waiting = yield* Effect.forkScoped(Effect.result(following));
          let seconds = 0;
          for (; seconds < 40; seconds++) {
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            // A submit has no limit of its own, so let the reply come at last.
            if (next === "submit" && seconds === 15) {
              yield* Deferred.succeed(release, undefined);
              yield* Fiber.await(waiting);
            }
            if (waiting.pollUnsafe()) break;
            yield* TestClock.adjust("1 second");
          }
          ends.push(seconds + " s " + (yield* Fiber.join(waiting))._tag);
          expect(sent).not.toContain("exportRoom");
        }
        expect(ends[1]).toBe(ends[0]);
        expect(ends[0]).toBe(next === "read" ? "10 s Failure" : "15 s Success");
      }).pipe(Effect.scoped),
    depth,
  );

it.live("E13 a cancel at any step around the owed reply loses no reply", () =>
  Effect.gen(function* () {
    const { a, A, host } = yield* network({ id: 0, word: 0, order: false });
    const prepared = yield* a.home.saved;
    const signer = yield* a.home.signer(prepared);
    // Hold the export's own instructions, and run them one at a time.
    const tasks: (() => void)[] = [];
    let held = false;
    const single: Scheduler.Scheduler = {
      executionMode: "async",
      shouldYield: (fiber) => fiber.currentOpCount >= 1,
      makeDispatcher: () => ({
        scheduleTask: (task) => void (held ? tasks.push(task) : setImmediate(task)),
        flush: () => {},
      }),
    };
    const settle = Effect.repeat(Effect.yieldNow, { times: 50 });
    const trial = Effect.fnUntraced(function* (order: "cancel" | "reply", steps: number) {
      const release = yield* Deferred.make<void>();
      const limit = yield* Deferred.make<void>();
      const sent: string[] = [];
      const socket = yield* wire({
        ...host,
        exchange: (binding, op) =>
          Effect.suspend(() => {
            sent.push(op._tag);
            return sent.length === 2 ? Deferred.await(release) : Effect.void;
          }).pipe(Effect.andThen(host.exchange(binding, op))),
      });
      const link = yield* connect(socket, prepared, signer);
      const { posts } = A.remote(link);
      const pin = yield* posts.open("/public");
      const clock = yield* Clock.Clock;
      const slow = yield* Effect.forkScoped(
        Effect.result(posts.open("/public")).pipe(
          Effect.provideService(Clock.Clock, { ...clock, sleep: () => Deferred.await(limit) }),
        ),
      );
      yield* Effect.repeat(Effect.yieldNow, { until: () => sent.length === 2 });
      yield* Deferred.succeed(limit, undefined);
      yield* Fiber.join(slow);
      const save = yield* Effect.forkScoped(
        posts.exportRoom(pin, choice).pipe(Effect.provideService(Scheduler.Scheduler, single)),
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 300 });
      held = true;
      const reply = Deferred.succeed(release, undefined);
      const cancel = Fiber.interrupt(save);
      const pending = yield* Effect.forkScoped(order === "cancel" ? cancel : reply);
      yield* Effect.repeat(Effect.yieldNow, { until: () => tasks.length > 0 });
      let ran = 0;
      while (ran < steps && tasks.length) {
        tasks.shift()!();
        ran++;
        if (!tasks.length) yield* settle;
      }
      const last = yield* Effect.forkScoped(order === "cancel" ? reply : cancel);
      yield* settle;
      held = false;
      for (const task of tasks.splice(0)) setImmediate(task);
      yield* Fiber.join(pending);
      yield* Fiber.join(last);
      const next = yield* posts.open("/public").pipe(Effect.timeoutOption("2 seconds"));
      expect(Option.getOrUndefined(next), order + " first, then " + steps + " steps").toEqual(pin);
      return { sent: sent.includes("exportRoom"), done: ran < steps };
    }, Effect.scoped);
    // Stop once the export has gone out, or has no instruction left to run.
    let steps = 0;
    while (!(yield* trial("reply", steps)).sent) steps++;
    expect(steps).toBeGreaterThan(5);
    for (steps = 0; ; steps++) {
      const result = yield* trial("cancel", steps);
      expect(result.sent).toBe(false);
      if (result.done) break;
    }
    expect(steps).toBeGreaterThan(5);
  }),
);

for (const next of ["read", "submit"] as const)
  it.effect.prop(
    "E13 the late reply of a sent and canceled export is dropped before the next " + next,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, A, host, third } = yield* network(draw);
        const release = yield* Deferred.make<void>();
        const sent: string[] = [];
        const socket = yield* wire({
          ...host,
          exchange: (binding, op) =>
            Effect.suspend(() => {
              sent.push(op._tag);
              return op._tag === "exportRoom" ? Deferred.await(release) : Effect.void;
            }).pipe(Effect.andThen(host.exchange(binding, op))),
        });
        const prepared = yield* a.home.saved;
        const link = yield* connect(socket, prepared, yield* a.home.signer(prepared));
        const ended = yield* Effect.forkScoped(Effect.result(link.serve));
        const { posts } = A.remote(link);
        const pin = yield* posts.open("/public");
        const save = yield* Effect.forkScoped(posts.exportRoom(pin, choice));
        yield* Effect.repeat(Effect.yieldNow, { until: () => sent.length === 2 });
        yield* TestClock.adjust("1 second");
        yield* Fiber.interrupt(save);
        yield* TestClock.adjust("9 seconds");
        const work = { to: third.to, local: f.local, message: { work: draw.word } };
        const following: Effect.Effect<unknown, unknown> =
          next === "read" ? posts.open("/public") : link.submit(work);
        const waiting = yield* Effect.forkScoped(following);
        yield* Effect.repeat(Effect.yieldNow, { times: 200 });
        // Nothing goes out while the project still owes the export's reply.
        expect(sent).toEqual(["openRoom", "exportRoom"]);
        yield* Deferred.succeed(release, undefined);
        const answer = yield* Fiber.join(waiting);
        if (next === "read") expect(answer).toEqual(pin);
        else expect(answer).toMatchObject({ _tag: "accepted" });
        expect(sent).toEqual(["openRoom", "exportRoom", next === "read" ? "openRoom" : next]);
        expect(yield* read(f.ledger, f.inbox)).toHaveLength(next === "read" ? 0 : 1);
        expect(ended.pollUnsafe()).toBeUndefined();
      }).pipe(Effect.scoped),
    depth,
  );

/** One room with a published job, posts around it, and the files each reader gets. */
const withJob = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  /** A job of a program that answers once. It has no other event, so it says nothing before it ends. */
  answersOnce = false,
) {
  const f = yield* jobs(draw, Effect.void, shared, "vault", {
    mayStop: () => Result.succeed(undefined),
    once: true,
    answersOnce,
  });
  const memory = yield* f.memory(undefined, undefined, [f.host]);
  const content = memoryContent();
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const as = Effect.fnUntraced(function* (sender: Sender) {
    const caller = yield* memory.connect([sender]);
    const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [sender]);
    const client = (rooms: Rooms = memory.rooms, ledger = runner) =>
      projectPosts(ledger, f.computer, origin, [sender], content, f.options, rooms).client;
    const files = (rooms?: Rooms, ledger?: Ledger["Service"]) =>
      Effect.forEach(formats, (format) =>
        caller.run(
          Effect.gen(function* () {
            const posts = client(rooms, ledger);
            const pin = yield* posts.open(f.path);
            return yield* Effect.result(posts.exportRoom(pin, { format, includeMine: true }));
          }),
        ),
      );
    return { ...caller, runner, client, files };
  });
  const owner = yield* as(f.host);
  const reader = yield* as(f.guest);
  const pin = yield* owner.run(owner.client().open(f.path));
  const say = (words: string) => owner.run(owner.client().submit(pin, delivery(words), words));
  yield* say("first");
  const prompt = yield* owner.prompt();
  yield* prompt.line("from /public/vault use ci");
  expect((yield* prompt.line(f.first))._tag).toBe("accepted");
  yield* decisions(f.ledger, 1);
  const job = (yield* memory.rooms.local(f.room, "after"))!.to;
  yield* say("second");
  // A step tells that it runs once it has worked, also when that work says nothing.
  const [commit, last] = answersOnce ? ["c1", "running"] : ["publish", "failed job-words"];
  expect((yield* owner.exec("@after check --commit " + commit))._tag).toBe("accepted");
  yield* Effect.repeat(owner.files(), {
    until: (files) => files.every((file) => rowsOf(file).some((row) => row.text === last)),
  });
  yield* say("third");
  const started = (yield* read(f.ledger, "processes/" + job.name))[0]!;
  return {
    ...f,
    memory,
    member: owner,
    reader,
    prompt,
    job,
    started,
    builds: builds(f, memory, job.id),
  };
});
const object = Schema.decodeUnknownSync(Schema.JsonObject);
const list = Schema.decodeUnknownSync(Schema.Array(Schema.Json));
const change = (ledger: Ledger["Service"], edit: (row: Entry) => Entry) =>
  wrap(ledger, (tx) => ({
    ...tx,
    get: (stream, key) => Option.map(tx.get(stream, key), edit),
    read: (stream, after, options) => {
      const page = tx.read(stream, after, options);
      return { ...page, entries: page.entries.map(edit) };
    },
  }));
/** One format through one source, so that a change can land between its two reads. */
const one = Effect.fnUntraced(function* (
  reader: Effect.Success<ReturnType<typeof withJob>>["reader"],
  path: string,
  rooms: Rooms,
  ledger: Ledger["Service"],
  format: number,
  includeMine = true,
) {
  const pin = yield* reader.run(reader.client().open(path));
  const posts = reader.client(rooms, ledger);
  const choice = { format: formats[format]!, includeMine };
  return yield* Effect.result(reader.run(posts.exportRoom(pin, choice)));
});

type File = Result.Result<{ body: string; through: string }, unknown>;
const rowsOf = (file: File): readonly Schema.JsonObject[] => {
  if (Result.isFailure(file)) return [];
  const { body } = file.success;
  if (body.startsWith("{")) return parse(body);
  return body
    .split("\n")
    .slice(1, -1)
    .map((line) => ({ line, text: line.slice(line.indexOf(": ") + 2) }));
};
// A sender's own file also tells how each of their inputs came out.
const receipt = (row: Schema.JsonObject) => String(row.text).startsWith("Your input ");
const answered = (ledger: Ledger["Service"]) =>
  Effect.map(read(ledger, "os/sends"), (rows) =>
    rows
      .map(({ body }) => {
        const { send } = Schema.decodeUnknownSync(Sent)(body);
        return "Your input " + send.local + " was answered.";
      })
      .sort(),
  );
const Sent = Schema.Struct({ send: Schema.Struct({ local: Schema.String }) });
const lost =
  "This job's steps cannot be read, because its program version is no longer installed. It may have had none.";
/** What is done to the job, and the line its end leaves when no event of its own says so. */
const states = {
  running: [],
  paused: ["pause @after"],
  finished: ["@after finish", "ended (normal)"],
  crashed: ["@after crash", "ended (defect)"],
  refused: ["@after refuse", "ended without an answer"],
  stopped: ["shutdown", "ended (shutdown)"],
  killed: ["kill", "ended (killed)"],
} as const;

for (const [state, [act, end]] of Object.entries(states))
  it.effect.prop(
    "E17 a " + state + " job without its version leaves one row in its place, for its readers only",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        // A refusal ends only a program that answers once, so that job has no words before its end.
        const refused = state === "refused";
        const words = refused ? [] : ["failed job-words"];
        const f = yield* withJob(draw, refused);
        const { job, member, reader } = f;
        yield* f.grant("vault", "reader");
        if (act === "shutdown" || act === "kill") {
          const { pid } = Option.getOrThrow(yield* f.memory.registry.whereis(job.name));
          const caller = { name: "root", pid: Process.Pid.make(id()) };
          yield* f.memory.registry.exit(pid, act, { id: act, caller });
        } else if (act) expect((yield* member.exec(act))._tag).toBe("accepted");
        if (act && state !== "paused")
          yield* Effect.repeat(read(f.ledger, "processes/" + job.name), {
            until: (rows) => rows.some((row) => row.type === "released"),
          });
        const whole = yield* reader.files();
        expect(rowsOf(whole[0]!).map((row) => row.text)).toEqual([
          "first",
          "second",
          "running",
          ...words,
          "third",
          ...(end ? [end] : []),
        ]);
        // The joined prompt ends with the same line. It tells only a person who could read the job since it started.
        const pin = yield* member.run(member.client().open(f.path));
        const query = { read: pin, follow: delivery("prompt"), history: true } as const;
        const { rows } = yield* member.run(member.client().followJobs(query));
        // The prompt also has what this person typed to the job, which no file holds.
        expect(rows.map((row) => row.text)).toEqual([
          "@after check --commit " + (refused ? "c1" : "publish"),
          "running",
          ...words,
          ...(act?.startsWith("@") ? [act] : []),
          ...(end ? [end] : []),
        ]);
        // Who asked reads why it was refused, in a line of their own. Nobody else does.
        const why = "ci was refused: you may not do this here.";
        for (const file of yield* member.files())
          expect(rowsOf(file).some((row) => row.text === why)).toBe(refused);
        expect(JSON.stringify([whole, rows])).not.toMatch(/refused|denied|may not/u);
        yield* f.grant("vault", "reader", f.them, "Delete");
        const hidden = yield* reader.files();
        for (const build of ["updated", "missing"]) {
          const rooms = f.builds[build]!;
          yield* f.grant("vault", "reader");
          const [json, text] = yield* reader.files(rooms);
          const gap = {
            _tag: "gap",
            at: f.started.arrivedAt,
            text: lost,
            author: "after",
            occurrence: expect.any(String),
            job: job.id,
            starter: f.owner,
          };
          const keep = rowsOf(whole[0]!).filter((row) => row.job === undefined);
          const [first, ...rest] = keep;
          expect(rowsOf(json!), build).toEqual([first, gap, ...rest]);
          const row = rowsOf(json!)[1]!;
          const line = [row.occurrence, row.at, "gap", "after", job.id, "started by " + f.owner];
          const lines = rowsOf(whole[1]!).filter((item) => !String(item.line).includes(job.id));
          expect(rowsOf(text!)).toEqual([
            lines[0],
            { line: line.join(" · ") + ": " + lost, text: lost },
            ...lines.slice(1),
          ]);
          expect(yield* reader.files(rooms)).toEqual([json, text]);
          yield* f.grant("vault", "reader", f.them, "Delete");
          expect(yield* reader.files(rooms), build).toEqual(hidden);
        }
        expect(rowsOf(hidden[0]!).map((row) => row.text)).toEqual(["first", "second", "third"]);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "E17 an unnamed job without its version takes its program's name and can end the file",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      expect((yield* f.prompt.line(f.line(draw.id, "")))._tag).toBe("accepted");
      const rows = yield* decisions(f.ledger, 2);
      const { result } = Schema.decodeUnknownSync(
        Schema.Struct({ result: Schema.Struct({ to: Schema.Struct({ id: Schema.String }) }) }),
      )(rows[1]);
      // An installed job that published nothing still adds nothing.
      yield* f.grant("vault", "reader");
      expect(rowsOf((yield* f.reader.files())[0]!).at(-1)).toMatchObject({ text: "third" });
      const own = yield* Effect.repeat(f.member.files(), {
        until: ([file]) => rowsOf(file!).filter(receipt).length === 3,
      });
      expect(
        rowsOf(own[0]!)
          .filter((row) => !receipt(row))
          .at(-1),
      ).toMatchObject({ text: "third" });
      for (const build of ["updated", "missing"]) {
        // The sender's file goes on to the receipt. Another reader's file ends at the gap.
        const mine = yield* f.member.files(f.builds[build]!);
        const files = yield* f.reader.files(f.builds[build]!);
        for (const [i, file] of mine.entries()) {
          const rows = rowsOf(file);
          expect(rows.filter((row) => !receipt(row))).toEqual(rowsOf(files[i]!));
          expect(
            rows
              .filter(receipt)
              .map((row) => row.text)
              .sort(),
          ).toEqual(yield* answered(f.ledger));
          expect(receipt(rows.at(-1)!)).toBe(true);
        }
        const rows = rowsOf(files[0]!);
        expect(rows.map((row) => row.author)).toEqual([f.owner, "after", f.owner, f.owner, "ci"]);
        const last = rows.at(-1)!;
        expect(last).toMatchObject({ _tag: "gap", text: lost, job: result.to.id });
        for (const file of files)
          expect(Result.getOrThrow(file).through).toBe(last.occurrence + " at " + last.at);
        // The row tells when the job's start was recorded, whatever else happened then.
        const dated = change(f.member.runner, (row) =>
          row.stream === f.started.stream && row.type === "starting"
            ? { ...row, arrivedAt: 7 }
            : row,
        );
        for (const [i] of formats.entries()) {
          const file = yield* one(f.member, f.path, f.builds[build]!, dated, i);
          const [, row] = rowsOf(file);
          expect(row).toMatchObject(
            i ? { line: expect.stringContaining(" · 7 · gap · ") } : { at: 7 },
          );
        }
      }
      // The room itself runs on a version too. Without that one nobody gets a file.
      for (const file of yield* f.member.files(f.builds["room updated"]!))
        expect(Result.isFailure(file) && file.failure.reason).toBe("unavailable");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E18 access or a version that changes before release gives no file",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      const { reader } = f;
      const { runner } = reader;
      // Another folder takes the old path. Only the folder that held it counts.
      yield* f.change({ _tag: "renamed", parent: "public", room: "vault", name: "old" });
      yield* f.add("public", "vault2", "vault", "own");
      yield* f.setup("vault2");
      yield* f.grant("vault2", "reader");
      const updated = f.builds.updated!;
      const without = yield* reader.files(updated);
      expect(rowsOf(without[0]!).map((row) => row.text)).toEqual(["first", "second", "third"]);
      const drop = (room: string) => f.grant(room, "reader", f.them, "Delete");
      yield* f.grant("vault", "reader");
      const full = (yield* reader.files(updated)).map(rowsOf);
      expect(full[0]![1]).toMatchObject({ _tag: "gap" });
      const released: string[] = [];
      // Only the folder the path named when the job was asked for decides.
      const allowed: string[] = [];
      for (const [i] of formats.entries()) {
        allowed.push("vault2 lost", "vault2 restored");
        for (const room of ["vault", "vault2"])
          for (const restored of [false, true]) {
            const change = Effect.andThen(
              drop(room),
              restored ? f.grant(room, "reader") : Effect.void,
            );
            let checks = 0;
            const ledger = Ledger.of({
              ...runner,
              transaction: (step) =>
                Effect.suspend(() => (checks++ === 1 ? Effect.orDie(change) : Effect.void)).pipe(
                  Effect.andThen(runner.transaction(step)),
                ),
            });
            const file = yield* one(reader, f.path, updated, ledger, i);
            if (Result.isSuccess(file)) released.push(room + (restored ? " restored" : " lost"));
            if (room === "vault2") expect(rowsOf(file)).toEqual(full[i]);
            if (!restored) yield* f.grant(room, "reader");
          }
        for (const [from, to] of [
          ["installed", "updated"],
          ["missing", "installed"],
        ]) {
          let checks = 0;
          const rooms: Rooms = {
            ...f.memory.rooms,
            executable: bare((start: Parameters<Rooms["executable"]>[0]) =>
              f.builds[checks > 1 ? to! : from!]!.executable(start),
            ),
          };
          const ledger = Ledger.of({
            ...runner,
            transaction: (step) =>
              Effect.suspend(() => {
                checks++;
                return runner.transaction(step);
              }),
          });
          const file = yield* one(reader, f.path, rooms, ledger, i);
          if (Result.isSuccess(file)) released.push(from + " to " + to);
        }
        let checks = 0;
        const altered = wrap(runner, (tx) => {
          const second = ++checks > 1;
          return {
            ...tx,
            read: (stream, after, options) => {
              const page = tx.read(stream, after, options);
              if (!second || stream !== f.started.stream) return page;
              const entries = page.entries.map((row) => ({ ...row, arrivedAt: row.arrivedAt + 1 }));
              return { ...page, entries };
            },
          };
        });
        const file = yield* one(reader, f.path, updated, altered, i);
        if (Result.isSuccess(file)) released.push("altered record");
      }
      expect(released.join("; ")).toBe(allowed.join("; "));
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "E25 a job's rows need the folder its program's path named when the job was asked for, and no other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      const { member, reader, job } = f;
      yield* f.change({ _tag: "renamed", parent: "public", room: "vault", name: "old" });
      yield* f.add("public", "vault2", "vault", "own");
      yield* f.setup("vault2");
      const drop = (room: string) => f.grant(room, "reader", f.them, "Delete");
      const files = Effect.fnUntraced(function* () {
        const both = yield* Effect.forEach(["installed", "updated"], (build) =>
          reader.files(f.builds[build]!),
        );
        return both.map((pair) => pair.map((file) => rowsOf(file).map((row) => row.text)));
      });
      const same = (rows: readonly string[]) => [rows, rows];
      const posts = ["first", "second", "third"];
      const without = [same(posts), same(posts)];
      const told = ["first", "second", "running", "failed job-words", "third"];
      const wholeOf = (state: string) => [
        same(state === "finished" ? [...told, "ended (normal)"] : told),
        same(["first", lost, ...posts.slice(1)]),
      ];
      const kept: string[] = [];
      const allowed: string[] = [];
      for (const state of ["running", "finished"]) {
        const whole = wholeOf(state);
        for (const format of formats) allowed.push([state, "vault2", format].join(" "));
        if (state === "finished") {
          expect((yield* member.exec("@after finish"))._tag).toBe("accepted");
          yield* Effect.repeat(read(f.ledger, "processes/" + job.name), {
            until: (rows) => rows.some((row) => row.type === "released"),
          });
        }
        expect(yield* files(), state + ", neither").toEqual(without);
        for (const room of ["vault", "vault2"]) {
          yield* f.grant(room, "reader");
          expect(yield* files(), state + ", only " + room).toEqual(
            room === "vault" ? whole : without,
          );
          yield* drop(room);
        }
        for (const room of ["vault", "vault2"]) yield* f.grant(room, "reader");
        expect(yield* files(), state + ", both").toEqual(whole);
        for (const [i] of formats.entries())
          for (const room of ["vault", "vault2"]) {
            let checks = 0;
            const again = Effect.andThen(drop(room), f.grant(room, "reader"));
            const ledger = Ledger.of({
              ...reader.runner,
              transaction: (step) =>
                Effect.suspend(() => (checks++ === 1 ? Effect.orDie(again) : Effect.void)).pipe(
                  Effect.andThen(reader.runner.transaction(step)),
                ),
            });
            const file = yield* one(reader, f.path, f.memory.rooms, ledger, i);
            if (Result.isSuccess(file)) kept.push([state, room, formats[i]].join(" "));
            if (room === "vault2")
              expect(rowsOf(file).map((row) => row.text)).toEqual(whole[0]![i]);
          }
        for (const room of ["vault", "vault2"]) yield* drop(room);
      }
      expect(kept).toEqual(allowed);
    }).pipe(Effect.scoped),
  depth,
);

/** The jobs that a file names in place of steps it cannot tell. */
const gapsOf = (file: File) =>
  rowsOf(file)
    .filter((row) => row._tag === "gap")
    .map((row) => row.job);

// Plants: ask who may read again for each job; ask before there is a job; leave out every job after the first.
it.effect.prop(
  "E30 an export of a room with many jobs reads the tree and the grants as often as one with a few, in both its transactions, and tells every job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      yield* f.grant("vault", "reader");
      const { ledger, cost } = counted(f.reader.runner);
      const measure = Effect.fnUntraced(function* (path: string) {
        const all: { name: string; reads: number[][]; jobs: unknown[] }[] = [];
        for (const build of ["installed", "missing"])
          for (const includeMine of [true, false]) {
            cost.steps.length = 0;
            const file = yield* one(f.reader, path, f.builds[build]!, ledger, 0, includeMine);
            expect(Result.isSuccess(file)).toBe(true);
            const name = build + (includeMine ? ", with mine" : "");
            all.push({ name, reads: accessReads(cost), jobs: gapsOf(file) });
          }
        return all;
      });
      const jobsOf = (ids: readonly string[]) => [[], [], ids, ids];

      const none = yield* measure("/public");
      const few = yield* measure(f.path);
      expect(few.map(({ jobs }) => jobs)).toEqual(jobsOf(yield* jobIds(f.ledger, 1)));
      const more = 2 + (draw.id % 3);
      for (let n = 1; n <= more; n++)
        expect((yield* f.prompt.line(f.line(draw.id + n, "job" + n)))._tag).toBe("accepted");
      const ids = yield* jobIds(f.ledger, 1 + more);
      expect(ids).toHaveLength(1 + more);
      const many = yield* measure(f.path);

      for (const [i, { name, reads }] of many.entries()) expect(reads, name).toEqual(few[i]!.reads);
      expect(many.map(({ jobs }) => jobs)).toEqual(jobsOf(ids));
      // A room with no job pays for the door and for the saved read of the room. All jobs together add one.
      for (const [i, { reads }] of none.entries()) {
        expect(reads).toHaveLength(2);
        expect(reads.flat().every((count) => count > 0)).toBe(true);
        expect(few[i]!.reads.map((step) => step.map((count) => count * 2))).toEqual(
          reads.map((step) => step.map((count) => count * 3)),
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: stop at the first job this reader may not see; answer for every folder what the first one answered.
it.effect.prop(
  "E31 each job of one export is decided by its own program's folder, whichever job came first",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      yield* f.change({ _tag: "renamed", parent: "public", room: "vault", name: "old" });
      yield* f.add("public", "vault2", "vault", "own");
      yield* f.setup("vault2");
      const entry = { kind: "program", id: f.release, name: "ci" };
      yield* f.change({ _tag: "added", parent: "vault2", entry });
      const prompt = yield* f.member.prompt(f.path, {
        direct: new Map([[f.registration, { ...f.selected, room: "vault2" }]]),
      });
      yield* prompt.line("from /public/vault use ci");
      expect((yield* prompt.line(f.line(draw.id + 1, "other")))._tag).toBe("accepted");
      const [first, second] = yield* jobIds(f.ledger, 2);
      const rooms = { vault: first, vault2: second };
      for (const granted of [[], ["vault"], ["vault2"], ["vault", "vault2"]] as const) {
        for (const room of granted) yield* f.grant(room, "reader");
        const file = yield* one(f.reader, f.path, f.builds.missing!, f.reader.runner, 0);
        expect(Result.isSuccess(file)).toBe(true);
        expect(gapsOf(file), granted.join(" and ")).toEqual(granted.map((room) => rooms[room]));
        for (const room of granted) yield* f.grant(room, "reader", f.them, "Delete");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E27 a job without its version keeps the private results its own sender can still read",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      const { member, reader } = f;
      yield* f.grant("vault", "reader");
      const results = (files: readonly File[]) =>
        rowsOf(files[0]!).filter((row) => String(row.text).startsWith("Your input "));
      const settled = (who: typeof reader, count: number) =>
        Effect.repeat(who.files(), { until: (files) => results(files).length === count });
      const before = results(yield* settled(member, 2)).length;
      expect((yield* reader.exec("@after check --commit mine"))._tag).toBe("accepted");
      yield* settled(reader, 1);
      expect((yield* reader.exec("@after crash"))._tag).toBe("accepted");
      yield* settled(reader, 2);
      expect(results(yield* reader.files()).map((row) => row.text)).toEqual([
        expect.stringMatching(/was answered\.$/),
        expect.stringMatching(/was interrupted\. Its result is unknown\.$/),
      ]);
      const own = new Map([
        ["owner", results(yield* member.files())],
        ["sender", results(yield* reader.files())],
      ]);
      expect(own.get("owner")).toHaveLength(before);
      const ids = [...own.values()].flat().map((row) => row.occurrence);
      expect(new Set(ids).size).toBe(ids.length);

      for (const [who, caller] of [
        ["owner", member],
        ["sender", reader],
      ] as const) {
        const whole = yield* caller.files();
        for (const build of ["updated", "missing"]) {
          const files = yield* caller.files(f.builds[build]!);
          for (const [i, file] of files.entries()) {
            const [first, ...rest] = rowsOf(whole[i]!).filter(
              (row) => row.job === undefined && !String(row.line).includes(f.job.id),
            );
            const rows = rowsOf(file);
            expect(rows[1], who + " " + build).toMatchObject({ text: lost });
            // The results keep their words, times and places. Only the steps give way.
            expect([rows[0], ...rows.slice(2)], who + " " + build).toEqual([first, ...rest]);
          }
          expect(results(files)).toEqual(own.get(who));
        }
      }
      // Without the program's folder the row goes. The sender's own results stay.
      yield* f.grant("vault", "reader", f.them, "Delete");
      const hidden = yield* reader.files();
      expect(results(hidden)).toEqual(own.get("sender"));
      for (const build of ["updated", "missing"])
        expect(yield* reader.files(f.builds[build]!), build).toEqual(hidden);
      yield* f.grant("vault", "reader");

      const other = [f.host] as const;
      const mine = Schema.decodeUnknownSync(
        Schema.Struct({ requester: Schema.Struct({ id: Schema.String }) }),
      );
      const stamped = (row: Entry) => ({
        ...row,
        metadata: { ...row.metadata, identity: { _tag: "stamped", senders: other } },
      });
      const faults: Record<string, (row: Entry) => Entry> = {
        none: (row) => row,
        "job owner": (row) =>
          row.stream === f.started.stream && row.type === "starting"
            ? {
                ...row,
                body: { ...object(row.body), parent: { process: "rooms/other", id: id() } },
              }
            : row,
        "job version": (row) =>
          row.stream === f.started.stream && row.type === "starting"
            ? { ...row, body: { ...object(row.body), version: version(77) } }
            : row,
        "send stamp": (row) =>
          row.stream === "os/sends" && mine(row.body).requester.id === f.guest.actsFor
            ? stamped(row)
            : row,
        "take writer": (row) =>
          row.stream === "os/takes"
            ? { ...row, metadata: { ...row.metadata, writer: { _tag: "client" } } }
            : row,
        "take target": (row) =>
          row.stream === "os/takes"
            ? { ...row, body: { ...object(row.body), entry: "other" } }
            : row,
      };
      const accepted: string[] = [];
      // A fault that changes no saved row shows nothing, so count what each attempt really changed.
      const idle: string[] = [];
      for (const [name, fault] of Object.entries(faults))
        for (const build of ["updated", "missing"])
          for (const [i, format] of formats.entries()) {
            let changed = 0;
            const broken = change(reader.runner, (row) => {
              const next = fault(row);
              if (JSON.stringify(next) !== JSON.stringify(row)) changed++;
              return next;
            });
            const file = yield* one(reader, f.path, f.builds[build]!, broken, i);
            const attempt = [name, build, format].join(" ");
            if (Result.isSuccess(file)) accepted.push(attempt);
            if (changed === 0) idle.push(attempt);
          }
      const sound = ["updated", "missing"].flatMap((build) =>
        formats.map((format) => "none " + build + " " + format),
      );
      expect(idle).toEqual(sound);
      expect(accepted).toEqual(sound);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E19 a missing version hides no contradiction in the job's records",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      const { member, job } = f;
      const other = [f.guest] as const;
      const [step] = yield* read(f.ledger, "os/steps");
      const { entry } = Schema.decodeUnknownSync(Schema.Struct({ entry: Schema.String }))(
        step!.body,
      );
      const start = "processes/" + job.name;
      const body = (row: Entry, changes: object) => ({
        ...row,
        body: { ...object(row.body), ...changes },
      });
      const faults: Record<string, (row: Entry) => Entry> = {
        none: (row) => row,
        version: (row) =>
          row.stream === start && row.type === "starting"
            ? body(row, { version: version(77) })
            : row,
        program: (row) =>
          row.stream === start && row.type === "starting"
            ? body(row, { program: "/public/vault/other" })
            : row,
        owner: (row) =>
          row.stream === start && row.type === "starting"
            ? body(row, { parent: { process: "rooms/other", id: id() } })
            : row,
        writer: (row) =>
          row.stream === "os/steps"
            ? { ...row, metadata: { ...row.metadata, writer: { _tag: "client" } } }
            : row,
        stamp: (row) => (row.stream === "os/steps" ? body(row, { senders: other }) : row),
        "launch stamp": (row) =>
          row.id === entry && row.stream.startsWith("inbox/rooms/")
            ? {
                ...row,
                metadata: { ...row.metadata, identity: { _tag: "stamped", senders: other } },
              }
            : row,
        "inbox stamp": (row) =>
          row.stream === "inbox/" + job.name
            ? {
                ...row,
                metadata: { ...row.metadata, identity: { _tag: "stamped", senders: other } },
              }
            : row,
        "journal order": (row) =>
          row.stream.startsWith("journal/steps/") && row.revision === 1
            ? { ...row, position: Position.make(1) }
            : row,
        "saved launch": (row) =>
          row.stream === start && row.type === "starting"
            ? body(row, { role: "flow", args: launchLike })
            : row,
      };
      const launchLike = {
        name: job.name,
        room: f.room,
        registration: "/public/vault/ci",
        version: f.release,
        source: "",
        interpreter: { registration: "/bin/fabsh", version: version(1) },
        owned: [],
        args: {},
        selections: [],
        borrowed: [],
      };
      const accepted: string[] = [];
      for (const [name, fault] of Object.entries(faults)) {
        const broken = change(member.runner, fault);
        for (const build of ["updated", "missing"])
          for (const [i, format] of formats.entries()) {
            const file = yield* one(member, f.path, f.builds[build]!, broken, i);
            if (Result.isSuccess(file)) accepted.push([name, build, format].join(" "));
          }
      }
      expect(accepted).toEqual(
        ["updated", "missing"].flatMap((build) => formats.map((f) => "none " + build + " " + f)),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E24 every program folder a launch chose counts, and a broken choice stops only that job's readers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* withJob(draw);
      yield* f.add("public", "side", "side", "own");
      yield* f.setup("side");
      const [step] = yield* read(f.ledger, "os/steps");
      const [receipt] = yield* read(f.ledger, "os/sends").pipe(
        Effect.map((rows) => rows.filter((row) => row.id === step!.id)),
      );
      const { entry, to } = stepDecision(step!);
      const mails = yield* read(f.ledger, "inbox/" + to.name);
      const mail = object(mails.find((row) => row.id === entry)!.body);
      const message = object(mail.message);
      const {
        decision: _decision,
        fingerprint: _old,
        source: _source,
        ...request
      } = object(receipt!.body);
      // The same accepted line, sent while the prompt had one more program in use.
      const launched = Effect.fnUntraced(function* (ledger: Ledger["Service"], extra: Schema.Json) {
        const changed = { ...message, selections: [...list(message.selections), extra] };
        const fingerprint = yield* digest({ ...request, message: changed });
        return change(ledger, (row) => {
          if (row.stream === receipt!.stream && row.id === receipt!.id)
            return { ...row, body: { ...object(row.body), fingerprint } };
          return row.id === entry && row.stream.startsWith("inbox/rooms/")
            ? { ...row, body: { ...mail, message: changed } }
            : row;
        });
      });
      const { reader } = f;
      const side = yield* launched(reader.runner, { registration: "/public/side/x", room: "side" });
      const broken = yield* launched(reader.runner, { registration: 5, room: "side" });
      const posts = ["first", "second", "third"];
      const seen = (files: readonly File[]) =>
        files.map((file) =>
          Result.isSuccess(file) ? rowsOf(file).map((row) => row.text) : "no file",
        );
      const both = (value: unknown) => [value, value];
      for (const build of ["installed", "updated"]) {
        const files = (ledger: Ledger["Service"]) =>
          Effect.map(reader.files(f.builds[build]!, ledger), seen);
        for (const ledger of [side, broken])
          expect(yield* files(ledger), build + ", private").toEqual(both(posts));
        yield* f.grant("vault", "reader");
        const own =
          build === "installed"
            ? ["first", "second", "running", "failed job-words", "third"]
            : posts;
        expect(yield* files(side), build + ", other folder private").toEqual(both(own));
        yield* f.grant("side", "reader");
        const open = build === "installed" ? own : ["first", lost, "second", "third"];
        expect(yield* files(side), build + ", all folders").toEqual(both(open));
        expect(yield* files(broken), build + ", broken").toEqual(both("no file"));
        for (const room of ["vault", "side"]) yield* f.grant(room, "reader", f.them, "Delete");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E15 both files check access to a job before its program version is looked up",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const changed: string[] = [];
      for (const ended of [false, true]) {
        const f = yield* jobs(draw, Effect.void, shared, "vault");
        const memory = yield* f.memory(undefined, undefined, [f.host]);
        const content = memoryContent();
        const origin = { _tag: "project", project: f.project, root: f.root } as const;
        const as = Effect.fnUntraced(function* (sender: Sender) {
          const caller = yield* memory.connect([sender]);
          const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [sender]);
          const client = (rooms: Rooms = memory.rooms) =>
            projectPosts(runner, f.computer, origin, [sender], content, f.options, rooms).client;
          const files = (rooms?: Rooms) =>
            Effect.forEach(formats, (format) =>
              caller.run(
                Effect.gen(function* () {
                  const posts = client(rooms);
                  const pin = yield* posts.open(f.path);
                  return yield* Effect.result(posts.exportRoom(pin, { format, includeMine: true }));
                }),
              ),
            );
          return { ...caller, client, files };
        });
        const host = yield* as(f.host);
        const guest = yield* as(f.guest);
        const pin = yield* host.run(host.client().open(f.path));
        yield* host.run(host.client().submit(pin, delivery("one"), draw.text));
        const before = yield* guest.files();
        expect(before.map((file) => Result.isSuccess(file) && file.success.body)).toEqual(
          formats.map(() => expect.stringContaining("unique-sentinel-")),
        );
        const prompt = yield* host.prompt();
        yield* prompt.line("from /public/vault use ci");
        expect((yield* prompt.line(f.first))._tag).toBe("accepted");
        yield* decisions(f.ledger, 1);
        const job = (yield* memory.rooms.local(f.room, "after"))!.to;
        expect((yield* host.exec("@after check --commit publish"))._tag).toBe("accepted");
        const seen = yield* Effect.repeat(host.files(), {
          until: (files) =>
            files.every(
              (file) => Result.isSuccess(file) && file.success.body.includes("failed job-words"),
            ),
        });
        if (ended) {
          expect((yield* host.exec("@after finish"))._tag).toBe("accepted");
          yield* Effect.repeat(read(f.ledger, "processes/" + job.name), {
            until: (rows) => rows.some((row) => row.type === "released"),
          });
          // The end is one more row that the room shares, and what was there before stays as it was. The sender's own receipts are complete now.
          const done = yield* host.files();
          for (const [i, file] of done.entries()) {
            const rows = rowsOf(file);
            const shared = rows.filter((row) => !receipt(row));
            expect(shared.slice(0, -1)).toEqual(rowsOf(seen[i]!).filter((row) => !receipt(row)));
            expect(shared.at(-1)).toMatchObject({ text: "ended (normal)" });
            expect(
              rows
                .filter(receipt)
                .map((row) => row.text)
                .sort(),
            ).toEqual(yield* answered(f.ledger));
          }
        }
        for (const [build, rooms] of Object.entries(builds(f, memory, job.id)))
          if (!Equal.equals(yield* guest.files(rooms), before))
            changed.push(build + (ended ? ", ended" : ", live"));
      }
      expect(changed.join("; ")).toBe("");
    }).pipe(Effect.scoped),
  depth,
);

const told = Arbitrary.array(
  Arbitrary.schema(Schema.Struct({ kind: Told.fields.kind, end: Schema.String })),
  { maxLength: 6 },
);
/** What each kind leaves in the file, written by hand: its row's own fields, and its line in the text file. */
const spoken = (kind: (typeof Told.Type)["kind"], text: string) => {
  switch (kind) {
    case "whole line": {
      const line = "failed to land: " + text;
      return { row: { _tag: "step", result: "failed", text: line }, line };
    }
    case "result apart":
      return { row: { _tag: "step", result: "passed", text }, line: "passed " + text };
    case "notice":
      return { row: { _tag: "notice", text }, line: text };
    case "question":
      return { row: { _tag: "question", question: "q " + text, text }, line: text };
    default:
      return undefined;
  }
};
/** Keeps what the host logs while an effect runs. */
const recorder = () => {
  const logged: unknown[] = [];
  const logger = Logger.make((entry) => {
    logged.push({
      level: entry.logLevel,
      message: entry.message,
      ...entry.fiber.getRef(References.CurrentLogAnnotations),
    });
  });
  return {
    logged,
    record: Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
  };
};
/** One job tells these events between two posts. Gives its rows in both files, and what the export logged. The sender's own receipts are left out. */
const tell = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  events: readonly (typeof Told.Type | typeof RoomPublication.Type | "no words")[],
) {
  const f = yield* withJob(draw);
  f.telling.push(...events, { kind: "notice", text: "job-is-done" });
  const shared = (file: File) => rowsOf(file).filter((row) => !receipt(row));
  const before = (yield* f.member.files()).map(shared);
  // The test clock starts at 0, and a time of 0 would not show whose time a row has.
  yield* TestClock.adjust("1 second");
  expect((yield* f.member.exec("@after check --commit tell"))._tag).toBe("accepted");
  // Wait on what the project saved, not on the file, so that a file that fails is told and not waited for.
  const journal = yield* Effect.repeat(
    Effect.gen(function* () {
      const streams = yield* Stream.runCollect(f.ledger.streams("journal/"));
      const rows = yield* Effect.forEach(streams, (stream) => read(f.ledger, stream));
      return rows.flat().filter((row) => JSON.stringify(row.body).includes("job-is-done"));
    }),
    { until: (rows) => rows.length > 0 },
  );
  const { logged, record } = recorder();
  const saves = yield* record(f.member.files());
  const bodies = saves.map((file) => Result.getOrThrow(file).body);
  const all = saves.map((file, i) => shared(file).slice(before[i]!.length));
  expect(all.map((rows) => rows.at(-1)?.text)).toEqual(["job-is-done", "job-is-done"]);
  const [json, text] = all.map((rows) => rows.slice(0, -1));
  // The project saved every event of the one step together.
  const at = journal[0]!.arrivedAt;
  expect(at).toBeGreaterThan(0);
  return { f, json: json!, text: text!, bodies, logged, at };
});

// Plant: let the error of a words function out; log or show its text; leave out an event with no words.
it.effect.prop(
  "W2 broken words never stop a file or leak: the event shows its bare name, as one with no words does, and the host logs the program and the event by name",
  { ...inputs, told },
  (draw) =>
    Effect.gen(function* () {
      const broken = ["throws", "blank", "unknown kind", "extra key"] as const;
      const events = [
        ...broken.map((kind) => ({ kind, text: "broken-sentinel" })),
        "no words" as const,
        // Each text has its own number, since a question may be asked only once.
        ...draw.told.map(({ kind, end }, i) => ({
          kind,
          text: (broken.some((each) => each === kind) ? "broken-sentinel" : "told " + i) + end,
        })),
      ];
      const { json, text, bodies, logged } = yield* tell(draw, events);
      const expected = events.flatMap((event) => {
        const bare = (text: string) => [{ row: { _tag: "notice", text }, line: text }];
        if (event === "no words") return bare("progress");
        if (event.kind === "quiet") return [];
        const said = spoken(event.kind, event.text);
        return said ? [said] : bare("told");
      });
      expect(json).toMatchObject(expected.map(({ row }) => row));
      expect(json).toHaveLength(expected.length);
      expect(text).toHaveLength(expected.length);
      for (const [i, { line }] of expected.entries())
        if (line === "told" || line === "progress") expect(text[i]).toMatchObject({ text: line });
      for (const body of bodies) expect(body).not.toContain("sentinel");
      const bad = events.filter(
        (event) => event !== "no words" && broken.some((kind) => kind === event.kind),
      );
      // Once for each of the two files.
      expect(logged).toHaveLength(2 * bad.length);
      for (const line of logged)
        expect(line).toMatchObject({ program: "/public/vault/ci", event: "told" });
      expect(JSON.stringify(logged)).not.toContain("sentinel");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: log nothing for the prompt; log all of a job's broken words again each time it has news.
it.effect.prop(
  "W2 a joined prompt that keeps asking logs each event with broken words once, by name and without its data",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const broken = (["throws", "blank", "unknown kind", "extra key"] as const).map((kind) => ({
        kind,
        text: "broken-sentinel" + draw.text,
      }));
      const { f } = yield* tell(draw, broken);
      const { logged, record } = recorder();
      const read = yield* f.member.run(f.member.client().open(f.path));
      const texts: string[] = [];
      let after: JobQuery["after"];
      const poll = Effect.gen(function* () {
        const query = { read, follow: delivery("prompt"), history: true } as const;
        const reply = yield* f.member.run(
          f.member.client().followJobs({ ...query, ...(after ? { after } : {}) }),
        );
        after = reply.after;
        texts.push(...reply.rows.map((row) => row.text));
      }).pipe(record);
      const line = (event: string) =>
        expect.objectContaining({ program: "/public/vault/ci", event });
      yield* poll;
      yield* poll;
      expect(logged).toEqual(broken.map(() => line("told")));
      // The job goes on, so its whole history is read again. Only what is new is logged.
      for (const [i, events] of [[], broken.slice(0, 1)].entries()) {
        f.telling.splice(0, Infinity, ...events, { kind: "notice", text: "more " + i });
        expect((yield* f.member.exec("@after check --commit tell"))._tag).toBe("accepted");
        yield* Effect.repeat(poll, { until: () => texts.includes("more " + i) });
        yield* poll;
        expect(logged).toHaveLength(broken.length + i);
      }
      expect(logged.at(-1)).toEqual(line("told"));
      expect(texts.filter((text) => text === "told")).toHaveLength(broken.length + 1);
      expect(JSON.stringify([logged, texts])).not.toContain("sentinel");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: treat a quiet event as one with no words that is then logged or shown; put a colon back after the result; leave out the result
// before a longer word that begins like it.
it.effect.prop(
  "W11 a quiet event leaves no row in either file, also between rows that show, and each step reads on from its result",
  { ...inputs, told },
  (draw) =>
    Effect.gen(function* () {
      const shows = ["whole line", "result apart", "notice", "question"] as const;
      const quiet = { kind: "quiet", text: "quiet-sentinel" } as const;
      const events = [
        quiet,
        // It only begins like the result, so the result still goes before it.
        { kind: "result apart", text: "passedthrough ok" } as const,
        ...shows.flatMap((kind) => [{ kind, text: "told" }, quiet]),
        ...draw.told.map(({ kind, end }, i) =>
          shows.some((each) => each === kind) ? { kind, text: "told " + i + end } : quiet,
        ),
      ];
      const { f, json, text, bodies, logged, at } = yield* tell(draw, events);
      const expected = events.flatMap((event) => {
        const said = spoken(event.kind, event.text);
        return said ? [said] : [];
      });
      const job = { author: "after", job: f.job.id, starter: f.owner };
      expect(json).toEqual(
        expected.map(({ row }) => ({ ...job, ...row, at, occurrence: expect.any(String) })),
      );
      expect(new Set(json.map((row) => row.occurrence)).size).toBe(json.length);
      const escaped = (line: string) => JSON.stringify(line).slice(1, -1);
      expect(text).toHaveLength(expected.length);
      for (const [i, { row, line }] of expected.entries()) {
        const { occurrence } = json[i]!;
        const front = [occurrence, at, row._tag, job.author, job.job, "started by " + job.starter];
        const fields = "question" in row ? [...front, escaped(row.question!)] : front;
        const shown = String(text[i]!.line);
        // Characters that could redraw a screen are escaped in one more way, so only plain lines are compared whole.
        if (/^[\x20-\x7e]*$/u.test(line))
          expect(shown).toBe(fields.join(" · ") + ": " + escaped(line));
        else expect(shown.startsWith(fields.slice(0, 6).join(" · "))).toBe(true);
      }
      for (const body of bodies) expect(body).not.toContain("quiet");
      expect(logged).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// A program's own words are never blank. A publication may be, and one saved earlier must not cost the room its file.
// Plant: take the text of a publication from `RoomWords`; put the space after a result that has no text.
it.effect.prop(
  "E28 a publication with an empty or blank text keeps its row in both files, and a step then reads as its result alone",
  {
    ...inputs,
    blank: Schema.Literals(["", " ", "\n", " \t"]),
    result: RoomPublication.cases.step.fields.result,
  },
  (draw) =>
    Effect.gen(function* () {
      const { blank, result } = draw;
      const steps = [...new Set(["", blank])].map((text) => ({
        _tag: "step" as const,
        at: 5,
        result,
        text,
      }));
      const others = [
        { _tag: "notice", at: 6, text: blank },
        { _tag: "question", at: 7, question: "q1", text: blank },
      ] as const;
      // A program could not even save one that does not fit, and then nothing would ever come to wait for.
      for (const one of [...steps, ...others])
        expect(Schema.is(RoomPublication)(one), JSON.stringify(one)).toBe(true);
      const { f, json, text } = yield* tell(draw, [...steps, ...others]);
      expect(json).toMatchObject([...steps, ...others]);
      expect(text).toHaveLength(json.length);
      const end = "started by " + f.owner + ": " + result;
      for (const [i] of steps.entries()) expect(String(text[i]!.line).slice(-end.length)).toBe(end);
    }).pipe(Effect.scoped),
  depth,
);

// E1. Plant: where no message gave the answer, take the name from the event's own stamp.
it.effect(
  "E1 example: an answer that a message gives names its sender, and one that a timer gives names nobody and releases no file, though a person set the timer",
  () =>
    Effect.gen(function* () {
      const f = yield* withJob({ id: 1, word: 1, order: true });
      const { member, job } = f;
      const tell = Effect.fnUntraced(function* (commit: string, saved: string) {
        expect((yield* member.exec("@after check --commit " + commit))._tag).toBe("accepted");
        yield* Effect.repeat(read(f.ledger, "journal/" + job.name + "#" + job.id), {
          until: (rows) =>
            rows.some(
              ({ type, body }) => type === "message" && JSON.stringify(body).includes(saved),
            ),
        });
      });
      yield* tell("ask", "Proceed?");
      // The file waits for the job to take in what it saved.
      yield* Effect.repeat(member.files(), {
        until: (files) =>
          files.every((file) => rowsOf(file).some(({ text }) => text === "Proceed?")),
      });
      yield* tell("later", '"text":"Yes"');
      yield* Effect.repeat(Effect.yieldNow, { times: 300 });
      for (const file of yield* member.files())
        expect(file).toMatchObject({ failure: { reason: "unavailable" } });
      const other = yield* withJob({ id: 2, word: 2, order: false });
      for (const commit of ["ask", "answer"])
        expect((yield* other.member.exec("@after check --commit " + commit))._tag).toBe("accepted");
      const [json] = yield* Effect.repeat(other.member.files(), {
        until: (files) => files.every((file) => rowsOf(file).some(({ text }) => text === "Yes")),
      });
      expect(rowsOf(json!).find(({ text }) => text === "Yes")).toMatchObject({
        _tag: "answer",
        author: other.owner,
      });
    }).pipe(Effect.scoped),
);
