// Adding a first passkey, setup's last step and `passkey check`, over real connections between laptops and a project.
import { expect, it } from "@effect/vitest";
import { Change, ProjectId, Signed } from "@kalfa/identity";
import { runsFor, Stub } from "@kalfa/quality/vitest";
import { Arbitrary, Clock, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { challengeOf, grace, passkey, type Passkey, wait } from "./Approval.test-support.ts";
import { May, type Reply } from "./ApprovalWire.ts";
import { terminal, when } from "./ApprovalWords.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import {
  count,
  drive,
  encode,
  type Fault,
  granted,
  type House,
  house,
  ownKey,
  proposed,
  removals,
  request,
} from "./Passkey.test-support.ts";
import { withPage } from "./Passkey.ts";
import type { Rooms } from "./RoomFlow.ts";
import { id } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 12 }) } };
const many = { arbitrary: { runs: runsFor({ fast: 16, full: 40 }) } };
const int = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
const signedBy = (h: House, change: Parameters<typeof Change.Granted.make>[0]) =>
  Signed.make(Change.Granted.make(change), h.mine.device).pipe(Effect.map(encode));
/** A person's passkey, added with no page: for laws about what comes after. */
const holding = Effect.fnUntraced(function* (h: House, from = h.mine) {
  const key = passkey();
  yield* h.submit(key.granted(h.f.project), from.device);
  return key;
});

// Plants: take a grant from any connection; take a key no page registered; take any code; send the code with the link.
it.effect.prop(
  "K2 only the person's own connection, code and page add a first passkey, and only once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const { key, code, page } = yield* proposed(h);
      const say = (typed: string, from = h.mine) =>
        h.ask(from, { _tag: "newPasskey", request, code: typed });
      const give = (signed: string, from = h.mine) => h.ask(from, { _tag: "grantPasskey", signed });
      expect(JSON.stringify(h.replies)).not.toContain(code);
      expect(yield* say(code.startsWith("A") ? "B" + code.slice(1) : "A" + code.slice(1))).toEqual({
        _tag: "wrongCode",
      });
      expect((yield* say(code, h.theirs))._tag).toBe("gone");
      expect(yield* say(code)).toEqual({
        _tag: "registered",
        key: key.key,
        passkey: key.registration,
      });
      const { f } = h;
      const other = passkey();
      const good = yield* granted(h, key);
      const wrong: Record<string, [string, typeof h.mine]> = {
        "a command key": [yield* granted(h, key, yield* f.key("command")), h.mine],
        "another person's connection": [good, h.theirs],
        "another person's key": [yield* granted(h, key, f.device), h.mine],
        "another person's key and connection": [yield* granted(h, key, f.device), h.theirs],
        "a key no page registered": [yield* granted(h, other), h.mine],
        "another project": [yield* granted(h, key, h.mine.device, ProjectId.make("x")), h.mine],
        "another registration": [
          yield* signedBy(h, {
            ...key.granted(f.project),
            passkey: { ...key.registration, backedUp: false },
          }),
          h.mine,
        ],
        "another kind": [
          yield* signedBy(h, {
            project: f.project,
            kind: "human",
            key: (yield* f.key("new")).key,
          }),
          h.mine,
        ],
        "no text": ["{}", h.mine],
      };
      for (const [why, [signed, from]] of Object.entries(wrong)) {
        expect((yield* give(signed, from))._tag, why).not.toBe("granted");
        yield* count(h, 0, why);
      }
      const added = yield* Clock.currentTimeMillis;
      expect(yield* give(good)).toEqual({ _tag: "granted", human: f.member, added });
      yield* TestClock.adjust("1 hour");
      expect(yield* give(good), "the reply was lost").toEqual({
        _tag: "granted",
        human: f.member,
        added,
      });
      const held = { _tag: "cannotAdd", may: { _tag: "no", reason: "held" } };
      const again = yield* h.ask(h.mine, { _tag: "addPasskey", request: delivery("r2") });
      expect(again).toMatchObject({ ...held, keys: [{ added, in: true }] });
      expect((yield* h.claim(page.link).pipe(Effect.exit))._tag).toBe("Failure");
      yield* h.submit(Change.Revoked.make({ project: f.project, key: key.key }), h.mine.device);
      expect(yield* h.ask(h.mine, { _tag: "addPasskey", request: delivery("r3") })).toMatchObject({
        ...held,
        keys: [{ added, in: false }],
      });
      yield* count(h, 1);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave out the comparison with the computer's own device key; submit straight to Identity.
it.effect.prop(
  "K3 a grant is taken from a current computer's own key",
  removals,
  ({ draw, ...at }) =>
    Effect.gen(function* () {
      yield* ownKey(yield* house(draw), at);
    }).pipe(Effect.scoped),
  many,
);

// Plant: let the grant's arrival skip `mayAdd`, or the page's opening.
it.effect.prop(
  "S3 one rule says who may add: a no before the page or after it saves nothing, and both places give its answer",
  { draw: Arbitrary.all(draws), reason: Arbitrary.schema(Schema.Literals(["held", "notMember"])) },
  ({ draw, reason }) =>
    Effect.gen(function* () {
      let may: May = May.cases.yes.make({});
      const h = yield* house(draw, { mayAdd: () => may });
      const { key, code } = yield* proposed(h);
      yield* h.ask(h.mine, { _tag: "newPasskey", request, code });
      may = May.cases.no.make({ reason });
      const no = { _tag: "cannotAdd", may };
      expect(
        yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, key) }),
      ).toMatchObject(no);
      expect(yield* h.ask(h.mine, { _tag: "addPasskey", request: delivery("r2") })).toMatchObject(
        no,
      );
      expect(yield* h.ask(h.mine, { _tag: "passkeys" })).toMatchObject({ may });
      yield* count(h, 0);
      may = May.cases.yes.make({});
      expect(
        (yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, key) }))._tag,
      ).toBe("granted");
    }).pipe(Effect.scoped),
  depth,
);

