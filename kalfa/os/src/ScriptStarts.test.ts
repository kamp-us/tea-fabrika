import { expect, it } from "@effect/vitest";
import { type Entry, type Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Fiber, Option, type PlatformError, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expectTypeOf } from "vitest";

import { connect, type Link } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import type { Fabsh, SendDoor, SendFailed } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { type Runner, terminal } from "./node.ts";
import { history, interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { Operation } from "./RoutingLedger.ts";
import { comes } from "./ScriptOrder.test-support.ts";
import { known, startLines, startsHost, unknown } from "./ScriptStarts.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { underRoot } from "./StartOwner.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const Receipt = Schema.Struct({
  send: Schema.toCodecJson(ProcessLedger.Addressed.fields.send),
  to: Schema.Struct({ name: Schema.String }),
});
const Step = Schema.Struct({
  to: Schema.JsonObject,
  result: Schema.Struct({ _tag: Schema.Literal("started"), to: Schema.JsonObject }),
});
const Life = Schema.Struct({
  process: Schema.String,
  parent: Schema.JsonObject,
  args: Schema.JsonObject,
});
const Mail = Schema.Struct({ message: Schema.JsonObject });
/** What a job's journal keeps when one of its turns ended well. */
const TurnSaved = Schema.Struct({
  record: Schema.Struct({ msg: Schema.Struct({ _tag: Schema.Literal("step_ok") }) }),
});
// Each case runs real scripts through a terminal, which takes several seconds.
const slow = { ...depth, timeout: 240_000 };
type Tab = Effect.Success<ReturnType<typeof screen>>;
const submit = (tab: Tab, ...lines: string[]) =>
  tab.send(...lines.flatMap((line) => [type(line), enter]));
/** Wait on what the terminal has written so far, so an earlier frame counts too. Answers the frame that matched: a later look can find another. */
const shows = Effect.fnUntraced(function* (
  tab: Tab,
  what: string,
  done: (last: string) => boolean,
) {
  return yield* comes(what, Effect.map(tab.latest, Option.liftPredicate(done)));
});
const draft = (tab: Tab) => shows(tab, "the draft", (last) => last.includes("> draft"));
const printed = (tab: Tab, count: number) =>
  shows(tab, `start line ${count}`, () => startLines(tab.log).length >= count);
/**
 * Wait until a script's first step runs and the turn that started it is saved. A prompt can print the script's start before both. A question to end
 * the job is about the work it would end, so when either is saved under an open question, that question is void: it is asked again, and an answer
 * to the old one ends nothing.
 */
const begun = (ledger: Ledger["Service"], job: { readonly name: string; readonly id: string }) =>
  comes(
    "the first step of job " + job.id,
    Effect.gen(function* () {
      const step = yield* read(ledger, "processes/flow/" + job.id + "/0");
      const turn = yield* read(ledger, "journal/" + job.name + "#" + job.id);
      const runs = step.some((row) => row.type === "started");
      return runs && turn.some(({ body }) => Schema.is(TurnSaved)(body))
        ? Option.some(step)
        : Option.none();
    }),
  );
/**
 * Answer an open question as a person does: fill its line, then press Enter on it, until the answer is saved. A late line of the room wipes the
 * question for a moment, and a key in that moment answers nothing: only what is on the screen can be answered. F15 of the prompt holds that.
 */
const answer = (
  tab: Tab,
  f: Pick<Effect.Success<ReturnType<typeof startsHost>>, "ledger" | "left">,
  job: Parameters<typeof f.left>[0] & { readonly id: string },
  line: string,
) => {
  const saved = Effect.map(
    read(f.ledger, "os/endings"),
    Option.liftPredicate((rows) => rows.some(({ id }) => id === job.id)),
  );
  const press = Effect.gen(function* () {
    const last = yield* tab.latest;
    if (last.includes("> " + line)) yield* tab.send(enter);
    else if (last.includes("? Tab  " + line)) yield* tab.send(key("tab"));
  });
  return comes("the saved answer to " + line, saved, press, f.left(job, tab.latest));
};
const close = (tab: Tab) => Effect.andThen(tab.end, Fiber.join(tab.fiber));

// Plant: never read the lines of a script that lends a step of its own.
it.effect.prop(
  "F9 the prompt prints the checked limit once for each script start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const name = "a" + draw.id;
      const tab = yield* screen(f, f.p.fabsh(f.options), "/public", draw.order);
      yield* submit(
        tab,
        f.use,
        "plain as empty",
        "once",
        "task as " + name,
        "repeat as twice",
        "unlimited as next",
        "lender as lent",
      );
      yield* f.decided(6);
      yield* tab.send(type("draft"));
      // An empty external update carries no start. The prompt must read its own.
      yield* tab.wake();
      if (draw.order) {
        yield* printed(tab, 6);
        yield* draft(tab);
      }
      yield* tab.wake();
      yield* close(tab);
      expect(startLines(tab.log)).toEqual([
        known("empty", 0),
        known("once", 1),
        known(name, f.count),
        known("twice", f.repeated),
        unknown("next"),
        known("lent", 2),
      ]);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: read the total from the loaded script, or leave the lines of the scripts it calls out of it; print a total for a script that was given a process.
it.effect.prop(
  "F9 the prompt prints the whole limit of a script whose own step fills a role that had no program when the called script loaded, and no limit once somebody else's process fills it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const tab = yield* screen(f, f.p.fabsh(f.options), "/public", draw.order);
      yield* submit(
        tab,
        f.use,
        "lends as both",
        "from /packs/sample/private use worker",
        "worker as mine",
      );
      yield* f.decided(2);
      yield* submit(tab, "passes with { from: @mine } as given", "once as last");
      yield* f.decided(4);
      yield* tab.wake();
      // The last start comes after the one without a limit, so a line for that one would be there too.
      yield* printed(tab, 2);
      yield* close(tab);
      expect(startLines(tab.log)).toEqual([known("both", f.lent), known("last", 1)]);
    }).pipe(Effect.scoped),
  slow,
);

