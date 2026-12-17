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
  misnamed,
  revoked,
  sceneTexture,
  withKind,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { inviteChangesFor } from "./Invite.test-support.ts";
import { notAPoint, SEED, SMALL_ORDER } from "./Keys.test-support.ts";

// vector: the public keys of RFC 8032's first two Ed25519 test vectors (section 7.1, TEST 1 and TEST 2), in base64url.
const KEY_ONE = "ed25519:11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";

const KEY_TWO = "ed25519:PUAXw-hDiVqStwqnTRt-vJyYLM8uxJaMwM1V8Sr0Zgw";

/** 64 bytes, 0 to 63, and their base64url text with no padding, written by hand. */
const SIXTY_FOUR = Uint8Array.from({ length: 64 }, (_, index) => index);

const SIXTY_FOUR_TEXT =
  "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8gISIjJCUmJygpKissLS4vMDEyMzQ1Njc4OTo7PD0-Pw";

// C1. Plant: write the keys sorted by name (the `created` text turns); leave out the line feed; write with two spaces of indent; write `kind` before `key`; write `agent`
// before `kind`; write `"agent":null` on a window grant (the old pin is red); write `brings` before `human`; write `"sheet":null` on an own accept; write `seen`
// before `sheet`; write `"device":null` on a new sheet; write `next` before `key` on a rotate.
it("C1 format: the text of a created change, a granted change, an agent's grant, a revoked change, an invite of each kind, an accepted change with and without a sheet, a grant that names an invite, an added with and without a device, and a rotated change is exactly the pinned text, keys in field order and one line feed at the end", () => {
  // format: decision 0085 fixes these texts; no generated input says what a text a signature covers must be.
  const key = Schema.decodeSync(Ids.KeyId);
  const project = Schema.decodeSync(Ids.ProjectId)("p1");

  const createdText = Change.text(
    Change.Created.make({
      project,
      human: Schema.decodeSync(Ids.HumanId)("h1"),
      device: key(KEY_ONE),
      sheet: key(KEY_TWO),
    }),
  );

  const grantedText = Change.text(
    Change.Granted.make({ project, key: key(KEY_TWO), kind: "window" }),
  );
  const revokedText = Change.text(Change.Revoked.make({ project, key: key(KEY_ONE) }));
  const agentText = Change.text(
    Change.Granted.make({
      project,
      key: key(KEY_ONE),
      kind: "agent",
      agent: { id: Ids.AgentId.make("a1"), name: Ids.AgentName.make("lead") },
    }),
  );

  expect(createdText).toBe(
    `{"_tag":"created","project":"p1","human":"h1","device":"${KEY_ONE}","sheet":"${KEY_TWO}"}\n`,
  );
  expect(grantedText).toBe(
    `{"_tag":"granted","project":"p1","key":"${KEY_TWO}","kind":"window"}\n`,
  );
  expect(revokedText).toBe(`{"_tag":"revoked","project":"p1","key":"${KEY_ONE}"}\n`);
  expect(agentText).toBe(
    `{"_tag":"granted","project":"p1","key":"${KEY_ONE}","kind":"agent","agent":{"id":"a1","name":"lead"}}\n`,
  );

  const human = Schema.decodeSync(Ids.HumanId)("h2");
  const invited = (brings: typeof Change.Invited.Type.brings) =>
    Change.text(Change.Invited.make({ project, invite: key(KEY_ONE), human, brings }));

  expect(invited({ _tag: "newHuman" })).toBe(
    `{"_tag":"invited","project":"p1","invite":"${KEY_ONE}","human":"h2","brings":{"_tag":"newHuman"}}\n`,
  );
  expect(invited({ _tag: "sameHuman" })).toBe(
    `{"_tag":"invited","project":"p1","invite":"${KEY_ONE}","human":"h2","brings":{"_tag":"sameHuman"}}\n`,
  );
  expect(invited({ _tag: "ownKey", kind: "command" })).toBe(
    `{"_tag":"invited","project":"p1","invite":"${KEY_ONE}","human":"h2","brings":{"_tag":"ownKey","kind":"command"}}\n`,
  );
  expect(
    Change.text(
      Change.Accepted.make({
        project,
        invite: key(KEY_ONE),
        key: key(KEY_TWO),
        kind: "human",
        sheet: key(KEY_ONE),
        inviteSignature: SIXTY_FOUR,
      }),
    ),
  ).toBe(
    `{"_tag":"accepted","project":"p1","invite":"${KEY_ONE}","key":"${KEY_TWO}","kind":"human","sheet":"${KEY_ONE}","inviteSignature":"${SIXTY_FOUR_TEXT}"}\n`,
  );
  expect(
    Change.text(
      Change.Accepted.make({
        project,
        invite: key(KEY_ONE),
        key: key(KEY_TWO),
        kind: "command",
        inviteSignature: SIXTY_FOUR,
      }),
    ),
  ).toBe(
    `{"_tag":"accepted","project":"p1","invite":"${KEY_ONE}","key":"${KEY_TWO}","kind":"command","inviteSignature":"${SIXTY_FOUR_TEXT}"}\n`,
  );
  expect(
    Change.text(
      Change.Granted.make({ project, key: key(KEY_TWO), kind: "human", invite: key(KEY_ONE) }),
    ),
  ).toBe(
    `{"_tag":"granted","project":"p1","key":"${KEY_TWO}","kind":"human","invite":"${KEY_ONE}"}\n`,
  );
  expect(
    Change.text(
      Change.Added.make({
        project,
        device: key(KEY_ONE),
        sheet: key(KEY_TWO),
        seen: Ids.Revision.make(7),
      }),
    ),
  ).toBe(`{"_tag":"added","project":"p1","device":"${KEY_ONE}","sheet":"${KEY_TWO}","seen":7}\n`);
  expect(
    Change.text(Change.Added.make({ project, sheet: key(KEY_TWO), seen: Ids.Revision.make(7) })),
  ).toBe(`{"_tag":"added","project":"p1","sheet":"${KEY_TWO}","seen":7}\n`);
  expect(Change.text(Change.Rotated.make({ project, key: key(KEY_ONE), next: key(KEY_TWO) }))).toBe(
    `{"_tag":"rotated","project":"p1","key":"${KEY_ONE}","next":"${KEY_TWO}"}\n`,
  );
});