const press = (h: House, key: Passkey, how: "yes" | "no" | "close" | "late" | "wrong") =>
  Effect.fnUntraced(function* (link: string) {
    if (how === "late") return;
    const { view, tab, pages } = yield* h.claim(link);
    if (view.kind !== "approve") return expect.fail("not an approval");
    if (how === "yes" || how === "wrong")
      yield* pages.answer(
        tab,
        (how === "yes" ? key : passkey()).approve(
          challengeOf(view.stream, view.id, view.body),
          h.policy,
        ),
      );
    if (how === "no") yield* pages.decline(tab);
    return view;
  });

// Plants: use the laptop's clock for the date; show it only for a passkey added in setup; show everyone's dates.
it.effect.prop(
  "S2 the page and the prompt show when this person's passkey was added, by the Ledger's own clock",
  {
    draw: Arbitrary.all(draws),
    hours: int(500),
    lie: int(500),
    setup: Arbitrary.schema(Schema.Boolean),
  },
  ({ draw, hours, lie, setup }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      yield* TestClock.adjust(Duration.hours(hours + 1));
      const other = yield* Clock.currentTimeMillis;
      yield* holding(h, h.theirs);
      yield* TestClock.adjust(Duration.minutes(61 + lie));
      let key: Passkey;
      const added = yield* Clock.currentTimeMillis;
      if (setup) {
        const made = yield* proposed(h);
        key = made.key;
        yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, key) });
      } else key = yield* holding(h);
      expect((yield* h.saved).at(-1)?.arrivedAt).toBe(added);
      yield* TestClock.adjust(Duration.hours(1 + lie));
      const s = h.session(h.mine);
      let shown: readonly number[] = [];
      yield* drive(s.prompt.check, s.opened, (link) =>
        Effect.map(press(h, key, "yes")(link), (view) => {
          if (view) shown = view.added;
        }),
      );
      expect(shown).toEqual([added]);
      expect(s.said).toContain(terminal.uses(added));
      expect(s.said.join()).not.toContain(when(other));
      const again = h.session(h.mine);
      yield* again.prompt.add;
      expect(again.said).toEqual([terminal.already("tracker", added)]);
      expect(again.opened).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

/** One sitting at the terminal: add a passkey if setup still asks for one, typing the code the page shows. */
const sit = Effect.fnUntraced(function* (h: House, s: ReturnType<House["session"]>) {
  yield* drive(s.prompt.setup);
  if (s.said.includes(terminal.finished)) return;
  let code = "";
  yield* drive(s.prompt.add, s.opened);
  const link = s.opened.at(-1);
  if (!link || !s.prompt.asking()) return;
  code = (yield* h.register(link)).code;
  yield* drive(s.prompt.code("aaaaaa"));
  yield* drive(s.prompt.code(code.toLowerCase().replace("-", "")));
});

