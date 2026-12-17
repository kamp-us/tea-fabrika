// p43's pure half, on the waiting machine (ticket 707, decisions 0037 and 0046). The laws step it
// only through its real `init` and update cells: `Waiting.machine.init(loaded, { most, ttl })`, and
// `applyCell(Waiting.machine, model, msg)` with a `knock`, `leave`, `expire` or `accepted` Msg.
// `Waiting.Stored` is the codec for the saved value: the Model in memory, and the flat
// `{ rows, most, ttl }` with each row's `location` and derived `tabs` when encoded.
// Access prunes; duplicate client ids do not count twice. Persistence is owned by door.test.ts.
// The walk's plants are named on each law and were run once, then undone (decision 0093).
import { applyCell } from "@demlik/tea";
import { describe, expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import * as Arr from "effect/Array";
import * as fc from "fast-check";
import { expectTypeOf } from "vitest";

import * as Access from "../../access/Access.ts";
import * as Waiting from "./waiting.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
const Tag = Schema.TaggedUnion({
  accepted: {},
  expire: {},
  fold: {},
  knock: {},
  leave: {},
});

type Model = typeof Waiting.machine.model.Type;

type Msg = typeof Waiting.machine.msg.Type;

type Knock = Extract<Msg, { readonly _tag: "knock" }>;

type Empty = Extract<Model, { readonly _tag: "empty" }>;

type Busy = Extract<Model, { readonly _tag: "waiting" }>;

type Pending = Busy["rows"][number];

// Compile-only law: `empty` holds no rows, `waiting` holds at least one, and a pending row holds
// at least one client. `tabs` is derived when a row is encoded, so the Model cannot hold one.
const shapeTypeLaw = (empty: Empty, busy: Busy, row: Pending) => {
  expectTypeOf<Empty["_tag"]>().toEqualTypeOf<"empty">();
  expectTypeOf<Busy["_tag"]>().toEqualTypeOf<"waiting">();
  expectTypeOf<Pending["clients"]>().toEqualTypeOf<readonly [string, ...Array<string>]>();
  const one: Pending = { ...row, clients: [row.clients[0]] };
  // @ts-expect-error a pending row has at least one client
  const lonely: Pending = { ...row, clients: [] };
  // @ts-expect-error an empty Model holds no rows
  const full: Empty = { ...empty, rows: [row] };
  // @ts-expect-error a waiting Model holds at least one row
  const bare: Busy = { ...busy, rows: [] };
  // @ts-expect-error tabs is derived when a row is encoded, never stored in the Model
  const tabs: number = row.tabs;

  return [one, lonely, full, bare, tabs];
};

void shapeTypeLaw;

const runs = { seed: 119120, numRuns: 100 };

const json = () => Schema.fromJsonString(Waiting.Stored);

const step = (s: Model, msg: Msg): Model => {
  const [next, cmds] = applyCell(Waiting.machine, s, msg);
  expect(cmds).toEqual([]);

  return next;
};

const state = (ttl = 600_000, most = 3, loaded: Model | null = null): Model => {
  const [s, cmds] = Waiting.machine.init(loaded, { most, ttl });
  expect(cmds).toEqual([]);

  return s;
};

const encoded = (s: Model) => Schema.encodeSync(Waiting.Stored)(s);

const knock = (s: Model, key: string, client: string, at: number, code: string = "1234") =>
  step(s, {
    ...Tag.cases.knock.make({}),
    key,
    client,
    label: "Browser",
    location: "test",
    has: ["verify", "seal"],
    as: "window",
    code,
    pass: null,
    at,
  });

describe("P10 waiting rows", () => {
  // The cap is an Int of at least 1. A cap below 1 is refused by init and by decode. Any cap
  // n >= 1 keeps exactly the newest n rows after knocks from more than n keys. Plants: drop the
  // >= 1 check; drop the cap's slice.
  it("p43: a cap below 1 is refused, and any cap n keeps the newest n rows", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 8 }),
        fc.integer({ min: 1, max: 6 }),
        (most, extra) => {
          const raw = { rows: [], most, ttl: 600_000 };

          if (most < 1) {
            expect(() => Waiting.machine.init(null, { most, ttl: 600_000 })).toThrow();
            expect(Schema.decodeUnknownOption(Waiting.Stored)(raw)).toEqual(Option.none());

            return;
          }

          const keys = Array.from({ length: most + extra }, (_, i) => `k${i}`);
          const s = Arr.reduce(keys, state(600_000, most), (w, k, i) => knock(w, k, `${k}-tab`, i));
          expect(Arr.map(s.rows, (r) => r.key)).toEqual(keys.slice(-most));
        },
      ),
      // pinned: a cap of 0. Before PR 516 the cap was any Int, and slice(-0) kept every row, so
      // 0 capped nothing.
      { seed: 119120, endOnFailure: true, numRuns: 100, examples: [[0, 3]] },
    );
  });
});