// Plants: count the script's own timers as outside work, or as new work, and the question changes before a person can answer it.
it.effect.prop(
  "F27 a prompt that printed a script's limit asks before it ends that script, names its step, and prints each line once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const name = "a" + draw.id;
      const action = draw.order ? "stop" : "kill";
      const tab = yield* screen(f, f.p.fabsh(f.options), "/public", true, 30);
      yield* submit(tab, f.use, "task as " + name);
      yield* f.decided(1);
      const job = yield* f.job(name);
      yield* tab.wake();
      yield* printed(tab, 1);
      yield* begun(f.ledger, job);
      yield* submit(tab, `${action} @${name}`);
      // A line that arrives under an open question clears it, and a later frame draws it again.
      const asked = shows(tab, "the question", (last) =>
        last.includes(`? Tab  ${action} @${name} --yes`),
      );
      const question = yield* asked;
      expect(question, "its step").toContain("Step flow/" + job.id + "/0");
      expect(question).not.toContain("Admitted work");
      const endings = read(f.ledger, "os/endings");
      expect(yield* endings).toEqual([]);
      // A person takes a while to read. The host looks at the script's step several times meanwhile, and wakes the script once.
      const looks = Effect.map(
        read(f.ledger, "journal/" + job.name + "#" + job.id),
        (rows) => rows.length,
      );
      const rounds = Effect.fnUntraced(function* (count: number) {
        for (let round = 0; round < count; round++) {
          yield* TestClock.adjust("10 seconds");
          yield* tab.latest;
        }
      });
      // The turn that started the step may still be saving its end.
      yield* rounds(2);
      const before = yield* looks;
      yield* rounds(6);
      expect(yield* looks).toBe(before);
      const [start] = yield* read(f.ledger, "inbox/" + job.name);
      for (const news of ["news", "news-aside"]) {
        const last = yield* looks;
        yield* f.p.scripts.watch(job, start!.metadata, {
          streams: Effect.succeed([]),
          look: Effect.succeed({ id: delivery(news) }),
        });
        yield* rounds(2);
        expect(yield* looks).toBeGreaterThan(last);
      }
      // One of them is set aside, as when its sender loses access for a moment. It is no work either.
      yield* f.p.scripts.setAside(job, delivery("news-aside"));
      yield* f.p.scripts.watch(job, start!.metadata);
      yield* asked;
      yield* answer(tab, f, job, `${action} @${name} --yes`);
      yield* f.released(job, tab.latest);
      // The first yes ended it. A question that went void meanwhile would be asked, and answered, once more.
      expect(yield* read(f.ledger, "os/controls")).toMatchObject([
        { body: { decision: { _tag: "question" } } },
        { body: { decision: { _tag: "ending" } } },
      ]);
      const [ending, ...more] = yield* endings;
      expect(more).toEqual([]);
      expect(ending).toMatchObject({ id: job.id, body: { choice: { owned: [{}] } } });
      yield* tab.wake();
      const told = Effect.sync(() => tab.log.filter((row) => row.includes("Ended @" + name)));
      yield* shows(tab, "the end of " + name, () =>
        tab.log.some((row) => row.includes("Ended @" + name)),
      );
      yield* close(tab);
      expect(yield* told).toHaveLength(1);
      expect(startLines(tab.log)).toEqual([known(name, f.count)]);
      // The wake-up went out in the person's name, and they hear nothing of it.
      expect(tab.log.join("\n")).not.toContain("news");
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "W4 every start from a prompt is under the project's root: the room, a program, a script and its step, a start again after a stop, and a reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const owner = { place: f.computer, root: f.root };
      const name = "a" + draw.id;
      const action = draw.order ? "stop" : "kill";
      const tab = yield* screen(f, f.p.fabsh(f.options), "/public", true, 30);
      yield* submit(tab, f.use, "plain as empty", "task as " + name);
      yield* f.decided(2);
      const first = yield* f.job(name);
      yield* tab.wake();
      yield* printed(tab, 2);
      yield* begun(f.ledger, first);
      yield* submit(tab, `${action} @${name}`);
      yield* shows(tab, "the question", (last) => last.includes(`? Tab  ${action} @${name} --yes`));
      yield* answer(tab, f, first, `${action} @${name} --yes`);
      yield* f.released(first, tab.latest);
      yield* submit(tab, "task as " + name);
      yield* f.decided(3);
      const second = yield* f.job(name);
      expect(second.id).not.toBe(first.id);
      yield* close(tab);
      const starts = yield* underRoot(f.ledger, owner);
      const names = starts.map((start) => start.process);
      expect(starts[0]!.process).toMatch(/^rooms\//u);
      expect(names.filter((found) => found === first.name)).toHaveLength(2);
      expect(names).toContain("flow/" + first.id + "/0");
      expect(names).toContain("flow/" + second.id + "/0");
      const again = yield* f.reopen;
      for (const start of starts.filter(({ id }) => id === second.id || id === starts[0]!.id))
        expect(Option.getOrUndefined(yield* again.whereis(start.process))?.id).toBe(start.id);
      expect(yield* underRoot(f.ledger, owner)).toEqual(starts);
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "F9 the printed total is what the job sends when one turn is heard twice",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const name = "a" + draw.id;
      const tab = yield* screen(f, f.p.fabsh(f.options));
      yield* submit(tab, f.use, "told as " + name);
      yield* f.decided(1);
      yield* f.job(name);
      yield* submit(tab, `@${name} fail`);
      yield* f.retried(2);
      yield* tab.wake();
      yield* close(tab);
      expect(f.calls).toEqual(["retry", "retry"]);
      expect(startLines(tab.log)).toEqual([known(name, f.calls.length)]);
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "F10 only the saved start of this exact send prints its line",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      f.controls.hidden = true;
      const tab = yield* screen(f, f.p.fabsh(f.options));
      // Another prompt of the same person sends nothing, so it owes no start line.
      const watcher = yield* screen(f, f.p.fabsh(f.options));
      const send = Effect.fnUntraced(function* (line: string, count: number) {
        yield* submit(tab, line);
        yield* f.decided(count);
      });
      yield* submit(tab, f.use);
      yield* send("task as job", 1);
      yield* tab.wake();
      yield* tab.latest;
      expect(startLines(tab.log)).toEqual([]);

      // Spend part of the cap, then refuse one start and reuse its name for another script.
      const first = yield* f.job("job");
      yield* submit(tab, "@job fail");
      yield* f.retried(1);
      yield* send("once as job", 2);
      yield* submit(tab, "@job stop");
      yield* f.released(first);
      yield* send("repeat as job", 3);
      f.controls.lose = true;
      yield* send("once as lost", 4);
      expect(f.controls.lose).toBe(false);
      // Real work that starts no script of its own.
      yield* submit(tab, "from /packs/sample/private use worker", "from /bin use later");
      yield* send("worker as raw", 5);
      yield* send("later --job task as literal", 6);
      const bodies = (yield* f.decided(6)).map((row) => row.body);
      expect(bodies).toMatchObject(
        [true, false, true, true, true, true].map((started) => ({
          result: started ? { _tag: "started" } : { _tag: "refused", reason: "occupied" },
        })),
      );
      yield* tab.send(type("draft"));
      yield* tab.wake();
      yield* draft(tab);
      expect(startLines(tab.log)).toEqual([]);
      // A joined prompt also saves how far it has read each job. Nothing else may be written.
      const saved = Effect.map(history(f.ledger), (rows) =>
        rows.filter(({ stream }) => !stream.startsWith("os/follows/")),
      );
      const before = yield* saved;

      f.controls.hidden = false;
      yield* tab.wake();
      yield* printed(tab, 3);
      yield* tab.wake();
      yield* tab.wake();
      yield* draft(tab);
      yield* watcher.wake();
      yield* close(watcher);
      yield* close(tab);
      expect(startLines(watcher.log)).toEqual([]);
      expect(startLines(tab.log)).toEqual([
        known("job", f.count),
        known("job", f.repeated),
        known("lost", 1),
      ]);
      expect(yield* saved).toEqual(before);
      expect(f.calls).toEqual(["retry"]);
    }).pipe(Effect.scoped),
  slow,
);