// Plants: say `setup finished` once the grant is signed; forget the signed grant; sign a new grant after a lost reply;
// open a page before the trust; ask only for the passkey.
it.effect.prop(
  "S1 setup is finished only when the project holds the passkey, and the page is trusted where that can be told, whatever is lost or stopped on the way",
  {
    draw: Arbitrary.all(draws),
    trust: Arbitrary.schema(Schema.Literals(["not asked", "yes", "no"])),
    faults: Arbitrary.array(
      Arbitrary.all({
        // The sixth question sends the signed grant.
        at: Arbitrary.schema(Schema.Literals([0, 1, 2, 3, 4, 5, 5, 5, 5, 6, 7])),
        how: Arbitrary.schema(
          Schema.Literals([
            "lose the question",
            "lose the reply",
            "stop at the question",
            "stop at the reply",
          ]),
        ),
      }),
      { minLength: 0, maxLength: 2 },
    ),
  },
  ({ draw, trust, faults }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      let trusted = trust !== "no";
      let signed = false;
      const how = {
        ...(trust === "not asked" ? {} : { trusted: Effect.sync(() => trusted) }),
        heard: (line: string) =>
          line === terminal.finished
            ? Effect.map(h.saved, (rows) => {
                expect(rows).toHaveLength(1);
                expect(trusted).toBe(true);
              })
            : Effect.void,
      };
      if (trust === "no") {
        const s = h.session(h.mine, how);
        yield* sit(h, s);
        expect(s.said).toEqual([terminal.nextTrust, terminal.trustFirst]);
        expect(s.opened).toEqual([]);
        trusted = true;
      }
      for (const { at, how: fault } of faults) {
        const before = yield* h.saved;
        const s = h.session(h.mine, {
          ...how,
          fault: (n): Fault | undefined => (n === at ? fault : undefined),
        });
        yield* sit(h, s).pipe(Effect.exit);
        if (before.length) expect(s.opened, "a saved passkey opens no page").toEqual([]);
        expect((yield* h.saved).length).toBeLessThanOrEqual(1);
        if (signed) expect(s.opened).toEqual([]);
        signed ||= s.asked.some((op) => op._tag === "grantPasskey");
      }
      const last = h.session(h.mine, how);
      yield* sit(h, last);
      // The person already did their part of a grant that was signed: it is sent again, and no page asks once more.
      if (signed) expect(last.opened).toEqual([]);
      const again = h.session(h.mine, how);
      yield* again.prompt.setup;
      expect(again.said).toEqual([terminal.finished]);
      yield* count(h, 1);
      if (trust !== "not asked") {
        trusted = false;
        const undone = h.session(h.mine, how);
        yield* undone.prompt.setup;
        expect(undone.said).toEqual([terminal.nextTrust]);
      }
      const [row] = yield* h.saved;
      const at = row!.arrivedAt;
      if (!last.said.includes(terminal.nextPasskey)) return;
      const tail = last.said.slice(-3);
      expect(tail).toEqual([terminal.added(h.f.member, at), terminal.keep, terminal.finished]);
    }).pipe(Effect.scoped),
  many,
);

