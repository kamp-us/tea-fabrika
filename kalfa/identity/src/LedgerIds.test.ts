// LG1, the entry ids: every kind of change is kept under `child(<its tag>, <the parent its kind takes>)`, so a resend is one id and two kept changes are
// never one. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { child, EntryId, EntryName, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Context, Effect, Layer } from "effect";

import * as Change from "./Change.ts";
import { sceneTexture } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { Held } from "./internal/held.ts";
import { Kept } from "./Kept.ts";
import { SEED } from "./Keys.test-support.ts";
import { doorStep, KINDS, streamOf, walksFor } from "./Ledger.test-support.ts";
import { linkTexture } from "./Links.test-support.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Signed } from "./Signed.ts";

/** The plan's table, written apart from the product: the parent each kind's id takes. */
const parentOf = (signed: Signed): string => {
  const change = Change.read(signed.body);

  if (change._tag === "Failure") {
    throw new Error("a kept value reads as a change");
  }

  const value = change.success;

  switch (value._tag) {
    case "created":
      return value.project;
    case "granted":
    case "revoked":
      return value.key;
    case "invited":
    case "accepted":
      return value.invite;
    case "added":
      return value.sheet;
    case "rotated":
      return value.next;
    case "joined":
      return value.agent.id;
    case "left":
      return value.agent;
    case "linked":
      return `${signed.key}:${value.account.site}:${value.account.id}`;
  }
};

const expectedId = (signed: Signed, tag: string): EntryId =>
  child(EntryName.make(tag), EntryId.make(parentOf(signed)));

// LG1. Plant: `joined` uses the bare `agent.id` (c: `left:<id>` meets the leave's id); `linked` built from the account alone (r: the relink meets the first
// link); ids joined by hand as `${tag}:${parent}` (l: no EntryId past 255); the id takes `keptAt` (s).
it.effect.prop(
  "LG1 entry ids: on every walk, through the log, each kept change's entry is child(<its tag>, <the parent its kind takes>) for any time and stamp it is kept with, the ids of the walk's kept changes are pairwise distinct, and every kind, a caller's agent id that equals another kind's built id, a 250 to 255 character one and a relink are reached",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();

      for (const walk of walksFor(scene, draw)) {
        // A ledger with no admission: the id is the log's, and the door decides what is kept.
        const context = yield* Layer.build(
          MembershipLedger.layer.pipe(Layer.provideMerge(MemoryLedger.layer())),
        );
        const log = Context.get(context, MembershipLog);
        const remote = Context.get(context, RemoteLedger);
        let held = Held.empty;
        const kept: Array<{ readonly id: EntryId; readonly tag: string; readonly signed: Signed }> =
          [];

        for (const [index, value] of walk.values.entries()) {
          const [answer, next] = doorStep(held, value);

          if (answer !== "kept") {
            continue;
          }

          // (s): every second value goes at another time with no stamp; the id must not change with them.
          const sent =
            index % 2 === 0
              ? new Kept({ signed: value.signed, keptAt: value.keptAt + 1 + index })
              : value;

          yield* log.append(sent, Revision.make(held.revision));
          held = next;

          const tag = Change.read(value.signed.body);
          const name = tag._tag === "Success" ? tag.success._tag : "none";

          kept.push({ id: expectedId(value.signed, name), tag: name, signed: value.signed });
          reached.add(name);
        }

        const entries = yield* streamOf(remote);

        expect(
          entries.map((entry) => entry.id),
          `${walk.name}: each entry under the table's id`,
        ).toEqual(kept.map((each) => each.id));
        expect(
          new Set(entries.map((entry) => entry.id)).size,
          `${walk.name}: no two kept changes share an id`,
        ).toBe(entries.length);

        if (walk.name === "agents") {
          const ids = kept.filter((each) => each.tag === "joined").map((each) => each.id);

          expect(
            ids.filter((id) => id.startsWith("joined:left:")).length,
            "(c) a caller's id like left:<id>",
          ).toBe(1);
          expect(
            ids.filter((id) => id.startsWith("joined.h:")).length,
            "(l) a 250 to 255 character id",
          ).toBe(1);
          expect(
            kept.some((each) => each.tag === "left"),
            "the agent with the plain id leaves",
          ).toBe(true);
        }

        if (walk.name === "links") {
          const accounts = kept
            .filter((each) => each.tag === "linked")
            .map((each) => each.id.split(":").slice(-2).join(":"));

          expect(
            new Set(accounts).size < accounts.length,
            "(r) an account linked twice, by two keys",
          ).toBe(true);
        }
      }

      expect([...reached].toSorted(), "every kind is kept").toEqual([...KINDS].toSorted());
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5, seed: SEED }, timeout: 180_000 },
);
