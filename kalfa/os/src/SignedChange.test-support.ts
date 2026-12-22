// A project's Ledger with the rules `node.ts` gives it, a law's own moment before any of its calls, and the one law of
// a signed change, for the Ledger in memory and for the installed one.
import { expect } from "@effect/vitest";
import { Change, Signed } from "@kalfa/identity";
import { defaults, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Arbitrary, Effect, Layer, Schema, Stream } from "effect";

import type { ProjectHost } from "./Gateway.ts";
import { membership } from "./MiniMember.ts";
import type { Prepared } from "./Preparation.ts";
import { laptop } from "./Project.test-support.ts";
import { submitSigned } from "./SignedChange.ts";
import { draws, type fixture } from "./Tree.test-support.ts";
import { rules } from "./Writers.ts";

const STREAM = "identity/membership";
export type Fixture = Effect.Success<ReturnType<typeof fixture>>;

/** The project's members, saved again in another Ledger. */
export const copyMembers = Effect.fnUntraced(function* (f: Fixture, ledger: Ledger["Service"]) {
  for (const row of yield* Stream.runCollect(f.ledger.read(STREAM, Revision.make(0))))
    yield* ledger.append(row.stream, row.id, { type: row.type, body: row.body });
});

/** The project's members on a Ledger that has only the rules an installed project has. */
export const plainLedger = Effect.fnUntraced(function* (f: Fixture) {
  const admitted = rules([]);
  const ledger = yield* Ledger.pipe(
    Effect.provide(Memory.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer))),
  );
  yield* copyMembers(f, ledger);
  return ledger;
});

/** The same Ledger, with a moment before each call where a law may do something else first. */
export const interrupted = (raw: Ledger["Service"]) => {
  const calls: {
    count: number;
    before: (n: number) => Effect.Effect<void>;
    /** Runs once a transaction is saved, and before its caller hears of it. */
    saved: Effect.Effect<void>;
  } = { count: 0, before: () => Effect.void, saved: Effect.void };
  const step = Effect.suspend(() => calls.before(calls.count++));
  const ledger = Ledger.of({
    ...raw,
    append: (...args) => Effect.andThen(step, raw.append(...args)),
    transaction: (run) =>
      step.pipe(
        Effect.andThen(raw.transaction(run)),
        Effect.tap(() => calls.saved),
      ),
    read: (...args) => Stream.unwrap(Effect.as(step, raw.read(...args))),
  });
  return { calls, ledger };
};

// A submit reads, then saves, and does both again after a lost race. Most draws fall between the two.
const moment = Arbitrary.schema(Schema.Literals([0, 1, 1, 1, 2, 3, 4]));
/** Whose key is removed. The change is signed by its computer's own device, or by another device of the same person. */
const hows = ["the computer's key", "the device's key", "the signer's key"] as const;
export const moments = {
  draw: Arbitrary.all(draws),
  /** The call the removal goes before. Past the last call, it comes after the save. */
  removal: moment,
  /** The call another change goes before, so that a save has to read and decide again. */
  other: moment,
  how: Arbitrary.schema(Schema.Literals(hows)),
  when: Arbitrary.schema(Schema.Literals(["already", "during", "during", "during", "never"])),
};
type Moments = {
  readonly removal: number;
  readonly other: number;
  readonly how: (typeof hows)[number];
  readonly when: "already" | "during" | "never";
};

export const stillIn = Effect.fnUntraced(function* (
  f: Fixture,
  raw: Ledger["Service"],
  host: Pick<ProjectHost, "register">,
  { removal, other, how, when }: Moments,
) {
  const members = yield* membership(raw);
  const submit = (change: Change.Change, signer: typeof f.device) =>
    Signed.make(change, signer).pipe(Effect.flatMap((signed) => members.submit(signed)));
  // The person's second device removes the first computer, as they would after losing it.
  const second = yield* f.key("second");
  yield* submit(
    Change.Granted.make({ project: f.project, kind: "human", key: second.key }),
    f.other,
  );
  const home = yield* laptop(f.member);
  const prepared: Prepared = yield* home.home.prepare(f.project, f.member, f.other);
  const binding = yield* host.register(prepared);
  const grant = Effect.fnUntraced(function* (name: string) {
    const key = yield* f.key(name);
    return Change.Granted.make({ project: f.project, kind: "command", key: key.key });
  });
  const signer = how === "the signer's key" ? yield* f.key("signer") : f.other;
  if (signer !== f.other)
    yield* submit(
      Change.Granted.make({ project: f.project, kind: "human", key: signer.key }),
      f.other,
    );
  const signed = yield* Signed.make(yield* grant("wanted"), signer);
  const mark = Schema.encodeSync(Signed.Signed)(signed).signature;
  const noise = submit(yield* grant("noise"), second).pipe(Effect.ignore);
  const key = how === "the computer's key" ? prepared.key : signer.key;
  const remove = submit(Change.Revoked.make({ project: f.project, key }), second).pipe(
    Effect.orDie,
    Effect.asVoid,
  );
  if (when === "already") yield* remove;
  const { calls, ledger } = interrupted(raw);
  let removed = when === "already";
  let moved = false;
  calls.before = (n) =>
    Effect.suspend(() => {
      if (!moved && n >= other) {
        moved = true;
        return noise;
      }
      if (removed || when !== "during" || n < removal) return Effect.void;
      removed = true;
      return remove;
    });
  const answer = yield* Effect.result(submitSigned(ledger, binding, signed));
  const order = Effect.map(Stream.runCollect(raw.read(STREAM, Revision.make(0))), (rows) =>
    rows.map(({ type, body }) => (JSON.stringify(body).includes(mark) ? "wanted" : type)),
  );
  const rows = yield* order;
  const saved = rows.indexOf("wanted");
  if (answer._tag === "Success") {
    expect(answer.success).toBe(saved + 1);
    if (removed) expect(saved).toBeLessThan(rows.indexOf("revoked"));
  } else {
    expect(answer.failure.reason).toBe("access");
    expect(removed).toBe(true);
    expect(saved).toBe(-1);
  }
  if (when === "already") expect(saved).toBe(-1);
  // Nothing was kept that the project itself would refuse.
  expect((yield* members.view)._tag).toBe("Some");
  // The same change again adds nothing, whoever is still in.
  calls.before = () => Effect.void;
  yield* Effect.result(submitSigned(ledger, binding, signed));
  if (saved < 0) expect((yield* order).includes("wanted")).toBe(false);
  expect((yield* order).filter((type) => type === "wanted").length).toBeLessThanOrEqual(1);
  return { answer, prepared, binding, second, submit };
});