it.effect.prop(
  "S1 scenario: a stop before the passkey says what is missing, once, and a second laptop of the same person has nothing left to do",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const s = h.session(h.mine);
      yield* s.prompt.setup;
      yield* s.prompt.leave;
      expect(s.said).toEqual([terminal.nextPasskey, terminal.stopping]);
      yield* sit(h, s);
      s.said.length = 0;
      yield* s.prompt.leave;
      expect(s.said).toEqual([]);
      const own = yield* h.f.key("second");
      yield* h.submit(
        Change.Granted.make({ project: h.f.project, kind: "human", key: own.key }),
        h.mine.device,
      );
      const second = h.session(yield* h.computer(h.f.member, own));
      yield* second.prompt.setup;
      expect(second.said).toEqual([terminal.finished]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: open a page before looking for the saved answer; make a new request on every retry.
it.effect.prop(
  "P7 a check that is already saved opens no page, and each lost reply still leaves one page and one row",
  {
    draw: Arbitrary.all(draws),
    at: int(4),
    how: Arbitrary.schema(Schema.Literals(["lose the question", "lose the reply"])),
  },
  ({ draw, at, how }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const key = yield* holding(h);
      const s = h.session(h.mine, { fault: (n) => (n === at ? how : undefined) });
      yield* drive(s.prompt.check, s.opened, press(h, key, "yes"));
      expect(s.said.at(-1)).toBe("approved · your passkey works");
      expect(s.opened).toHaveLength(1);
      expect(yield* h.checks).toHaveLength(1);
      const asked = s.asked.find((op) => op._tag === "checkPasskey");
      if (!asked) return expect.fail("no question");
      const again: Reply = yield* h.ask(h.mine, asked);
      expect(again).toEqual({ _tag: "over", line: "approved · your passkey works" });
      yield* h.restart;
      expect(yield* h.ask(h.mine, asked)).toEqual(again);
      expect(yield* h.ask(h.mine, { _tag: "lookPasskey", request: asked.request })).toEqual(again);
      expect(yield* h.checks).toHaveLength(1);
    }).pipe(Effect.scoped),
  many,
);

// Plant: count a closed page as a yes; write the row before the proof is checked.
it.effect.prop(
  "P1 scenario: yes, no, a closed page, no answer and another's passkey each end the check with their own line and row",
  {
    draw: Arbitrary.all(draws),
    end: Arbitrary.schema(Schema.Literals(["yes", "no", "close", "late", "wrong"])),
  },
  ({ draw, end }) =>
    Effect.gen(function* () {
      const h = yield* house(draw, { wait: Duration.seconds(30) });
      const none = h.session(h.mine);
      yield* none.prompt.check;
      expect(none.said).toEqual([terminal.noPasskey]);
      const key = yield* holding(h);
      const s = h.session(h.mine);
      yield* drive(s.prompt.check, s.opened, press(h, key, end));
      const lines = {
        yes: "approved · your passkey works",
        no: "not approved · you said no",
        close: "not approved · the page was closed",
        late: "not approved · nobody answered in 30 seconds",
        wrong: "not approved · this passkey can't approve it",
      };
      expect(s.said[0]).toBe("tracker · check your passkey");
      expect(s.said.at(-1)).toBe(lines[end]);
      expect(yield* h.checks).toHaveLength(end === "yes" ? 1 : 0);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 12, full: 30 }) } },
);

// Plant: say nothing when the page ends; keep asking for a code after it.
it.effect.prop(
  "P1 scenario: a page that adds a passkey and ends without one says so in the terminal, and nothing is saved",
  {
    draw: Arbitrary.all(draws),
    end: Arbitrary.schema(Schema.Literals(["no", "close", "late", "unusable", "restart"])),
    typed: Arbitrary.schema(Schema.Boolean),
  },
  ({ draw, end, typed }) =>
    Effect.gen(function* () {
      const h = yield* house(draw, { wait: Duration.seconds(30) });
      const s = h.session(h.mine);
      yield* drive(s.prompt.add, s.opened);
      const link = s.opened[0]!;
      expect(s.prompt.asking()).toBe(true);
      if (end === "restart") yield* h.restart;
      else if (end !== "late") {
        const { view, tab, pages } = yield* h.claim(link);
        if (view.kind !== "add") return expect.fail("not the page that adds");
        if (end === "no") yield* pages.decline(tab);
        if (end === "unusable") {
          const answer = passkey().register(challengeOf("another", "page", "x"), h.policy);
          const shown = yield* pages.answer(tab, answer);
          expect(shown).toMatchObject({ _tag: "done", told: { page: { title: "Not added" } } });
        }
      }
      // The ending is said without a word from the person, and also to one who types a code.
      if (typed && end !== "late" && end !== "close") yield* drive(s.prompt.code("AAA-AAA"));
      else yield* drive(s.prompt.watch);
      const lines = {
        no: "nothing was added · you said no",
        close: "nothing was added · the page was closed",
        late: "nothing was added · nobody answered in 30 seconds",
        unusable: "nothing was added · this passkey can't be used here",
        restart: "nothing was added · the page was closed",
      };
      expect(s.said.at(-1)).toBe(lines[end]);
      expect(s.prompt.asking()).toBe(false);
      yield* count(h, 0);
      yield* drive(s.prompt.add, s.opened);
      expect(s.opened).toHaveLength(2);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 14, full: 40 }) } },
);

