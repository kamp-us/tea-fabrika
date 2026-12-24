import { expect, it } from "@effect/vitest";
import { STREAM as members } from "@kalfa/identity/ledger";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

import { flowSaves, reach, type Step, track, world } from "./Connections.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { read } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

type World = Effect.Success<ReturnType<typeof world>>;
type Named = readonly [Step, string];
const removes = (stream: string, type: string) =>
  stream.startsWith("os/connections/") && type === "removed";
/** The flow has a message, and has saved nothing of its turn. A prompt that only reads passes. */
const flowTurns = (stream: string, type: string) => flowSaves(stream) && type !== "read";
const none = "Nothing is connected in this room.";
const opening = "Connected here. Type a line to remove its connection:";
const unknown = "not disconnected · no such connection here. To see them all, type disconnect";
const early =
  "not disconnected · the room has not answered that line yet. Type this again in a moment.";
const down = "not disconnected · the room is not ready. Type this again in a moment.";
const why = (reply: Effect.Success<ReturnType<World["type"]>>) =>
  reply._tag === "refused" ? reply.fault.explanation : JSON.stringify(reply);
/** A line the project took, by its place. */
const place = Effect.fnUntraced(function* (reply: Effect.Success<ReturnType<World["type"]>>) {
  if (reply._tag !== "accepted") return yield* Effect.die(new Error(JSON.stringify(reply)));
  return { at: reply.position };
});
/** One room with the boxes `a`, `b` and `c`. */
const boxes = Effect.fnUntraced(function* (draw: Parameters<typeof world>[0]) {
  const f = yield* world(draw);
  const box = (name: string) => Effect.map(f.step("box", name), (step): Named => [step, name]);
  const steps = [yield* box("a"), yield* box("b"), yield* box("c")] as const;
  return { f, t: track(f), steps };
});

// Plants: leave the waiting messages out of the look; count from the saved removal; drop what was chosen already.
it.effect.prop(
  "R1 an event is sent once if a look chose it before the disconnect was saved, and never otherwise",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b, c] = steps;
      const cases = reach("chosen", "waiting", "look ahead", "in flight", "removal cut off");
      const off = "disconnect @a: said -> @b.check";
      const first = yield* t.wire("ada", a, b);
      yield* t.wire("noor", a, c);
      yield* t.say("noor", a);
      expect((yield* t.drain()).sent).toBe(2);
      cases.hit("chosen");
      // A look stands before the `disconnect`. One word is older than it and one is newer, and the look hears neither for that line.
      const busy = yield* f.pause(flowTurns);
      const ahead = yield* f.post({ _tag: "look" });
      yield* busy.reached;
      yield* t.say("ada", a);
      cases.hit("waiting");
      yield* place(yield* f.type("noor", off));
      yield* t.say("noor", a);
      if (draw.order) yield* f.reopen;
      else yield* busy.release;
      yield* f.ended(ahead.step);
      t.cut(first);
      expect((yield* t.drain()).sent).toBe(4);
      cases.hit("look ahead");
      // The room chose this word and has not sent it. It keeps its fate, whatever is typed now, and also over a restart.
      const second = yield* t.wire("noor", a, b);
      yield* t.say("ada", a);
      // A look saves its message first and what it chose second. Stop it right after the row of its first send. A read would not do as the
      // place: the host's look for job endings reads too, and would be held instead.
      let saves = 0;
      const sending = yield* f.pause((stream, type) => {
        if (saves === 2 && stream === "os/sends" && type === "decision") return ++saves === 3;
        if (flowSaves(stream) && type === "message") saves++;
        return false;
      });
      const chosen = yield* f.post({ _tag: "look" });
      yield* sending.reached;
      const to = yield* f.flow;
      const choice = (yield* read(f.ledger, `journal/${to.name}#${to.id}`)).at(-1);
      expect(JSON.stringify(choice?.body)).toContain("room-look");
      // The first of its two sends is out. The one to `b` is chosen and not sent.
      expect((yield* f.sends).slice(4).map((one) => one.to.id)).toEqual([c[0].id]);
      yield* place(yield* f.type("ada", off));
      if (draw.word % 2) yield* f.reopen;
      else yield* sending.release;
      yield* f.ended(chosen.step);
      expect((yield* t.drain()).sent).toBe(6);
      t.cut(second);
      yield* t.say("ada", a);
      expect((yield* t.drain()).sent).toBe(7);
      cases.hit("in flight");
      // The host stops right after the row, so the room takes the same message again.
      const third = yield* t.wire("ada", a, b);
      const row = yield* f.pause(removes);
      yield* place(yield* f.type("ada", off));
      yield* row.reached;
      yield* f.reopen;
      t.cut(third);
      yield* t.say("noor", a);
      expect((yield* t.drain()).sent).toBe(8);
      expect((yield* f.removals).map(({ connection }) => connection)).toEqual(
        [first, second, third].map(({ number }) => number),
      );
      cases.hit("removal cut off");
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