// One generated walk (decision 0093). Each seed is resolved against the Model the real machine
// has folded so far: it picks a present, gone or fresh key, a present or new client, a time
// before, at or after a present row's deadline, a subset of present keys plus an absent one, or
// the previous Msg again. Each law reads every transition the walk made, not only its end.
const Seed = fc.record({
  kind: fc.constantFrom("knock", "knock", "knock", "leave", "expire", "accepted"),
  pick: fc.nat(),
  other: fc.nat(),
  fresh: fc.nat(3),
  when: fc.integer({ min: -1, max: 2 }),
  again: fc.nat(7),
  code: fc.string({ maxLength: 3 }),
  label: fc.string({ maxLength: 3 }),
  pass: fc.option(fc.string({ maxLength: 3 }), { nil: null }),
  has: fc.subarray(["verify", "seal"]),
  as: fc.constantFrom("window", "agent", "hands"),
});

// Short deadlines expire often inside one walk; long ones and late starts reach the real clock's
// range, where a row lives up to 1,000,000 ms from a knock up to 1,000,000,000 ms in. Keys and
// clients are any text, the empty string included: one fresh name per knock, at most 60.
const names = fc.uniqueArray(fc.string(), { minLength: 60, maxLength: 60 });

const Walk = fc.record({
  keys: names,
  clients: names,
  most: fc.integer({ min: 1, max: 4 }),
  ttl: fc.oneof(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 1_000_000 })),
  start: fc.oneof(fc.constant(0), fc.nat({ max: 1_000_000_000 })),
  seeds: fc.array(Seed, { minLength: 10, maxLength: 60, size: "max" }),
});

type Walk = typeof Walk extends fc.Arbitrary<infer A> ? A : never;

type Seed = Walk["seeds"][number];

type Step = { readonly before: Model; readonly msg: Msg; readonly after: Model };

const at = <A>(list: ReadonlyArray<A>, n: number): A | undefined =>
  list[n % Math.max(1, list.length)];

type Memory = {
  now: number;
  readonly names: { readonly keys: ReadonlyArray<string>; readonly clients: ReadonlyArray<string> };
  keys: Array<string>;
  clients: number;
};

