import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, Position, type Transaction } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Equal, Option, Schema, Scope } from "effect";

import { readersOf } from "./Access.ts";
import { type Step, type World, world as room } from "./Connections.test-support.ts";
import { setup } from "./JobRows.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { older, opening } from "./OldPrompt.test-support.ts";
import type { JobQuery, JobReply, JobRow } from "./RoutingLedger.ts";
import { message, send, stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Builds = Parameters<typeof opening>[3];
type Draw = Parameters<typeof room>[0];
type Place = JobQuery["after"];
type Whole = Effect.Success<ReturnType<Effect.Success<ReturnType<World["reader"]>>["all"]>>;
type Chain = Parameters<World["reader"]>[0];

/** What a receipt of a send says, read as plain data and never by the code under test. */
const Receipt = Schema.Struct({
  send: ProcessLedger.Addressed.fields.send,
  source: Schema.optionalKey(Schema.String),
  decision: Schema.Struct({
    _tag: Schema.String,
    position: Schema.optionalKey(Schema.Number),
  }),
});
const receipts = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  return (yield* read(ledger, "os/sends")).map((row) => ({
    ...Schema.decodeUnknownSync(Receipt)(row.body),
    id: row.id,
    at: row.arrivedAt,
  }));
});

/** The room of `Connections.test-support.ts`, with the agent of one of its people in it too. */
const world = Effect.fnUntraced(function* (draw: Draw, vault?: Parameters<typeof room>[3]) {
  const f = yield* room(draw, undefined, 0, vault);
  const agent = yield* f.summon;
  for (const relation of ["agentReader", "agentUser"])
    yield* f.grant(f.roomId, relation, "agent:" + encodeURIComponent(agent.id));
  // Each sender chain by the reader its lines belong to. The second name behind a line is nobody to it.
  const chains = {
    ada: [[f.guest], [f.guest, f.host]],
    noor: [[f.host], [f.host, f.guest]],
    helper: [[agent], [agent, f.guest]],
  } as const satisfies Record<string, readonly Chain[]>;
  type Who = keyof typeof chains;
  const people = ["ada", "noor", "helper"] as const;
  const names = { ada: f.guest.actsFor, noor: f.host.actsFor, helper: agent.name };
  /** Type one line that is accepted, and give the one row that its sender must read for it. */
  const put = Effect.fnUntraced(function* (
    who: Who,
    text: string,
    { second = false, key }: { second?: boolean; key?: typeof Program.DeliveryId.Type } = {},
  ) {
    const reply = yield* f.typeAs(chains[who][second ? 1 : 0], text, key);
    if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
    const saved = (yield* receipts(f.ledger)).find(
      ({ decision }) => decision.position === reply.position,
    )!;
    return {
      source: f.root,
      occurrence: "typed:" + keyOf(saved.send),
      position: Position.make(reply.position),
      at: saved.at,
      text,
      job: { id: f.root, name: names[who], starter: readersOf(chains[who][0])[0].id },
    } satisfies JobRow;
  });
  /** Give each of these jobs its first work. That shows as "running", once, whatever comes later. */
  const warm = Effect.fnUntraced(function* (aliases: Iterable<string>) {
    const before = f.heard.length;
    for (const alias of aliases) yield* put("noor", `@${alias} check --commit first`);
    yield* f.until(
      "the first work of each job",
      Effect.sync(() => f.heard.length >= before + [...aliases].length || undefined),
    );
  });
  const words = new Map<string, number>();
  /** A line that the job answers with one word that everybody reads. It ends once the word is saved. */
  const loud = Effect.fnUntraced(function* (who: Who, [to, alias]: readonly [Step, string]) {
    const count = (words.get(to.id) ?? 0) + 1;
    words.set(to.id, count);
    const row = yield* put(who, `@${alias} say --commit w${count}`);
    yield* f.events(to, count);
    return row;
  });
  /** The rows of typed lines. Today the only other rows of this shape are the flow's own. */
  const typed = (rows: readonly JobRow[]) => rows.filter(({ source }) => source === f.root);
  const others = (who: Who) =>
    people.flatMap((other) => (other === who ? [] : (chains[other] as readonly Chain[])));
  /** Close the project and open it with these builds. */
  const openWith = (builds: Builds) =>
    f.close.pipe(
      Effect.andThen(opening(f.ledger, f.project, [f.host], builds)),
      Effect.andThen(f.open),
    );
  const isHers = (chain: Chain) => Equal.equals(chain[0], f.host);
  return { ...f, agent, chains, people, put, warm, loud, typed, others, isHers, openWith };
});
/** How far a reply told this reader's own lines. */
const placeOf = (f: Pick<World, "root">, after: Place) =>
  after?.jobs.find(({ target }) => target === f.root)?.after;
const said = (rows: readonly JobRow[], job: string) =>
  rows.filter((row) => row.job.id === job && row.text === "said");
/** The same store, one row in each answer. */
const paged = (ledger: Ledger["Service"]) =>
  Ledger.of({
    ...ledger,
    transaction: (step) =>
      ledger.transaction((tx, prefix) =>
        step(
          {
            ...tx,
            // Not the signed members and rooms, which each request reads from their start.
            read: (stream, after, options) =>
              tx.read(stream, after, stream.startsWith("os/") ? { limit: 1 } : options),
          },
          prefix,
        ),
      ),
  });
/** The same store with each transaction's view changed. */
const altered =
  (change: (tx: Transaction) => Partial<Transaction>) => (ledger: Ledger["Service"]) =>
    Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx, prefix) => step({ ...tx, ...change(tx) }, prefix)),
    });

