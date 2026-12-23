// What `take` keeps never changes an answer, only how often a membership row is worked out. The reference is never the memory: `read`, which keeps nothing,
// folded over the same rows, and for what is held, a small list kept here. The rows are made through Identity's public calls, with no Ledger.
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  Kept,
  KeyId,
  OutsideAccount,
  Project,
  ProjectId,
  Revision,
  Sender,
  Signed,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import type { TreeRefused } from "@kalfa/kernel";
import { type Entry, EntryId, type Transaction } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Result, Schema } from "effect";
import { vi } from "vitest";

import { depth, draws, fixture } from "./Tree.test-support.ts";
import { members, read, remember } from "./TreeLedger.ts";

type Row = Pick<Entry, "type" | "id" | "body">;
type Take = (project: Project | undefined, row: Row) => Result.Result<Project, TreeRefused>;

const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const wide = { arbitrary: { runs: runsFor({ fast: 5, full: 20 }) } };
const many = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }) } };
const DAY = 86_400_000;

/** A key from a drawn text, by Node's own Ed25519: 32 bytes of seed after the fixed start of a PKCS#8 key. */
const pair = (text: string): Signed.Signer<never, never> => {
  const seed = createHash("sha256").update(text).digest();
  const start = Buffer.from("302e020100300506032b657004220420", "hex");
  const secret = createPrivateKey({
    key: Buffer.concat([start, seed]),
    format: "der",
    type: "pkcs8",
  });
  const open = createPublicKey(secret).export({ type: "spki", format: "der" }).subarray(-32);
  return {
    key: KeyId.make(`ed25519:${open.toString("base64url")}`),
    sign: (bytes) => Effect.sync(() => new Uint8Array(sign(null, bytes, secret))),
  };
};

/** Works the row out, and keeps nothing. */
const cold: Take = (project, row) => read(project, row.type, row.id, JSON.stringify(row.body));

const json = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const rowOf = (kept: Kept.Kept): Row => ({
  type: Result.getOrThrow(Change.readKept(kept.signed.body))._tag,
  id: Identity.entryId(kept.signed),
  body: json(Schema.encodeSync(Kept.Json)(kept)),
});

const worlds = {
  salt: between(0, 999_999),
  name: between(0, 999_999),
  start: between(0, 2_000_000_000_000),
  gap: between(0, DAY),
  seen: between(6, 9),
};
type World = Readonly<Record<keyof typeof worlds, number>>;

/** One history of all ten kinds of change, each good where it stands. `letter` tells two histories of one draw apart. */
const history = Effect.fnUntraced(function* (world: World, letter: "p" | "q") {
  const key = (name: string) => pair([world.salt, letter, name].join("/"));
  const project = ProjectId.make(letter + world.name);
  const human = HumanId.make("a" + world.name);
  const member = HumanId.make("b" + world.name);
  const agent = { id: AgentId.make("agent:" + world.name), name: AgentName.make("n" + world.name) };
  const account = Schema.decodeSync(OutsideAccount)({ site: "github", id: world.name + 1 });
  const [device, other, invite, command, next] = [
    key("device"),
    key("other"),
    key("invite"),
    key("command"),
    key("next"),
  ];
  const by = (signer: typeof device, change: Change.Change) => Signed.make(change, signer);
  const signed = [
    yield* by(
      device,
      Change.Created.make({ project, human, device: device.key, sheet: key("sheet").key }),
    ),
    yield* by(
      device,
      Change.Invited.make({
        project,
        human: member,
        invite: invite.key,
        brings: { _tag: "newHuman" },
      }),
    ),
    yield* Signed.accept({ project, kind: "human", sheet: key("other sheet").key }, other, invite),
    yield* by(
      device,
      Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
    ),
    yield* by(device, Change.Granted.make({ project, key: command.key, kind: "command" })),
    yield* by(next, Change.Rotated.make({ project, key: command.key, next: next.key })),
    yield* by(device, Change.Joined.make({ project, agent })),
    yield* by(device, Change.Left.make({ project, agent: agent.id })),
    yield* by(device, Change.Linked.make({ project, account })),
    yield* by(
      device,
      Change.Added.make({ project, sheet: key("new sheet").key, seen: Revision.make(world.seen) }),
    ),
    yield* by(device, Change.Revoked.make({ project, key: next.key })),
  ];
  const sender = Sender.cases.command.make({ key: command.key, actsFor: human });
  const rows = signed.map((one, index) =>
    rowOf(
      new Kept.Kept({
        signed: one,
        // The accept comes `gap` after its invite, at most the one day an invite is good for.
        keptAt: world.start + (index < 2 ? 0 : world.gap),
        ...(index === 5 ? { sentBy: sender } : {}),
      }),
    ),
  );
  expect(fold(cold, rows).map(({ answer }) => answer)).toEqual(rows.map(() => "ok"));
  expect(new Set(rows.map(({ type }) => type)).size).toBe(Object.keys(Change.Change.cases).length);
  return rows;
});