const resolve = (s: Model, seed: Seed, memory: Memory): Msg => {
  const rows = s.rows;
  const row = at(rows, seed.pick);
  const gone = Arr.filter(memory.keys, (k) => !Arr.some(rows, (r) => r.key === k));

  const time = () => {
    const t =
      row === undefined || seed.when === 2
        ? memory.now + 1 + (seed.other % 5)
        : row.until + seed.when;
    memory.now = Math.max(memory.now, t);

    return t;
  };

  const freshKey = () => {
    const k = memory.names.keys[memory.keys.length]!;
    memory.keys.push(k);

    return k;
  };

  const absentKey = () => at(gone, seed.other) ?? "unknown";

  if (seed.kind === "expire") {
    return { ...Tag.cases.expire.make({}), at: time() };
  }

  if (seed.kind === "accepted") {
    const keys = Arr.map(
      Arr.filter(rows, (_, i) => (seed.pick >> i) % 2 === 1),
      (r) => r.key,
    );

    return {
      ...Tag.cases.accepted.make({}),
      keys: seed.fresh === 0 ? [...keys, absentKey()] : keys,
    };
  }

  if (seed.kind === "leave") {
    const target = seed.fresh === 0 || row === undefined ? absentKey() : row.key;

    const client =
      seed.other % 3 === 0
        ? "nobody"
        : (at(row?.clients ?? [], seed.other) ?? at(rows[0]?.clients ?? [], 0) ?? "x");

    return { ...Tag.cases.leave.make({}), key: target, client };
  }

  const key =
    seed.fresh === 0 || row === undefined
      ? freshKey()
      : seed.fresh === 1
        ? (at(gone, seed.other) ?? freshKey())
        : row.key;

  const own = Option.getOrUndefined(Arr.findFirst(rows, (r) => r.key === key));

  const client =
    own !== undefined && seed.other % 3 !== 0
      ? (at(own.clients, seed.other) ?? "x")
      : memory.names.clients[memory.clients++]!;

  return {
    ...Tag.cases.knock.make({}),
    key,
    client,
    label: seed.label,
    location: `at-${seed.label}`,
    code: seed.code,
    pass: seed.pass,
    has: seed.has,
    as: seed.as,
    at: time(),
  };
};

const fold = (walk: Walk) => {
  const memory: Memory = { now: walk.start, names: walk, keys: [], clients: 0 };
  const steps: Array<Step> = [];
  let s = state(walk.ttl, walk.most);

  for (const seed of walk.seeds) {
    const last = steps.at(-1)?.msg;
    const msg = seed.again === 0 && last !== undefined ? last : resolve(s, seed, memory);
    const after = step(s, msg);
    steps.push({ before: s, msg, after });
    s = after;
  }

  return { steps, end: s };
};

// The spec's own words for expiry: a row lives while `until > at`.
const live = (s: Model, t: number) => Arr.filter(s.rows, (r) => r.until > t);

const savedShape = (s: Model) =>
  JSON.stringify({
    rows: Arr.map(s.rows, (r) => ({
      key: r.key,
      label: r.label,
      location: r.location,
      code: r.code,
      until: r.until,
      tabs: r.clients.length,
      clients: r.clients,
      pass: r.pass,
      has: r.has,
      as: r.as,
    })),
    most: s.most,
    ttl: s.ttl,
  });