// Plant: show it only when the job answered.
it.effect.prop(
  "T1 an accepted line shows to its sender as typed, once, live and after a reopening, also when the job says nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const who = f.people[draw.word % 3]!;
      const open = yield* f.reader(f.chains[who][0]);
      const first = yield* open.all();
      expect(f.typed(first.rows)).toEqual([]);
      const lines = [
        `check --commit c${draw.id}`,
        'note --why "two  words"',
        "check --commit same",
        "check --commit same",
        "pair --one x --two y",
      ];
      const at = draw.id % lines.length;
      const expected: JobRow[] = [];
      const live: JobRow[] = [];
      let { after }: { after: Place } = first;
      for (const [i, line] of [...lines.slice(at), ...lines.slice(0, at)].entries()) {
        const second = (draw.word + i) % 2 === 0;
        expected.push(yield* f.put(who, `@a ${line}`, { second }));
        if (i === 2) expected.push(yield* f.loud(who, a));
        // Some looks find one new line, and some find more.
        if (draw.order || i % 2) {
          const next: Whole = yield* open.all(after, true);
          live.push(...f.typed(next.rows));
          after = next.after;
        }
      }
      live.push(...f.typed((yield* open.all(after, true)).rows));
      expect(live).toEqual(expected);
      for (const chain of f.chains[who])
        expect(f.typed((yield* (yield* f.reader(chain)).all()).rows)).toEqual(expected);
      yield* f.reopen;
      const again = yield* f.reader(f.chains[who][0]);
      expect(f.typed((yield* again.all()).rows)).toEqual(expected);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: check the room's read right in place of the sender; take the end of the saved sends as the place.
for (const who of ["ada", "noor", "helper"] as const)
  it.effect.prop(
    "T2 nobody but its sender can tell that a line was typed, not by a row, a place or a count, live, opened again, over many pages and after a later word: " +
      who,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const a = [yield* f.step("box", "a"), "a"] as const;
        // More jobs than one reply opens.
        const more = yield* Effect.forEach("bcdefghij", (alias) => f.step("box", alias));
        yield* f.warm("bcdefghij");
        yield* f.loud("noor", a);
        const agent = yield* f.reader(f.chains.helper[0], paged);
        const heard = yield* agent.all();
        // The agent reads what the job says, so an empty answer below is no closed door.
        expect(said(heard.rows, a[0].id)).toHaveLength(1);
        expect(heard.pages).toBeGreaterThan(1);
        expect(heard.after.jobs.map(({ target }) => target)).toEqual(
          expect.arrayContaining(more.map((job) => job.id)),
        );
        // Ada reads what Noor starts, but may use nothing.
        if (who === "noor") yield* f.lose;
        const others = f.others(who);
        // One of them has a store that answers one row at a time.
        const slow = draw.word % others.length;
        const readers = yield* Effect.forEach(others, (chain, n) =>
          f.reader(chain, n === slow ? paged : undefined),
        );
        const open = yield* Effect.forEach(readers, (one) => one.all());
        const look = Effect.forEach(readers, (one, n) =>
          Effect.all([one.all(), one.all(open[n]!.after), one.all(open[n]!.after, true)]),
        );
        const before = yield* look;
        const mine = yield* f.reader(f.chains[who][0]);
        const own = yield* mine.all();
        const secret = `secret${draw.id}`;
        const line = yield* f.put(who, `@a check --commit ${secret}`);
        // The sender gets it, so there is something to hide.
        expect(f.typed((yield* mine.all(own.after)).rows)).toEqual([line]);
        // Every job here says nothing to this one, and the last job is asked in a later page.
        yield* f.put(who, `@j check --commit ${secret}`, { second: who !== "noor" });
        expect(yield* look).toEqual(before);
        yield* f.loud(who, a);
        for (const [n, one] of readers.entries())
          for (const live of [false, true]) {
            const { rows, after } = yield* one.all(open[n]!.after, live);
            // The jobs are Noor's. Whoever has not joined gets no live words of another person's job.
            const word = !live || f.isHers(others[n]!);
            expect(rows.map((row) => [row.job.id, row.text])).toEqual(
              word ? [[a[0].id, "said"]] : [],
            );
            expect(placeOf(f, after)).toBe(placeOf(f, open[n]!.after));
            expect(JSON.stringify([rows, after])).not.toContain(secret);
            expect(JSON.stringify([rows, after])).not.toContain(line.occurrence);
          }
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: drop the check for the typed text; make the row's id from the text.
it.effect.prop(
  "T3 one Enter is one row: a line typed twice, one a connection or a script carries on, one sent again, and a reply asked for again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const steps = [];
      for (const alias of "abcdefghi") steps.push(yield* f.step("box", alias));
      yield* f.step("relay", "r");
      yield* f.wire("noor", "@a: said -> @b.pass");
      yield* f.wire("noor", "@b: said -> @c.check");
      const who = draw.order ? "noor" : "ada";
      const reader = yield* f.reader(f.chains[who][0], draw.word % 2 ? paged : undefined);
      const opened = yield* reader.all();
      const key = delivery("again" + draw.id);
      const expected = [
        yield* f.put(who, "@d check --commit same"),
        yield* f.put(who, "@d check --commit same"),
        yield* f.put(who, "@a say --commit on"),
        yield* f.put(who, "@r go --commit script"),
        yield* f.put(who, "@i check --commit key", { key }),
      ];
      // The same line under the same id, as a lost answer makes a prompt send it.
      yield* f.put(who, "@i check --commit key", { key });
      yield* f.watched();
      const sends = yield* f.until(
        "every message the lines became",
        Effect.map(f.sends, (all) => (all.length >= 2 ? all : undefined)),
      );
      expect(sends.length).toBeGreaterThanOrEqual(2);
      let { after }: { after: Place } = opened;
      const live: JobRow[] = [];
      for (;;) {
        const lost = yield* reader.ask(after);
        const reply: JobReply = yield* reader.ask(after);
        expect(reply).toEqual(lost);
        live.push(...f.typed(reply.rows));
        after = reply.after;
        if (!reply.more && !reply.rows.length) break;
      }
      expect(live).toEqual(expected);
      const whole = f.typed((yield* reader.all()).rows);
      expect(whole).toEqual(expected);
      expect(new Set(whole.map(({ occurrence }) => occurrence)).size).toBe(expected.length);
    }).pipe(Effect.scoped),
  depth,
);

