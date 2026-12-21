// T1, the time: a project of 100 signed entries is rebuilt in under a second, cold. It sits alone in its file so noble's one-time setup is part of the number, and its keys and signatures
// come from Node's own crypto, so nothing here warms noble first. It runs in memory on every pull request. The number it measured is recorded with annotate, which the verbose reporter prints.
import { createPrivateKey, createPublicKey, sign } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";

import * as Change from "./Change.ts";
import * as Ids from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** The line, in milliseconds, for 100 entries on the CI runner: far above what noble's own numbers give, so it catches a wrong library or a check per key per change, and never flakes. */
const LINE = 1000;

const ENTRIES = 100;

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");

/** A key from a fixed seed, by Node's crypto: its id, and a function that signs a text with it. */
const keyFrom = (n: number) => {
  const priv = createPrivateKey({
    key: Buffer.concat([PKCS8, Buffer.alloc(32, n + 1)]),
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

const key = (n: number) => {
  const found = keys[n];

  if (found === undefined) {
    throw new Error(`no key ${n}`);
  }

  return found;
};

const signedBy = (n: number, change: Change.Change) => {
  const body = Change.text(change);

  return new Signed.Signed({ key: key(n).id, body, signature: key(n).sign(body) });
};

const project = Schema.decodeSync(Ids.ProjectId)("p1");

const human = Schema.decodeSync(Ids.HumanId)("h1");

/** One history of 100 entries: a created change, then a grant of a fresh key of a kind in turn, and, one entry in four, the revoke of the last client key let in. */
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

// T1. Plant: check every signature ten times (red on the runner; here it is red when the line is lowered to the measured number times five).
it("T1 scenario: Project.created and 99 applies of signed grants and revokes take under a second, cold, and the number is recorded with annotate", async ({
  annotate,
}) => {
  // scenario: one history of 100 signed entries, keys from fixed seeds; no drawn input says what a cold start costs.
  const entries = history();
  const first = entries[0];

  expect(entries.length, "100 entries").toBe(ENTRIES);

  if (first === undefined) {
    return expect.fail("no first entry");
  }

  const start = performance.now();
  const created = Project.created(first);
  let project = Result.isSuccess(created) ? created.success : undefined;

  for (const entry of entries.slice(1)) {
    const next = project?.apply(new Kept({ signed: entry, keptAt: 0 }));

    project = next !== undefined && Result.isSuccess(next) ? next.success : undefined;
  }

  const elapsed = performance.now() - start;

  await annotate(
    `T1: Project.created and 99 applies, cold: ${elapsed.toFixed(1)} ms for 100 signed entries (the line is ${LINE} ms)`,
  );

  expect(project?.keys.length, "every entry was taken").toBeGreaterThan(50);
  expect(elapsed, "the cold rebuild of 100 entries, in milliseconds").toBeLessThan(LINE);
});
