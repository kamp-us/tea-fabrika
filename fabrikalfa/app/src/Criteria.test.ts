import { expect, it } from "@effect/vitest";
import { BadEntry } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Result, Schema } from "effect";

import {
  closes,
  connectCriteria,
  first,
  lost,
  offline,
  proof,
  verified,
} from "./Criteria.test-support.ts";
import {
  agent,
  help,
  issuer,
  key,
  memory,
  plan,
  project,
  request,
  world,
  wrap,
} from "./Tracker.test-support.ts";
import { EvidenceSource } from "./Tracker.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } };
const draws = { text: Schema.String, id: Program.DeliveryId, reverse: Schema.Boolean };
const denied = { _tag: "failed", reason: "denied" };
const unavailable = { _tag: "failed", reason: "unavailable" };
const rejected = { _tag: "rejected" };
const open = (id: number, words: string, opening = 1, version = 1) => ({
  id,
  words,
  opening,
  version,
  state: "open",
  evidence: [],
});

it.effect.prop(
  "C2 a result must fit the current words, subject and admitted delivery",
  draws,
  ({ text, id }) =>
    Effect.gen(function* () {
      const members = yield* world();
      const api = connectCriteria(members, yield* memory);
      const words = "image" + text;
      yield* api.fileTicket(request("file"), { ...help, criteria: [words] });
      const rows = yield* api.rows;
      const evidence = proof(first, id, "screenshot");
      const source = verified(evidence, words);
      const miss = EvidenceSource.of(() => Result.succeed(undefined));
      const merge = proof(first, id);
      for (const change of [
        { project: "another" },
        { ticket: 2 },
        { criterion: 2 },
        { version: 2 },
        { opening: 2 },
        { source: "another" },
        { reference: id + "!" },
        { kind: "unknown" },
      ]) {
        const wrong = { ...evidence, ...change };
        for (const [offer, check] of [
          [wrong, source],
          [evidence, verified(wrong, words)],
        ] as const) {
          expect(yield* api.meet("answer", first, offer, check)).toMatchObject(rejected);
          expect(yield* api.rows).toEqual(rows);
        }
        if (!("kind" in change || "reference" in change || "source" in change))
          expect(yield* api.meet("answer", first, wrong, verified(wrong, words))).toMatchObject(
            rejected,
          );
      }
      for (const wrong of [
        merge,
        { ...merge, kind: "completed-child" },
        { ...merge, kind: "unknown" },
      ]) {
        expect(yield* api.meet("answer", first, wrong, miss)).toMatchObject(rejected);
        expect(yield* api.rows).toEqual(rows);
      }
      expect(yield* api.meet("answer", first, merge, verified(merge, "code"))).toMatchObject(
        rejected,
      );
      expect(
        yield* api.meet("answer", first, evidence, verified(evidence, words + "!")),
      ).toMatchObject(rejected);
      expect(yield* api.meet("answer", first, evidence, offline)).toEqual(unavailable);
      const { service, input } = yield* api.activateRecord("answer", first, evidence, source);
      const { metadata } = input;
      for (const wrong of [
        { args: { ...first, opening: 2 } },
        { evidence: merge },
        { id: Program.DeliveryId.make("other") },
        { metadata: { ...metadata, identity: { ...metadata.identity, senders: [agent] } } },
        ...[
          { operation: "drop_criterion" },
          { request: request("other") },
          { room: "elsewhere" },
          { recipient: issuer },
          { sentAt: 0 },
        ].map((change) => ({
          metadata: { ...metadata, tickets: { ...metadata.tickets, ...change } },
        })),
      ])
        expect(yield* service.call({ ...input, ...wrong })).toEqual(denied);
      for (const wrong of [{ kind: " " }, { opening: 0 }, { verified: true }]) {
        expect(
          (yield* Effect.flip(
            api.activateRecord("answer", first, { ...evidence, ...wrong }, source),
          )).reason,
        ).toBe("invalid");
      }
      expect(yield* api.rows).toEqual(rows);
      expect(
        yield* api.meet(
          "answer",
          first,
          evidence,
          EvidenceSource.of((tx, p, line, ref) => {
            expect("append" in tx).toBe(false);
            expect([p, line, ref]).toEqual([
              project,
              open(1, words),
              { source: evidence.source, reference: id },
            ]);
            return Result.succeed({ evidence, words });
          }),
        ),
      ).toMatchObject({ _tag: "closed" });
      expect((yield* api.brief()).criteria).toEqual([
        { ...open(1, words), state: "met", evidence: [evidence] },
      ]);
    }),
  depth,
);