type Bound = Effect.Success<ReturnType<Parameters<typeof terminal>[0]["prompt"]>>;
type Host = Effect.Success<ReturnType<typeof startsHost>>;
const hostOf = (f: Host, ledger = f.ledger) =>
  projectHost(ledger, { project: f.project, place: f.computer }, f.root, f.plan.programs, {
    rooms: f.rooms,
    options: f.options,
  });
const device = Effect.fnUntraced(function* (
  f: Host,
  host: Effect.Success<ReturnType<typeof hostOf>>,
  who: "owner" | "member",
) {
  const a = yield* laptop(f[who]);
  const prepared = yield* a.home.prepare(f.project, f[who], who === "owner" ? f.device : f.other);
  const binding = yield* host.register(prepared);
  const calls = routing({
    ledger: a.ledger,
    computer: { project: f.project, place },
    root: prepared.issuer,
    binding,
    programs: [],
    senders: [binding.sender],
  });
  const open = Effect.fnUntraced(function* (at = host) {
    return yield* connect(yield* wire(at), prepared, yield* a.home.signer(prepared));
  });
  return { calls, open };
});
const privateRoom = (f: Host) =>
  Effect.gen(function* () {
    const listing = yield* (yield* f.browser()).open("/packs/sample/private");
    return listing.read.room;
  });