/** The same row with other fields in what it saved. */
const changed = (row: Entry, fields: object): Entry => ({
  ...row,
  body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(row.body), ...fields },
});
// Plants: stop at the line; leave out every line of a job that cannot be read whole; tell a line whose records do not agree.
it.effect.prop(
  "T3 a line whose records do not agree is left out alone, for good, and each line before and after it shows once, live and after a reopening",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = yield* f.step("box", "b");
      const who = draw.order ? "noor" : "ada";
      const opening = (yield* (yield* f.reader(f.chains[who][0])).all()).after;
      const one = yield* f.put(who, "@a check --commit one");
      const two = yield* f.put(who, "@b check --commit two");
      const three = yield* f.loud(who, a);
      const key = two.occurrence.slice("typed:".length);
      /** Both ways to read the row of the second line. */
      const receipt = (change: (row: Entry) => Entry) =>
        altered((tx) => ({
          get: (stream, entry) =>
            Option.map(tx.get(stream, entry), (row) =>
              stream === "os/sends" && row.id === key ? change(row) : row,
            ),
          read: (stream, ...rest) => {
            const page = tx.read(stream, ...rest);
            return stream === "os/sends"
              ? {
                  ...page,
                  entries: page.entries.map((row) => (row.id === key ? change(row) : row)),
                }
              : page;
          },
        }));
      const damaged = {
        "its row is not readable": receipt((row) => ({ ...row, body: "spoiled" })),
        "its text is not the one that was sent": receipt((row) => changed(row, { source: "x" })),
        "nobody signed it": receipt((row) => ({ ...row, metadata: {} })),
        "another person signed it": receipt((row) => ({
          ...row,
          metadata: {
            ...row.metadata,
            identity: { _tag: "stamped", senders: f.chains[who === "ada" ? "noor" : "ada"][0] },
          },
        })),
        "it was sent to another computer": receipt((row) =>
          changed(row, { to: { ...b, computer: "elsewhere" } }),
        ),
        "its mail is gone": altered((tx) => ({
          get: (stream, entry) =>
            stream === "inbox/" + b.name ? Option.none() : tx.get(stream, entry),
        })),
        "no refusal stands where its refusal would": altered((tx) => ({
          get: (stream, entry) =>
            tx.get(stream === "os/refusals" && entry === key ? "os/sends" : stream, entry),
        })),
        "its job's start is not readable": altered((tx) => ({
          read: (stream, ...rest) => {
            const page = tx.read(stream, ...rest);
            return stream === "processes/" + b.name
              ? { ...page, entries: page.entries.map((row) => ({ ...row, body: "spoiled" })) }
              : page;
          },
        })),
      };
      const four = yield* Effect.cached(f.put(who, "@a check --commit four"));
      const names = Object.keys(damaged) as (keyof typeof damaged)[];
      // All of them, over the runs.
      const picked = names.filter((_, n) => (n + draw.word) % 2 === 0);
      const live = yield* Effect.forEach(picked, (name) =>
        Effect.gen(function* () {
          const blind = yield* f.reader(f.chains[who][0], damaged[name]);
          const first = yield* blind.all(opening);
          expect(f.typed(first.rows), name).toEqual([one, three]);
          expect(said(first.rows, a[0].id), name).toHaveLength(1);
          expect((yield* blind.all(first.after)).rows, name).toEqual([]);
          return { name, blind, after: first.after };
        }),
      );
      const last = yield* four;
      for (const { name, blind, after } of live) {
        expect(f.typed((yield* blind.all(after)).rows), name).toEqual([last]);
        const again = yield* f.reader(
          f.chains[who][0],
          damaged[name],
          name.replaceAll(/\W/gu, "-"),
        );
        expect(f.typed((yield* again.all()).rows), name).toEqual([one, three, last]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave out a line whose job cannot be read whole; show a line whose job its reader may not open.
it.effect.prop(
  "T3 a line shows when a version is gone, that of its job or of a step of it, or a part of what the job said, and never to who may not open the job",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.grant("secret", "reader");
      const native = yield* f.native("svc");
      yield* f.save(f.to);
      yield* f.publish(0, "one", "a");
      yield* f.typeTo(f.to, "script 1", undefined, message("report", "x"));
      yield* f.typeTo(native, "native 1");
      const step = f.children[draw.word % 2]!;
      const hosts = {
        whole: {},
        "no version of a step": { lacks: [step.id] },
        "no version of either job": { lacks: [f.to.id, native.id] },
        "a hole in what both said": {
          alter: (tx: Transaction): Transaction => ({
            ...tx,
            read: (name, after, options) =>
              [stream(f.to), stream(native)].includes(name)
                ? { entries: [], next: Option.none() }
                : tx.read(name, after, options),
          }),
        },
      };
      const texts = (rows: readonly JobRow[]) =>
        rows.flatMap(({ source, text }) => (source === f.root ? [text] : []));
      const live = yield* Effect.forEach(Object.entries(hosts), ([name, options]) =>
        Effect.gen(function* () {
          const reader = yield* f.reader(undefined, options);
          const { rows, after } = yield* reader.all();
          expect(texts(rows), name).toEqual(["script 1", "native 1"]);
          return { name, reader, after };
        }),
      );
      yield* f.typeTo(f.to, "script 2", undefined, message("report", "x"));
      yield* f.typeTo(native, "native 2");
      for (const { name, reader, after } of live) {
        const next = yield* reader.all({ history: true, ...(after ? { after } : {}) });
        expect(texts(next.rows), name).toEqual(["script 2", "native 2"]);
      }
      // The folder of the native job's program is closed to them now.
      yield* f.grant("secret", "reader", undefined, "Delete");
      for (const [name, options] of Object.entries(hosts)) {
        const { rows } = yield* (yield* f.reader(undefined, options)).all();
        expect(texts(rows), name).toEqual(["script 1", "script 2"]);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: show the line of every job that cannot be read; say that a job is known before its access checks; show a line when nothing was found out
// about its job; leave out the line of a job that never had a version.
it.effect.prop(
  "T3 a job that its sender may not open gives no line, whatever is missing of it: its version, its start as it was saved, or both",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const native = yield* f.native("svc");
      yield* f.save(native);
      yield* f.typeTo(native, "native 1");
      /** The same store with what the project saved of the job changed. */
      const saved = (change: (row: Entry) => Entry) => ({
        alter: (tx: Transaction): Transaction => ({
          ...tx,
          read: (name, ...rest) => {
            const page = tx.read(name, ...rest);
            return name === "processes/" + native.name
              ? { ...page, entries: page.entries.map(change) }
              : page;
          },
        }),
      });
      // It names a parent that never started it. So its start is still found, and what it was started from is not.
      const parent = { id: f.to.id, process: "rooms/flow", pid: crypto.randomUUID() };
      const damaged = saved((row) =>
        changed(row, {
          parent,
          ...(row.type === "starting" ? { request: JSON.stringify([f.to.id, native.id]) } : {}),
        }),
      );
      const gone = { lacks: [native.id] };
      const never = saved((row) => {
        const { version: _, ...body } = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
        return { ...row, body };
      });
      const texts = (options: Parameters<typeof f.reader>[1]) =>
        Effect.gen(function* () {
          const { rows } = yield* (yield* f.reader(undefined, options)).all();
          return rows.flatMap(({ source, text }) => (source === f.root ? [text] : []));
        });
      const all = Effect.all({
        whole: texts({}),
        gone: texts(gone),
        damaged: texts(damaged),
        both: texts({ ...damaged, ...gone }),
      });
      // The folder of the job's program is closed to them.
      expect(yield* all).toEqual({ whole: [], gone: [], damaged: [], both: [] });
      yield* f.grant("secret", "reader");
      // A damaged start does not say whether they may open the job, so that gives no line here either.
      const shown = ["native 1"];
      expect(yield* all).toEqual({ whole: shown, gone: shown, damaged: [], both: [] });
      expect(yield* texts(never)).toEqual(shown);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: call the place 0 when no line can be read; leave out the entry at an opening.
it.effect.prop(
  "T3 when no line can be read now, the reply keeps the place, and all of them show once when they can",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const who = draw.order ? "noor" : "ada";
      const opening = (yield* (yield* f.reader(f.chains[who][0])).all()).after;
      const one = yield* f.put(who, "@a check --commit one");
      const then = (yield* (yield* f.reader(f.chains[who][0])).all(opening)).after;
      const two = yield* f.loud(who, a);
      // A hole in the saved sends, which says nothing of any one line.
      const holed = altered((tx) => ({
        read: (stream, ...rest) => {
          const page = tx.read(stream, ...rest);
          return stream === "os/sends" ? { ...page, entries: page.entries.slice(1) } : page;
        },
      }));
      for (const [from, due] of [
        [undefined, [one, two]],
        [opening, [one, two]],
        [then, [two]],
      ] as const) {
        const follow = from ? undefined : "holed";
        const none = yield* f.reader(f.chains[who][0], holed, follow);
        const first = yield* none.all(from);
        expect(f.typed(first.rows)).toEqual([]);
        expect(placeOf(f, first.after)).toBe(from ? placeOf(f, from) : "0");
        expect(said(first.rows, a[0].id)).toHaveLength(1);
        const well = yield* f.reader(f.chains[who][0], undefined, follow);
        expect(f.typed((yield* well.all(first.after)).rows)).toEqual(due);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the lines before the jobs.
it.effect.prop(
  "T4 a line stands above what its job says about it, also when both are saved between two reads of one request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      yield* f.step("box", "b");
      yield* f.put("noor", "@b check --commit before");
      const who = draw.order ? "noor" : "helper";
      // Its prompt is open already, so the race is over the line alone.
      yield* f.put(who, "@b check --commit open");
      const scope = yield* Effect.scope;
      let left = -1;
      let past = false;
      const typed: JobRow[] = [];
      const reader = yield* f.reader(f.chains[who][0], (ledger) =>
        Ledger.of({
          ...ledger,
          transaction: (step) =>
            Effect.tap(ledger.transaction(step), () =>
              Effect.gen(function* () {
                if (left-- !== 0) return;
                past = true;
                typed.push(yield* f.loud(who, a));
              }).pipe(Scope.provide(scope), Effect.orDie),
            ),
        }),
      );
      let after: Place = draw.word % 2 ? (yield* reader.all()).after : undefined;
      for (let at = 0; ; at++) {
        expect(at).toBeLessThan(60);
        [left, past] = [at, false];
        const seen: JobRow[] = [];
        const look = Effect.gen(function* () {
          const next = yield* reader.all(after);
          seen.push(...next.rows);
          after = next.after;
        });
        for (let looks = 0; looks < 3 && !past; looks++) yield* look;
        if (!past) break;
        yield* look;
        const line = typed.at(-1)!;
        const own = seen.filter(({ occurrence }) => occurrence === line.occurrence);
        expect(own, "place " + at).toEqual([line]);
        const above = seen.findIndex(({ occurrence }) => occurrence === line.occurrence);
        const answer = seen.findIndex((row) => row.text === "said" && row.position > line.position);
        expect(answer, "place " + at).toBeGreaterThan(above);
      }
      expect(typed.length).toBeGreaterThan(3);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: show refused sends too.
it.effect.prop(
  "T5 a line refused at Enter adds nothing for anybody, live or after a reopening",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.step("box", "a");
      const kept = yield* f.put("ada", "@a check --commit kept");
      yield* f.lose;
      const all = Effect.forEach(
        f.people.flatMap((who) => f.chains[who] as readonly Chain[]),
        (chain) => Effect.flatMap(f.reader(chain), (one) => one.all()),
      );
      const before = yield* all;
      const count = (yield* receipts(f.ledger)).length;
      const lines = [
        `@nobody check --commit n${draw.id}`,
        "@a nothing",
        "@a check --wrong x",
        `@a check --commit no${draw.word}`,
      ];
      for (const line of draw.order ? lines : lines.toReversed())
        expect((yield* f.type("ada", line))._tag, line).toBe("refused");
      // The one without use is saved with its refusal, so a room that told every send would tell it.
      expect((yield* receipts(f.ledger)).slice(count).map(({ decision }) => decision._tag)).toEqual(
        ["refused"],
      );
      expect(yield* all).toEqual(before);
      expect(f.typed(before[0]!.rows)).toEqual([kept]);
      yield* f.reopen;
      expect(f.typed((yield* (yield* f.reader(f.chains.ada[0])).all()).rows)).toEqual([kept]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave out the access check on the second request, or for the job behind the line.
it.effect.prop(
  "T6 a reader without the room gets no line, one with it back gets their own alone, and a job hidden from its sender gives none",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.step("box", "a");
      const line = yield* f.put("ada", "@a check --commit mine");
      yield* f.put("noor", "@a check --commit hers");
      const chain = f.chains.ada[0];
      const open = yield* f.reader(chain);
      const place = (yield* open.all()).after;
      const later = yield* f.put("ada", "@a check --commit later");
      // Without use the room and its older lines stay readable.
      yield* f.lose;
      expect(f.typed((yield* open.all()).rows)).toEqual([line, later]);
      expect(f.typed((yield* open.all(place)).rows)).toEqual([later]);
      yield* f.regain;
      // The job's program is in a folder that Ada may not open now.
      const pack = (yield* (yield* f.browser([f.host])).open("/packs/sample")).read.room;
      yield* f.change({ _tag: "restricted", room: pack });
      yield* f.setup(pack);
      const hidden = yield* f.reader(chain);
      const nothing = yield* hidden.all();
      expect(nothing.rows).toEqual([]);
      expect(f.typed((yield* hidden.all(place)).rows)).toEqual([]);
      yield* f.grant(pack, "reader");
      const back = yield* f.reader(chain);
      expect(f.typed((yield* back.all()).rows)).toEqual([line, later]);
      // What was held back while the job was hidden comes with the job, at an open prompt too.
      expect(f.typed((yield* back.all(nothing.after)).rows)).toEqual([line, later]);
      yield* f.grant(f.roomId, "reader", f.them, "Delete");
      for (const from of [undefined, place])
        expect((yield* Effect.flip(open.all(from))).reason).toBe("denied");
      expect((yield* Effect.flip(f.reader(chain))).reason).toBe("denied");
      yield* f.grant(f.roomId, "reader");
      expect((yield* Effect.flip(open.all(place))).reason).toBe("denied");
      const again = yield* f.reader(chain);
      expect(f.typed((yield* again.all()).rows)).toEqual([line, later]);
    }).pipe(Effect.scoped),
  depth,
);

/**
 * THE LINE BEHIND A HIDDEN JOB. Ada types X to a job, and may not open its folder any more when her prompt looks. Then Y, her line to another job,
 * shows. Then she may open the folder again. X does not show at that prompt. It is late and not lost: it stands once in each prompt that opens from
 * then on. Every line after it shows live. This is what the open prompt gets for X:
 */
const lateX: readonly JobRow[] = [];
/**
 * Whether the open prompt follows X's job again. It never takes back a job that it knew, or one older than a job that it was told of since. It is so
 * for the jobs' own words with no typed line too. So of these cases there is one where an answer to X stands at the open prompt without X.
 */
const followsAgain = (place: "older" | "newer", known: boolean) => place === "newer" && !known;
// Plants: move the place past X when nothing else showed; show X while the folder is closed; put X's place into the reply while it is hidden; start
// again from the first line when a right changed; keep the place before a hidden line.
for (const place of ["older", "newer"] as const)
  for (const known of [true, false])
    it.effect.prop(
      `T6 a line behind a hidden job is late when another line showed before the job was back: that job is the ${place} one, and the open prompt ${
        known ? "knew both" : "had not looked since they started"
      }`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>();
          const f = yield* world(draw, (commit) =>
            commit === "X" ? Deferred.await(gate) : Effect.void,
          );
          const folder = (yield* (yield* f.browser([f.host])).open("/packs/sample/aside")).read
            .room;
          yield* f.change({ _tag: "restricted", room: folder });
          yield* f.setup(folder);
          const opens = f.grant(folder, "reader");
          const closes = f.grant(folder, "reader", f.them, "Delete");
          yield* opens;
          const chain = f.chains.ada[0];
          const prompt = yield* f.reader(chain);
          let after = (yield* prompt.all()).after;
          const look = Effect.gen(function* () {
            const next = yield* prompt.all(after, true);
            after = next.after;
            return next.rows;
          });
          /** A new prompt, and what it is told first. */
          const opened = (name: string) =>
            Effect.flatMap(f.reader(chain, undefined, name), (one) =>
              Effect.map(one.all(), (first) => ({ one, ...first })),
            );
          // Ada starts both, so she reads their words live without joining.
          const start = { older: f.step("vault", "x", "ada"), newer: f.step("box", "y", "ada") };
          const [x, y] =
            place === "older"
              ? yield* Effect.all([start.older, start.newer])
              : (yield* Effect.all([start.newer, start.older])).toReversed();
          if (!x || !y) return yield* Effect.die("no job");
          if (known) expect(yield* look).toEqual([]);
          /** The rows as a person reads them: a typed line as it is, a job's word under its name. */
          const shown = (rows: readonly JobRow[]) =>
            rows.map((row) =>
              row.source === f.root ? row : (row.job.id === x.id ? "x: " : "y: ") + row.text,
            );
          // The whole of both replies while the folder is closed and nothing is typed yet.
          const beside = yield* f.reader(chain, undefined, "beside");
          const closed = Effect.all([beside.all(after, true), beside.all()]);
          yield* closes;
          const before = yield* closed;
          yield* opens;
          const lineX = yield* f.put("ada", "@x ask --commit X");
          yield* f.until(
            "X taken",
            Effect.sync(() => f.heard.some(({ commit }) => commit === "X") || undefined),
          );
          yield* closes;
          // Not a row, a count, a page or a place says that X is there.
          expect(yield* closed).toEqual(before);
          const lineY = yield* f.loud("ada", [y, "y"]);
          const answered = [lineY, "y: running", "y: said"];
          const live = yield* look;
          expect(shown(live)).toEqual(answered);
          const reopened = yield* opened("closed");
          expect(shown(reopened.rows)).toEqual(answered);
          for (const reply of [
            { rows: live, after },
            { rows: reopened.rows, after: reopened.after },
          ]) {
            expect(placeOf(f, reply.after)).toBe(String(lineY.position));
            expect(reply.after!.jobs.map(({ target }) => target).toSorted()).toEqual(
              [y.id, f.root].toSorted(),
            );
            expect(JSON.stringify(reply)).not.toContain(lineX.occurrence);
          }
          yield* opens;
          expect(yield* look).toEqual(lateX);
          expect(yield* look).toEqual([]);
          const back = yield* opened("back");
          expect(shown(back.rows)).toEqual([lineX, ...answered]);
          // The job answers X only now.
          yield* Deferred.succeed(gate, undefined);
          yield* f.events(x, 1);
          const again = followsAgain(place, known) ? ["x: said"] : [];
          expect(shown(yield* look)).toEqual(again);
          // A prompt that opened since has both.
          const next = yield* back.one.all(back.after, true);
          expect(shown(next.rows)).toEqual(["x: said"]);
          const second = yield* f.put("ada", "@x ask --commit X2");
          yield* f.events(x, 2);
          expect(shown(yield* look)).toEqual([second, ...again]);
          expect(shown((yield* back.one.all(next.after, true)).rows)).toEqual([second, "x: said"]);
          const third = yield* f.loud("ada", [y, "y"]);
          expect(shown(yield* look)).toEqual([third, "y: said"]);
          expect(yield* look).toEqual([]);
          // What a job said before is never told to a prompt that opens after access to it was away. The lines are.
          expect(shown((yield* opened("last")).rows)).toEqual([
            lineX,
            ...answered,
            second,
            third,
            "y: said",
          ]);
          expect(f.heard.flatMap(({ child, commit }) => (child === x.id ? [commit] : []))).toEqual([
            "X",
            "X2",
          ]);
          expect(yield* read(f.ledger, "inbox/" + x.name)).toHaveLength(2);
        }).pipe(Effect.scoped),
      depth,
    );

// Plants: add a row that says a line was answered; save how far a reader was told.
it.effect.prop(
  "T7 no row says that a line was taken, and no look saves anything",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const who = draw.order ? "noor" : "ada";
      const line = yield* f.put(who, `@a check --commit c${draw.id}`);
      yield* f.until(
        "the input at its job",
        Effect.sync(() => f.heard.length || undefined),
      );
      const word = yield* f.loud(who, a);
      const saves: string[] = [];
      // A prompt that opens saves a follow of each job, as it did before typed lines showed.
      const save = (stream: string) => {
        if (!stream.startsWith("os/follows/")) saves.push(stream);
      };
      const reader = yield* f.reader(f.chains[who][0], (ledger) =>
        Ledger.of({
          ...ledger,
          append: (...args) => {
            save(args[0]);
            return ledger.append(...args);
          },
          transaction: (step) =>
            ledger.transaction((tx, prefix) =>
              step(
                {
                  ...tx,
                  append: (...args) => {
                    save(args[0]);
                    return tx.append(...args);
                  },
                },
                prefix,
              ),
            ),
        }),
      );
      const { rows, after } = yield* reader.all();
      expect(rows.map(({ job, text }) => [job.id, text])).toEqual([
        [f.root, line.text],
        [a[0].id, "running"],
        [f.root, word.text],
        [a[0].id, "said"],
      ]);
      expect((yield* reader.all(after, true)).rows).toEqual([]);
      expect(saves).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the saved sends from the start on each look.
it.effect.prop(
  "T8 a look reads as many saved sends with 200 old lines as with 2",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const who = draw.order ? "noor" : "ada";
      let sends = 0;
      const reader = yield* f.reader(
        f.chains[who][0],
        altered((tx) => ({
          read: (stream, ...rest) => {
            const page = tx.read(stream, ...rest);
            if (stream === "os/sends") sends += page.entries.length;
            return page;
          },
          get: (stream, key) => {
            if (stream === "os/sends") sends++;
            return tx.get(stream, key);
          },
        })),
      );
      let { after }: { after: Place } = yield* reader.all();
      const costs = [];
      // A follow reads the receipt of each input of a job that runs, with or without typed lines. So a job with old lines ends before the count.
      const quit = Effect.fnUntraced(function* (alias: string, job: Step) {
        yield* f.put(who, `@${alias} quit`);
        yield* f.until(
          "the job to leave the place",
          Effect.gen(function* () {
            after = (yield* reader.all(after)).after;
            return after!.jobs.some(({ target }) => target === job.id) ? undefined : true;
          }),
        );
      });
      for (const old of [2, 198]) {
        const past = yield* f.step("box", "past" + old);
        for (let i = 0; i < old; i++) yield* f.put(who, `@past${old} check --commit o${i}`);
        yield* quit("past" + old, past);
        const alias = "now" + old;
        const now = yield* f.step("box", alias);
        yield* f.warm([alias]);
        after = (yield* reader.all(after)).after;
        sends = 0;
        expect((yield* reader.all(after)).rows).toEqual([]);
        const quiet = sends;
        const line = yield* f.put(who, `@${alias} check --commit new`);
        sends = 0;
        const next: Whole = yield* reader.all(after);
        expect(next.rows).toEqual([line]);
        after = next.after;
        costs.push([quiet, sends]);
        yield* quit(alias, now);
      }
      expect(costs[1]).toEqual(costs[0]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 2 } },
);

// Plant: add a field to the row, or to the reply.
it.effect.prop(
  "T9 a laptop of the build before this one reads the reply, and draws a typed line as a plain row with its text",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const who = f.people[draw.word % 3]!;
      const reader = yield* f.reader(f.chains[who][0]);
      const lines = [yield* f.put(who, "@a check --commit c1"), yield* f.loud(who, a)];
      const opened = yield* reader.ask();
      lines.push(yield* f.put(who, "@a check --commit c2"));
      const next = yield* reader.ask(opened.after, true);
      // Typing starts no job, so what the older loop skips by stays where it was.
      expect(next.after.through).toBe(opened.after.through);
      // It asks with the place it got, which it kept as it was.
      const known = older.decode(JSON.parse(JSON.stringify(opened)));
      expect(yield* reader.ask(known.after as Place, true)).toEqual(next);
      const drawn = [known, older.decode(JSON.parse(JSON.stringify(next)))].flatMap(({ rows }) =>
        rows.map((row) => older.jobLine({ project: f.project, room: f.roomId }, row)),
      );
      for (const line of lines)
        expect(drawn.filter(({ text }) => text === line.text)).toEqual([
          expect.objectContaining({
            _tag: "notice",
            senders: [{ id: f.root, name: line.job.name, starter: line.job.starter }],
          }),
        ]);
      // The loop of that prompt asks as often as it did, and stops at the same page.
      // One full page of jobs, and one that a single job more would fill.
      for (const alias of "bcdefghijklmno") yield* f.step("box", alias);
      const now = yield* older.pull((after) => reader.ask(after as Place));
      const then = yield* older.pull((after) =>
        Effect.map(reader.ask(after as Place), (reply) => ({
          ...reply,
          rows: reply.rows.filter(({ source }) => source !== f.root),
          after: olderPlace(f, reply.after),
        })),
      );
      expect(now.asked).toBe(2);
      expect(now.asked).toBe(then.asked);
      expect(now.rows.filter(({ source }) => source !== f.root)).toEqual(then.rows);
    }).pipe(Effect.scoped),
  depth,
);

/** The place as the build before this one writes it. */
const olderPlace = (f: Pick<World, "root">, after: NonNullable<Place>): NonNullable<Place> => ({
  ...after,
  jobs: after.jobs.filter(({ target }) => target !== f.root),
});

// Plants: start from the first line; start from now; let the lines share the connections' place.
it.effect.prop(
  "T11 a prompt that stays open while its project is updated gets no line from before, and every later row once and in order",
  {
    ...draws,
    moves: Schema.Array(Schema.Literals(["line", "word", "wire", "off", "restart", "lost"])).check(
      Schema.isMinLength(5),
      Schema.isMaxLength(9),
    ),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      yield* f.step("box", "b");
      yield* f.warm("b");
      const who = draw.order ? "noor" : "ada";
      const chain = f.chains[who][0];
      for (let i = 0; i < 12; i++) yield* f.put(who, `@a check --commit old${i}`);
      yield* f.wire("noor", "@a: said -> @b.check");
      yield* f.loud(who, a);
      let open = yield* f.reader(chain);
      let after: Place = olderPlace(f, (yield* open.all()).after);
      // Typed under the older build, and never told by it.
      yield* f.put(who, "@a check --commit late");
      const builds = { runner: "new", startup: "start" + draw.id };
      yield* f.openWith(builds);
      open = yield* f.reader(chain);
      const from = (yield* read(f.ledger, "os/sends")).at(-1)!.position;
      const told: JobRow[] = [];
      const look = Effect.fnUntraced(function* () {
        const next: Whole = yield* open.all(after);
        told.push(...next.rows);
        after = next.after;
      });
      if (draw.word % 2) {
        yield* look();
        expect(f.typed(told)).toEqual([]);
      }
      const edge = "@a: said -> @b.pass";
      let wired = false;
      // Each kind of row comes at least once, whatever is drawn.
      for (const move of [
        "line",
        ...draw.moves,
        "wire",
        "word",
        "off",
        "restart",
        "line",
      ] as const) {
        if (move === "line") yield* f.put(who, `@a check --commit new${told.length}`);
        if (move === "word") yield* f.loud(who, a);
        if (move === "wire" && !wired) {
          yield* f.wire("noor", edge);
          wired = true;
        }
        if (move === "off" && wired) {
          yield* f.off("noor", edge);
          wired = false;
        }
        // A reply that is lost moves no place.
        if (move === "lost") yield* open.all(after);
        if (move === "restart") {
          yield* look();
          yield* f.openWith(builds);
          open = yield* f.reader(chain);
        }
        yield* look();
      }
      yield* look();
      const opened = yield* f.reader(chain, undefined, "opened");
      const whole = (yield* opened.all()).rows.filter(({ position }) => position > from);
      const plain = (rows: readonly JobRow[]) =>
        rows.map(({ position, text, occurrence }) => ({ position, text, occurrence }));
      expect(plain(told)).toEqual(plain(whole));
      for (const text of ["connected " + edge, "disconnected " + edge, "said"])
        expect(told.map((row) => row.text)).toContain(text);
      expect(f.typed(told).length).toBeGreaterThanOrEqual(3);
      // An opening shows the older lines too.
      expect(f.typed((yield* open.all()).rows).length).toBeGreaterThanOrEqual(13 + 3);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: tell a line in every room that its sender may read.
it.effect.prop(
  "T12 a line to a process of another room shows in that process's room alone, to its sender alone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      yield* f.grant("secret", "reader");
      // As the start file's own processes, it was started by no line of a room.
      const job = yield* f.native("svc", "secret");
      const at = { path: "/public/secret" };
      const here = yield* f.reader();
      const there = yield* f.reader([f.guest], at);
      const host = yield* f.reader([f.host], at);
      const quiet = [yield* here.all(), yield* host.all()];
      const text = "@svc go --n " + draw.word;
      yield* f.typeTo(job, text);
      expect([yield* here.all(), yield* host.all()]).toEqual(quiet);
      expect((yield* here.all({ history: true, after: quiet[0]!.after! })).rows).toEqual([]);
      expect((yield* there.all()).rows.map((row) => row.text)).toEqual([text]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: add the typed lines to a file with private replies; add them to every file.
it.effect.prop(
  "T10 a file of the room holds no typed line, with private replies or without, for its sender and for others",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      yield* f.loud("ada", a);
      const readers = yield* Effect.forEach(["ada", "noor"] as const, (who) =>
        f.reader(f.chains[who][0]),
      );
      const files = (mine: boolean) =>
        Effect.forEach(readers, (reader) =>
          Effect.forEach(["text", "jsonl"] as const, (format) => reader.file(format, mine)),
        );
      const before = yield* files(false);
      expect(before[0]![0]).toContain("said");
      const line = yield* f.put("ada", "@a check --commit typed" + draw.id);
      expect(f.typed((yield* readers[0]!.all()).rows)).toContainEqual(line);
      expect(yield* files(false)).toEqual(before);
      expect((yield* files(true)).flat().join("\n")).not.toContain("check --commit");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: write the end of the saved sends into the place; write the place of the update into it.
it.effect.prop(
  "T2 every number a sender gets for their lines is one that their My requests gives, however much others typed between them",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.step("box", "a");
      yield* f.warm("a");
      const who = "ada";
      const reader = yield* f.reader(f.chains[who][0]);
      const before = yield* reader.all();
      // Somebody who typed nothing gets no number of anybody.
      expect(placeOf(f, before.after)).toBe("0");
      const others = Array.from({ length: draw.word % 4 }, (_, i) => i);
      const between = Effect.forEach(others, (i) =>
        f.put(i % 2 ? "noor" : "helper", `@a check --commit theirs${i}`),
      );
      const lines: JobRow[] = [];
      for (let i = 0; i < 2; i++) {
        lines.push(yield* f.put(who, `@a check --commit own${i}`));
        yield* between;
      }
      const checked = Effect.fnUntraced(function* (reply: Whole, rows: readonly JobRow[]) {
        expect(f.typed(reply.rows)).toEqual(rows);
        const { places } = yield* f.own(who);
        for (const { position } of f.typed(reply.rows)) expect(places).toContain(position);
        const place = placeOf(f, reply.after);
        expect(place).toBe(String(lines.at(-1)!.position));
        expect(places).toContain(Number(place));
      });
      const reply = yield* reader.all();
      yield* checked(reply, lines);
      // The rest of the reply is what it was before anybody typed.
      const rest = ({ rows, after }: Whole) => ({
        rows: rows.filter(({ source }) => source !== f.root),
        after: olderPlace(f, after),
      });
      expect(rest(reply)).toEqual(rest(before));
      yield* checked(yield* reader.all(before.after), lines);
      yield* f.openWith({ runner: "new", startup: "start" });
      yield* between;
      const updated = yield* f.reader(f.chains[who][0]);
      const next = yield* updated.all(olderPlace(f, reply.after));
      yield* checked(next, []);
      yield* between;
      yield* checked(yield* updated.all(next.after), []);
    }).pipe(Effect.scoped),
  depth,
);

const moves = ["line", "look", "same", "startup", "runner", "back", "job", "flow", "lost"] as const;
type Move = (typeof moves)[number];
type Plan = readonly [place: "old" | "new", ...moves: Move[]];
/** The place each starts with was written by the build before this one, or by this one. A look follows the last move. */
const named: readonly Plan[] = [
  // Enter just before one update, and just after it. The first line of the old place is not shown live, for the build that took it shows no typed
  // line at all, live or opened again. It shows once at the next opening, and the line after the update shows live. With this build's own place,
  // which has its entry, both show live. That is the case that must never lose a line.
  ["old", "line", "runner", "line"],
  ["new", "line", "runner", "line"],
  // A first line ever, then with each kind of restart before the look, once and twice.
  ["new", "line"],
  ...(["same", "startup", "runner", "job", "flow"] as const).flatMap((one): Plan[] => [
    ["new", "line", one, "look", "line"],
    ["new", "line", one, one, "line"],
  ]),
  ["new", "line", "back", "line", "back"],
  ["old", "runner", "look", "line"],
  ["old", "line", "runner", "look", "line", "same"],
  ...(["same", "startup", "job", "flow"] as const).flatMap((one): Plan[] => [
    ["old", "line", "runner", "line", one, "line"],
    ["old", "runner", "line", one, one, "line"],
  ]),
  ["old", "line", "runner", "line", "lost", "look", "line"],
  // These two reach the late line, below, and go on after it.
  ["old", "line", "runner", "line", "runner", "line", "look", "line"],
  ["old", "line", "runner", "line", "back", "line", "same", "look", "line"],
];
/**
 * THE ONE LATE LINE: two different updates between a line and the same prompt's next look, from a place that an older build wrote. Such a line does
 * not show live. It is late and not lost: its job takes it once, it shows once at the next opening, and every later line shows live. Nothing else
 * may be late, missing or double.
 */
const isLate = (line: { readonly updates: number }, now: { readonly updates: number }) =>
  line.updates > 0 && line.updates < now.updates;

interface Look {
  readonly rows: readonly JobRow[];
  readonly after?: Place;
}
/** One room, seen through one prompt of the person who types. */
interface Bench {
  readonly root: World["root"];
  readonly type: (text: string) => Effect.Effect<void, unknown, Scope.Scope>;
  /** What the prompt's next look gets. Without a place it is a prompt that opens. */
  readonly look: (after?: Place) => Effect.Effect<Look, unknown, Scope.Scope>;
  readonly open: (builds: Builds) => Effect.Effect<void, unknown, Scope.Scope>;
  /** What the job took, once it took this many lines. */
  readonly taken: (count: number) => Effect.Effect<readonly string[], unknown, Scope.Scope>;
  /** The job that takes the lines, or the room's flow, begins another life under the same project. */
  readonly crash: (what: "job" | "flow") => Effect.Effect<void, unknown, Scope.Scope>;
}
const follows = Effect.fnUntraced(function* (
  bench: Bench,
  place: Plan[0],
  drawn: readonly Move[],
  startup: string | undefined,
) {
  let serial = 0;
  let lates = 0;
  const all: string[] = [];
  let builds: Builds = { runner: "first", startup };
  const open = (next: Builds) => {
    builds = next;
    return bench.open(next);
  };
  const typed = (rows: readonly JobRow[]) =>
    rows.filter(({ source }) => source === bench.root).map(({ text }) => text);
  yield* open(builds);
  for (const [kind, ...plan] of [
    ...named.filter(([kind]) => kind === place),
    [place, ...drawn],
  ] as const) {
    const name = [kind, ...plan].join(", ");
    let after: Place = (yield* bench.look()).after;
    let old = kind === "old";
    if (old) after = olderPlace(bench, after!);
    let updates = 0;
    let lines: { text: string; updates: number }[] = [];
    for (const move of [...plan, "look"] as const) {
      if (move === "line") {
        const text = "line " + serial++;
        yield* bench.type(text);
        lines.push({ text, updates });
        all.push(text);
      } else if (move === "same") yield* open(builds);
      else if (move === "startup")
        yield* open({ ...builds, startup: startup && "start" + serial++ });
      else if (move === "runner") {
        updates++;
        yield* open({ ...builds, runner: "runner" + serial++ });
      } else if (move === "back") {
        // To another build, and to the one before it again.
        updates += 2;
        const now = builds;
        yield* open({ ...builds, runner: "runner" + serial++ });
        yield* open(now);
      } else if (move === "job" || move === "flow") yield* bench.crash(move);
      else {
        // The build that wrote an old place runs until the first update, and this law is not about its looks.
        if (old && updates === 0) continue;
        const next: Look = yield* bench.look(after);
        // That build never told what was typed to it. This one tells nothing from before it ran.
        const due = lines.filter((line) => !old || line.updates > 0);
        const late = old ? due.filter((line) => isLate(line, { updates })) : [];
        lates += late.length;
        expect(typed(next.rows), name).toEqual(
          due.filter((line) => !late.includes(line)).map(({ text }) => text),
        );
        if (move === "lost") continue;
        after = next.after;
        old = false;
        lines = [];
      }
    }
    expect(typed((yield* bench.look()).rows), name).toEqual(all);
  }
  // It was reached, so the law would see it grow or go away.
  if (place === "old") expect(lates).toBeGreaterThanOrEqual(2);
  else expect(lates).toBe(0);
  // Each line was taken once, a late one too.
  expect(yield* bench.taken(all.length)).toEqual(all);
});
const drawn = Schema.Array(Schema.Literals(moves)).check(Schema.isMaxLength(12));
const places = [
  ["new", "from a place that this build wrote"],
  ["old", "from a place that an older build wrote"],
] as const;

// Plants: the last restart as the bound; no entry without a flow; the startup's row taken for an opening of the runner.
for (const [place, from] of places)
  it.effect.prop(
    "T11 in a room with no flow, each line shows live once whatever starts again before the look, but for the one that is late: " +
      from,
    { ...draws, moves: drawn, startup: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        yield* f.grant("secret", "reader");
        const job = yield* f.native("svc");
        const guest = yield* f.reader();
        const host = yield* f.reader([f.host]);
        const before = yield* host.all();
        yield* follows(
          {
            root: f.root,
            type: (text) => f.typeTo(job, text),
            look: (after) => guest.all({ history: true, ...(after ? { after } : {}) }),
            open: (builds) =>
              Effect.andThen(opening(f.ledger, f.project, [f.host], builds), f.again(job)),
            crash: () => f.again(job),
            // This job runs in no host, so what stands in its inbox is what it would take.
            taken: () =>
              Effect.map(receipts(f.ledger), (all) => all.flatMap(({ source }) => source ?? [])),
          },
          place,
          draw.moves,
          draw.startup ? "start" : undefined,
        );
        expect(yield* host.all()).toEqual(before);
        yield* f.grant("secret", "reader", undefined, "Delete");
        expect((yield* (yield* f.reader()).all()).rows).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// The same plants.
for (const [place, from] of places)
  it.effect.prop(
    "T11 in a room with a flow, each line shows live once whatever starts again before the look, but for the one that is late: " +
      from,
    { ...draws, moves: drawn },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw);
        const a = yield* f.step("box", "a");
        const chain = f.chains[draw.order ? "noor" : "ada"][0];
        const words = "@a check --commit ";
        yield* follows(
          {
            root: f.root,
            type: (text) =>
              Effect.asVoid(f.put(draw.order ? "noor" : "ada", words + text.replace(" ", "_"))),
            look: (after) =>
              Effect.map(
                Effect.flatMap(f.reader(chain), (reader) => reader.all(after)),
                ({ rows, after }) => ({
                  after,
                  rows: rows.map((row) => ({
                    ...row,
                    text: row.text.replace(words, "").replace("_", " "),
                  })),
                }),
              ),
            open: f.openWith,
            taken: (count) =>
              f.until(
                "every line taken",
                Effect.sync(() => {
                  const all = f.heard.flatMap(({ child, commit }) =>
                    child === a.id ? [commit.replace("_", " ")] : [],
                  );
                  return all.length >= count ? all : undefined;
                }),
              ),
            crash: (what) =>
              Effect.gen(function* () {
                const to = what === "job" ? a : yield* f.flow;
                yield* f.away(to);
                yield* f.back(to);
              }),
          },
          place,
          draw.moves,
          "start",
        );
      }).pipe(Effect.scoped),
    depth,
  );

const odd = ["forged", "01", "99999999999999999999"];
// Plants: follow every entry of the place as a job; take whatever the place holds for a number.
it.effect.prop(
  "T13 the place of the lines names no job and no flow, and what somebody puts in it changes no other row",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const others = yield* Effect.forEach("bcdefghi", (alias) => f.step("box", alias));
      // Everything below is typed after this opening, so an old place gets all of it.
      yield* f.openWith({ runner: "new", startup: "start" });
      yield* f.wire("noor", "@a: said -> @b.check");
      const who = draw.order ? "noor" : "ada";
      const mine = [yield* f.put(who, "@a check --commit one"), yield* f.loud(who, a)];
      yield* f.put(who === "noor" ? "ada" : "noor", "@c check --commit theirs");
      const flow = yield* f.flow;
      for (const { id } of [a[0], ...others, flow]) expect(id).not.toBe(f.root);
      const reader = yield* f.reader(f.chains[who][0]);
      const whole = (yield* reader.all()).after;
      // Each reply has the one place, for whoever asks.
      for (const [chain] of Object.values(f.chains)) {
        const { after } = yield* (yield* f.reader(chain)).all();
        expect(after.jobs.filter(({ target }) => target === f.root)).toHaveLength(1);
      }
      const placeAt = (id: string) => whole.jobs.find(({ target }) => target === id)!.after!;
      const forged = [placeAt(a[0].id), placeAt(flow.id)];
      const entries = [undefined, ...forged, ...odd.map((word) => delivery(word))];
      const rest = (reply: JobReply) => ({
        ...reply,
        rows: reply.rows.filter(({ source }) => source !== f.root),
        after: olderPlace(f, reply.after),
      });
      for (const from of [undefined, whole]) {
        const start = { through: from?.through ?? Position.make(0), jobs: from?.jobs ?? [] };
        const { jobs } = olderPlace(f, start);
        const plain = yield* reader.ask(from);
        const old = f.typed((yield* reader.ask({ ...start, jobs })).rows);
        expect(old).toEqual(mine);
        for (const [i, after] of entries.entries()) {
          const entry = { target: f.root, ...(after === undefined ? {} : { after }) };
          const at = (i + draw.word) % 2 ? jobs.length : 0;
          const reply = yield* reader.ask({ ...start, jobs: jobs.toSpliced(at, 0, entry) });
          expect(rest(reply)).toEqual(rest(plain));
          const told = f.typed(reply.rows);
          for (const row of told) expect(mine).toContainEqual(row);
          // Nonsense says nothing, like a place that an older build wrote.
          if (after === undefined || !forged.includes(after))
            expect(told, String(after)).toEqual(old);
          expect(reply.after.jobs.filter(({ target }) => target === f.root)).toHaveLength(1);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);