it.effect.prop(
  "C3 only the deciding person can drop and both rooms check every contributor",
  draws,
  ({ id, text }) =>
    Effect.gen(function* () {
      const members = yield* world();
      const { origin, deny, clear } = members;
      const human = origin.senders[0];
      const sameOwner = { ...agent, actsFor: human.actsFor };
      const store = yield* memory;
      yield* members.connect(store).fileTicket(request("f"), { ...help, criteria: ["one", "two"] });
      const sender = { ...origin, room: "other" };
      const api = connectCriteria(members, store, sender);
      const reason = "remove" + text;
      const offer = proof(first, id);
      const source = verified(offer, "one");
      for (const senders of [[agent], [sameOwner], [sameOwner, human], [agent, human]] as const)
        expect(
          yield* connectCriteria(members, store, { ...sender, senders }).drop("D", first, reason),
        ).toEqual(denied);
      for (const sender of origin.senders) {
        for (const [room, action] of [
          ["other", "use"],
          ["other", "write"],
          ["shared", "write"],
        ] as const) {
          deny(action, sender, room);
          expect(yield* api.drop("D", first, reason)).toEqual(denied);
          expect(yield* api.meet("M", first, offer, source)).toEqual(denied);
          clear();
        }
      }
      const { input, dropping, reopening } = yield* api.wake(
        "D",
        { ...first, reason },
        "drop_criterion",
      );
      expect(yield* reopening.call(input)).toEqual(denied);
      expect(
        yield* dropping.call({ ...input, args: { ...input.args, reason: reason + "!" } }),
      ).toEqual(denied);
      expect(yield* api.rows).toHaveLength(1);
      const answer = yield* api.drop("D", first, reason);
      expect(answer).toMatchObject({ _tag: "remaining" });
      deny("write", human);
      expect(yield* api.drop("D", first, reason)).toEqual(answer);
      clear();
      for (const room of [origin.room, sender.room]) {
        deny("read", human, room);
        expect(yield* api.drop("D", first, reason)).toEqual(denied);
        clear();
      }
      for (const change of [
        { senders: [human] as const },
        { room: origin.room },
        { recipient: issuer },
      ])
        expect(
          yield* connectCriteria(members, store, { ...sender, ...change }).drop("D", first, reason),
        ).toEqual(denied);
      expect(yield* api.drop("D", first, reason + "!")).toMatchObject(rejected);
      expect(yield* api.rows).toHaveLength(2);
    }),
  depth,
);

it.effect.prop(
  "C4 only a nonempty set of current answers closes in line order",
  {
    ...draws,
    last: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
    choices: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(4)),
  },
  ({ choices, text, reverse, last }) =>
    Effect.gen(function* () {
      const members = yield* world(false);
      const words = "🎨" + text;
      for (const decisions of [
        [],
        [true],
        [false],
        [true, false, true],
        [false, false],
        [true, true],
        choices,
      ]) {
        const api = connectCriteria(members, yield* memory);
        yield* api.fileTicket(request("file"), { ...help, criteria: decisions.map(() => words) });
        const initial = yield* api.brief();
        expect(initial.status).toBe("triage");
        const lines = decisions.map((_, i) => open(i + 1, words));
        const answers = decisions.map((meet, i) => {
          const subject = { ...first, criterion: i + 1, project, version: 1 };
          return meet
            ? { ...subject, _tag: "met", evidence: proof({ ...first, criterion: i + 1 }, "m" + i) }
            : { ...subject, _tag: "dropped", person: "author", reason: words };
        });
        const current: unknown[] = [...lines];
        const remaining = new Set(lines);
        const indexes = [...decisions.keys()];
        const order = reverse ? indexes.toReversed() : indexes;
        if (order.length) order.push(...order.splice(last % order.length, 1));
        for (const [step, i] of order.entries()) {
          const revision = step + 2;
          const target = { ...first, criterion: i + 1 };
          const line = lines[i]!;
          const expected = answers[i]!;
          const evidence = "evidence" in expected ? expected.evidence : undefined;
          const id = "answer" + i;
          const answer = evidence
            ? yield* api.meet(id, target, evidence, verified(evidence, words))
            : yield* api.drop(id, target, words);
          current[i] = evidence
            ? { ...line, state: "met", evidence: [evidence] }
            : { ...line, state: "dropped", person: "author", reason: words };
          remaining.delete(line);
          expect(answer).toEqual(
            remaining.size
              ? { _tag: "remaining", remaining: { ticket: 1, revision, criteria: [...remaining] } }
              : {
                  _tag: "closed",
                  close: { ...target, project, version: 1, revision, criteria: answers },
                },
          );
          expect(yield* api.brief()).toEqual({
            ...initial,
            revision,
            criteria: current,
            status: remaining.size ? "triage" : "done",
          });
          const rows = yield* api.rows;
          expect(rows).toHaveLength(revision);
          expect(rows.at(-1)?.body).toMatchObject({
            revision,
            result: answer,
            pending: { _tag: "update", request: key(request(id)), ticket: 1, revision },
          });
        }
      }
    }),
  depth,
);

