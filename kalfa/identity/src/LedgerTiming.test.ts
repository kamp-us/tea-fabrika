// T4, the time on the Ledger: over a memory ledger with Identity's admission that holds 100 kept changes, (a) a cold view and (b) a new admission's first
// admit, inside the ledger's transaction, each take under 1,000 ms, and both numbers are recorded with annotate. It sits alone in its file so noble's one-time
// setup is part of the number, and the curve's memory is off, so both numbers hold every check a new process pays for. Its keys and signatures come from
// Node's own crypto, as T3's do. It runs in memory on every pull request.
import { createPrivateKey, createPublicKey, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";
import { vi } from "vitest";

import * as Change from "./Change.ts";
import * as Ids from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { bodyOf, identityLedger, rawAppend, tagOf } from "./Ledger.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

vi.mock("./internal/proven.ts", async () => {
  const curve = await import("./internal/ed25519.ts");

  return { isKnownKey: curve.isKey, verifiesOnce: curve.verifies };
});

/** The line, in milliseconds, on the CI runner, for each of the two numbers: far above what checking 100 changes once costs. */
const LINE = 1000;

const ENTRIES = 101;

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");

/** A key from a fixed seed, by Node's crypto: its id, and a function that signs a text with it. */
const keyFrom = (n: number) => {
  const seed = Buffer.alloc(32, 7);
  seed.writeUInt16BE(n);
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8, seed]),
    format: "der",
    type: "pkcs8",
  });
  const x = createPublicKey(priv).export({ format: "jwk" }).x ?? "";

  return {
    id: Schema.decodeSync(Ids.KeyId)(`ed25519:${x}`),
    sign: (text: string) => new Uint8Array(sign(null, Buffer.from(text, "utf8"), priv)),
  };
};

const keys = Array.from({ length: ENTRIES + 2 }, (_, n) => keyFrom(n));

const key = (n: number) => keys[n] ?? expect.fail(`no key ${n}`);

const signedBy = (n: number, change: Change.Change) => {
  const body = Change.text(change);

  return new Signed.Signed({ key: key(n).id, body, signature: key(n).sign(body) });
};

const project = Schema.decodeSync(Ids.ProjectId)("p3");

const human = Schema.decodeSync(Ids.HumanId)("h3");

/** One history of 200 entries: a created change, a second human key, then a grant of a fresh client key in turn and, one entry in four, the revoke of the last one. */
const history = (): ReadonlyArray<Signed.Signed> => {
  const entries = [
    signedBy(0, Change.Created.make({ project, human, device: key(0).id, sheet: key(1).id })),
  ];
  const kinds = ["window", "agent", "computer", "command"] as const;
  const clients: Array<number> = [];
  let fresh = 2;

  for (let index = 1; index < ENTRIES; index++) {
    const signer = index > 1 && index % 2 === 0 ? 2 : 0;

    if (index % 4 === 0 && clients.length > 0) {
      const last = clients.pop() ?? 0;
      entries.push(signedBy(signer, Change.Revoked.make({ project, key: key(last).id })));
    } else {
      const kind = index === 1 ? "human" : (kinds[index % 4] ?? "window");
      entries.push(
        signedBy(
          signer,
          kind === "agent"
            ? Change.Granted.make({
                project,
                key: key(fresh).id,
                kind,
                agent: { id: Ids.AgentId.make(`a${fresh}`), name: Ids.AgentName.make(`n${fresh}`) },
              })
            : Change.Granted.make({ project, key: key(fresh).id, kind }),
        ),
      );

      if (index > 1) {
        clients.push(fresh);
      }

      fresh += 1;
    }
  }

  return entries;
};

// T4. Plant: rebuild from 0 on every admit. The counts turn red on any machine.
it.effect(
  "T4 scenario: over a memory ledger holding 100 kept changes, a cold view and a new admission's first admit inside the ledger's transaction each take under 1,000 ms, and both numbers are recorded with annotate",
  ({ annotate }) =>
    // scenario: one history of 101 entries from fixed seeds; no drawn input says what a cold start costs.
    Effect.gen(function* () {
      const entries = history().map((signed) => new Kept({ signed, keptAt: 0 }));
      const ledger = yield* Layer.build(identityLedger());
      const remote = Context.get(ledger, RemoteLedger);

      const applied = vi.spyOn(Project.prototype, "apply");
      yield* Effect.addFinalizer(() => Effect.sync(() => applied.mockRestore()));

      for (const entry of entries.slice(0, 100)) {
        yield* rawAppend(remote, entry);
      }

      expect(applied, "each append applies its own change alone").toHaveBeenCalledTimes(99);
      applied.mockClear();

      const log = Context.get(
        yield* Layer.build(
          MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(ledger))),
        ),
        MembershipLog,
      );
      const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

      const viewStart = performance.now();
      const viewed = yield* membership.view;
      const view = performance.now() - viewStart;
      expect(applied, "a cold view applies each change once").toHaveBeenCalledTimes(99);
      applied.mockClear();

      const identity = Context.get(
        yield* Layer.build(MembershipLedger.admission),
        MembershipLedger.Admission,
      );
      const last = entries[100] ?? expect.fail("the 101st entry");
      const incoming = {
        stream: MembershipLedger.STREAM,
        id: MembershipLedger.entryId(last.signed),
        type: tagOf(last),
        body: bodyOf(last),
        metadata: {},
      };

      const admitStart = performance.now();
      const admitted = yield* Context.get(ledger, Ledger).transaction((tx) =>
        identity.admit(incoming, tx),
      );
      const admit = performance.now() - admitStart;
      expect(applied, "a first admit applies each change and its own once").toHaveBeenCalledTimes(
        100,
      );

      yield* Effect.promise(() =>
        annotate(
          `T4: a cold view over 100 kept changes ${view.toFixed(1)} ms, a new admission's first admit ${admit.toFixed(1)} ms (the line is ${LINE} ms for each)`,
        ),
      );

      expect(
        Option.map(viewed, (held) => held.revision),
        "the cold view holds the 100",
      ).toEqual(Option.some(100));
      expect(admitted, "the 101st change is let in").toEqual(Result.void);
      expect(view, "the cold view, in milliseconds").toBeLessThan(LINE);
      expect(admit, "the first admit, in milliseconds").toBeLessThan(LINE);
    }).pipe(Effect.scoped),
);