/** Each row's answer, and the project after it. A refused row leaves the project as it was. */
const fold = (take: Take, rows: readonly Row[]) => {
  let project: Project | undefined;
  return rows.map((row) => {
    const taken = take(project, row);
    if (Result.isSuccess(taken)) project = taken.success;
    return {
      answer: Result.isSuccess(taken) ? "ok" : why(taken.failure),
      project: JSON.stringify(project),
    };
  });
};
const why = ({ reason, cause }: TreeRefused) => {
  const inside = cause && Redacted.value(cause);
  return [reason, JSON.stringify(inside), String(inside)].join(" ");
};

const Text = Schema.String;
const Body = Schema.Struct({
  signed: Schema.Struct({ key: Text, body: Text, signature: Text }),
  keptAt: Schema.Int,
  sentBy: Schema.optionalKey(Schema.Json),
});
type Body = typeof Body.Type;
const bodyOf = (row: Row) => Schema.decodeUnknownSync(Body)(row.body);

/** The text with the character at a drawn place changed to another one that the same place may hold. */
const bent = (text: string, at: number) => {
  const index = at % text.length;
  return text.slice(0, index) + (text[index] === "A" ? "B" : "A") + text.slice(index + 1);
};

it.effect.prop(
  "R1 a warm memory answers each row as working it out does: with any part of a row changed, a row dropped, moved or taken from another project, and a start or an end from another project",
  { ...worlds, at: between(0, 999) },
  ({ at, ...world }) =>
    Effect.gen(function* () {
      const rows = yield* history(world, "p");
      const others = yield* history(world, "q");
      for (const [index, row] of rows.entries()) {
        const body = bodyOf(row);
        const { sentBy: _, ...unsent } = body;
        const { signed, keptAt } = body;
        const other = others[index]!;
        const start = rows.slice(0, index);
        const end = rows.slice(index + 1);
        const into = (changed: Partial<Row>) => [...start, { ...row, ...changed }, ...end];
        const kept = (changed: Partial<Body>) => into({ body: { ...body, ...changed } });
        const cases = {
          type: into({ type: others[(index + 1) % others.length]!.type }),
          id: into({ id: EntryId.make(bent(row.id, at)) }),
          "a millisecond later": kept({ keptAt: keptAt + 1 }),
          "past the invite's day": kept({ keptAt: keptAt + DAY + 1 }),
          "another sender": kept({
            sentBy: { _tag: "command", key: signed.key, actsFor: "a" + world.name },
          }),
          "no sender": into({ body: unsent }),
          "another key": kept({ signed: { ...signed, key: bodyOf(other).signed.key } }),
          signature: kept({ signed: { ...signed, signature: bent(signed.signature, at) } }),
          "signed text": kept({ signed: { ...signed, body: bent(signed.body, at) } }),
          "an extra field": into({ body: { ...body, extra: at } }),
          dropped: [...start, ...end],
          "moved to the end": [...start, ...end, row],
          "the other's row": into(other),
          "the other's start": [...others.slice(0, index), row, ...end],
          "the other's end": [...start, ...others.slice(index)],
        };
        // What a row says of itself must hold, whatever `read` answers: no field it does not know, its change's own type, and its change's own id.
        for (const what of ["type", "id", "an extra field"] as const) {
          if (what === "type" && cases.type[index]!.type === row.type) continue;
          expect(fold(cold, cases[what])[index]!.answer, `${row.type}, ${what}`).not.toBe("ok");
        }
        const take = remember(1024);
        for (const good of [rows, others])
          expect(fold(take, good), "the first read").toEqual(fold(cold, good));
        for (const [what, changed] of Object.entries(cases)) {
          const expected = fold(cold, changed);
          for (const time of ["first", "second"])
            expect(fold(take, changed), `${row.type}, ${what}, the ${time} time`).toEqual(expected);
        }
      }
    }),
  wide,
);

