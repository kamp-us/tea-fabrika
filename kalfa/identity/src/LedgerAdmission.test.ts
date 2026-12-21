// LG6 to LG9, LG11 and LG14 to LG16, Identity's admission: inside the append, it lets a membership entry in exactly when the door would take it, its cache never answers
// other than a cold project would, a broken stream refuses every new entry, it checks senders on other streams, and a sender claimed in metadata is no stamp.
// It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { defaults, EntryId, Ledger, type LedgerAdmission, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Arbitrary, Cause, Context, Effect, Exit, Layer, Option, Result, Schema } from "effect";

import {
  contextFor,
  createdSigned,
  flipped,
  kept,
  N,
  modelCreated,
  sceneTexture,
  signedMove,
  validGrants,
} from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { Held } from "./internal/held.ts";
import { inviteHistoryFor } from "./InviteWalk.test-support.ts";
import { Kept } from "./Kept.ts";
import { between, SEED } from "./Keys.test-support.ts";
import {
  bodyOf,
  doorStep,
  heldOf,
  identityLedger,
  ledgerWith,
  rawAppend,
  streamOf,
  tagOf,
  type Undoing,
  walksFor,
} from "./Ledger.test-support.ts";
import { linkTexture } from "./Links.test-support.ts";
import { unavailability } from "./Log.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";
import { rotateHistoryFor } from "./Rotate.test-support.ts";
import { Sender } from "./Sender.ts";
import type { Signed } from "./Signed.ts";

const KEY = MembershipLedger.Admission.key;

/** What a raw append answered, as text a law compares: `kept`, the admission's reason, or the refusal's tag. */
const outcome = <A, E>(exit: Exit.Exit<A, E>): string => {
  if (Exit.isSuccess(exit)) {
    return "kept";
  }

  const failure: unknown = Result.getOrUndefined(Cause.findError(exit.cause));

  if (
    Schema.is(
      Schema.Struct({
        _tag: Schema.Literal("AdmissionRefused"),
        admission: Schema.String,
        reason: Schema.String,
      }),
    )(failure)
  ) {
    return failure.admission === KEY ? failure.reason : `refused by ${failure.admission}`;
  }

  return typeof failure === "object" && failure !== null && "_tag" in failure
    ? String(failure._tag)
    : Cause.pretty(exit.cause);
};

/** The entry id a raw append of a value goes under: its own, or a raw one when the body reads as no change. */
const idOf = (signed: Signed, index: number): string => {
  try {
    return MembershipLedger.entryId(signed);
  } catch {
    return `raw:${index}`;
  }
};

/** The bends of (x) a kept value is sent with first, each refused with its reason: a forged one with the door's. */
const BENDS = ["NotKept", "WrongType", "WrongId", "forged"] as const;