// Plants: start a new request after such an end; keep asking for the old one after it is known.
it.effect.prop(
  "P6 scenario: after a check that nobody could tell the end of, the same line asks about the same request, once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const key = yield* holding(h);
      const unlucky = h.session(h.mine);
      yield* drive(
        unlucky.prompt.check,
        unlucky.opened,
        Effect.fnUntraced(function* (link) {
          h.calls.before = () => Effect.die(new Error("the disk is gone"));
          yield* press(h, key, "yes")(link);
          h.calls.before = () => Effect.void;
        }),
      );
      expect(unlucky.said.at(-1)).toBe("can't tell yet · run the same line again to see");
      const requests: unknown[] = [];
      for (const end of ["approved", "approved again"]) {
        const next = h.session(h.mine);
        yield* drive(next.prompt.check, next.opened, press(h, key, "yes"));
        expect(next.said.at(-1), end).toBe("approved · your passkey works");
        const [first] = next.asked;
        if (first?._tag === "checkPasskey") requests.push(first.request);
      }
      const [first] = unlucky.asked;
      expect(first).toMatchObject({ _tag: "checkPasskey", request: requests[0] });
      expect(requests[1]).not.toBe(requests[0]);
      expect(yield* h.checks).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: end with a bare failure; start a new request afterwards; say nothing when the watch loses the project.
it.effect.prop(
  "P6 scenario: a connection that drops while a passkey is added or checked, and stays away, ends in a line that says so, and the same line later shows what was saved",
  {
    draw: Arbitrary.all(draws),
    adds: Arbitrary.schema(Schema.Boolean),
    // The first question that is lost. All after it are lost too.
    from: int(7),
    how: Arbitrary.schema(Schema.Literals(["lose the question", "lose the reply"])),
    /** Whether the person types the code, or only looks on while the page is open. */
    types: Arbitrary.schema(Schema.Boolean),
  },
  ({ draw, adds, from, how, types }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const key = adds ? passkey() : yield* holding(h);
      const lost = h.session(h.mine, { fault: (n) => (n >= from ? how : undefined) });
      const cannot = "can't tell yet · run the same line again to see";
      const next = h.session(h.mine);
      if (adds) {
        yield* drive(lost.prompt.add, lost.opened);
        const [link] = lost.opened;
        if (!types) {
          yield* drive(lost.prompt.watch);
          expect(lost.said.at(-1)).toBe(cannot);
        } else if (link && lost.prompt.asking()) {
          const { code } = yield* h.register(link, key);
          yield* drive(lost.prompt.code(code));
        }
        if (types) expect([cannot, terminal.finished]).toContain(lost.said.at(-1));
        yield* sit(h, next);
        yield* count(h, 1);
        return;
      }
      yield* drive(lost.prompt.check, lost.opened, press(h, key, "yes"));
      const line = "approved · your passkey works";
      expect([cannot, line]).toContain(lost.said.at(-1));
      const told = lost.said.at(-1) === line;
      yield* drive(next.prompt.check, next.opened, press(h, key, "yes"));
      expect(next.said.at(-1)).toBe(line);
      expect(yield* h.checks).toHaveLength(told ? 2 : 1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 16, full: 40 }) } },
);

// Plants: open a page again; sign another grant; say only that setup is finished.
it.effect.prop(
  "P6 scenario: a grant that was saved while nobody could tell is found by the next `passkey`, in a new terminal, with its date, and no second one is added",
  {
    draw: Arbitrary.all(draws),
    lost: Arbitrary.schema(Schema.Literals(["the project can't tell", "the terminal is gone"])),
    later: int(300),
  },
  ({ draw, lost, later }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const first = h.session(h.mine, {
        // The question that sends the grant is the fourth.
        fault: (n) =>
          n === 3 && lost === "the terminal is gone" ? "stop at the reply" : undefined,
      });
      yield* drive(first.prompt.add, first.opened);
      const { code } = yield* h.register(first.opened[0]!);
      if (lost === "the project can't tell")
        h.calls.saved = Effect.flatMap(h.saved, (rows) =>
          rows.length ? Effect.die(new Error("the disk is gone")) : Effect.void,
        );
      const ended = yield* drive(first.prompt.code(code)).pipe(Effect.exit);
      const gone = lost === "the terminal is gone";
      expect(ended._tag).toBe(gone ? "Failure" : "Success");
      expect(first.said.slice(1)).toEqual(
        gone ? [] : ["can't tell yet · run the same line again to see"],
      );
      h.calls.saved = Effect.void;
      yield* count(h, 1);
      const [row] = yield* h.saved;
      yield* TestClock.adjust(Duration.minutes(later));
      const again = h.session(h.mine);
      yield* drive(again.prompt.add, again.opened);
      expect(again.said).toEqual([terminal.already("tracker", row!.arrivedAt)]);
      expect(again.asked.map((op) => op._tag)).toEqual(["passkeys"]);
      expect(again.opened).toEqual([]);
      yield* count(h, 1);
      // Nothing is left to send, and setup is finished.
      const last = h.session(h.mine);
      yield* drive(last.prompt.setup);
      expect(last.said).toEqual([terminal.finished]);
      expect(last.asked.map((op) => op._tag)).toEqual(["passkeys"]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 8, full: 24 }) } },
);