it.effect.prop(
  "R2 reading the members again works no row out, answers the very same project and still reads the log",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, revoke } = yield* fixture(draw);
      let reads = 0;
      const look = ledger
        .transaction((tx) => {
          const read: Transaction["read"] = (...args) => {
            reads++;
            return tx.read(...args);
          };
          return members({ read, head: (stream) => tx.head(stream) });
        })
        .pipe(Effect.flatMap(Effect.fromResult));
      const first = yield* look;
      const created = vi.spyOn(Project, "created");
      const applied = vi.spyOn(Project.prototype, "apply");
      reads = 0;
      const second = yield* look.pipe(
        Effect.map((answer) => ({
          answer,
          worked: { created: created.mock.calls.length, applied: applied.mock.calls.length },
        })),
        Effect.ensuring(
          Effect.sync(() => {
            created.mockRestore();
            applied.mockRestore();
          }),
        ),
      );
      expect(second.worked).toEqual({ created: 0, applied: 0 });
      expect(second.answer.project).toBe(first.project);
      expect(second.answer.entries).toEqual(first.entries);
      expect(reads, "the log is read").toBeGreaterThan(0);
      yield* revoke;
      const saved = yield* look;
      expect(saved.project.revision, "a saved row shows at once").toBe(first.project.revision + 1);
      expect(saved.entries).toHaveLength(first.entries.length + 1);
    }),
  depth,
);

/** One read of a beginning of a history: whose, how long, which early row is changed and where a refused row stands. Past the end means nowhere. */
const looks = Arbitrary.array(
  Arbitrary.all({
    whose: between(0, 1),
    length: between(1, 11),
    changed: between(0, 20),
    refused: between(0, 20),
  }),
  { minLength: 3, maxLength: 10 },
);

it.effect.prop(
  "R3 a memory works a row out only when it is not among the newest it may hold, keeps no refusal, and keeps the first rows of a history longer than its limit",
  { ...worlds, most: between(1, 14), looks },
  ({ most, looks, ...world }) =>
    Effect.gen(function* () {
      const histories = [yield* history(world, "p"), yield* history(world, "q")] as const;
      let ran = 0;
      const take = remember(most, (...args: Parameters<typeof read>) => {
        ran++;
        return read(...args);
      });
      /** A project the memory answered, by a name of its own, and what it was worked out from. */
      type Made = { readonly from: Made | undefined; readonly row: string };
      const held: Made[] = [];
      let expected = 0;
      // Each read is made twice at once, for what was just kept, and once more after all the others, for what they pushed out.
      for (const look of [...looks.flatMap((one) => [one, one]), ...looks]) {
        const rows = histories[look.whose === 0 ? 0 : 1]
          .slice(0, look.length)
          .flatMap((row, index) => {
            const body = bodyOf(row);
            const now =
              index === look.changed ? { ...row, body: { ...body, keptAt: body.keptAt + 1 } } : row;
            return index === look.refused ? [{ ...row, type: "other" }, now] : [now];
          });
        let project: Project | undefined;
        let plain: Project | undefined;
        let at: Made | undefined;
        for (const row of rows) {
          const text = JSON.stringify(row);
          const known = held.find((made) => made.from === at && made.row === text);
          const answer = cold(plain, row);
          const taken = take(project, row);
          if (!known) expected++;
          expect(ran, `rows worked out, with room for ${most}`).toBe(expected);
          expect(Result.isSuccess(taken)).toBe(Result.isSuccess(answer));
          if (Result.isFailure(taken) || Result.isFailure(answer)) continue;
          expect(JSON.stringify(taken.success)).toBe(JSON.stringify(answer.success));
          project = taken.success;
          plain = answer.success;
          const made: Made = known ?? { from: at, row: text };
          at = made;
          if (known || plain.revision > most) continue;
          held.push(made);
          if (held.length > most) held.shift();
        }
      }
    }),
  many,
);