// LG6. Plant: the admission skips the signature check; reads `sentBy` from metadata; skips the id check (x: another id is admitted); skips the type check.
it.effect.prop(
  "LG6 the door and the ledger agree: on every walk, a raw append of each value to the membership stream is kept exactly when apply takes it, and else is refused with nothing kept: AdmissionRefused under Identity's key with the project's reason, or IdReused when its id is a kept entry's; a kept value sent first with a body that is no kept change, another type or another id is refused NotKept, WrongType or WrongId",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      const reasons = new Set<string>();

      for (const walk of walksFor(scene, draw)) {
        const remote = Context.get(yield* Layer.build(identityLedger()), RemoteLedger);
        let held = Held.empty;
        const ids = new Set<string>();

        for (const [index, value] of walk.values.entries()) {
          if (Option.isSome(held.find(value.signed))) {
            continue;
          }

          const label = `${walk.name} ${index}`;
          const [answer, next] = doorStep(held, value);
          const id = idOf(value.signed, index);

          if (answer === "kept") {
            const bend = BENDS[index % BENDS.length] ?? "NotKept";
            const forged = new Kept({ ...value, signed: flipped(value.signed, index, index) });
            const bent = yield* Effect.exit(
              rawAppend(
                remote,
                bend === "forged" ? forged : value,
                bend === "NotKept"
                  ? { body: { not: "kept" } }
                  : bend === "WrongType"
                    ? { type: tagOf(value) === "granted" ? "revoked" : "granted" }
                    : bend === "WrongId"
                      ? { id: `${id}x` }
                      : {},
              ),
            );
            const wantBent = bend === "forged" ? doorStep(held, forged)[0] : bend;

            expect(outcome(bent), `${label}: bent ${bend}`).toBe(wantBent);
            reasons.add(wantBent);
          }

          const exit = yield* Effect.exit(rawAppend(remote, value, { id }));
          const want = answer !== "kept" && ids.has(id) ? "IdReused" : answer;

          expect(outcome(exit), `${label}: the ledger answers as the door`).toBe(want);
          reasons.add(want);

          if (answer === "kept") {
            held = next;
            ids.add(id);
          }
        }

        // (x): the walk's created again, at another time: a value the project refuses, under a kept entry's id.
        const again = walk.values[0];

        if (again !== undefined) {
          const exit = yield* Effect.exit(
            rawAppend(remote, new Kept({ ...again, keptAt: again.keptAt + 1 })),
          );

          expect(outcome(exit), `${walk.name}: the created again`).toBe("IdReused");
          reasons.add("IdReused");
        }

        const entries = yield* streamOf(remote);

        expect(
          entries.map((entry) => entry.id),
          `${walk.name}: the stream holds what the door kept`,
        ).toEqual([...ids]);
      }

      expect(reasons.has("BadSignature"), "a forged signature is reached").toBe(true);
      expect(reasons.has("IdReused"), "a refused value under a kept id is reached").toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5, seed: SEED }, timeout: 180_000 },
);

/** Two memory ledgers whose lists hold one build of Identity's admission, shared, as an app that provides one layer to both would make. */
const sharedPair = (withPrefix = true) =>
  Effect.gen(function* () {
    const shared = Context.get(
      yield* Layer.build(MembershipLedger.admission),
      MembershipLedger.Admission,
    );
    const service = withPrefix
      ? shared
      : MembershipLedger.Admission.of({
          admit: (entry, tx) => shared.admit(entry, tx),
        });
    const ledgerOf = Effect.map(
      Layer.build(
        MemoryLedger.layer(defaults, [MembershipLedger.Admission]).pipe(
          Layer.provide(Layer.succeed(MembershipLedger.Admission, service)),
        ),
      ),
      (built) => Context.get(built, RemoteLedger),
    );

    return { first: yield* ledgerOf, second: yield* ledgerOf };
  });

/** What the next append is put through first: nothing, an admission after Identity's that undoes it, or a step that appends it and throws. */
const MODES = ["plain", "undone", "thrown"] as const;

// LG7. Plant: the cache moves on without the head check (u1, u2: a granted key undone, then granted again, is `KeyKnown`).
it.effect.prop(
  "LG7 the admission's cache: on every walk, after any mix of kept, undone and refused appends, each answer equals the door's on the entries the ledger kept",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();

      for (const walk of walksFor(scene, draw)) {
        const control: Undoing = { refuse: () => false };
        const ledger = yield* Layer.build(ledgerWith(control));
        const remote = Context.get(ledger, RemoteLedger);
        const transact = Context.get(ledger, Ledger);
        let held = Held.empty;
        const ids = new Set<string>();

        for (const [index, value] of walk.values.entries()) {
          if (Option.isSome(held.find(value.signed))) {
            continue;
          }

          const label = `${walk.name} ${index}`;
          const id = idOf(value.signed, index);
          const mode = MODES[index % MODES.length] ?? "plain";

          if (mode === "undone") {
            control.refuse = (entry) => entry.id === id;
            yield* Effect.exit(rawAppend(remote, value, { id }));
            control.refuse = () => false;
          }

          if (mode === "thrown") {
            yield* Effect.exit(
              transact.transaction((tx) => {
                tx.append(MembershipLedger.STREAM, EntryId.make(id), {
                  type: tagOf(value),
                  body: bodyOf(value),
                });
                throw new Error("the step throws, so nothing it appended is kept");
              }),
            );
          }

          const [answer, next] = doorStep(held, value);
          const want = answer !== "kept" && ids.has(id) ? "IdReused" : answer;

          expect(
            outcome(yield* Effect.exit(rawAppend(remote, value, { id }))),
            `${label} after ${mode}`,
          ).toBe(want);

          if (answer === "kept") {
            reached.add(mode);
            held = next;
            ids.add(id);
          }
        }

        const entries = yield* streamOf(remote);

        expect(
          entries.map((entry) => entry.id),
          `${walk.name}: the ledger kept what the door kept`,
        ).toEqual([...ids]);
      }

      expect([...reached].toSorted(), "a kept change after each mode").toEqual(
        [...MODES].toSorted(),
      );
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5, seed: SEED }, timeout: 180_000 },
);

