// T3, the time: over a memory log that holds 100 kept changes, a cold `view` and then 100 submits take under 3,000 ms, and the two numbers are recorded with
// annotate, which the reporter prints. It sits alone in its file so noble's one-time setup is part of the number, and its keys and signatures come from
// Node's own crypto, so nothing here warms noble first. It runs in memory on every pull request.
import { createPrivateKey, createPublicKey, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";
import { vi } from "vitest";

import * as Change from "./Change.ts";
import * as Ids from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { Membership } from "./Membership.ts";
import { MembershipLog } from "./MembershipLog.ts";
import * as MemoryLog from "./MemoryLog.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** The line, in milliseconds, on the CI runner: far above what checking each change once costs, so it catches a rebuild from 0 on each submit. */
const LINE = 3000;

const ENTRIES = 200;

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

// T3. Plant: rebuild the project from 0 on each submit. The count is what turns red on any machine: a signature is checked once per process, so a rebuild
// no longer costs the curve again and can come in near the line.
it.effect(
  "T3 scenario: a cold view over 100 kept changes, then 100 submits, take under 3,000 ms, and both numbers are recorded with annotate",
  ({ annotate }) =>
    // scenario: one history of 200 entries from fixed seeds; no drawn input says what a cold start costs.
    Effect.gen(function* () {
      const entries = history();
      const log = yield* MemoryLog.make;

      for (const [index, entry] of entries.slice(0, 100).entries()) {
        yield* log.append(new Kept({ signed: entry, keptAt: 0 }), Ids.Revision.make(index));
      }

      const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

      const applied = vi.spyOn(Project.prototype, "apply");
      yield* Effect.addFinalizer(() => Effect.sync(() => applied.mockRestore()));

      const coldStart = performance.now();
      const viewed = yield* membership.view;
      const cold = performance.now() - coldStart;

      const submitStart = performance.now();

      for (const entry of entries.slice(100)) {
        yield* membership.submit(entry);
      }

      const submits = performance.now() - submitStart;
      const after = yield* membership.view;

      yield* Effect.promise(() =>
        annotate(
          `T3: a cold view over 100 kept changes ${cold.toFixed(1)} ms, then 100 submits ${submits.toFixed(1)} ms (the line is ${LINE} ms for both)`,
        ),
      );

      expect(
        Option.map(viewed, (held) => held.revision),
        "the cold view holds the 100",
      ).toEqual(Option.some(100));
      expect(
        Option.map(after, (held) => held.revision),
        "and every submit was kept",
      ).toEqual(Option.some(ENTRIES));
      expect(applied, "each change after the created is applied once").toHaveBeenCalledTimes(
        ENTRIES - 1,
      );
      expect(cold + submits, "the cold view and the 100 submits, in milliseconds").toBeLessThan(
        LINE,
      );
    }).pipe(Effect.scoped),
);