/** The reason a body is no change, or `change` when it is one. */
const reading = (body: string) => {
  const read = Change.read(body);

  return Result.isSuccess(read) ? "change" : read.failure;
};

// C2. Plant: read with `onExcessProperty: "ignore"` and no write-back compare ((i) passes: an extra key, and keys in another order); widen `granted`'s kind to
// all seven ((w) passes); drop the point check from `KeyId` (a body naming an (x) key passes); drop the check that an agent's grant names the agent and only an
// agent's ((n4) passes); drop the length check of `inviteSignature` (the 63-byte line passes); read an added's `seen` as any number (the -1 and 1.5 lines pass);
// make a rotate's `next` optional (the line with `next` missing passes).
it.effect.prop(
  "C2 read: the text of every change reads back as that change, an agent's grant with drawn id and name, an invite of each kind, an accept with and without a sheet, a grant that names an invite, an added with and without a device and a rotated change included, and a body that is another text for a change, an extra key, a kind no grant takes, an agent field that does not fit the kind, a key that is no point or of small order, an invite signature of 63 bytes, what an invite brings with an extra key or an own key of kind agent, a grant whose invite is null, an added whose seen is -1, 1.5 or a text or that names a human, a rotated change with an extra key or with next missing, or no change at all is NotAChange",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);
      const changes = changesFor(scene);

      expect(
        changes.length,
        "the generator reaches the created change, each of the five kinds and the revoked change",
      ).toBe(GRANT_KINDS.length + 2);

      const inviteChanges = inviteChangesFor(ctx);

      expect(
        inviteChanges.length,
        "an invite of each kind, two accepts and a grant that names an invite",
      ).toBe(6);

      const seen = Ids.Revision.make(scene.picks[0] ?? 0);
      const addedChanges = [
        Change.Added.make({
          project: ctx.project,
          device: ctx.world(40).key,
          sheet: ctx.world(41).key,
          seen,
        }),
        Change.Added.make({ project: ctx.project, sheet: ctx.world(41).key, seen }),
      ];

      const rotatedChange = Change.Rotated.make({
        project: ctx.project,
        key: ctx.world(42).key,
        next: ctx.world(43).key,
      });

      for (const change of [...changes, ...inviteChanges, ...addedChanges, rotatedChange]) {
        const read = Change.read(Change.text(change));

        expect(
          Result.isSuccess(read) ? read.success : read.failure,
          `${change._tag}: its text reads back`,
        ).toEqual(change);
      }

      // An agent's grant with the scene's drawn ids and names: each reads back as itself.
      for (const [index, id] of ctx.agentIds.entries()) {
        const named = granted(ctx, 30 + index, "agent", ctx.project, {
          id,
          name: ctx.agentNames[index] ?? ctx.agentNames[0] ?? expect.fail("a name"),
        });
        const read = Change.read(Change.text(named));

        expect(
          Result.isSuccess(read) ? read.success : read.failure,
          `an agent's grant ${index} reads back`,
        ).toEqual(named);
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
        // (n4): an agent field that does not fit the kind.
        ...misnamed(ctx, 10).map(({ id, body }) => ({ id: `(n4) ${id}`, body })),
        {
          id: "(n4) an agent's grant whose agent has an extra key",
          body: Change.text(granted(ctx, 10, "agent")).replace('"name":', '"x":1,"name":'),
        },
        {
          id: "(n4) an agent's grant whose agent id is no agent id",
          body: Change.text(granted(ctx, 10, "agent")).replace('"id":"a10"', '"id":"a 10"'),
        },
        { id: "a tag no change has", body: Change.text(grant).replace('"granted"', '"dropped"') },
        {
          id: "a missing field",
          body: Change.text(revoked(ctx, 10)).replace(/,"key":"[^"]*"/u, ""),
        },
        {
          id: "a key that is no key id",
          body: Change.text(revoked(ctx, 10)).replace(/"ed25519:[^"]*"/u, '"ed25519:AAAA"'),
        },
        {
          id: "a project that is no project id",
          body: Change.text(revoked(ctx, 10)).replace(ctx.project, "not an id"),
        },
        // (x) and (y): a key that passes the pattern and the write-back, and is no key. Only the point check refuses it.
        ...[notAPoint(scene.salt), ...SMALL_ORDER].flatMap((point, index) => {
          const named = `"ed25519:${Buffer.from(point).toString("base64url")}"`;
          const which = index === 0 ? "(x) no point" : `(y) small-order point ${index - 1}`;

          return [
            {
              id: `revoked: ${which}`,
              body: Change.text(revoked(ctx, 10)).replace(/"ed25519:[^"]*"/u, named),
            },
            {
              id: `created, the sheet: ${which}`,
              body: Change.text(created(ctx, 10, 11)).replace(/"ed25519:[^"]*"\}/u, `${named}}`),
            },
          ];
        }),
        // The invite's changes: a bent text of each, an invite signature of 63 bytes, what an invite brings with an extra key, an own key of kind agent, and
        // a grant whose invite is null.
        ...inviteChanges.flatMap((change) =>
          FORMS.map((form) => ({ id: `${change._tag}: ${form}`, body: formed(change, form) })),
        ),
        ...inviteChanges
          .filter((change) => change._tag === "accepted")
          .map((change) => ({
            id: "accepted: a 63-byte invite signature",
            body: Change.text(change).replace(
              /"inviteSignature":"[^"]*"/u,
              `"inviteSignature":"${Buffer.from(new Uint8Array(63)).toString("base64url")}"`,
            ),
          })),
        {
          id: "invited: brings with an extra key",
          body: (inviteChanges[0] ? Change.text(inviteChanges[0]) : "").replace(
            '{"_tag":"newHuman"}',
            '{"_tag":"newHuman","kind":"human"}',
          ),
        },
        {
          id: "invited: an own key of kind agent",
          body: (inviteChanges[2] ? Change.text(inviteChanges[2]) : "").replace(
            '"kind":"command"',
            '"kind":"agent"',
          ),
        },
        {
          id: "granted: an invite of null",
          body: Change.text(grant).replace(/\}\n$/u, ',"invite":null}\n'),
        },
        // An added: a bent text of each, a `seen` that is no revision, a device of null, and a human named.
        ...addedChanges.flatMap((change) =>
          FORMS.map((form) => ({ id: `added: ${form}`, body: formed(change, form) })),
        ),
        ...["-1", "1.5", '"7"', "null"].flatMap((value) =>
          addedChanges.map((change, index) => ({
            id: `added ${index}: seen of ${value}`,
            body: Change.text(change).replace(/"seen":\d+/u, `"seen":${value}`),
          })),
        ),
        {
          id: "added: a device of null",
          body: Change.text(addedChanges[1] ?? grant).replace('"sheet":', '"device":null,"sheet":'),
        },
        {
          id: "added: a human named",
          body: Change.text(addedChanges[0] ?? grant).replace(
            '"device":',
            `"human":"${ctx.human}","device":`,
          ),
        },
        // A rotated change: a bent text of each, an extra key, `next` missing, and a `next` of null.
        ...FORMS.map((form) => ({ id: `rotated: ${form}`, body: formed(rotatedChange, form) })),
        {
          id: "rotated: an extra key",
          body: Change.text(rotatedChange).replace('"next":', `"human":"${ctx.human}","next":`),
        },
        {
          id: "rotated: next missing",
          body: Change.text(rotatedChange).replace(/,"next":"[^"]*"/u, ""),
        },
        {
          id: "rotated: a next of null",
          body: Change.text(rotatedChange).replace(/"next":"[^"]*"/u, '"next":null'),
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
      expect(
        reading(
          Change.text(created(ctx, 10, 11)).replace(
            /"ed25519:[^"]*"\}/u,
            `"${ctx.world(12).key}"}`,
          ),
        ),
        "the same cut with a real key for the sheet is a change, so the point check is what refuses (x) and (y)",
      ).toBe("change");
    }),
  { arbitrary: { runs: 300, seed: SEED } },
);