// LG15. Plant: the cache checks the head's revision only, not its entry (u3: Z is kept, not NotIn); it skips the revision compare (u4: Z is kept, not
// NotIn); it skips the text compare (u5: an accept on the late ledger is InviteExpired).
it.effect.prop(
  "LG15 one admission, two ledgers: with one admission build shared by two ledgers, ordinary writes and membership changes answer as each ledger's own entries say, even when histories end with the same change",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      // (u3): one admission build shared by two ledgers. X grants K1 on the first, Y grants K2 on the second at the same revision, then Z revokes K2 on the
      // first: the first holds no K2.
      const ctx = contextFor(scene);
      const [x, y, common] = validGrants(modelCreated, 3, scene.picks[3] ?? 0);

      if (x === undefined || y === undefined || x._ !== "grant" || y._ !== "grant") {
        return expect.fail("two valid grants");
      }

      const sent = (signed: Signed) => new Kept({ signed, keptAt: 0 });
      const created = sent(createdSigned(ctx));
      const [grantX, grantY] = [sent(signedMove(ctx, x)), sent(signedMove(ctx, y))];
      const revokeY = sent(signedMove(ctx, { _: "revoke", signer: x.signer, target: y.target }));
      const u3 = yield* sharedPair();

      yield* rawAppend(u3.first, created);
      yield* rawAppend(u3.second, created);
      yield* rawAppend(u3.first, grantX);
      yield* rawAppend(u3.second, grantY);

      expect(
        outcome(yield* Effect.exit(rawAppend(u3.first, revokeY))),
        "(u3) Z answers as the first ledger's entries",
      ).toBe(doorStep(heldOf([created, grantX]), revokeY)[0]);

      // Ordinary writes follow each provider's own grants, with or without a provider prefix.
      if (common === undefined) return expect.fail("a common grant");
      const last = sent(signedMove(ctx, common));
      for (const withPrefix of [true, false]) {
        const { first, second } = yield* sharedPair(withPrefix);
        for (const [remote, grant] of [
          [first, grantX],
          [second, grantY],
        ] as const) {
          for (const value of [created, grant, last]) yield* rawAppend(remote, value);
        }
        for (const move of [x, y]) {
          const sender = Sender.cases.window.make({
            key: ctx.world(move.target).key,
            actsFor: ctx.human,
          });
          for (const [remote, own] of [
            [first, x],
            [second, y],
          ] as const) {
            const written = yield* Effect.exit(
              remote.append("messages", EntryId.make(`message-${move.target}`), {
                type: "message",
                body: {},
                metadata: { identity: { _tag: "stamped", senders: [sender] } },
              }),
            );
            expect(outcome(written), "ordinary write follows this ledger's grants").toBe(
              move === own ? "kept" : "OtherSender",
            );
          }
        }
      }

      // (u4): the same entry at two revisions. The first holds created and X; the second created, Y and X, so the shared cache last let in X at revision
      // 3. Z revokes K2 on the first, which holds no K2.
      const u4 = yield* sharedPair();

      yield* rawAppend(u4.first, created);
      yield* rawAppend(u4.first, grantX);
      yield* rawAppend(u4.second, created);
      yield* rawAppend(u4.second, grantY);
      yield* rawAppend(u4.second, grantX);

      expect(
        outcome(yield* Effect.exit(rawAppend(u4.first, revokeY))),
        "(u4) Z answers as the first ledger's entries, though its last entry is the cache's at another revision",
      ).toBe(doorStep(heldOf([created, grantX]), revokeY)[0]);

      // (u5): the same ids at the same revisions with other bodies. The invite walk goes to both ledgers in turn, three days later on the first, so an
      // accept the first keeps would be InviteExpired on the second's times.
      const invites = inviteHistoryFor(scene);
      const values = [
        new Kept({ signed: createdSigned(invites.ctx), keptAt: invites.steps[0]?.at ?? 0 }),
        ...invites.steps.map((step) => new Kept({ signed: step.signed, keptAt: step.at })),
      ];
      const u5 = yield* sharedPair();
      const sides = [
        {
          name: "late",
          remote: u5.first,
          shift: 3 * 86_400_000,
          held: Held.empty,
          ids: new Set<string>(),
        },
        { name: "on time", remote: u5.second, shift: 0, held: Held.empty, ids: new Set<string>() },
      ];

      for (const [index, value] of values.entries()) {
        for (const side of sides) {
          const shifted = new Kept({ signed: value.signed, keptAt: value.keptAt + side.shift });

          if (Option.isSome(side.held.find(value.signed))) {
            continue;
          }

          const id = idOf(value.signed, index);
          const [answer, next] = doorStep(side.held, shifted);
          const want = answer !== "kept" && side.ids.has(id) ? "IdReused" : answer;

          expect(
            outcome(yield* Effect.exit(rawAppend(side.remote, shifted, { id }))),
            `(u5) ${side.name} ${index}`,
          ).toBe(want);

          if (answer === "kept") {
            side.held = next;
            side.ids.add(id);
          }
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 20, seed: SEED }, timeout: 180_000 },
);