// Read the reply as plain data. These laws must not depend on the shape of the product's own types.
const Starts = Schema.Struct({
  _tag: Schema.Literal("starts"),
  read: Schema.Json,
  reports: Schema.Array(Schema.Struct({ _tag: Schema.String, send: Schema.Json })),
});

it.effect.prop(
  "F11 a remote prompt prints only checked starts through outage, forgery, lost access and restart",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const first = yield* hostOf(f);
      const { calls, open } = yield* device(f, first, "member");
      const lost = interrupt(yield* open(), "commit", true);
      let current = lost.link;
      let forge: ((reply: typeof Starts.Type) => unknown) | undefined;
      let down = true;
      let asked = 0;
      const link: Link = {
        ...lost.link,
        exchange: (op) =>
          Effect.gen(function* () {
            if ((op._tag as string) !== "starts") return yield* current.exchange(op);
            asked++;
            if (down) return yield* interrupt(current, op._tag, false).link.exchange(op);
            const reply = yield* current.exchange(op);
            return forge && Schema.is(Starts)(reply)
              ? (Object.assign({}, reply, forge(reply)) as typeof reply)
              : reply;
          }),
      };
      const remote = calls.remote(link);
      const { membership: _m, change: _c, page: _p, ...snapshot } = remote.posts;
      // Both refresh paths must print it: whole snapshots and room pages.
      const posts = draw.order ? snapshot : remote.posts;
      const tab = yield* screen(f, f.p.fabsh({ remote: { ...remote, posts } }));
      yield* submit(tab, f.use, "task as routed", "unlimited as open");
      yield* f.decided(2);
      const silent = Effect.fnUntraced(function* () {
        const before = asked;
        yield* tab.wake();
        yield* shows(tab, "another look", () => asked > before);
        yield* tab.latest;
        expect(startLines(tab.log)).toEqual([]);
      });
      yield* silent();
      down = false;
      const forgeries: (typeof forge)[] = [
        ({ reports }) => ({ reports: reports.toReversed() }),
        ({ reports }) => ({ reports: reports.slice(1) }),
        ({ reports }) => ({ reports: [...reports, reports[0]] }),
        ({ read }) => ({ read: Object.assign({}, read, { room: "bin" }) }),
      ];
      for (forge of forgeries) yield* silent();
      forge = undefined;
      const room = yield* privateRoom(f);
      yield* f.change({ _tag: "restricted", room });
      yield* f.setup(room);
      yield* silent();
      yield* f.reopen;
      current = yield* open(yield* hostOf(f));
      yield* silent();
      yield* f.grant(room, "reader");
      yield* tab.wake();
      yield* printed(tab, 2);
      yield* tab.wake();
      yield* tab.latest;
      yield* close(tab);
      expect(startLines(tab.log)).toEqual([known("routed", f.count), unknown("open")]);
      expect(lost.sent.filter((op) => op._tag === "commit")).toHaveLength(2);
      expect(yield* f.decided(2)).toHaveLength(2);
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "F11 the project reports a start only to its sender and only from matching records",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const none = (_: string, row: Entry): Entry => row;
      let alter = none;
      let after: Effect.Effect<unknown> | undefined;
      const ledger = {
        ...f.ledger,
        transaction: (step) =>
          Effect.gen(function* () {
            let read = false;
            const result = yield* wrap(f.ledger, (tx) => ({
              ...tx,
              get: (stream, key) => {
                if (stream === "os/steps") read = true;
                return Option.map(tx.get(stream, key), (row) => alter(stream, row));
              },
              read: (stream, from, options) => {
                const page = tx.read(stream, from, options);
                return { ...page, entries: page.entries.map((row) => alter(stream, row)) };
              },
            })).transaction(step);
            const next = after;
            if (read && next) {
              after = undefined;
              yield* next;
            }
            return result;
          }),
      } satisfies Ledger["Service"];
      const host = yield* hostOf(f, ledger);
      const start = Effect.fnUntraced(function* (who: "owner" | "member", line: string) {
        const { calls, open } = yield* device(f, host, who);
        const link = yield* open();
        const prompt = yield* f.run(f.p.fabsh({ remote: calls.remote(link) }).prompt("/public"));
        expect((yield* prompt.line(f.use))._tag).toBe("local");
        expect((yield* prompt.line(line))._tag).toBe("accepted");
        const { pin, starts } = yield* prompt.display;
        if (!starts) return yield* Effect.die("the prompt cannot read its starts");
        const ask = Effect.fnUntraced(function* (
          keys: Schema.Json,
          read: Schema.Json = { ...pin },
        ) {
          const op = yield* Schema.decodeUnknownEffect(Operation)({ _tag: "starts", read, keys });
          const reply: unknown = yield* link.exchange(op);
          return Schema.is(Starts)(reply) ? reply.reports : reply;
        });
        return { pin, ask, starts };
      });
      const mine = yield* start("member", "task as job" + draw.word);
      const theirs = yield* start("owner", "unlimited as other");
      yield* f.decided(2);
      const [a, b] = (yield* history(f.ledger))
        .filter((row) => row.stream === "os/sends")
        .map(({ body }) => Schema.decodeUnknownSync(Receipt)(body))
        .filter(({ to }) => to.name.startsWith("rooms/"))
        .map(({ send }) => send);
      const waiting = (send: Schema.Json) => ({ _tag: "waiting", send });
      const good = {
        _tag: "started",
        send: a,
        name: "job" + draw.word,
        worstCase: { _tag: "known", rounds: f.count },
      };
      // One part of the key is right each time. Neither part alone may find a start.
      const crossed = [
        { issuer: b!.issuer, local: a!.local },
        { issuer: a!.issuer, local: b!.local },
      ];
      expect(yield* mine.ask([b!, a!, ...crossed])).toMatchObject([
        waiting(b!),
        good,
        ...crossed.map(waiting),
      ]);
      expect(yield* theirs.ask([a!, b!])).toMatchObject([
        waiting(a!),
        { _tag: "started", name: "other", worstCase: { _tag: "unknown" } },
      ]);
      const denied = { _tag: "failed", reason: "denied" };
      for (const read of [
        { ...theirs.pin },
        { ...mine.pin, room: "bin" },
        { ...mine.pin, since: mine.pin.since + 1 },
      ])
        expect(yield* mine.ask([a!], read)).toMatchObject(denied);

      const merge = (row: Entry, part: object): Entry => ({
        ...row,
        body: Object.assign({}, row.body, part),
      });
      const step = (part: (body: typeof Step.Type) => object) => (stream: string, row: Entry) =>
        stream === "os/steps" ? merge(row, part(Schema.decodeUnknownSync(Step)(row.body))) : row;
      const life = (part: (body: typeof Life.Type) => object) => (_: string, row: Entry) =>
        row.type === "starting" && Schema.is(Life)(row.body) ? merge(row, part(row.body)) : row;
      const other = crypto.randomUUID();
      const faults: Record<string, typeof none> = {
        "decision for another send": step(() => ({ send: b })),
        "decision for another input": step(() => ({ entry: "other" })),
        "decision from another sender": (stream, row) =>
          stream === "os/steps"
            ? {
                ...merge(row, { senders: [f.host] }),
                metadata: { ...row.metadata, identity: { _tag: "stamped", senders: [f.host] } },
              }
            : row,
        "decision in another room": step(({ to }) => ({ to: { ...to, room: "bin" } })),
        "start with another id": step(({ result }) => ({
          result: { ...result, to: { ...result.to, id: other } },
        })),
        "changed message": (stream, row) =>
          stream.startsWith("inbox/rooms/")
            ? merge(row, {
                message: Object.assign({}, Schema.decodeUnknownSync(Mail)(row.body).message, {
                  alias: "forged",
                }),
              })
            : row,
        "job of another parent": life(({ parent }) => ({ parent: { ...parent, id: other } })),
        "job of another program": life(() => ({ program: "/packs/sample/once" })),
        "job with a borrowed connection": life(({ args }) => ({
          args: {
            ...args,
            borrowed: [
              { role: "sink", name: "sink", id: other, room: "public", computer: f.computer },
            ],
          },
        })),
      };
      for (const [name, fault] of Object.entries(faults)) {
        alter = fault;
        expect(yield* mine.ask([a!]), name).toMatchObject([waiting(a!)]);
        alter = none;
        expect(yield* mine.ask([a!]), name).toMatchObject([good]);
      }
      // The control: a real refusal is final, so it is not the same answer as missing evidence.
      alter = step(() => ({ result: { _tag: "refused", reason: "occupied" } }));
      expect(yield* mine.ask([a!])).toMatchObject([{ _tag: "quiet", send: a }]);
      alter = none;

      // A line the writer has not taken yet is read again, never kept from an earlier read.
      const { starts } = mine;
      const first = yield* starts.read(false);
      expect(first).toMatchObject([good]);
      const room = yield* privateRoom(f);
      after = f
        .change({ _tag: "restricted", room })
        .pipe(Effect.andThen(f.setup(room)), Effect.orDie);
      expect(yield* mine.ask([a!])).toMatchObject([waiting(a!)]);
      expect(after).toBeUndefined();
      expect(yield* mine.ask([a!])).toMatchObject([waiting(a!)]);
      expect(yield* starts.read(false)).toEqual([]);
      yield* f.grant(room, "reader");
      expect(yield* mine.ask([a!])).toMatchObject([good]);
      expect(yield* starts.read(false)).toEqual(first);
      starts.shown(first);
      expect(yield* starts.read(false)).toEqual([]);
      // The editor may close before its writer took that last refresh.
      expect(yield* starts.read(true)).toEqual(first);
    }).pipe(Effect.scoped),
  slow,
);