describe("ticket 707: the waiting machine walks", () => {
  it("one row per key; a repeat knock keeps its code, deadline, metadata and place; tabs are distinct", () => {
    // Plant: replace the existing row's code on a repeat knock. The kept-row equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        for (const { before, msg, after } of fold(walk).steps) {
          expect(after._tag).toBe(after.rows.length === 0 ? "empty" : "waiting");
          expect({ most: after.most, ttl: after.ttl }).toEqual({ most: walk.most, ttl: walk.ttl });
          expect(new Set(Arr.map(after.rows, (r) => r.key)).size).toBe(after.rows.length);

          for (const r of after.rows) {
            expect(r.clients.length).toBeGreaterThan(0);
            expect(new Set(r.clients).size).toBe(r.clients.length);
          }

          expect(Arr.map(encoded(after).rows, (r) => r.tabs)).toEqual(
            Arr.map(after.rows, (r) => r.clients.length),
          );

          if (msg._tag !== "knock") {
            continue;
          }

          const kept = live(before, msg.at);
          const old = Option.getOrUndefined(Arr.findFirst(kept, (r) => r.key === msg.key));

          if (old !== undefined) {
            const clients = old.clients.includes(msg.client)
              ? old.clients
              : [...old.clients, msg.client];
            expect(after.rows).toEqual(Arr.map(kept, (r) => (r === old ? { ...old, clients } : r)));
          }
        }
      }),
      runs,
    );
  });
  it("expiry removes exactly the rows with until <= at, and a knock after expiry starts a fresh wait", () => {
    // Plant: keep rows whose until equals at (>= for >). The expired-rows equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        const got: Array<unknown> = [],
          want: Array<unknown> = [];

        for (const { before, msg, after } of fold(walk).steps) {
          if (msg._tag === "expire") {
            got.push(after.rows);
            want.push(live(before, msg.at));
          }

          if (msg._tag === "knock" && !Arr.some(live(before, msg.at), (r) => r.key === msg.key)) {
            const { _tag: _key, client, at: t, ...row } = msg satisfies Knock;
            got.push(after.rows.at(-1));
            want.push({ ...row, clients: [client], until: t + walk.ttl });
          }
        }

        expect(got).toEqual(want);
      }),
      runs,
    );
  });
  it("a positive cap keeps the newest keys, and a repeat knock does not change eviction order", () => {
    // Plant: keep the oldest rows on overflow (slice(0, most)). The key-order equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        for (const { before, msg, after } of fold(walk).steps) {
          if (msg._tag !== "knock") {
            continue;
          }

          const keys = Arr.map(live(before, msg.at), (r) => r.key);
          expect(Arr.map(after.rows, (r) => r.key)).toEqual(
            keys.includes(msg.key) ? keys : [...keys, msg.key].slice(-walk.most),
          );
        }
      }),
      runs,
    );
  });
  it("leave removes only the named client, and the row only after its last client", () => {
    // Plant: remove the whole row on the first leave. The kept-clients equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        for (const { before, msg, after } of fold(walk).steps) {
          if (msg._tag !== "leave") {
            continue;
          }

          const row = Option.getOrUndefined(
            Arr.findFirst(before.rows, (r) => r.key === msg.key && r.clients.includes(msg.client)),
          );

          if (row === undefined) {
            expect(after).toEqual(before);
            continue;
          }

          const clients = Arr.filter(row.clients, (c) => c !== msg.client);
          expect(after.rows).toEqual(
            clients.length === 0
              ? Arr.filter(before.rows, (r) => r !== row)
              : Arr.map(before.rows, (r) => (r === row ? { ...row, clients } : r)),
          );
        }
      }),
      runs,
    );
  });
  it("acceptance removes exactly its keys, keeps the rest in order, and is idempotent", () => {
    // Plant: clear every row on acceptance. The survivors equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        for (const { before, msg, after } of fold(walk).steps) {
          if (msg._tag !== "accepted") {
            continue;
          }

          expect(after.rows).toEqual(Arr.filter(before.rows, (r) => !msg.keys.includes(r.key)));
          expect(step(after, msg)).toEqual(after);
        }
      }),
      runs,
    );
  });
  it("every reached state saves in the stored shape and reloads to the same future", () => {
    // Plant: reset `until` while decoding. The reload equality must fail.
    fc.assert(
      fc.property(Walk, (walk) => {
        const { steps } = fold(walk);

        for (const [cut, { after }] of steps.entries()) {
          const bytes = Schema.encodeSync(json())(after);
          // format: the saved value keeps the flat rows-and-settings shape, each row's `location` key
          // and a `tabs` count derived from clients.
          expect(bytes).toBe(savedShape(after));
          const reloaded = state(walk.ttl, walk.most, Schema.decodeUnknownSync(json())(bytes));
          expect(reloaded).toEqual(after);
          let s = reloaded;

          for (const later of steps.slice(cut + 1)) {
            s = step(s, later.msg);
            expect(s).toEqual(later.after);
          }
        }
      }),
      runs,
    );
  });
});

