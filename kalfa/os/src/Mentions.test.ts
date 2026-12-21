import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { EntryId, Position, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { mentionRows } from "./MentionRows.ts";
import { setup } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, interrupt, reject } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";

const waiting = { _tag: "waiting" };
const received = { _tag: "received" };
const refused = (reason: string) => ({ _tag: "refused", reason });

it.effect.prop(
  "M9 a disconnected project delivers to the original registration alone",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* projectHost(
        f.ledger,
        f.computer,
        f.root,
        f.programs,
        { rooms: f.rooms, options: f.options },
        f.content,
      );
      const clients = yield* Effect.forEach(
        [
          [f.member, f.other],
          [f.owner, f.device],
        ] as const,
        ([human, signer]) =>
          Effect.gen(function* () {
            const { home, ledger } = yield* laptop(human);
            const prepared = yield* home.prepare(f.project, human, signer);
            const binding = yield* host.register(prepared);
            const calls = routing({
              ledger,
              computer: { project: f.project, place },
              root: binding.issuer,
              binding,
              programs: [],
              senders: [binding.sender],
              outgoingOnly: true,
            });
            const open = Effect.gen(function* () {
              return yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
            });
            return { calls, open, binding };
          }),
      );
      const author = clients[0]!;
      const ready = yield* f.start("ready");
      for (const reopenFirst of [false, true]) {
        const original = yield* f.start("slow");
        yield* original.down;
        const request = yield* Effect.scoped(
          Effect.gen(function* () {
            const links = yield* Effect.forEach(clients, (c) => c.open);
            const lost = interrupt(links[0]!, "post", true);
            const { posts } = author.calls.remote(lost.link);
            expect(
              yield* posts.submit(
                yield* posts.open("/public"),
                delivery(crypto.randomUUID()),
                "@slow @ready" + draw.text,
              ),
            ).toEqual({ _tag: "pending" });
            return lost.sent.find((o) => o._tag === "post")!.request;
          }),
        );
        const run = Effect.scoped(
          Effect.gen(function* () {
            yield* Effect.forkScoped(f.worker().watch);
            yield* TestClock.adjust("1 second");
          }),
        );
        if (reopenFirst) yield* run;
        if (reopenFirst) expect(yield* read(f.ledger, original.inbox)).toHaveLength(1);
        yield* original.resume;
        yield* run;
        const mail = (yield* read(f.ledger, original.inbox)).at(-1);
        expect(mail).toMatchObject({
          body: { to: original.to, send: request.mentions[0]!.send },
          metadata: { identity: { _tag: "stamped", senders: [author.binding.sender] } },
        });
        expect((yield* read(f.ledger, ready.inbox)).at(-1)?.body).toMatchObject({
          to: ready.to,
          send: request.mentions[1]!.send,
        });
        yield* original.exit;
      }
      const old = yield* f.start("old");
      const { request } = yield* (yield* f.session([f.host])).post("@old");
      yield* old.exit;
      yield* f.start("old");
      yield* Effect.forkScoped(f.worker().watch);
      yield* TestClock.adjust("1 second");
      expect(yield* read(f.ledger, old.inbox)).toEqual([]);
      expect(yield* read(f.ledger)).toHaveLength(5);
      expect(yield* f.settle(request)).toEqual([refused("NoProcess")]);
      const seen = yield* author.calls.remote(yield* author.open).posts.read("public");
      expect(seen[0]).toMatchObject({ mentions: [{ result: received }, { result: received }] });
      expect(seen[2]).not.toHaveProperty("mentions");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M2 a committed post keeps a different original send for each occurrence",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const actor = yield* f.start("receiver");
      const words = "@receiver @receiver @missing" + draw.text;
      for (const line of [draw.text, "@receiver", words, words]) {
        const { request, submit } = yield* f.post(line);
        const { mentions, send } = request;
        expect(yield* submit).toMatchObject({ _tag: "posted" });
        expect(new Set([send, ...mentions.map((m) => m.send)].map(keyOf)).size).toBe(
          mentions.length + 1,
        );
        const expected = mentions.map((m) => ({ ...m, result: waiting }));
        expect((yield* f.view()).at(-1)).toMatchObject({ mentions: expected });
        const results = yield* f.settle(request);
        expect(results).toMatchObject(
          mentions.map((m) => (m.name === "missing" ? refused("NoProcess") : received)),
        );
        expect(yield* f.settle(request)).toEqual(results);
        expect((yield* f.view()).at(-1)).toMatchObject({
          mentions: mentions.map((m, i) => ({ ...m, result: results[i] })),
        });
        const printed = mentionRows((yield* f.view()).at(-1)!);
        expect(new Set(printed.map((row) => row.id)).size).toBe(mentions.length);
        if (mentions.length) expect(printed[0]!.text).toBe("@receiver received");
      }
      const opened = yield* f.run(f.client.open("/public"));
      for (const settle of [false, true]) {
        const send = { local: delivery(crypto.randomUUID()), issuer: f.root };
        const ready = yield* f.run(
          f.exchange({
            _tag: "preparePost",
            read: opened,
            send,
            names: ["receiver"],
            content: fingerprint([send, "@receiver"]),
          }),
        );
        if (ready._tag !== "preparedPost") return expect.fail("prepare");
        if (settle) yield* f.run(f.exchange({ _tag: "settle", request: ready.request }));
        yield* Effect.flip(f.settle(ready.request));
      }
      yield* f.add("public", f.room, f.room, "own");
      yield* f.grant(f.room, "reader");
      const readOnly = yield* f.run(f.client.open("/public/" + f.room));
      expect(yield* f.run(f.client.submit(readOnly, f.local, words))).toEqual(refused("denied"));
      yield* Effect.forkScoped(f.worker().watch);
      yield* TestClock.adjust("1 second");
      expect(yield* read(f.ledger, actor.inbox)).toHaveLength(5);
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(4);
      expect(yield* read(f.ledger, "os/post-mentions")).toHaveLength(7);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M3 only an installed personal flow identifies a human across restarts and name reuse",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const own = yield* f.start("mine", "public", f.good.registration, true);
      const foreign = yield* f.start("other");
      const scope = { _tag: "personal", human: f.member, requires: [] } as const;
      yield* Effect.flip(foreign.register(scope));
      yield* Effect.flip(own.register({ ...scope, human: f.owner }));
      yield* own.register(scope);
      const agent = yield* f.summon;
      const robot = yield* f.start("agent");
      yield* robot.register({ _tag: "agent", agent, room: "public", requires: [] });
      const reader = yield* f.session([f.host]);
      const pretend = { ...foreign.binding, addressee: f.member };
      f.targets.set("lookalike", pretend);
      for (const patch of [
        { version: "wrong" },
        { to: { ...own.to, id: id() } },
        { to: { ...own.to, room: "bin" } },
        { to: { ...own.to, computer: Process.Place.make("else") } },
      ]) {
        f.targets.set("wrong", { ...own.binding, ...patch });
        yield* reader.post("@lookalike @agent @wrong @absent");
        expect((yield* f.view()).at(-1)).not.toHaveProperty("mentioned");
      }
      yield* own.down;
      const { request, remove } = yield* reader.post("@mine" + draw.text);
      expect(request.mentions[0]?.target).toMatchObject({ to: own.to, addressee: f.member });
      expect((yield* f.view()).at(-1)).toMatchObject({ mentioned: true });
      yield* own.resume;
      yield* own.exit;
      yield* f.start("mine", "public", f.good.registration, true);
      yield* reader.post("@mine");
      expect((yield* f.view()).at(-2)).toMatchObject({ mentioned: true });
      expect((yield* f.view()).at(-1)).not.toHaveProperty("mentioned");
      yield* remove;
      expect((yield* f.view()).at(-2)).not.toHaveProperty("mentioned");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M4 an exact declared input can receive while another recipient waits",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const slow = yield* f.start("slow");
      const good = yield* f.start("ready");
      for (const [i, registration] of [
        "json",
        f.wrong.registration,
        f.check.registration,
        "unknown",
      ].entries())
        yield* f.start("p" + i, "public", registration);
      const { request } = yield* f.post("@slow @ready @p0 @p1 @p2 @p3" + draw.text);
      yield* slow.down;
      const unavailable = { ...f.rooms, executable: () => undefined };
      expect(yield* f.settle(request, f.ledger, unavailable)).toEqual(
        request.mentions.map(() => waiting),
      );
      expect(yield* f.settle(request)).toMatchObject([
        waiting,
        received,
        refused("invalid"),
        refused("invalid"),
        refused("invalid"),
        waiting,
      ]);
      yield* slow.end;
      expect((yield* f.settle(request))[0]).toEqual(refused("NoProcess"));
      expect(yield* read(f.ledger, slow.inbox)).toEqual([]);
      expect(yield* read(f.ledger, good.inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

const resources = ["source", "target", "agent", "program"];
for (const room of resources)
  it.effect.prop(
    "M5 each sender needs continuous use through placement in " + room,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        const agent = yield* f.summon;
        const scope = { _tag: "agent", agent, room: "agent", requires: ["program"] } as const;
        const role = "role:team" + draw.id;
        yield* f.send(Permissions.STREAM, {
          type: "First",
          body: { object: role, relation: "owner", subject: f.me },
        });
        yield* f.send(Permissions.STREAM, {
          type: "Write",
          body: { object: role, relation: "member", subject: f.them },
        });
        const subject = "agent:" + encodeURIComponent(agent.id);
        for (const id of resources)
          yield* f.add("public", id, id, id === room ? "own" : "inherited");
        {
          yield* f.setup(room);
          for (const relation of ["reader", "writer", "agentReader", "agentWriter", "agentUser"])
            yield* f.grant(room, relation, relation.startsWith("agent") ? subject : f.them);
          for (const via of draw.order ? ["user", "useRole"] : ["useRole", "user"])
            yield* f.grant(room, via, via === "user" ? f.them : role);
        }
        yield* f.add("source", "child", "child");
        const receiver = yield* f.start("bot", "target");
        yield* receiver.register(scope);
        const author = yield* f.session([f.host, f.guest, agent]);
        const post = () =>
          Effect.map(author.post("@bot" + draw.text, "/public/source/child"), (p) => p.request);
        {
          const intact = yield* post();
          yield* f.grant(room, "user", f.them, "Delete");
          expect(yield* f.settle(intact)).toMatchObject([received]);
          const lost = yield* post();
          yield* f.grant(room, "useRole", role, "Delete");
          const denied = yield* post();
          const restored = yield* f.grant(room, "user");
          const cut = wrap(f.ledger, (tx) => ({
            ...tx,
            read: (s, r, o) => {
              const page = tx.read(s, r, o);
              return s === Permissions.STREAM
                ? { ...page, entries: page.entries.filter((e) => e.revision !== restored.revision) }
                : page;
            },
          }));
          expect(yield* f.settle(lost, cut)).toEqual([refused("denied")]);
          for (const request of [denied, lost])
            expect(yield* f.settle(request)).toEqual([refused("denied")]);
          const limited = yield* post();
          yield* f.grant(room, "agentUser", subject, "Delete");
          yield* f.grant(room, "agentUser", subject);
          expect(yield* f.settle(limited)).toEqual([refused("denied")]);
        }
        const pending = yield* post();
        const gap = wrap(f.ledger, (tx) => ({
          ...tx,
          read: (s, r, o) => {
            const page = tx.read(s, r, o);
            return s === Permissions.STREAM
              ? { ...page, entries: page.entries.filter((e) => e.revision !== 2) }
              : page;
          },
        }));
        expect(yield* f.settle(pending, gap)).toEqual([waiting]);
        yield* receiver.down;
        yield* f.revoke;
        expect(yield* f.settle(pending, gap)).toEqual([refused("denied")]);
        const another = yield* (yield* f.session([f.host])).post("@bot");
        yield* f.leave(agent.id);
        expect(yield* f.settle(another.request)).toEqual([refused("denied")]);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "M6 one transaction keeps mail and its decision together through failure and erasure",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const actor = yield* f.start("receiver");
      const { request, remove } = yield* f.post("@receiver" + draw.text);
      const streams = [actor.inbox, "os/sends", "os/post-mentions"];
      for (const stream of streams) {
        yield* Effect.flip(f.settle(request, reject(f.ledger, stream)));
        for (const s of streams) expect(yield* read(f.ledger, s)).toHaveLength(0);
      }
      const bytes = f.content.get(request.content)!;
      f.content.remove(request.content);
      yield* Effect.flip(f.settle(request));
      expect(yield* read(f.ledger)).toEqual([]);
      f.content.put(request.content, bytes);
      const [a, b] = yield* Effect.all([f.settle(request), f.settle(request)], {
        concurrency: "unbounded",
      });
      expect(a).toEqual(b);
      expect(a).toMatchObject([received]);
      for (const s of streams) expect(yield* read(f.ledger, s)).toHaveLength(1);
      yield* remove;
      const deleted = yield* f.post("@receiver" + draw.text);
      yield* deleted.remove;
      expect(yield* f.settle(deleted.request)).toEqual([refused("removed")]);
      const revoked = yield* f.post("@receiver" + draw.text);
      yield* revoked.remove;
      yield* f.revoke;
      expect(yield* f.settle(revoked.request)).toEqual([refused("removed")]);
      expect(yield* f.settle(request)).toEqual(a);
      expect(yield* f.settle(deleted.request)).toEqual([refused("removed")]);
      expect(yield* read(f.ledger, actor.inbox)).toHaveLength(1);
      expect(JSON.stringify(yield* history(f.ledger))).not.toContain("unique-sentinel");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M7 no detached or forged link can produce a receipt or a fresh send",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const actor = yield* f.start("receiver");
      const { request } = yield* f.post("@receiver" + draw.text);
      const { project, room, send: post, content } = request;
      const { send } = request.mentions[0]!;
      const message = { _tag: "mention", data: { project, room, post, content } };
      yield* Effect.flip(f.run(f.p.submit(actor.to, f.local, message)));
      yield* Effect.flip(f.run(f.p.submit(actor.to, send.local, message)));
      expect(yield* read(f.ledger, actor.inbox)).toEqual([]);
      expect(yield* f.settle(request)).toMatchObject([received]);
      const key = keyOf(send);
      const other = { ...send, issuer: id() };
      const targets = [
        "os/post-intents",
        "os/post-prepared",
        "os/post-decisions",
        "os/rooms/public",
        actor.inbox,
        "os/sends",
        "os/post-mentions",
      ];
      for (const stream of targets) {
        const [saved] = yield* read(f.ledger, stream);
        const entry = saved!;
        const body = Schema.decodeUnknownSync(Schema.JsonObject)(entry.body);
        const change = (s: string) => s === stream;
        const patch = (edit: Partial<typeof entry> | undefined) =>
          wrap(f.ledger, (tx) => ({
            ...tx,
            get: (s, k) =>
              change(s) && k === entry.id
                ? edit
                  ? Option.some({ ...entry, ...edit })
                  : Option.none()
                : tx.get(s, k),
            read: (s, r, o) => {
              const page = tx.read(s, r, o);
              return change(s)
                ? {
                    ...page,
                    entries: page.entries.flatMap((e) =>
                      e.id !== entry.id ? [e] : edit ? [{ ...e, ...edit }] : [],
                    ),
                  }
                : page;
            },
          }));
        const corrupt: Schema.Json[] = [{ ...body, extra: true }];
        if (stream === "os/post-decisions" || stream === "os/post-prepared") {
          for (const part of [
            { project: ProjectId.make("other") },
            { operation: "read" },
            { origin: { ...request.origin, root: id() } },
            { mentions: [{ ...request.mentions[0], send: other }] },
          ]) {
            const item = { ...body, request: { ...request, ...part } };
            const { fingerprint: _, ...rest } = Schema.decodeUnknownSync(Schema.JsonObject)(item);
            corrupt.push({ ...rest, fingerprint: fingerprint(rest) });
          }
        }
        if (stream === actor.inbox)
          for (const edit of [
            { send: other },
            { to: { ...actor.to, id: id() } },
            { message: { ...message, data: { ...message.data, content: "0".repeat(64) } } },
          ])
            corrupt.push({ ...body, ...edit });
        if (stream === "os/sends") {
          const decision = Schema.decodeUnknownSync(Schema.JsonObject)(body.decision);
          for (const field of ["stream", "entry", "revision", "position"])
            corrupt.push({
              ...body,
              decision: {
                ...decision,
                [field]: typeof decision[field] === "number" ? 42 : "other",
              },
            });
          corrupt.push({ ...body, fingerprint: "0".repeat(64) });
        }
        for (const edit of [
          undefined,
          { stream: "other" },
          { type: "other" },
          { id: EntryId.make("other") },
          { revision: Revision.make(17) },
          { position: Position.make(1) },
          { metadata: { ...entry.metadata, writer: { _tag: "client" } } },
          { metadata: { ...entry.metadata, identity: { _tag: "stamped", senders: [f.host] } } },
          ...corrupt.map((body) => ({ body })),
        ]) {
          const damaged = patch(edit);
          expect(
            (yield* Effect.result(f.settle(request, damaged)))._tag,
            stream + JSON.stringify(edit),
          ).toBe("Failure");
          const reader = yield* f.session([f.guest], damaged);
          expect((yield* Effect.result(reader.view()))._tag).toBe("Failure");
        }
      }
      expect((yield* read(f.ledger))[0]?.id).toEqual(key);
      expect(yield* read(f.ledger, actor.inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "M8 reads project only private changes without issuing a send",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      yield* f.grant(f.room, "reader");
      yield* f.start("scoped", f.room);
      const mixed = yield* f.session([f.guest, f.host]);
      const { request } = yield* mixed.post("@scoped @unknown" + draw.text);
      const stranger = yield* f.session([yield* f.summon]);
      const contributor = yield* f.session([f.host]);
      const old = (yield* f.view())[0]!;
      expect(old).toMatchObject({ mentions: [{ result: waiting }, { result: waiting }] });
      expect(yield* read(f.ledger)).toEqual([]);
      expect(yield* f.settle(request)).toEqual([refused("denied"), refused("NoProcess")]);
      const current = (yield* f.view())[0]!;
      expect(current).toMatchObject({
        mentions: [{ result: refused("denied") }, { result: refused("NoProcess") }],
      });
      const first = mentionRows(old);
      const next = mentionRows(current);
      expect(first.map((m) => m.text)).toEqual(["@scoped waiting", "@unknown waiting"]);
      expect(next.map((m) => m.id)).toEqual(first.map((m) => m.id));
      expect(next[0]?.text).toContain("@scoped refused");
      expect(next[1]?.text).toContain("@unknown refused");
      expect((yield* contributor.view())[0]).toEqual(current);
      expect((yield* stranger.view())[0]).not.toHaveProperty("mentions");
      yield* f.grant(f.room, "reader", f.them, "Delete");
      const changed = yield* f.session([yield* f.neighbor]);
      const filtered = (yield* changed.view())[0]!;
      if (filtered._tag !== "posted") return expect.fail("missing post");
      expect(filtered.mentions).toEqual([
        { send: request.mentions[0]!.send, state: "refused" },
        { ...request.mentions[1], result: refused("NoProcess") },
      ]);
      expect(mentionRows(filtered)[0]).toEqual({ id: first[0]!.id, text: "Mention 1 refused" });
      expect(yield* f.run(f.p.find())).toEqual([]);
      yield* Effect.flip(f.run(f.p.lookup(request.mentions[0]!.send)));
      expect(yield* read(f.ledger, "os/rooms/public")).toHaveLength(1);
      expect(JSON.stringify(yield* read(f.ledger, "os/rooms/public"))).not.toContain("denied");
    }).pipe(Effect.scoped),
  depth,
);