/** A kept value as an entry on its way in. */
const incomingOf = (kept: Kept): LedgerAdmission.Incoming => ({
  stream: MembershipLedger.STREAM,
  id: MembershipLedger.entryId(kept.signed),
  type: tagOf(kept),
  body: bodyOf(kept),
  metadata: {},
});

/** A bare memory ledger, with no admission, and a new build of Identity's admission. */
const bareWithAdmission = Effect.gen(function* () {
  const built = yield* Layer.build(MemoryLedger.layer());
  const identity = Context.get(
    yield* Layer.build(MembershipLedger.admission),
    MembershipLedger.Admission,
  );

  return {
    remote: Context.get(built, RemoteLedger),
    ledger: Context.get(built, Ledger),
    identity,
    built,
  };
});

// LG8. Plant: the admission skips a broken row; it stops its catch-up at a broken row and decides on what it read before it.
it.effect.prop(
  "LG8 a broken stream: a new admission over a membership stream that holds a row that is no kept change, or one the project refuses, after 0 to 3 good ones, refuses every new membership entry StreamBroken, and Membership over it fails BadRow",
  { scene: sceneTexture, body: Arbitrary.schema(Schema.Json), good: between(0, 3) },
  ({ scene, body, good }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const sent = (signed: Signed) => new Kept({ signed, keptAt: 0 });
      const created = sent(createdSigned(ctx));
      const grants = validGrants(modelCreated, good + 1, scene.picks[0] ?? 0).map((move) =>
        sent(signedMove(ctx, move)),
      );
      const rows = [
        { name: "no kept change", body },
        { name: "refused", body: bodyOf(new Kept({ signed: created.signed, keptAt: 1 })) },
      ];

      for (const row of rows) {
        const { remote, ledger, identity, built } = yield* bareWithAdmission;

        for (const value of [created, ...grants.slice(0, good)]) {
          yield* rawAppend(remote, value);
        }

        yield* rawAppend(remote, created, { id: "broken:row", body: row.body });

        for (const value of [grants[good] ?? created, created]) {
          const answer = yield* ledger.transaction((tx) => identity.admit(incomingOf(value), tx));

          expect(answer, `${row.name}: every new membership entry is refused`).toEqual(
            Result.fail("StreamBroken"),
          );
        }

        const log = Context.get(
          yield* Layer.build(
            MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(built))),
          ),
          MembershipLog,
        );
        const viewed = yield* Effect.exit(
          Membership.make.pipe(
            Effect.flatMap((membership) => membership.view),
            Effect.provideService(MembershipLog, log),
          ),
        );

        expect(unavailability(viewed)?.reason._tag, `${row.name}: Membership fails BadRow`).toBe(
          "BadRow",
        );
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);

