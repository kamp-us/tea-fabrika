import { expect, it } from "@effect/vitest";
import * as file from "@kalfa/fabrika/tickets/file_ticket";
import { ProjectId } from "@kalfa/identity";
import { BadEntry, EntryId, Revision, type Entry } from "@kalfa/ledger";
import { SendDoor, TreeRefused } from "@kalfa/os";
import { Journal, Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option, Result, Schema, Stream } from "effect";

import {
  agent,
  help,
  issuer,
  key,
  memory,
  plan,
  project,
  recipient,
  request,
  story,
  world,
  wrap,
} from "./Tracker.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
const draws = { text: Schema.String, many: Schema.Boolean, id: Program.DeliveryId };
const filed = (ticket: number) => ({ _tag: "filed", ticket, revision: 1 });
const denied = { _tag: "failed", reason: "denied" };
const unavailable = { _tag: "failed", reason: "unavailable" };

it.effect.prop(
  "T3 one filing keeps the exact brief and a single pending creation",
  draws,
  ({ text, many, id }) =>
    Effect.gen(function* () {
      const { connect, origin } = yield* world(many);
      const store = yield* memory;
      const api = connect(store);
      const words = " ☃,?" + text;
      const title = "☂" + text;
      for (const [i, criteria] of [[], [words], [words, words, "last"]].entries()) {
        const send = request(i === 0 ? id.padEnd(255, "a") : "row" + i);
        const args = { title, body: text, criteria };
        expect(yield* api.fileTicket(send, args)).toEqual(filed(i + 1));
        const [row] = (yield* api.rows).slice(i);
        expect(row).toMatchObject({
          stream: "tracker/" + project,
          id: key(send),
          type: "file",
          revision: i + 1,
          body: {
            project,
            room: origin.room,
            computer: origin.computer,
            recipient,
            writer: origin.writer,
            sentAt: origin.sentAt,
            request: send,
            senders: [
              { _tag: "human", id: "author" },
              ...(many ? [{ _tag: "agent", id: agent.id, owner: agent.actsFor }] : []),
            ],
            mutation: { _tag: "file", expected: 0, contents: args },
            ticket: i + 1,
            revision: 1,
            result: filed(i + 1),
            pending: { _tag: "create", request: key(send), ticket: i + 1, revision: 1 },
          },
        });
        const stored = Schema.decodeUnknownSync(Schema.JsonObject)(row!.body);
        expect(JSON.stringify(stored.senders)).not.toContain("ed25519:");
        expect(yield* api.runRead(i + 1)).toEqual([
          {
            answer: {
              _tag: "found",
              brief: {
                ticket: i + 1,
                revision: 1,
                author: { _tag: "human", id: "author" },
                status: "triage",
                title,
                body: text,
                titleVersion: 1,
                bodyVersion: 1,
                assignmentVersion: 1,
                links: [],
                criteria: criteria.map((words, j) => ({
                  id: j + 1,
                  words,
                  version: 1,
                  opening: 1,
                  state: "open",
                  evidence: [],
                })),
              },
            },
          },
        ]);
      }
      expect(yield* api.rows).toHaveLength(3);
      const [row] = yield* api.rows;
      expect(
        (yield* Effect.flip(
          store.ledger.append(row!.stream, EntryId.make("forged"), {
            type: row!.type,
            body: row!.body,
          }),
        ))._tag,
      ).toBe("AdmissionRefused");
      yield* store.ledger.append("unrelated", EntryId.make("ok"), { type: "other", body: null });
    }),
  depth,
);