it.effect.prop(
  "C5 one winner per opening survives unrelated edits and repeated words",
  draws,
  ({ reverse, text, id }) =>
    Effect.gen(function* () {
      const members = yield* world(false);
      const words = "line" + text;
      const api = connectCriteria(members, yield* memory);
      yield* api.fileTicket(request("file"), { ...help, criteria: [words, words] });
      yield* api.record(request("plan"), 1, 1, plan(text));
      const before = yield* api.brief();
      const evidence = proof(first, id);
      const meet = api.meet("M", first, evidence, verified(evidence, words));
      const drop = api.drop("D", first);
      const results = yield* Effect.all(reverse ? [meet, drop] : [drop, meet], {
        concurrency: "unbounded",
      });
      expect(results.map((r) => r._tag).sort()).toEqual(["rejected", "remaining"]);
      const winner = (yield* api.brief()).criteria[0];
      expect(winner).toEqual(
        "remaining" in results[reverse ? 0 : 1]!
          ? { ...open(1, words), state: "met", evidence: [evidence] }
          : { ...open(1, words), state: "dropped", person: "author", reason: "removed" },
      );
      const history = yield* api.rows;
      expect(history).toHaveLength(3);
      expect(yield* api.reopen("R", first)).toEqual({
        _tag: "reopened",
        ticket: 1,
        revision: 4,
        opening: 2,
      });
      expect(yield* api.brief()).toEqual({
        ...before,
        revision: 4,
        criteria: [open(1, words, 2), open(2, words)],
      });
      expect(yield* api.reopen("S", first)).toMatchObject(rejected);
      expect(yield* api.drop("stale", first)).toMatchObject(rejected);
      const edit = {
        _tag: "reword",
        ...first,
        opening: 2,
        version: 1,
        words: words + "!",
      } as const;
      for (const bad of [{ version: 2 }, { opening: 1 }, { words }])
        expect(yield* api.edit("edit", { ...edit, ...bad })).toMatchObject(rejected);
      yield* api.edit("edit", edit);
      expect((yield* api.brief()).criteria).toEqual([open(1, words + "!", 3, 2), open(2, words)]);
      yield* api.edit("back", { ...edit, words, opening: 3, version: 2 });
      expect(yield* api.meet("old", first, evidence, verified(evidence, words))).toMatchObject(
        rejected,
      );
      const add = { _tag: "add", ticket: 1, expected: 6, words } as const;
      expect(yield* api.edit("add", { ...add, expected: 5 })).toMatchObject(rejected);
      yield* api.edit("add", add);
      expect(yield* api.brief()).toEqual({
        ...before,
        revision: 7,
        criteria: [open(1, words, 4, 3), open(2, words), open(3, words)],
      });
      const changed = { ...first, opening: 4 };
      const latest = { ...proof(changed, id), version: 3 };
      expect(yield* api.meet("new", changed, latest, verified(latest, words))).toMatchObject({
        _tag: "remaining",
      });
      expect(yield* api.edit("another", { ...edit, opening: 4, version: 3 })).toMatchObject({
        _tag: "reopened",
        opening: 5,
      });
      expect((yield* api.brief()).criteria).toEqual([
        open(1, words + "!", 5, 4),
        open(2, words),
        open(3, words),
      ]);
      const reworded = words + "!";
      const others = [open(2, words), open(3, words)];
      for (const [index, state] of ["met", "dropped"].entries()) {
        const target = { ...first, opening: 5 + index };
        const proofOfChange = { ...proof(target, id), version: 4 };
        const line = open(1, reworded, target.opening, 4);
        const answered =
          state === "met"
            ? { ...line, state, evidence: [proofOfChange] }
            : { ...line, state, person: "author", reason: "removed" };
        const revision = 10 + index * 2;
        const answer = { _tag: "remaining", remaining: { ticket: 1, revision, criteria: others } };
        const submit = (source: typeof offline) =>
          state === "met"
            ? api.meet(state, target, proofOfChange, source)
            : api.drop(state, target);
        expect(yield* submit(verified(proofOfChange, reworded))).toEqual(answer);
        expect(yield* api.brief()).toEqual({
          ...before,
          revision,
          criteria: [answered, ...others],
        });
        const saved = yield* api.rows;
        expect(saved.at(-1)?.body).toMatchObject({
          revision,
          result: answer,
          mutation:
            state === "met"
              ? { _tag: "meet", ...target, evidence: proofOfChange }
              : { _tag: "drop", ...target, reason: "removed" },
        });
        expect(yield* api.reopen("again-" + state, target)).toEqual({
          _tag: "reopened",
          ticket: 1,
          revision: revision + 1,
          opening: target.opening + 1,
        });
        expect(yield* submit(offline)).toEqual(answer);
        expect(yield* api.brief()).toEqual({
          ...before,
          revision: revision + 1,
          criteria: [open(1, reworded, target.opening + 1, 4), ...others],
        });
        expect((yield* api.rows).slice(0, -1)).toEqual(saved);
      }
      expect((yield* api.rows).slice(0, 3)).toEqual(history);
    }),
  depth,
);