// LG9. The exact stream alone takes a signed membership body in place of a slot.
it.effect.prop(
  "LG9 checks the current project on every other stream, including membership prefixes",
  {
    scene: sceneTexture,
    name: Arbitrary.schema(Schema.NonEmptyString),
    body: Arbitrary.schema(Schema.Json),
  },
  ({ scene, name, body }) =>
    Effect.gen(function* () {
      const { remote, ledger, identity } = yield* bareWithAdmission;
      const ctx = contextFor(scene);
      const sender = Sender.cases.window.make({ key: ctx.world(N.W).key, actsFor: ctx.human });
      const metadata = { identity: { _tag: "stamped", senders: [sender] } };
      const streams = [
        name === MembershipLedger.STREAM ? name + "x" : name,
        MembershipLedger.STREAM + "/" + name,
        MembershipLedger.STREAM + name,
      ];
      const check = (stream: string, present = true) =>
        ledger.transaction((tx) =>
          identity.admit(
            {
              stream,
              id: EntryId.make("other:1"),
              type: "other",
              body,
              metadata: present ? metadata : {},
            },
            tx,
          ),
        );
      for (const stream of streams) expect(yield* check(stream)).toEqual(Result.fail("NotCreated"));
      yield* rawAppend(remote, kept(createdSigned(ctx)));
      yield* rawAppend(
        remote,
        kept(signedMove(ctx, { _: "grant", kind: "window", signer: N.D, target: N.W })),
      );
      for (const stream of streams) {
        expect(yield* check(stream)).toEqual(Result.void);
        expect(yield* check(stream, false)).toEqual(Result.fail("NoSender"));
      }
      yield* remote.append(MembershipLedger.STREAM, EntryId.make("broken:row"), {
        type: "granted",
        body: { not: "kept" },
      });
      for (const stream of streams)
        expect(yield* check(stream)).toEqual(Result.fail("StreamBroken"));
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 60_000 },
);

// LG14. Plant: the admission starts from nothing on every admit (`const base = EMPTY`).
it.effect.prop(
  "LG14 a warm admit: after 1 to 6 changes the admission let in itself, its next admit reads no kept entry of the membership stream",
  { scene: sceneTexture, count: between(1, 6) },
  ({ scene, count }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const sent = (signed: Signed) => new Kept({ signed, keptAt: 0 });
      const grants = validGrants(modelCreated, count + 2, scene.picks[0] ?? 0).map((move) =>
        sent(signedMove(ctx, move)),
      );
      const values = [sent(createdSigned(ctx)), ...grants.slice(0, count)];
      const built = yield* Layer.build(MembershipLedger.admission);
      const identity = Context.get(built, MembershipLedger.Admission);
      let read = 0;
      const counting = MembershipLedger.Admission.of({
        admit: (entry, tx, prefix) =>
          identity.admit(
            entry,
            {
              ...tx,
              read: (on, after, options) => {
                const page = tx.read(on, after, options);
                read += on === MembershipLedger.STREAM ? page.entries.length : 0;
                return page;
              },
            },
            prefix,
          ),
      });
      const ledgerBuilt = yield* Layer.build(
        MemoryLedger.layer(defaults, [MembershipLedger.Admission]).pipe(
          Layer.provide(Layer.succeed(MembershipLedger.Admission, counting)),
        ),
      );
      const remote = Context.get(ledgerBuilt, RemoteLedger);

      for (const value of values) {
        yield* rawAppend(remote, value);
      }

      const next = grants[count];

      if (next === undefined) {
        return expect.fail("a next valid grant");
      }

      read = 0;
      yield* rawAppend(remote, next);
      expect(read, `after ${values.length} changes: let in, no kept entry read`).toBe(0);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);

const encodeSender = Schema.encodeSync(Schema.toCodecJson(Sender));

// LG11. Plant: `sentBy` read from the `identity` slot of metadata, by the admission or by the log.
it.effect.prop(
  "LG11 a direct sender is no stamp: on the rotate walk, a raw rotated whose body has no sentBy and whose metadata claims the right sender is refused NoSender, as the door refuses it, and a read of one kept on a ledger with no admission gives a kept change with no sentBy",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { s, steps } = rotateHistoryFor(scene);
      const values = [
        ...s.signed.map((signed) => new Kept({ signed, keptAt: s.at })),
        ...steps.map((step) => step.kept),
      ];
      const remote = Context.get(yield* Layer.build(identityLedger()), RemoteLedger);
      let held = Held.empty;
      let claimed = 0;

      for (const [index, value] of values.entries()) {
        if (Option.isSome(held.find(value.signed))) {
          continue;
        }

        const [answer, next] = doorStep(held, value);

        if (answer === "kept" && value.sentBy !== undefined) {
          if (value.sentBy._tag === "hands") return expect.fail("a fresh stamp");
          const bare = new Kept({ signed: value.signed, keptAt: value.keptAt });
          const exit = yield* Effect.exit(
            rawAppend(remote, bare, { metadata: { identity: encodeSender(value.sentBy) } }),
          );

          expect(doorStep(held, bare)[0], `${index}: the door refuses it with no stamp`).toBe(
            "NoSender",
          );
          expect(outcome(exit), `${index}: the ledger refuses it too`).toBe("NoSender");
          claimed += 1;

          // A ledger with no admission keeps it; the log reads it back with no sentBy.
          const { remote: plain, built } = yield* bareWithAdmission;
          const log = Context.get(
            yield* Layer.build(
              MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(built))),
            ),
            MembershipLog,
          );

          yield* rawAppend(plain, bare, { metadata: { identity: encodeSender(value.sentBy) } });
          expect(
            (yield* log.read(Revision.make(0)))[0]?.sentBy,
            `${index}: read with no sentBy`,
          ).toBeUndefined();
        }

        if (answer !== "kept") {
          continue;
        }

        yield* rawAppend(remote, value);
        held = next;
      }

      expect(claimed > 0, "a stamped rotated is reached").toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);