it("F12 type: older shells and remotes still mount without the start read", () => {
  type Remote = NonNullable<Fabsh["remote"]>;
  const caller = (
    runner: Runner<[]>,
    { posts, prepare, admit }: Remote,
    display: (prompt: Bound) => Bound["display"],
  ) => {
    const shell = runner.fabsh({ remote: { posts, prepare, admit } });
    const old = {
      prompt: (path: string) =>
        Effect.map(shell.prompt(path), (prompt) => ({ ...prompt, display: display(prompt) })),
    };
    return [
      terminal(shell, "/public", Stream.empty),
      terminal(old, "/public", Stream.empty),
    ] as const;
  };
  type Mounted = Effect.Effect<void, PlatformError.PlatformError | SendFailed, SendDoor>;
  expectTypeOf<ReturnType<typeof caller>>().toEqualTypeOf<readonly [Mounted, Mounted]>();
  type Update = Exclude<Stream.Success<Parameters<typeof terminal>[2]>, void>;
  expectTypeOf<keyof Update>().toEqualTypeOf<"read" | "reply" | "actorNames" | "describe">();
});

it.effect.prop(
  "F12 an older shell or remote runs and prints no start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startsHost(draw);
      const { calls, open } = yield* device(f, yield* hostOf(f), "member");
      const { posts, prepare, admit } = calls.remote(yield* open());
      const shell = f.p.fabsh(f.options);
      const external = {
        prompt: (path: string) =>
          Effect.map(shell.prompt(path), (prompt) => ({
            ...prompt,
            display: Effect.map(prompt.display, ({ pin, issuer, answered, read }) => ({
              pin,
              issuer,
              answered,
              read,
            })),
          })),
      };
      let count = 0;
      for (const old of [external, f.p.fabsh({ remote: { posts, prepare, admit } })]) {
        const tab = yield* screen(f, old);
        yield* submit(tab, f.use, "task as job" + count);
        yield* f.decided(++count);
        yield* tab.send(type("draft"));
        yield* tab.wake();
        yield* draft(tab);
        yield* close(tab);
        expect(startLines(tab.log)).toEqual([]);
      }
    }).pipe(Effect.scoped),
  slow,
);