it.effect.prop(
  "T4 activation and replay check scope, contributors and current access",
  draws,
  ({ text, id }) =>
    Effect.gen(function* () {
      const { connect, origin, door, deny, clear } = yield* world();
      const store = yield* memory;
      const api = connect(store);
      const send = request(id);
      const { filing, reading, input } = yield* api.activate(send);
      const { metadata } = input;
      const start = Result.getOrThrow(
        Program.bind({ declaration: file.declaration, implementation: file.implementation }),
      );
      const forged = Program.deliver({ _tag: "@wake", data: {} } as const, {
        id: input.id,
        metadata: {},
      });
      expect(
        yield* Stream.make(forged).pipe(
          start(help),
          Stream.runCollect,
          Effect.provideService(file.FileTicket, filing),
          Effect.provide(Journal.layerMemory),
        ),
      ).toEqual([]);
      for (const wrong of [
        { room: "elsewhere" },
        { project: "other" },
        { computer: "elsewhere" },
        { recipient: issuer },
        { operation: "read_ticket" },
        { request: request(id, recipient) },
        { sentAt: 0 },
        { writer: "b".repeat(64) },
      ]) {
        expect(
          yield* filing.call({
            ...input,
            metadata: { ...metadata, tickets: { ...metadata.tickets, ...wrong } },
          }),
        ).toMatchObject(denied);
      }
      for (const wrong of [
        undefined,
        { ...metadata.identity, senders: [] },
        { ...metadata.identity, senders: [agent] },
      ])
        expect(
          yield* filing.call({ ...input, metadata: wrong ? { ...metadata, identity: wrong } : {} }),
        ).toMatchObject(denied);
      expect(yield* filing.call({ ...input, id: Program.DeliveryId.make("wrong") })).toMatchObject(
        denied,
      );
      expect(yield* filing.call({ ...input, args: { ...help, title: "wrong" } })).toMatchObject(
        denied,
      );
      expect(yield* reading.call({ ...input, args: { ticket: 1 } })).toMatchObject(denied);
      for (const changed of [
        { project: ProjectId.make("other") },
        { computer: Process.Place.make("other") },
        { senders: [agent] as const },
      ])
        expect(
          yield* connect(store, origin, door({ ...origin, ...changed })).fileTicket(send),
        ).toMatchObject(denied);
      for (const action of ["use", "write"] as const) {
        deny(action);
        expect(yield* api.fileTicket(send)).toMatchObject(denied);
        clear();
      }
      expect(yield* api.rows).toEqual([]);
      const args = { ...help, criteria: ["first", "second" + text] };
      expect(yield* api.fileTicket(send, args)).toEqual(filed(1));
      deny("write");
      expect(
        yield* api.fileTicket(send, {
          criteria: JSON.stringify(args.criteria),
          body: args.body,
          title: args.title,
        }),
      ).toEqual(filed(1));
      clear();
      for (const change of [
        { body: args.body + "!" },
        { title: args.title + "!" },
        { criteria: args.criteria.toReversed() },
        { criteria: ["first", "second" + text + "!"] },
      ])
        expect(yield* api.fileTicket(send, { ...args, ...change })).toMatchObject({
          _tag: "rejected",
        });
      expect(yield* api.record(send, 1, 1)).toMatchObject({ _tag: "rejected" });
      expect(
        yield* connect(store, { ...origin, senders: [agent] }).fileTicket(send, args),
      ).toMatchObject(denied);
      expect(
        yield* connect(store, { ...origin, room: "elsewhere" }).fileTicket(send, args),
      ).toMatchObject(denied);
      deny("read");
      expect(yield* api.fileTicket(send, args)).toMatchObject(denied);
      expect(yield* api.runRead(1)).toEqual([]);
      // From another room the asker may use, a ticket they may not read is not there.
      expect(yield* connect(store, { ...origin, room: "other" }).runRead(1)).toEqual([
        { answer: { _tag: "missing", why: "No local ticket" } },
      ]);
      clear();
      expect(yield* api.fileTicket(request(id, recipient), args)).toEqual(filed(2));
      expect(yield* api.fileTicket(request(id === "fresh" ? "another" : "fresh"), args)).toEqual(
        filed(3),
      );
      expect(
        yield* connect(store, { ...origin, project: ProjectId.make("other") }).fileTicket(
          send,
          args,
        ),
      ).toEqual(filed(1));
      expect(yield* api.rows).toHaveLength(3);
    }),
  depth,
);