/** How many entries a page holds under the default limit: the Ledger's page is 4,000,000 counted bytes over `limits.bytes`, 2,000,000. */
const DEFAULT_PAGE = 2;

// LG16. Plant: the admission reads the first page of the membership stream only (drops `next`): it misses the later grants, so a grant already kept past
// the first page is let in again.
it.effect.prop(
  "LG16 a cold admit over a stream longer than one page: under the default limit, over a membership stream of a created and 2 to 3 pages of grants, a new build of the admission answers a valid next grant and a grant kept past the first page as the door does on every kept change: the first let in, the second refused",
  { scene: sceneTexture, pages: between(2, 3) },
  ({ scene, pages }) =>
    Effect.gen(function* () {
      const ctx = contextFor(scene);
      const sent = (signed: Signed) => new Kept({ signed, keptAt: 0 });
      const count = pages * DEFAULT_PAGE;
      const grants = validGrants(modelCreated, count + 1, scene.picks[0] ?? 0).map((move) =>
        sent(signedMove(ctx, move)),
      );
      const values = [sent(createdSigned(ctx)), ...grants.slice(0, count)];
      const built = yield* Layer.build(MemoryLedger.layer());
      const remote = Context.get(built, RemoteLedger);
      const ledger = Context.get(built, Ledger);

      for (const value of values) {
        yield* rawAppend(remote, value);
      }

      const held = heldOf(values);
      const candidates = [
        { id: "the next valid grant", value: grants[count], kept: true },
        {
          id: "the last grant again, kept past the first page",
          value: grants[count - 1],
          kept: false,
        },
      ];

      for (const { id, value, kept } of candidates) {
        if (value === undefined) {
          return expect.fail(`${id}: a grant to send`);
        }

        // A new build each time, so each admit starts cold and reads the whole stream.
        const identity = Context.get(
          yield* Layer.build(MembershipLedger.admission),
          MembershipLedger.Admission,
        );
        const answer = yield* ledger.transaction((tx) => identity.admit(incomingOf(value), tx));
        const [door] = doorStep(held, value);

        expect(door === "kept", `${id}: the door ${kept ? "takes" : "refuses"} it`).toBe(kept);
        expect(
          answer,
          `${values.length} changes, ${id}: the admission answers as the door`,
        ).toEqual(door === "kept" ? Result.void : Result.fail(door));
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 20, seed: SEED }, timeout: 120_000 },
);
