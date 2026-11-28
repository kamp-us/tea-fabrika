// C1 and C2, the exact bytes of a change: the one text each change has, and the bodies that are not it. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as Change from "./Change.ts";
import {
  changesFor,
  contextFor,
  created,
  FORMS,
  formed,
  GRANT_KINDS,
  granted,
  revoked,
  SEED,
  sceneTexture,
  withKind,
} from "./Identity.test-support.ts";
import * as Ids from "./Ids.ts";

const KEY_ZEROS = `ed25519:${"A".repeat(43)}`;

// The 32 bytes 0xFF in base64url: 42 characters of six one-bits, and the last carries four one-bits and the two zero bits a key never sets.
const KEY_ONES = `ed25519:${"_".repeat(42)}8`;

// C1. Plant: write the keys sorted by name (the `created` text turns); leave out the line feed; write with two spaces of indent; write `kind` before `key`.
it("C1 format: the text of a created change, a granted change and a revoked change is exactly the pinned text, keys in field order and one line feed at the end", () => {
  // format: decision 0085 fixes these texts; no generated input says what a text a signature covers must be.
  const key = Schema.decodeSync(Ids.KeyId);
  const project = Schema.decodeSync(Ids.ProjectId)("p1");

  const createdText = Change.text(
    Change.Created.make({
      project,
      human: Schema.decodeSync(Ids.HumanId)("h1"),
      device: key(KEY_ZEROS),
      sheet: key(KEY_ONES),
    }),
  );

  const grantedText = Change.text(Change.Granted.make({ project, key: key(KEY_ONES), kind: "window" }));
  const revokedText = Change.text(Change.Revoked.make({ project, key: key(KEY_ZEROS) }));

  expect(createdText).toBe(
    `{"_tag":"created","project":"p1","human":"h1","device":"${KEY_ZEROS}","sheet":"${KEY_ONES}"}\n`,
  );
  expect(grantedText).toBe(`{"_tag":"granted","project":"p1","key":"${KEY_ONES}","kind":"window"}\n`);
  expect(revokedText).toBe(`{"_tag":"revoked","project":"p1","key":"${KEY_ZEROS}"}\n`);
});

/** The reason a body is no change, or `change` when it is one. */
const reading = (body: string) => {
  const read = Change.read(body);

  return Result.isSuccess(read) ? "change" : read.failure;
};

// C2. Plant: read with `onExcessProperty: "ignore"` and no write-back compare ((i) passes: an extra key, and keys in another order); widen `granted`'s kind to all seven ((w) passes);
// let a body with no line feed through; let the empty text through; drop the check that the read change writes back to the same text (a space passes).
it.effect.prop(
  "C2 read: the text of every change reads back as that change, and a body that is another text for a change, an extra key, a kind no grant takes, or no change at all is NotAChange",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);
      const changes = changesFor(scene);

      expect(
        changes.length,
        "the generator reaches the created change, each of the five kinds and the revoked change",
      ).toBe(GRANT_KINDS.length + 2);

      for (const change of changes) {
        const read = Change.read(Change.text(change));

        expect(Result.isSuccess(read) ? read.success : read.failure, `${change._tag}: its text reads back`).toEqual(
          change,
        );
      }

      const grant = granted(ctx, 10, "window");

      const bodies = [
        ...FORMS.flatMap((form) => [
          { id: `granted: ${form}`, body: formed(grant, form) },
          { id: `revoked: ${form}`, body: formed(revoked(ctx, 10), form) },
          { id: `created: ${form}`, body: formed(created(ctx, 10, 11), form) },
        ]),
        // (w): a kind no grant takes. A passkey and a sheet come in by their own changes, later.
        { id: "granted: a passkey", body: withKind(grant, "passkey") },
        { id: "granted: a sheet", body: withKind(grant, "recovery") },
        { id: "granted: another kind", body: withKind(grant, "root") },
        { id: "a tag no change has", body: Change.text(grant).replace('"granted"', '"dropped"') },
        { id: "a missing field", body: Change.text(revoked(ctx, 10)).replace(/,"key":"[^"]*"/u, "") },
        {
          id: "a key that is no key id",
          body: Change.text(revoked(ctx, 10)).replace(/"ed25519:[^"]*"/u, '"ed25519:AAAA"'),
        },
        {
          id: "a project that is no project id",
          body: Change.text(revoked(ctx, 10)).replace(ctx.project, "not an id"),
        },
        { id: "empty", body: "" },
        { id: "only a line feed", body: "\n" },
        { id: "no object", body: "null\n" },
        { id: "an array", body: `[${Change.text(revoked(ctx, 10)).trimEnd()}]\n` },
      ];

      for (const { id, body } of bodies) {
        expect(reading(body), `${id}: ${JSON.stringify(body.slice(0, 60))}`).toBe("NotAChange");
      }

      // The one text of a change reads, so the compare above refuses the others and not everything.
      expect(reading(Change.text(grant)), "the one text of a grant is a change").toBe("change");
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);