// Plants: open again on every retry; leave the link out when the browser did not open.
it.effect.prop(
  "P12 one request opens its link once at most, and the link and code are always printed",
  {
    draw: Arbitrary.all(draws),
    opener: Arbitrary.schema(Schema.Literals(["works", "fails"])),
    at: int(3),
    adds: Arbitrary.schema(Schema.Boolean),
  },
  ({ draw, opener, at, adds }) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const key = adds ? passkey() : yield* holding(h);
      const works = opener === "works";
      const s = h.session(h.mine, {
        opener: () => Effect.succeed(works),
        fault: (n) => (n === at ? "lose the reply" : undefined),
      });
      if (adds) {
        yield* drive(s.prompt.add, s.opened);
        yield* drive(s.prompt.add, s.opened);
        const link = s.opened[0]!;
        expect(s.said).toContain(works ? terminal.addOpening(link) : terminal.addOpen(link));
        // Asked again, it prints the same link and leaves the browser alone.
        expect(s.said.at(-1)).toBe(terminal.addOpen(link));
        expect(s.opened).toEqual([link]);
        return;
      }
      let code = "";
      yield* drive(s.prompt.check, s.opened, (link) =>
        Effect.map(press(h, key, "yes")(link), (view) => {
          if (view) code = view.code;
        }),
      );
      const link = s.opened[0]!;
      expect(s.opened).toEqual([link]);
      expect(s.said).toContain(works ? terminal.opening(link, code) : terminal.open(link, code));
    }).pipe(Effect.scoped),
  many,
);

// Plant: ask the root program, or any room, before a page opens.
it.effect.prop(
  "P8 with the root program down, a passkey is added and checked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const h = yield* house(draw);
      const down = Stub.make<Rooms>((method) => {
        throw new Error("the root program was asked: " + method);
      }, {});
      const base = yield* projectHost(
        h.raw,
        { project: h.f.project, place: h.f.computer },
        id(),
        [],
        { rooms: down, options: {} },
      );
      h.project.now = yield* withPage(base, {
        policy: h.policy,
        name: "tracker",
        ledger: h.raw,
        wait,
        grace,
      });
      const { key, code } = yield* proposed(h);
      yield* h.ask(h.mine, { _tag: "newPasskey", request, code });
      const signed = yield* granted(h, key);
      expect((yield* h.ask(h.mine, { _tag: "grantPasskey", signed }))._tag).toBe("granted");
      const s = h.session(h.mine);
      yield* drive(s.prompt.check, s.opened, press(h, key, "yes"));
      expect(s.said.at(-1)).toBe("approved · your passkey works");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: install the service with no address.
it.effect.prop(
  "P10 a host with no page address has no service: every question gets that answer, setup says nothing, and the commands say why",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const h = yield* house(draw, { page: false });
      for (const op of [
        { _tag: "passkeys" },
        { _tag: "addPasskey", request },
        { _tag: "newPasskey", request, code: "AAA-AAA" },
        { _tag: "grantPasskey", signed: yield* granted(h, passkey()) },
        { _tag: "checkPasskey", request },
        { _tag: "lookPasskey", request },
      ] as const)
        expect(yield* h.ask(h.mine, op)).toEqual({ _tag: "noPage" });
      yield* count(h, 0);
      const s = h.session(h.mine);
      yield* s.prompt.setup;
      yield* s.prompt.leave;
      expect(s.said).toEqual([]);
      yield* s.prompt.add;
      yield* s.prompt.check;
      expect(s.said).toEqual([terminal.noPage, terminal.noPage]);
      expect(s.opened).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