// Plants: look the names up; take the oldest; compare the line as it was typed.
it.effect.prop(
  "R2 the words of a line find its connection, whatever became of the processes it names",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b, c] = steps;
      const cases = reach("map order", "count", "reused name", "gone recipient", "gone source");
      const gone = Effect.fnUntraced(function* ([step, name]: Named) {
        yield* f.type("noor", `@${name} quit`);
        yield* f.until(
          "the end of " + name,
          Effect.map(read(f.ledger, "processes/" + step.name), (rows) =>
            rows.find((row) => row.type === "released"),
          ),
        );
      });
      const pair = yield* f.wire("ada", "@a: failed -> @b.pair { one: commit, two: commit }");
      const turned = "@a: failed -> @b.pair { two: commit, one: commit }";
      expect((yield* f.off("noor", turned)).connection).toBe(pair.number);
      cases.hit("map order");
      const limit = (count: string) => `@a: said -> @b.check max ${count} then -> @c.check`;
      const [saved, typed] = draw.order ? ["03", "3"] : ["3", "03"];
      const capped = yield* f.wire("ada", limit(saved));
      expect((yield* f.off("ada", limit(typed))).connection).toBe(capped.number);
      cases.hit("count");
      // The same words about two processes. The newest goes first, and the same line takes the other.
      const old = yield* t.wire("ada", a, b);
      const newer = [yield* f.renew("box", "b"), "b"] as const;
      const next = yield* t.wire("noor", a, newer);
      const line = "@a: said -> @b.check";
      expect(yield* f.type("ada", "disconnect")).toMatchObject({
        text: [opening, "disconnect " + line, "disconnect " + line].join("\n"),
      });
      expect((yield* f.off("ada", line)).connection).toBe(next.number);
      expect((yield* f.off("ada", line)).connection).toBe(old.number);
      cases.hit("reused name");
      const lost = yield* t.wire("ada", a, c);
      yield* gone(c);
      expect((yield* f.off("noor", "@a: said -> @c.check")).connection).toBe(lost.number);
      cases.hit("gone recipient");
      const over = yield* t.wire("ada", a, newer, "note");
      yield* gone(a);
      const last = "@a: said -> @b.note { why: commit }";
      expect((yield* f.off("noor", last)).connection).toBe(over.number);
      cases.hit("gone source");
      cases.all();
    }).pipe(Effect.scoped),
  depth,
);

// Plants: tell the second sender their own name; say it to the first one too.
it.effect.prop(
  "R3 of two people who disconnect at once one does it, and the other hears who",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b] = steps;
      const [one, two] = draw.order ? (["ada", "noor"] as const) : (["noor", "ada"] as const);
      const person = { ada: f.guest.actsFor, noor: f.host.actsFor };
      const line = "@a: said -> @b.check";
      const wired = yield* t.wire(two, a, b);
      const busy = yield* f.pause(flowTurns);
      const replies = [];
      for (const who of [one, two])
        replies.push(yield* place(yield* f.type(who, "disconnect " + line)));
      yield* busy.reached;
      const [first, second] = [
        (yield* f.mail(replies[0]!.at)).send,
        (yield* f.mail(replies[1]!.at)).send,
      ];
      const looks = { first: yield* f.listen(one, first), second: yield* f.listen(two, second) };
      expect(yield* looks.second).toBeUndefined();
      yield* busy.release;
      const late = yield* f.off(two, line);
      expect((yield* f.removals).map(({ connection }) => connection)).toEqual(
        Array(3).fill(wired.number),
      );
      const told = `${person[one]} already disconnected ${line}`;
      expect(yield* looks.first).toBeUndefined();
      expect(yield* looks.second).toBe(told);
      expect(yield* f.told(two, late.send)).toBe(told);
      t.cut(wired);
      yield* t.say(one, a);
      expect((yield* t.drain()).sent).toBe(0);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: send the words and find them in the flow; take a new id when a line is tried again; choose again after a wait.