// A2: requested rank is a saved observation. Only an independently signed grant admits a key.
it.prop(
  "A2: knocks, grants and expiry keep requested rank separate from admission",
  {
    choices: Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))).check(
      Schema.isMinLength(30),
      Schema.isMaxLength(80),
    ),
    saw: Access.Saw,
  },
  ({ choices, saw }) => {
    let pending = state(10, 8);
    let [access] = Access.access.init(null, {});
    [access] = applyCell(Access.access, access, {
      ...Tag.cases.fold.make({}),
      event: Access.MemberEvent.cases.founded.make({
        id: "person-test",
        name: "test",
        keys: ["root"],
        window: null,
      }),
    });
    const grants = new Map<string, "hands" | "window" | "agent">();
    const revoked = new Set<string>();
    let at = 0;

    for (const [n, choice] of choices.entries()) {
      const rows = pending.rows;
      const leaves = Arr.filter([...grants.keys()], (k) => !revoked.has(k));

      const moves = [
        "knock",
        "expire",
        ...(Arr.some(rows, (r) => !grants.has(r.key)) ? ["grant"] : []),
        ...(leaves.length > 0 ? ["revoke"] : []),
      ];

      const move = moves[choice % moves.length];

      if (move === "knock") {
        const key =
          choice % 2 === 0 && rows.length > 0 ? rows[choice % rows.length]!.key : `key-${n}`;
        const previous = Option.getOrUndefined(Arr.findFirst(rows, (row) => row.key === key));
        const as = (["hands", "window", "agent"] as const)[choice % 3]!;
        pending = step(pending, {
          ...Tag.cases.knock.make({}),
          key,
          client: `client-${n}`,
          label: saw.label,
          location: saw.location,
          code: saw.code,
          has: saw.has,
          as,
          pass: null,
          at,
        });
        expect(
          Option.getOrUndefined(Arr.findFirst(pending.rows, (row) => row.key === key))?.as,
        ).toBe(previous?.as ?? as);
        expect(Access.admitted(Access.members(access), key)).toEqual(
          grants.has(key) && !revoked.has(key)
            ? { key, person: "person-test", as: grants.get(key) }
            : { reason: "not_granted" },
        );
      } else if (move === "expire") {
        at += 10;
        pending = step(pending, { ...Tag.cases.expire.make({}), at });
      } else if (move === "grant") {
        const available = Arr.filter(rows, (r) => !grants.has(r.key));
        const row = available[choice % available.length]!;
        const as = (["hands", "window", "agent"] as const)[Math.floor(choice / 3) % 3]!;

        const grant = {
          id: `grant-${n}`,
          key: row.key,
          for: "person-test",
          to: "test",
          as,
          saw,
          sentAt: "writer-clock",
        };

        [access] = applyCell(Access.access, access, {
          ...Tag.cases.fold.make({}),
          event: Access.MemberEvent.cases.granted.make({
            grant,
            signed: { text: "checked", armored: "checked", signer: "root" },
          }),
        });
        grants.set(row.key, as);
        pending = step(pending, { ...Tag.cases.accepted.make({}), keys: [row.key] });
      } else {
        const key = leaves[choice % leaves.length]!;
        [access] = applyCell(Access.access, access, {
          ...Tag.cases.fold.make({}),
          event: Access.MemberEvent.cases.revoked.make({
            revoke: {
              id: `revoke-${n}`,
              key,
              for: "person-test",
              to: "test",
              sentAt: "writer-clock",
              saw: { label: saw.label, location: saw.location, method: "panel", check: "touch" },
            },
            signed: { text: "checked", armored: "checked", signer: "root" },
          }),
        });
        revoked.add(key);
      }

      const stored = Schema.decodeUnknownSync(Waiting.Stored)(
        JSON.parse(JSON.stringify(Schema.encodeSync(Waiting.Stored)(pending))),
      );

      expect(stored).toEqual(pending);

      for (const [key, as] of grants) {
        expect(Access.admitted(Access.members(access), key)).toEqual(
          revoked.has(key) ? { reason: "not_granted" } : { key, person: "person-test", as },
        );
      }
    }
  },
  { arbitrary: { seed: 119120, runs: 100 } },
);