it.effect.prop(
  "C6 retries recover the first close and replay refuses a damaged decision",
  draws,
  ({ text, id }) =>
    Effect.gen(function* () {
      const members = yield* world(false);
      const store = yield* memory;
      const api = connectCriteria(members, store);
      const words = "word" + text;
      const evidence = proof(first, id);
      const source = verified(evidence, words);
      yield* api.fileTicket(request("file"), { ...help, criteria: [words] });
      const ledger = wrap(store.ledger, (tx) => ({
        ...tx,
        append: () => Result.fail(new BadEntry({ part: "entry" })),
      }));
      expect(
        yield* connectCriteria(members, { ...store, ledger }).meet("M", first, evidence, source),
      ).toEqual(unavailable);
      expect(yield* api.rows).toHaveLength(1);
      expect(
        yield* connectCriteria(members, lost(store)).meet("M", first, evidence, source),
      ).toEqual(unavailable);
      const subject = { ...first, version: 1, project };
      const expected = {
        _tag: "closed",
        close: { ...subject, revision: 2, criteria: [{ ...subject, _tag: "met", evidence }] },
      };
      for (const revision of [2, 3, 4]) {
        if (revision === 3) yield* api.reopen("R", first);
        if (revision === 4) yield* api.drop("D", { ...first, opening: 2 }, words);
        expect(yield* api.meet("M", first, evidence, offline)).toEqual(expected);
        expect(
          yield* api.meet("M", first, { ...evidence, reference: id + "!" }, offline),
        ).toMatchObject(rejected);
        expect(yield* api.brief()).toMatchObject({
          revision,
          status: revision === 3 ? "triage" : "done",
        });
        expect(yield* api.rows).toHaveLength(revision);
      }
      const rows = yield* api.rows;
      for (const [index, change] of [
        [1, { result: { ...expected, close: { ...expected.close, revision: 4 } } }],
        [1, { revision: 4 }],
        [1, { mutation: { _tag: "meet", ...first, evidence: { ...evidence, version: 2 } } }],
        [3, { mutation: { _tag: "drop", ...first, opening: 2, reason: words + "!" } }],
        [3, { pending: { _tag: "update", ticket: 1, revision: 4, request: key(request("M")) } }],
      ] as const) {
        const row = rows[index]!;
        const body = { ...Schema.decodeUnknownSync(Schema.JsonObject)(row.body), ...change };
        const broken = wrap(store.ledger, (tx) => ({
          ...tx,
          read: (name, after) => {
            const page = tx.read(name, after);
            return {
              ...page,
              entries: page.entries.map((e) => (e.id === row.id ? { ...e, body } : e)),
            };
          },
        }));
        const damaged = connectCriteria(members, { ...store, ledger: broken });
        expect(yield* damaged.meet("M", first, evidence, source)).toEqual(unavailable);
        expect(yield* damaged.runRead(1)).toEqual([]);
      }
      expect(yield* api.rows).toEqual(rows);
    }),
  depth,
);

it.effect("C7 scenario: the first close is still recoverable after a second close", () =>
  Effect.gen(function* () {
    const store = yield* memory;
    yield* closes(Effect.succeed(store));
  }),
);