it.effect.prop(
  "T5 competing requests and failed commits consume no extra number or revision",
  draws,
  ({ text, many }) =>
    Effect.gen(function* () {
      const { connect } = yield* world(many);
      const store = yield* memory;
      const api = connect(store);
      const send = request("first");
      const simultaneous = { concurrency: "unbounded" } as const;
      expect(yield* Effect.all([api.fileTicket(send), api.fileTicket(send)], simultaneous)).toEqual(
        [filed(1), filed(1)],
      );
      const pair = [request("a"), request("b")];
      const order = many ? pair : pair.toReversed();
      const answers = yield* Effect.forEach(order, (send) => api.fileTicket(send), simultaneous);
      expect(answers).toEqual(expect.arrayContaining([filed(2), filed(3)]));
      const plans = yield* Effect.forEach(
        order,
        ({ local }) => api.record(request(local + "-plan"), 2, 1, plan(local + text)),
        simultaneous,
      );
      expect(plans).toMatchObject(
        expect.arrayContaining([
          expect.objectContaining({ _tag: "recorded", revision: 2 }),
          expect.objectContaining({ _tag: "rejected" }),
        ]),
      );
      for (const [i, answer] of plans.entries()) {
        const { local } = order[i]!;
        const original = request(local + "-plan");
        const value = plan(local + text);
        expect(yield* api.record(original, 2, 1, value)).toEqual(answer);
        if ("revision" in answer) {
          for (const change of [
            { source: "changed" },
            { parts: [{ text: "edited" }] as const },
            { corrections: value.corrections.toReversed() },
          ])
            expect(yield* api.record(original, 2, 1, { ...value, ...change })).toMatchObject({
              _tag: "rejected",
            });
          expect(yield* api.record(original, 2, 2, value)).toMatchObject({ _tag: "rejected" });
          expect(yield* api.record(original, 1, 1, value)).toMatchObject({ _tag: "rejected" });
        }
      }
      for (const cut of [false, true]) {
        const ledger = wrap(store.ledger, (tx) => ({
          ...tx,
          append: (...args) => {
            if (!cut) return Result.fail(new BadEntry({ part: "entry" }));
            tx.append(...args);
            throw new Error("before commit");
          },
        }));
        expect(
          yield* connect({ ledger, host: store.host }).fileTicket(request("cut")),
        ).toMatchObject(unavailable);
      }
      expect(yield* api.rows).toHaveLength(4);
      expect((yield* api.rows).at(-1)?.body).toMatchObject({
        ticket: 2,
        revision: 2,
        result: { _tag: "recorded", ticket: 2, revision: 2 },
        mutation: { _tag: "recordPlan", ticket: 2, expected: 1 },
        pending: { _tag: "update", ticket: 2, revision: 2 },
      });
      expect(yield* api.fileTicket(request("cut"))).toEqual(filed(4));
    }),
  depth,
);

it.effect.prop(
  "T6 only authorized absence is missing and reads keep the latest plan",
  {
    many: Schema.Boolean,
    text: Schema.String,
    notes: Schema.Array(Schema.String),
    time: Schema.Int,
  },
  ({ many, text, notes, time }) =>
    Effect.gen(function* () {
      const { connect, origin, deny, clear } = yield* world(many);
      const store = yield* memory;
      const api = connect(store);
      deny("read");
      expect(yield* api.runRead(1)).toEqual([]);
      clear();
      const failed = SendDoor.of(() => Result.fail(new TreeRefused({ reason: "unavailable" })));
      expect(yield* connect(store, origin, failed).runRead(1)).toEqual([]);
      expect(yield* api.runRead(1)).toMatchObject([{ answer: { _tag: "missing" } }]);
      yield* api.fileTicket(request("1"));
      yield* api.fileTicket(request("2"));
      const [initial] = yield* api.runRead(1);
      if (!initial?.answer || !("brief" in initial.answer)) return yield* Effect.die("no ticket");
      const brief = initial.answer.brief;
      expect(brief.plan).toBeUndefined();
      for (const expected of [1, 2]) {
        const send = request("p" + expected);
        const value: ReturnType<typeof plan> =
          expected === 1
            ? plan(text + expected)
            : {
                ...plan(text),
                parts: [
                  { text: "part " + text },
                  ...notes.map((note, i) => ({
                    text: "part " + note,
                    publication: {
                      id: "note" + i,
                      address: "https://example.org/" + i,
                      createdAt: time,
                      updatedAt: time,
                    },
                  })),
                ],
                corrections: notes.map((note) => ({ text: "correction " + note })),
              };
        expect(yield* api.record(send, 1, expected, value)).toEqual({
          _tag: "recorded",
          ticket: 1,
          revision: expected + 1,
        });
        expect(yield* api.runRead(1)).toEqual([
          {
            answer: {
              _tag: "found",
              brief: {
                ...brief,
                revision: expected + 1,
                plan: { ...value, project, ticket: 1, accepted: expected, request: send },
              },
            },
          },
        ]);
      }
      deny("write");
      expect((yield* Effect.flip(api.record(request("denied"), 1, 3))).reason).toBe("denied");
      clear();
      deny("read");
      expect((yield* Effect.flip(api.record(request("p1"), 1, 1, plan(text + 1)))).reason).toBe(
        "denied",
      );
      clear();
      expect(yield* api.runRead(2)).toEqual([
        { answer: { _tag: "found", brief: { ...brief, ticket: 2 } } },
      ]);
      expect(yield* api.rows).toHaveLength(4);
    }),
  depth,
);