it.effect.prop(
  "R4 an old line that comes again changes nothing, also once the connection was typed again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b] = steps;
      const who = draw.order ? "ada" : "noor";
      const line = "@a: said -> @b.check";
      const [on, off] = [delivery("on"), delivery("off")];
      const first = yield* f.wire(who, line, on);
      const gone = yield* f.off(who, line, off);
      expect(gone.connection).toBe(first.number);
      const replay = Effect.gen(function* () {
        const saved = yield* f.record;
        const inbox = read(f.ledger, InboxLedger.streamOf((yield* f.flow).name));
        const mail = (yield* inbox).length;
        expect(yield* f.off(who, line, off)).toEqual(gone);
        expect(yield* f.wire(who, line, on)).toEqual(first);
        expect(yield* f.record).toEqual(saved);
        expect(yield* inbox).toHaveLength(mail);
      });
      yield* replay;
      yield* f.reopen;
      yield* t.say(who, a);
      yield* replay;
      expect((yield* t.drain()).sent).toBe(0);
      const again = yield* t.wire(who, a, b);
      expect(again.number).toBeGreaterThan(first.number);
      yield* replay;
      yield* f.reopen;
      yield* replay;
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(1);
      yield* t.remove(again);
      // The room is busy, so the line waits. What it named when it was typed is what it removes, whatever was done since.
      const newer = [yield* f.renew("box", "b"), "b"] as const;
      const last = yield* t.wire(who, a, newer);
      const busy = yield* f.pause(flowTurns);
      const key = delivery("waits");
      // Another line stands before it in the queue, so its connection is the newest once the room gets to this one.
      yield* place(yield* f.type(who, "@a: failed -> @b.check"));
      yield* place(yield* f.type(who, "disconnect " + line, key));
      yield* busy.reached;
      yield* t.remove(last);
      const { at } = yield* place(yield* f.type(who, line));
      yield* busy.release;
      const after = yield* f.answered((yield* f.mail(at)).send);
      t.line(who, a[0], "said", newer[0], "check", at);
      expect((yield* f.off(who, line, key)).connection).toBe(last.number);
      yield* t.say(who, a);
      expect((yield* t.drain()).sent).toBe(2);
      expect((yield* f.off(who, line)).connection).toBe(after.number);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave the map out of what is compared; name the parts the other way around.
it.effect.prop(
  "R5 a line whose map or limit differs is refused, hears what differs, and the line it is shown removes the connection",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* boxes(draw);
      const plain = "@a: said -> @b.check";
      const mapped = plain + " { commit: commit }";
      const pair = "@a: failed -> @b.pair ";
      const note = " then -> @c.note { why: commit }";
      const limit = plain + " max 3" + note;
      const per = plain + " max 3 per @c: said" + note;
      const list: [live: string, typed: string, has: string, yours: string][] = [
        [limit, plain, "max 3", "no limit"],
        [plain, limit, "no limit", "max 3"],
        [limit, plain + " max 5" + note, "max 3", "max 5"],
        [per, limit, "max 3 per @c: said", "max 3"],
        [per, per.replace("@c: said", "@c: failed"), "max 3 per @c: said", "max 3 per @c: failed"],
        [
          limit,
          plain + " max 3 then -> @c.check",
          "then -> @c.note { why: commit }",
          "then -> @c.check",
        ],
        [limit, plain + " max 3 then -> stopped!", note.trim(), "then -> stopped!"],
        [mapped, plain, "{ commit: commit }", "no field map"],
        [plain, mapped, "no field map", "{ commit: commit }"],
        [
          pair + "{ one: commit, two: commit }",
          pair + "{ one: commit, two: other }",
          "{ one: commit, two: commit }",
          "{ one: commit, two: other }",
        ],
        // The first difference is enough.
        [mapped, limit, "{ commit: commit }", "no field map"],
      ];
      const from = draw.id % list.length;
      for (const [live, typed, has, yours] of [...list.slice(from), ...list.slice(0, from)]) {
        const { number } = yield* f.wire("ada", live);
        const saved = yield* f.record;
        const show = "disconnect " + live;
        const reply = yield* f.type("noor", "disconnect " + typed);
        expect(why(reply), live + " | " + typed).toBe(
          `not disconnected · the live one has ${has}, and yours has ${yours}. To remove it: ${show}`,
        );
        expect(yield* f.record).toEqual(saved);
        expect((yield* f.off("noor", live)).connection).toBe(number);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: let the author alone; answer before the room was checked.
it.effect.prop(
  "R6 anybody who may use the room may disconnect or see the list, and nobody else",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b, c] = steps;
      const ada = yield* t.wire("ada", a, b);
      const noor = yield* t.wire("noor", a, c);
      const lines = ["@a: said -> @b.check", "@a: said -> @c.check"] as const;
      expect((yield* f.off("noor", lines[0])).connection).toBe(ada.number);
      expect((yield* f.removals)[0]!.contributors).toEqual([f.host]);
      yield* t.lose;
      const saved = yield* f.record;
      for (const line of ["", ...lines, "@a: said -> @b.note { why: commit }"]) {
        const reply = yield* f.type("ada", ("disconnect " + line).trim());
        expect(reply, line).toMatchObject({ _tag: "refused", fault: { code: "denied" } });
        expect(why(reply)).not.toContain("connect");
      }
      expect(yield* f.record).toEqual(saved);
      yield* f.regain;
      expect((yield* f.off("ada", lines[1])).connection).toBe(noor.number);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave out a recipient that is gone; list a removed one; start the room's flow for a list.
it.effect.prop(
  "R7 disconnect alone lists each connection that can still take an event, oldest first, as the line that removes it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const t = track(f);
      // Nobody typed a step here yet, so the room has no flow. Asking must not start one.
      expect(yield* f.type("ada", "disconnect")).toMatchObject({ _tag: "canceled", text: none });
      expect(why(yield* f.type("ada", "disconnect @a: said -> @b.check"))).toBe(unknown);
      expect(yield* f.starting).toEqual([]);
      const a = [yield* f.step("box", "a"), "a"] as const;
      const b = [yield* f.step("box", "b"), "b"] as const;
      const c = [yield* f.step("box", "c"), "c"] as const;
      const d = [yield* f.step("box", "d"), "d"] as const;
      expect(yield* f.type("noor", "disconnect")).toMatchObject({ _tag: "canceled", text: none });
      yield* t.wire("ada", a, b, "note");
      yield* t.lose;
      yield* f.regain;
      const pair = "@a: failed -> @b.pair { two: commit, one: commit }";
      const capped = "@a: said -> @c.check max 2 per @b: said then -> @b.note { why: commit }";
      const other = "@b: failed -> @c.check";
      const lines = draw.order ? [pair, capped, other] : [other, capped, pair];
      for (const line of lines) yield* f.wire(draw.word % 2 ? "ada" : "noor", line);
      yield* t.wire("noor", b, c);
      yield* f.off("ada", "@b: said -> @c.check");
      yield* t.wire("noor", d, c);
      yield* f.over(d[0]);
      yield* f.over(c[0]);
      const listed = () =>
        lines.length ? [opening, ...lines.map((line) => "disconnect " + line)].join("\n") : none;
      for (;;) {
        const saved = yield* f.record;
        for (const who of ["ada", "noor"] as const)
          expect(yield* f.type(who, "disconnect")).toMatchObject({
            _tag: "canceled",
            text: listed(),
          });
        expect(yield* f.exec("ada", "disconnect")).toEqual([listed()]);
        expect(yield* f.record).toEqual(saved);
        const next = lines.shift();
        if (!next) break;
        yield* f.off("ada", next);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: say every removal; say `has ended` of a removed one; take today as the moment; save on a look.
it.effect.prop(
  "R8 every reader reads each connection, removal and ending once, in the order they were saved, and an idle room saves nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* boxes(draw);
      const [ada, noor] = [f.guest.actsFor, f.host.actsFor];
      type Shown = { who: string; text: string; position: number };
      const shown = ({ who, text, position }: Shown) => ({ who, text, position });
      const expected: Shown[] = [];
      const [host, joined] = [yield* f.follow("noor"), yield* f.follow("noor", false)];
      const seen: Shown[] = [];
      const check = Effect.gen(function* () {
        seen.push(...(yield* host.next).map(shown));
        expect(seen).toEqual(expected);
      });
      yield* check;
      const on = Effect.fnUntraced(function* (who: "ada" | "noor" | "byAda", line: string) {
        const { position } = yield* f.wire(who, line);
        expected.push({ who: who === "noor" ? noor : ada, text: "connected " + line, position });
        yield* check;
      });
      const off = Effect.fnUntraced(function* (who: "ada" | "noor", line: string) {
        const { position } = yield* f.off(who, line);
        expected.push({ who: who === "ada" ? ada : noor, text: "disconnected " + line, position });
        yield* check;
      });
      const lines = {
        stays: "@a: said -> @b.check",
        both: "@a: said -> @c.check",
        ends: "@a: failed -> @c.check",
        gone: "@a: failed -> @b.check",
      };
      yield* on("noor", lines.stays);
      yield* on("ada", lines.gone);
      // Without joining, a prompt shows only its own person's lines. After a join it shows everybody's from then on.
      expect((yield* joined.next).map(({ text }) => text)).toEqual(["connected " + lines.stays]);
      yield* joined.join;
      yield* on("byAda", lines.both);
      yield* off("noor", lines.gone);
      yield* on("ada", lines.ends);
      // Neither says a thing in the room: the line is there already, and it was removed already.
      yield* f.wire("noor", lines.stays);
      yield* f.off("ada", lines.gone);
      yield* check;
      // Both of Ada's connections end at once, and the one that was removed before says nothing.
      const position = yield* f.lose;
      yield* f.regain;
      for (const line of [lines.both, lines.ends])
        expected.push({
          who: "room",
          text: line + " has ended. To go on, type it again.",
          position,
        });
      yield* check;
      yield* on("ada", lines.ends);
      // An ended one can still be tidied away. That is a removal like any other.
      yield* off(draw.order ? "ada" : "noor", lines.both);
      // A person who comes later, and one who lost access and has it again, read the same.
      for (const who of ["ada", "noor"] as const) {
        const late = yield* (yield* f.follow(who)).next;
        expect(late.map(shown)).toEqual(expected);
        expect(new Set(late.map(({ occurrence }) => occurrence)).size).toBe(late.length);
      }
      expect((yield* joined.next).map(({ text }) => text)).toEqual(
        expected.slice(2).map(({ text }) => text),
      );
      // Nothing new: the reader reads no connection, and nobody saves a row.
      const all = Effect.map(f.peek(), ({ heads }) => [...heads]);
      const before = [yield* all, yield* f.record];
      for (let i = 0; i < 3; i++) {
        expect(yield* host.next).toEqual([]);
        expect(host.touched().filter((name) => name.startsWith("os/connections/"))).toEqual([]);
      }
      expect([yield* all, yield* f.record]).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: put the connection's people on the line that was typed by hand.
it.effect.prop(
  "R9 an earlier event sent by hand is its sender's own, and leaves the connection as it was",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b] = steps;
      const [author, sender] = draw.order ? (["ada", "noor"] as const) : (["noor", "ada"] as const);
      yield* t.say(author, a);
      yield* t.wire(author, a, b);
      yield* t.say(author, a);
      expect((yield* t.drain()).sent).toBe(1);
      const saved = yield* f.record;
      expect(yield* f.type(sender, "@b check --commit c0")).toMatchObject({ _tag: "accepted" });
      const got = yield* f.until(
        "the event sent by hand",
        Effect.sync(() => f.heard.find(({ commit }) => commit === "c0")),
      );
      expect(got.senders).toEqual({ _tag: "stamped", senders: f.people[sender] });
      yield* t.say(author, a);
      for (let i = 0; i < 2; i++) yield* f.look();
      expect(yield* f.sends).toHaveLength(2);
      const later = yield* f.until(
        "the next event",
        Effect.sync(() => f.heard.find(({ commit }) => commit === "c2")),
      );
      expect(later.senders).toEqual({ _tag: "stamped", senders: f.people[author] });
      expect(yield* f.record).toEqual(saved);
    }).pipe(Effect.scoped),
  depth,
);

// Fixed: no typed line can name a number that is not there, and no client can send the message itself. Plant: fail the turn.
it.effect(
  "R10 a number that names no connection saves nothing, and the next line still works",
  () =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes({ id: 5, word: 7, order: false });
      const [a, b] = steps;
      const wired = yield* t.wire("ada", a, b);
      const present = yield* f.wire("noor", "@a: said -> @b.check");
      const saved = yield* f.record;
      for (const connection of [99, present.number]) {
        const message = { _tag: "disconnect", connection };
        expect(yield* f.submit(message)).toMatchObject({ _tag: "refused", reason: "denied" });
        yield* f.ended((yield* f.post(message)).step);
      }
      yield* f.look();
      expect(yield* f.record).toEqual(saved);
      yield* t.say("ada", a);
      expect((yield* t.drain()).sent).toBe(1);
      expect((yield* f.off("ada", "@a: said -> @b.check")).connection).toBe(wired.number);
    }).pipe(Effect.scoped),
);

// Plants: read only the connections that are saved; take one that is going for the one that waits.
it.effect.prop(
  "R13 a line the room has not answered yet is never said to be missing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* boxes(draw);
      const line = "@a: said -> @b.check";
      const typed = draw.word % 2 ? line : line + " { commit: commit }";
      // An older one of the same words was removed. The one that waits is the one that is meant.
      if (draw.order) {
        yield* f.wire("ada", line);
        yield* f.off("ada", line);
      }
      const busy = yield* f.pause(flowTurns);
      const { at } = yield* place(yield* f.type("noor", line));
      yield* busy.reached;
      expect(why(yield* f.type("ada", "disconnect " + typed))).toBe(early);
      expect(why(yield* f.type("ada", "disconnect @b: said -> @a.check"))).toBe(unknown);
      yield* busy.release;
      const { number } = yield* f.answered((yield* f.mail(at)).send);
      expect((yield* f.off("ada", line)).connection).toBe(number);
      expect(why(yield* f.type("ada", "disconnect @a: said -> @b.note"))).toBe(unknown);
      // Removed and typed again while the room is slow. The old one is going, so it is not taken for the new one.
      yield* f.wire("ada", line);
      // Whether the room has not taken the line yet, or has it in hand and has saved nothing for it.
      const slow = yield* f.pause(
        draw.order ? flowTurns : (stream, type) => flowSaves(stream) && type === "applied",
      );
      yield* place(yield* f.type("noor", "disconnect " + line));
      yield* slow.reached;
      expect(yield* f.type("ada", "disconnect")).toMatchObject({ _tag: "canceled", text: none });
      const last = yield* place(yield* f.type("ada", line));
      expect(why(yield* f.type("noor", "disconnect " + line))).toBe(early);
      yield* slow.release;
      const again = yield* f.answered((yield* f.mail(last.at)).send);
      expect((yield* f.off("noor", line)).connection).toBe(again.number);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: count every `disconnect` in the inbox; ask only for a saved refusal.
it.effect.prop(
  "R14 a disconnect the room set aside takes nothing off the list, also when its turn broke off after its take",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b] = steps;
      const line = "@a: said -> @b.check";
      const wired = yield* t.wire("noor", a, b);
      const listed = (text: string) => ({ _tag: "canceled", text });
      const show = listed([opening, "disconnect " + line].join("\n"));
      let sent = 0;
      for (const broken of draw.order ? [false, true] : [true, false]) {
        // A turn that broke off had taken this line already. Else the room is busy with something before it.
        const busy = yield* f.pause(broken ? (_, type) => type === "taken" : flowTurns);
        if (!broken) yield* f.post({ _tag: "look" });
        const { at } = yield* place(yield* f.type("ada", "disconnect " + line));
        yield* busy.reached;
        expect(yield* f.type("noor", "disconnect")).toMatchObject(listed(none));
        yield* t.lose;
        if (broken) yield* f.reopen;
        else yield* busy.release;
        yield* f.look();
        const key = keyOf((yield* f.mail(at)).send);
        const named = (stream: string) =>
          Effect.map(read(f.ledger, stream), (rows) => rows.some(({ id }) => id === key));
        expect(yield* named("os/takes")).toBe(broken);
        expect(yield* named("os/refusals")).toBe(!broken);
        expect(yield* f.removals).toEqual([]);
        expect(yield* f.type("noor", "disconnect")).toMatchObject(show);
        expect(why(yield* f.type("noor", `disconnect ${line} { commit: commit }`))).toBe(
          `not disconnected · the live one has no field map, and yours has { commit: commit }. To remove it: disconnect ${line}`,
        );
        yield* t.say("noor", a);
        expect((yield* t.drain()).sent).toBe(++sent);
        yield* f.regain;
      }
      expect((yield* f.off("ada", line)).connection).toBe(wired.number);
      expect(yield* f.type("noor", "disconnect")).toMatchObject(listed(none));
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the question of the look that chose nothing open, so the same work is never asked about again.
it.effect.prop(
  "R15 an event that a look left out for a disconnect the room then refused is sent with nobody asking again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, undefined, 1);
      const a = yield* f.step("box", "a");
      const b = yield* f.step("box", "b");
      const line = "@a: said -> @b.check";
      yield* f.wire("noor", line);
      yield* f.rest(3);
      const looks = Effect.map(f.asked, (rows) => rows.length);
      const before = yield* looks;
      // The host asks for this word by itself. The room has that question in hand, and has not chosen yet.
      const busy = yield* f.pause(flowTurns);
      yield* f.type("noor", "@a say --commit kept");
      yield* f.events(a, 1);
      yield* busy.reached;
      expect(yield* looks).toBe(before + 1);
      yield* place(yield* f.type("ada", "disconnect " + line));
      yield* f.lose;
      yield* busy.release;
      yield* f.until(
        "the word at its step",
        Effect.sync(() => f.heard.find(({ commit }) => commit === "kept")),
      );
      expect(yield* read(f.ledger, "os/refusals")).not.toEqual([]);
      expect(yield* f.removals).toEqual([]);
      // The look that was in hand chose nothing: the word went out for a later one.
      expect(yield* looks).toBeGreaterThan(before + 1);
      yield* f.rest(5);
      expect((yield* f.sends).map(({ to }) => to.id)).toEqual([b.id]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: wait with no number; choose again when the same line is tried again.
it.effect.prop(
  "R16 a line typed while the room is down is refused, and never removes a connection typed after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, t, steps } = yield* boxes(draw);
      const [a, b] = steps;
      const who = draw.order ? "ada" : "noor";
      const line = "@a: said -> @b.check";
      const first = yield* t.wire(who, a, b);
      const flow = yield* f.flow;
      yield* f.away(flow);
      const key = delivery("early");
      for (const text of [line, line + " { commit: commit }", "@b: said -> @a.check"])
        expect(why(yield* f.type(who, "disconnect " + text)), text).toBe(down);
      expect(why(yield* f.type(who, "disconnect " + line, key))).toBe(down);
      yield* f.back(flow);
      yield* f.off(who, line);
      const next = yield* t.wire(who, a, b);
      expect(next.number).toBe(first.number + 2);
      expect(why(yield* f.type(who, "disconnect " + line, key))).toBe(down);
      yield* f.look();
      expect((yield* f.removals).map(({ connection }) => connection)).toEqual([first.number]);
      expect((yield* f.off(who, line)).connection).toBe(next.number);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: work an ending out again each time somebody's access changes.
it.effect.prop(
  "R17 a new grant costs a reader no more when many connections have ended than when one has",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f } = yield* boxes(draw);
      const reader = yield* f.follow("noor");
      const cost = Effect.gen(function* () {
        yield* f.lose;
        yield* f.regain;
        const told = yield* reader.next;
        yield* f.regain;
        expect(yield* reader.next).toEqual([]);
        // Each check of a sender reads this stream once, and it does not grow here.
        return { told: told.length, reads: reader.reads(members) };
      });
      yield* f.wire("ada", "@a: said -> @b.check");
      const one = yield* cost;
      const more = ["@a: said -> @c.check", "@a: failed -> @b.check", "@a: failed -> @c.check"];
      for (const line of draw.order ? more : more.toReversed()) yield* f.wire("ada", line);
      const many = yield* cost;
      expect([one.told, many.told]).toEqual([2, 6]);
      expect(many.reads).toBe(one.reads);
    }).pipe(Effect.scoped),
  depth,
);
