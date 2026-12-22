import { expect, it } from "@effect/vitest";
import { EntryId, Position, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Stream } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history, inputs, interrupt, join } from "./Posts.test-support.ts";
import { postClient, projectPosts } from "./Posts.ts";
import { network, wire } from "./Routing.test-support.ts";
import type { RoomOutcome } from "./RoutingLedger.ts";
import { lab, wrap } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const zero = Revision.make(0);
const away = { _tag: "away", revision: zero };
const stream = "os/rooms/public";
it.effect.prop(
  "R6 pages cover the frozen stream including hidden changes, repeated words and removals",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const source = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (name, after, options) =>
          name !== stream
            ? tx.read(name, after, options)
            : tx.read(name, after, { limit: Math.min(options?.limit ?? 2, draw.order ? 1 : 2) }),
      }));
      const { runner, run } = yield* f.install([f.guest], source);
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const { client, exchange } = projectPosts(
        runner,
        f.computer,
        origin,
        [f.guest],
        memoryContent(),
        {},
        undefined,
        undefined,
        draw.order ? 1 : 2,
      );
      const pin = yield* run(client.open("/public"));
      const all = { _tag: "history", read: pin, after: zero } as const;
      expect(yield* run(client.page(all))).toMatchObject({ through: 0, head: 0, rows: [] });
      const before = yield* run(client.submit(pin, f.local, draw.text));
      expect(before).toMatchObject({ _tag: "posted", revision: 1 });
      const { state } = yield* run(client.change(join(pin, draw.word)));
      if (!("join" in state)) return expect.fail("joined");
      const pull = { _tag: "updates", read: pin, after: state.start, join: state.join } as const;
      yield* run(client.submit(pin, delivery("same"), draw.text));
      yield* run(client.remove(pin.room, { issuer: f.root, local: f.local }));
      const frozen = (yield* run(client.membership(pin))).head;
      yield* run(client.submit(pin, delivery("tail"), draw.text));
      const beforeRead = yield* history(f.ledger);
      const pages = yield* run(Stream.runCollect(client.pages({ ...all, head: frozen })));
      expect(pages.map((page) => page.through)).toEqual(draw.order ? [1, 2, 3, 4] : [2, 4]);
      const rows = pages.flatMap((page) => page.rows);
      expect(rows).toMatchObject([{ revision: 1 }, { revision: 3 }, { revision: 1 }]);
      expect(rows.map((r) => r.words)).toEqual([undefined, draw.text, undefined]);
      expect(rows[0]?.removed).toBe(rows[2]?.removed);
      expect(rows[0]?.removed).toBeDefined();
      const recent = yield* run(Stream.runCollect(client.pages(pull)));
      expect(recent.flatMap((p) => p.rows).map((r) => r.send.local)).toEqual([
        "same",
        f.local,
        "tail",
      ]);
      expect(yield* history(f.ledger)).toEqual(beforeRead);
      const distort = (patch: (r: Extract<RoomOutcome, { _tag: "roomPage" }>) => RoomOutcome) =>
        postClient(runner, origin, [f.guest], (op) =>
          exchange(op).pipe(Effect.map((r) => (r._tag === "roomPage" ? patch(r) : r))),
        );
      const request = { ...pull, head: frozen };
      const wrong = Revision.make(99);
      for (const patch of [
        { through: zero },
        { through: state.start },
        { through: wrong },
        { head: wrong },
        { request: all },
        { request: { ...request, after: zero } },
        { request: { ...request, after: wrong } },
        { request: { ...request, join: EntryId.make("other") } },
        { request: { ...request, read: { ...pin, since: Position.make(0) } } },
        { request: { ...request, read: { ...pin, room: "private" } } },
        {
          request: {
            ...request,
            read: { ...pin, readers: [{ _tag: "human" as const, id: f.owner }] as const },
          },
        },
      ])
        yield* Effect.flip(
          run(distort((r) => ({ ...r, ...patch })).page({ ...pull, head: frozen })),
        );
      let previous: Extract<RoomOutcome, { _tag: "roomPage" }> | undefined;
      let repeated = false;
      const retry = distort((r) => {
        if (previous && !repeated) {
          repeated = true;
          return previous;
        }
        previous = r;
        return r;
      });
      expect(yield* run(Stream.runCollect(retry.pages({ ...all, head: frozen })))).toEqual(pages);
      expect(repeated).toBe(true);
      yield* Effect.flip(run(client.page({ ...pull, head: wrong })));
      yield* Effect.flip(run(client.page({ ...pull, join: EntryId.make("other") })));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 a delayed page cannot cross Leave or an interrupted read period",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, B, b, open } = yield* network(draw);
      yield* f.add("public", f.room, f.path.slice(8), "own");
      yield* f.setup(f.room);
      yield* f.add(f.room, "child", "child");
      const role = "role:" + f.room + "/team";
      const fact = (
        relation: string,
        subject: string,
        type: Permissions.Change["type"] = "Write",
      ) => f.send(Permissions.STREAM, { type, body: { object: role, relation, subject } });
      yield* fact("owner", f.me, "First");
      yield* f.grant(f.room, "readRole", role);
      yield* fact("member", f.them);
      yield* f.grant(f.room, "reader");
      const link = yield* open(a);
      const client = A.remote(link).posts;
      const peer = B.remote(yield* open(b)).posts;
      const path = f.path + "/child";
      const pin = yield* client.open(path);
      const first = join(pin, draw.id);
      expect(yield* client.submit(pin, delivery("refused"), draw.text)).toMatchObject({
        _tag: "refused",
      });
      const { state } = yield* client.change(first);
      if (!("join" in state)) return expect.fail("joined");
      yield* peer.submit(yield* peer.open(path), f.local, draw.text);
      const pull = { _tag: "updates", read: pin, join: state.join, after: state.start } as const;
      yield* f.grant(f.room, "reader", f.them, "Delete");
      expect(
        (yield* client.page(pull)).rows.filter((r) => r._tag === "posted").map((r) => r.words),
      ).toEqual([draw.text]);
      const leave = {
        ...first,
        _tag: "leave" as const,
        expected: state.revision,
        local: delivery("left"),
      };
      const delay = (action: Effect.Effect<unknown, unknown>) =>
        A.remote({
          ...link,
          exchange: (op) =>
            link
              .exchange(op)
              .pipe(
                Effect.tap((result) =>
                  result._tag === "roomPage" ? Effect.orDie(action) : Effect.void,
                ),
              ),
        }).posts;
      yield* Effect.flip(delay(client.change(leave)).page(pull));
      const left = (yield* client.membership(pin)).state;
      expect(left._tag).toBe("away");
      const own = yield* Stream.runCollect(
        client.pages({ _tag: "personal", read: pin, after: zero }),
      );
      expect(own.flatMap((page) => page.rows).map((row) => row._tag)).toEqual(["refused"]);
      const next = yield* client.change({
        ...first,
        expected: left.revision,
        local: delivery("new"),
      });
      if (!("join" in next.state)) return expect.fail("joined");
      yield* Effect.flip(client.page(pull));
      const broken = delay(
        Effect.gen(function* () {
          yield* fact("member", f.them, "Delete");
          yield* fact("member", f.them);
        }),
      );
      yield* Effect.flip(broken.page({ ...pull, join: next.state.join, after: next.state.start }));
      yield* Effect.flip(client.change(first));
      yield* Effect.flip(client.membership(pin));
      const fresh = yield* client.open(path);
      expect(fresh.since).toBeGreaterThan(pin.since);
      expect((yield* client.membership(fresh)).state).toEqual(next.state);
      expect(
        (yield* client.page({ _tag: "history", read: fresh, after: zero })).rows
          .filter((r) => r._tag === "posted")
          .map((r) => r.words),
      ).toEqual([draw.text]);
      expect((yield* client.membership(yield* client.open("/public"))).state).toEqual(away);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 a removal while a page is in flight erases its words before display",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const scope = { _tag: "project", project: f.project, root: f.root } as const;
      const { client, exchange } = projectPosts(
        f.runner,
        f.computer,
        scope,
        [f.guest],
        memoryContent(),
      );
      const pin = yield* f.run(client.open("/public"));
      const { state } = yield* f.run(client.change(join(pin, draw.id)));
      if (!("join" in state)) return expect.fail("joined");
      for (const pull of [
        { _tag: "history" as const },
        { _tag: "personal" as const },
        { _tag: "updates" as const, join: state.join },
      ]) {
        const local = delivery(pull._tag);
        const after = (yield* f.run(client.membership(pin))).head;
        const posted = yield* f.run(client.submit(pin, local, draw.text));
        if (!("revision" in posted)) return expect.fail("posted");
        const held = postClient(f.runner, scope, [f.guest], (op) =>
          exchange(op).pipe(
            Effect.tap((reply) =>
              reply._tag === "roomPage"
                ? client.remove(pin.room, { issuer: f.root, local })
                : Effect.void,
            ),
          ),
        );
        const pages = yield* f.run(
          Stream.runCollect(held.pages({ ...pull, read: pin, after, head: posted.revision })),
        );
        const rows = pages.flatMap((page) => page.rows);
        expect(rows.map((row) => row.words)).toEqual([undefined]);
        expect(rows[0]?.removed).toBeDefined();
        expect(pages.at(-1)?.through).toBe(posted.revision);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 a covered post never returns as pending after reply loss or a resumed pull",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, local } = yield* network(draw);
      const project = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (name, after, options) =>
          name === stream ? tx.read(name, after, { limit: 1 }) : tx.read(name, after, options),
      }));
      const host = yield* projectHost(
        project,
        { project: f.project, place: f.computer, pageRows: 1 },
        f.root,
        f.programs,
      );
      const saved = yield* a.home.saved;
      const link = yield* connect(yield* wire(host), saved, yield* a.home.signer(saved));
      const pin = yield* A.remote(link).posts.open("/public");
      const undecided = delivery("uncertain");
      for (const [key, accepted] of [
        [f.local, true],
        [undecided, false],
      ] as const) {
        const cut = interrupt(link, "post", accepted);
        expect(yield* A.remote(cut.link).posts.submit(pin, key, draw.text)).toEqual({
          _tag: "pending",
        });
      }
      expect(yield* A.remote(link).posts.submit(pin, local, draw.text)).toMatchObject({
        _tag: "posted",
      });
      const recorded = interrupt(link, "post", false);
      const client = A.remote(recorded.link).posts;
      for (const _tag of ["history", "personal"] as const) {
        for (const after of [zero, Revision.make(1), Revision.make(2)]) {
          const pages = yield* Stream.runCollect(client.pages({ _tag, read: pin, after }));
          const rows = pages.flatMap((p) => p.rows.map((row) => [row.send.local, row._tag]));
          expect(rows).toEqual([
            ...[
              [f.local, "posted"],
              [local, "posted"],
            ].slice(after),
            [undecided, "pending"],
          ]);
        }
      }
      expect(
        recorded.sent.filter(
          (op) => op._tag === "preparePost" || op._tag === "post" || op._tag === "settle",
        ),
      ).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