it.effect.prop(
  "T7 a gap or forged last row makes the entire history unavailable",
  draws,
  ({ id, many, text }) =>
    Effect.gen(function* () {
      const { connect } = yield* world(many);
      const store = yield* memory;
      const api = connect(store);
      const first = request("first-" + id.slice(0, 249));
      for (const send of [first, request("2"), request("3")])
        yield* api.fileTicket(send, { ...help, body: text });
      const rows = yield* api.rows;
      const last = rows[2]!;
      const firstId = rows[0]!.id;
      const body = Schema.decodeUnknownSync(Schema.JsonObject)(last.body);
      const duplicate = {
        ...last,
        id: firstId,
        body: {
          ...body,
          request: first,
          pending: { _tag: "create", ticket: 3, revision: 1, request: firstId },
        },
      };
      const bad: Partial<Entry>[] = [
        { revision: Revision.make(4) },
        { position: rows[1]!.position },
        { stream: "elsewhere" },
        { type: "other" },
        { id: EntryId.make("bad") },
        ...[
          { project: "another" },
          { request: request("other") },
          { senders: [] },
          { ticket: 4 },
          { revision: 2 },
          { result: filed(4) },
          { pending: { _tag: "update", ticket: 3, revision: 1, request: last.id } },
          { extra: true },
          { mutation: { _tag: "file", expected: 1, contents: help } },
        ].map((change) => ({ body: { ...body, ...change } })),
      ];
      const broken = (entry: Entry, index = 2) =>
        wrap(store.ledger, (tx) => ({
          ...tx,
          read: (name, after) => {
            const page = tx.read(name, after);
            return {
              ...page,
              entries: page.entries.map((e) => (e.id === rows[index]!.id ? entry : e)),
            };
          },
          get: (name, id) => (id === rows[index]!.id ? Option.some(entry) : tx.get(name, id)),
        }));
      for (const ledger of [
        ...bad.map((change) => broken({ ...last, ...change })),
        broken(duplicate),
        broken({ ...rows[0]!, revision: Revision.make(0) }, 0),
        broken({ ...rows[1]!, revision: Revision.make(1) }, 1),
        broken({ ...rows[1]!, position: rows[0]!.position }, 1),
        wrap(store.ledger, (tx) => ({
          ...tx,
          read: (stream, after) => {
            const page = tx.read(stream, after);
            return after === 0 ? { ...page, next: Option.some(Revision.make(1)) } : page;
          },
        })),
        wrap(store.ledger, (tx) => ({
          ...tx,
          read: (stream, after) => {
            const page = tx.read(stream, after);
            return after === 2 ? { ...page, next: Option.some(last.revision) } : page;
          },
        })),
        wrap(store.ledger, (tx) => ({
          ...tx,
          head: (name) => ({ ...tx.head(name), revision: Revision.make(4) }),
        })),
        wrap(store.ledger, (tx) => ({
          ...tx,
          head: (name) => ({ ...tx.head(name), position: rows[0]!.position }),
        })),
        wrap(store.ledger, (tx) => ({
          ...tx,
          read: () => {
            throw new Error("read failed");
          },
        })),
        ...[Option.none<Revision>(), Option.some(Revision.make(0)), Option.some(last.revision)].map(
          (next) =>
            wrap(store.ledger, (tx) => ({
              ...tx,
              read: () => ({ entries: rows.slice(0, 2), next }),
            })),
        ),
      ]) {
        const damaged = connect({ ...store, ledger });
        expect(yield* damaged.runRead(1)).toEqual([]);
        expect(yield* damaged.fileTicket(request("new"))).toMatchObject(unavailable);
        expect(yield* damaged.runRead(4)).toEqual([]);
        expect(yield* api.rows).toEqual(rows);
      }
    }),
  depth,
);

it.effect("T8 scenario: recover ticket 7 after a lost reply offline", () =>
  Effect.gen(function* () {
    const store = yield* memory;
    yield* story(Effect.succeed(store));
  }),
);
