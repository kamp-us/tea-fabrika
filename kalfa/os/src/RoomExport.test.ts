import { expect, it } from "@effect/vitest";
import { ProjectId, type Sender } from "@kalfa/identity";
import { Ledger, Position, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import {
  Arbitrary,
  Context,
  Deferred,
  Effect,
  Equal,
  Fiber,
  Option,
  Queue,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { setup as mentions } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history, inputs, interrupt } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { builds, decisions, setup as jobs } from "./RoomFlow.test-support.ts";
import { shared, type Rooms } from "./RoomFlow.ts";
import { network, wire } from "./Routing.test-support.ts";
import { type Outcome } from "./RoutingLedger.ts";
import { lab, read, wrap } from "./Send.test-support.ts";
import type { SendFailed } from "./Send.ts";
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
              expect(file.body).toContain("Mention 1 refused");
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
              (file) => Result.isSuccess(file) && file.success.body.includes("job-words"),
            ),
        });
        if (ended) {
          expect((yield* host.exec("@after finish"))._tag).toBe("accepted");
          yield* Effect.repeat(read(f.ledger, "processes/" + job.name), {
            until: (rows) => rows.some((row) => row.type === "released"),
          });
          expect(yield* host.files()).toEqual(seen);
        }
        for (const [build, rooms] of Object.entries(builds(f, memory, job.id)))
          if (!Equal.equals(yield* guest.files(rooms), before))
            changed.push(build + (ended ? ", ended" : ", live"));
      }
      expect(changed.join("; ")).toBe("");
    }).pipe(Effect.scoped),
  depth,
);
