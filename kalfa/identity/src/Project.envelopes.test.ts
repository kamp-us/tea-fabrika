// A1, A2, A2.1 and A6: what a created change starts, and what envelope checks refuse and why.
import { expect, it } from "@effect/vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { Effect } from "effect";
import { Base64Url } from "effect/encoding";

import * as Change from "./Change.ts";
import {
  answer,
  contextFor,
  created,
  createdSigned,
  fixedScene,
  fold,
  formed,
  FORMS,
  granted,
  kept,
  keysFor,
  keysHeld,
  livesIn,
  modelCreated,
  N,
  revoked,
  sceneTexture,
  signedMove,
  signText,
  startProject,
  succeeded,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { Join } from "./Key.ts";
import {
  between,
  bytes,
  looseOnlySignature,
  NON_CANONICAL,
  notAPoint,
  SEED,
  utf8,
} from "./Keys.test-support.ts";
import { grant, revoke, world } from "./Project.test-support.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** A value of one class of the plan, signed, and the one reason a project must refuse it with. */
interface Probe {
  readonly cls: string;
  readonly note: string;
  readonly signed: Signed.Signed;
  readonly reason: string;
}

const probe = (cls: string, note: string, signed: Signed.Signed, reason: string): Probe => ({
  cls,
  note,
  signed,
  reason,
});

// A1. Plant: drop the check that the envelope names the device ((s) is taken); drop the check that the device and the sheet differ ((t) is taken); take any change as the first ((v) is taken);
// give the sheet the kind `human`; decode key ids with `zip215: true` ((n) is taken).
it.effect.prop(
  "A1 created: an accepted created change gives a project of one human, the device key of kind human and the sheet key of kind recovery, both in and from created, and a created signed by the sheet or a stranger, with another body, with its device as its sheet, a granted or revoked change, or not in its exact form is refused with its own reason",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const ctx = contextFor(scene);
      const device = ctx.world(N.D);
      const sheet = ctx.world(N.S);
      const stranger = ctx.world(N.Z);
      const change = created(ctx, N.D, N.S);
      const body = Change.text(change);

      const project = succeeded(Project.created(createdSigned(ctx)));

      expect(project.id, "the project's id").toBe(ctx.project);
      expect(project.humans, "one human, from created").toEqual([
        { id: ctx.human, joins: [Join.cases.created.make({})] },
      ]);
      expect(keysHeld(project), "the device and the sheet, in and from created").toEqual(
        keysFor(ctx, modelCreated),
      );
      expect(
        keysHeld(project).map((key) => `${key.kind}`),
        "of kind human and kind recovery",
      ).toEqual(["human", "recovery"]);

      const probes = [
        probe("(s)", "the sheet signs", signText(body, sheet), "BadSignature"),
        probe("(s)", "a stranger signs", signText(body, stranger), "BadSignature"),
        probe(
          "(s)",
          "the device is named, the sheet signs",
          signText(body, sheet, device),
          "BadSignature",
        ),
        probe(
          "tampered",
          "a created with another body",
          new Signed.Signed({
            key: device.key,
            body,
            signature: device.signBytes(utf8(Change.text(created(ctx, N.D, N.L)))),
          }),
          "BadSignature",
        ),
        probe(
          "(t)",
          "the device is the sheet",
          signText(Change.text(created(ctx, N.D, N.D)), device),
          "KeyKnown",
        ),
        probe(
          "(v)",
          "a granted change",
          signText(Change.text(granted(ctx, N.S, "human")), device),
          "NotCreated",
        ),
        probe(
          "(v)",
          "a revoked change",
          signText(Change.text(revoked(ctx, N.S)), device),
          "NotCreated",
        ),
        ...FORMS.map((form) =>
          probe("(i)", `${form}`, signText(formed(change, form), device), "NotAChange"),
        ),
        // (x): a sheet that is no point. The body passes the pattern and the write-back; the point check refuses it, so no project starts with a sheet that can never sign.
        probe(
          "(x)",
          "a sheet that is no point",
          signText(
            body.replace(
              sheet.key,
              `ed25519:${Buffer.from(notAPoint(scene.salt)).toString("base64url")}`,
            ),
            device,
          ),
          "NotAChange",
        ),
        // (n): a sheet written as a second text for a real point (y = p + k). A loose decode takes it; the strict one refuses it.
        ...NON_CANONICAL.map((point, index) =>
          probe(
            "(n)",
            `a sheet that is non-canonical point ${index}`,
            signText(
              body.replace(sheet.key, `ed25519:${Buffer.from(point).toString("base64url")}`),
              device,
            ),
            "NotAChange",
          ),
        ),
        // The body is read before the signature is checked, since the key is inside it: garbage with no signature at all is no change.
        probe(
          "garbage",
          "and a signature of zeros",
          new Signed.Signed({ key: device.key, body: "not json", signature: new Uint8Array(64) }),
          "NotAChange",
        ),
      ];

      expect(
        [...new Set(probes.map((each) => each.cls))],
        "the generator reaches every class of created",
      ).toEqual(["(s)", "tampered", "(t)", "(v)", "(i)", "(x)", "(n)", "garbage"]);

      for (const each of probes) {
        expect(answer(Project.created(each.signed)), `${each.cls} ${each.note}`).toBe(each.reason);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// A2. Plant: delete the in check ((e) is taken); check the signature over the body without its line feed ((g) is refused wrongly, and every valid signature is refused); verify against the first key of the
// project in place of the named one ((h) is taken); delete the project compare ((j) is taken); let a `created` through `apply` ((k) is taken); delete the kind check ((d) is taken); read the body before the
// key lookup and answer NotAChange first ((f) with a malformed body); read the body before the signature check (a swapped malformed body answers NotAChange).
it.effect.prop(
  "A2 apply: the signer's checks each refuse with their own reason: a key the project never had, a key that is out, a signature of another body or by another key, a body that is not the one text, another project, a created change and a key that is not of kind human",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, pair, project } = world(scene);
      const grantBy = (signer: number) => signedMove(ctx, grant(signer, 300));
      const malformed = (signer: number) =>
        signedMove(ctx, { _: "form", signer, target: 300, form: "no line feed" });

      const probes: Array<Probe> = [
        // (f): a key the project never had, signing validly, and signing a body that is no change: its key is looked up first.
        probe("(f)", "a stranger grants", grantBy(N.Z), "UnknownKey"),
        probe("(f)", "a stranger signs a malformed body", malformed(N.Z), "UnknownKey"),
        // (e): a key that is out, revoked by name (P, R, Q) and along with its granter (PW, R1 to R4), signing validly.
        ...[N.P, N.PW, N.R, N.R1, N.R2, N.R3, N.R4, N.Q].flatMap((n) => [
          probe("(e)", `key ${n} is out and grants`, grantBy(n), "KeyOut"),
          probe("(e)", `key ${n} is out and revokes`, signedMove(ctx, revoke(n, N.W)), "KeyOut"),
        ]),
        probe("(e)", "an out key signs a malformed body", malformed(N.P), "KeyOut"),
        probe(
          "(e)",
          "an out key signs a created",
          signedMove(ctx, { _: "created", signer: N.P }),
          "KeyOut",
        ),
        // (d): a key of each client kind, in the project, signing a grant and a revoke validly.
        ...[N.W, N.A, N.H, N.C, N.X].flatMap((n) => [
          probe("(d)", `client key ${n} grants`, grantBy(n), "NotHuman"),
          probe("(d)", `client key ${n} revokes`, signedMove(ctx, revoke(n, N.D)), "NotHuman"),
        ]),
        // (g): a body that is another valid change than the one the signature was made over, with a key that is in and of kind human, then with a malformed body.
        probe(
          "(g)",
          "swapped, by a human key",
          signedMove(ctx, { _: "swapped", signer: N.D, target: 300 }),
          "BadSignature",
        ),
        probe(
          "(g)",
          "swapped, by the other human key",
          signedMove(ctx, { _: "swapped", signer: N.L, target: 300 }),
          "BadSignature",
        ),
        probe(
          "(g)",
          "a malformed body with a signature of zeros",
          new Signed.Signed({
            key: pair(N.D).key,
            body: "not json",
            signature: new Uint8Array(64),
          }),
          "BadSignature",
        ),
        // (h): a signature by another key that is in, with the envelope naming a key that is in.
        probe(
          "(h)",
          "a human key's signature, a human key named",
          signedMove(ctx, { _: "forged", envelope: N.L, signedBy: N.D, target: 300 }),
          "BadSignature",
        ),
        probe(
          "(h)",
          "a client key's signature, a human key named",
          signedMove(ctx, { _: "forged", envelope: N.D, signedBy: N.W, target: 300 }),
          "BadSignature",
        ),
        probe(
          "(h)",
          "a human key's signature, a client key named",
          signedMove(ctx, { _: "forged", envelope: N.W, signedBy: N.D, target: 300 }),
          "BadSignature",
        ),
        // (i): a validly signed body that is not in its exact form, and (w) one whose kind no grant takes.
        ...[N.D, N.L].flatMap((n) =>
          FORMS.map((form) =>
            probe(
              "(i)",
              `${form}, key ${n}`,
              signedMove(ctx, { _: "form", signer: n, target: 300, form }),
              "NotAChange",
            ),
          ),
        ),
        probe(
          "(w)",
          "a passkey",
          signedMove(ctx, { _: "kind", signer: N.D, target: 300, kind: "passkey" }),
          "NotAChange",
        ),
        probe(
          "(w)",
          "a sheet",
          signedMove(ctx, { _: "kind", signer: N.L, target: 300, kind: "recovery" }),
          "NotAChange",
        ),
        probe("garbage", "validly signed", signText("not json", pair(N.D)), "NotAChange"),
        // (j): a validly signed change that names another project, by a device key that is in both.
        probe(
          "(j)",
          "another project's grant, by D",
          signedMove(ctx, { _: "other", signer: N.D, target: 300 }),
          "OtherProject",
        ),
        probe(
          "(j)",
          "another project's grant, by L",
          signedMove(ctx, { _: "other", signer: N.L, target: 300 }),
          "OtherProject",
        ),
        probe(
          "(j)",
          "another project, by a client key",
          signedMove(ctx, { _: "other", signer: N.W, target: 300 }),
          "OtherProject",
        ),
        // (k): a validly signed created change, sent to apply by a key of kind human that is in.
        probe(
          "(k)",
          "a created, by D",
          signedMove(ctx, { _: "created", signer: N.D }),
          "AlreadyCreated",
        ),
        probe(
          "(k)",
          "a created, by L",
          signedMove(ctx, { _: "created", signer: N.L }),
          "AlreadyCreated",
        ),
      ];

      expect(
        [...new Set(probes.map((each) => each.cls))],
        "the generator reaches every class of apply",
      ).toEqual(["(f)", "(e)", "(d)", "(g)", "(h)", "(i)", "(w)", "garbage", "(j)", "(k)"]);

      const before = keysHeld(project);

      for (const each of probes) {
        expect(answer(project.apply(kept(each.signed))), `${each.cls} ${each.note}`).toBe(
          each.reason,
        );
      }

      expect(keysHeld(project), "refusals changed nothing").toEqual(before);

      // (j), whole: the very value that names another project is a valid change of that project, by the device key that created it.
      const other = succeeded(
        Project.created(
          signText(
            Change.text(
              Change.Created.make({
                project: ctx.other,
                human: ctx.human,
                device: pair(N.D).key,
                sheet: pair(N.S).key,
              }),
            ),
            pair(N.D),
          ),
        ),
      );

      expect(
        answer(other.apply(kept(signedMove(ctx, { _: "other", signer: N.D, target: 300 })))),
        "(j) the grant is valid in the project it names",
      ).toBe("ok");
      expect(
        answer(project.apply(kept(grantBy(N.D)))),
        "and a plain grant by a human key is taken",
      ).toBe("ok");
    }),
  { arbitrary: { runs: 60, seed: SEED } },
);

// A2.1. Plant: verify with `zip215: true` (the grant whose R is written as y = p + 1 is taken).
it("A2.1 vector: a grant signed by a human key that is in, whose R is the identity point written as y = p + 1 and whose S makes the loose (ZIP 215) equation hold, is BadSignature", () => {
  // vector: the one signature shape a loose check takes and RFC 8032's strict check refuses, for a real key; it is built from the key's own scalar.
  for (const byte of [3, 7, 11]) {
    const ctx = contextFor(fixedScene(byte));
    const device = ctx.world(N.D);
    const project = startProject(ctx);
    const body = Change.text(granted(ctx, 300, "window"));
    const signature = looseOnlySignature(device, utf8(body));

    expect(
      Buffer.from(signature.subarray(0, 32)).toString("hex"),
      "R is the identity written as y = p + 1",
    ).toBe(`ee${"ff".repeat(30)}7f`);
    expect(
      ed25519.verify(signature, utf8(body), Ids.publicKey(device.key), { zip215: true }),
      "a loose check takes it",
    ).toBe(true);
    expect(
      answer(project.apply(kept(new Signed.Signed({ key: device.key, body, signature })))),
      "the project does not",
    ).toBe("BadSignature");
    expect(
      answer(project.apply(kept(signText(body, device)))),
      "and takes the same grant signed as RFC 8032 signs",
    ).toBe("ok");
  }
});

/** The ways a wrong-length signature is drawn: the real signature cut short or run on, bytes of noise, and zeros. */
const HOWS = ["the real signature cut or run on", "noise", "zeros"] as const;

// A6. Plant: delete the catch in `internal/ed25519.ts` (noble's RangeError on a signature of another length than 64 bytes escapes `apply` and `created`). The key arm cannot reach that catch through the public entry points: `apply` looks the key up first, and `created` compares it with the device named in the body, which
// the key schema made 32 bytes, so a key of another size is UnknownKey and BadSignature there, and is checked for those answers and for never throwing.
it.effect.prop(
  "A6 wrong length: a signed value whose signature is not 64 bytes, short or long, is BadSignature from apply for every key that is in and from created, and one whose key is not 32 bytes is no key the project knows, UnknownKey from apply and BadSignature from created, and none of them throws",
  {
    scene: sceneTexture,
    short: between(0, 63),
    long: between(65, 130),
    keyShort: between(0, 31),
    keyLong: between(33, 64),
    noise: bytes(130),
  },
  ({ scene, short, long, keyShort, keyLong, noise }) =>
    Effect.sync(() => {
      // A project with a key of every kind that signs, all in: the device and a second human key, and a window, an agent, a computer and a command key, with the sheet. Each is a key the signature is checked for.
      const ctx = contextFor(scene);
      const pair = ctx.world;

      const fixture = fold(ctx, undefined, [
        grant(N.D, N.L, "human"),
        grant(N.D, N.W, "window"),
        grant(N.L, N.A, "agent"),
        grant(N.D, N.H, "computer"),
        grant(N.L, N.C, "command"),
      ]);

      const { project } = fixture;

      // Every length the schema refuses is a length under 64 or over it: the edges of both sides are tried in every run, and a length drawn on each side.
      const lengths = [0, 63, 65, short, long];
      const keyBytes = [0, 31, 33, keyShort, keyLong];

      // A signed value past the types, as a caller who does not use `make` could build one.
      const pastTypes = (key: Ids.KeyId, body: string, signature: Uint8Array): Signed.Signed =>
        new Signed.Signed({ key, body, signature }, { disableChecks: true });

      const resized = (
        real: Uint8Array,
        length: number,
        style: (typeof HOWS)[number],
      ): Uint8Array => {
        switch (style) {
          case "the real signature cut or run on":
            return length <= real.length
              ? real.slice(0, length)
              : Uint8Array.from([...real, ...noise.slice(0, length - real.length)]);
          case "noise":
            return noise.slice(0, length);
          case "zeros":
            return new Uint8Array(length);
        }
      };

      // A key whose bytes are not 32: its text is `ed25519:` and that many bytes in base64url, which the key schema refuses.
      const wrongKey = (count: number): Ids.KeyId =>
        Ids.KeyId.make(`ed25519:${Base64Url.encode(noise.slice(0, count))}`, {
          disableChecks: true,
        });

      const grantBody = Change.text(granted(ctx, 300, "window"));
      const createdBody = Change.text(created(ctx, N.D, N.S));
      const device = pair(N.D);

      const forApply: Array<Probe> = [];
      const forCreated: Array<Probe> = [];

      // The signature: every key that is in signs, with its own key named, a grant that is a change and a body that is none. The signature is checked before either body is read, and before the kind.
      for (const n of livesIn(fixture.model)) {
        for (const [label, body] of [
          ["a grant", grantBody],
          ["a body that is no change", "not json"],
        ] as const) {
          const real = pair(n).signBytes(utf8(body));

          // Each length meets each way of drawing it, across the keys: the way turns with the key's number and the length's place.
          for (const [place, length] of lengths.entries()) {
            const style = HOWS[(n + place) % HOWS.length] ?? "zeros";

            forApply.push(
              probe(
                "signature",
                `key ${n}, ${label}, ${length} bytes of ${style}`,
                pastTypes(pair(n).key, body, resized(real, length, style)),
                "BadSignature",
              ),
            );
          }
        }
      }

      const realCreated = device.signBytes(utf8(createdBody));

      for (const length of lengths) {
        for (const style of HOWS) {
          forCreated.push(
            probe(
              "signature",
              `the device, ${length} bytes of ${style}`,
              pastTypes(device.key, createdBody, resized(realCreated, length, style)),
              "BadSignature",
            ),
          );
        }
      }

      // The key: a signature that is the device's own and whole, and one of another length, under a key of another size. No project knows such a key, and no created change names one.
      const realGrant = device.signBytes(utf8(grantBody));

      for (const count of keyBytes) {
        const key = wrongKey(count);

        for (const length of [64, 63, 65]) {
          forApply.push(
            probe(
              "key",
              `${count} bytes, a signature of ${length}`,
              pastTypes(
                key,
                grantBody,
                resized(realGrant, length, "the real signature cut or run on"),
              ),
              "UnknownKey",
            ),
          );
          forCreated.push(
            probe(
              "key",
              `${count} bytes, a signature of ${length}`,
              pastTypes(
                key,
                createdBody,
                resized(realCreated, length, "the real signature cut or run on"),
              ),
              "BadSignature",
            ),
          );
        }
      }

      expect(
        [...new Set(forApply.map((each) => each.cls))],
        "the generator reaches both classes of apply",
      ).toEqual(["signature", "key"]);
      expect([...new Set(forCreated.map((each) => each.cls))], "and both of created").toEqual([
        "signature",
        "key",
      ]);
      expect(
        lengths.some((length) => length < 64) &&
          lengths.some((length) => length > 64) &&
          !lengths.includes(64),
        "the signature lengths are short and long, and never 64",
      ).toBe(true);
      expect(
        keyBytes.some((count) => count < 32) &&
          keyBytes.some((count) => count > 32) &&
          !keyBytes.includes(32),
        "the key sizes are short and long, and never 32",
      ).toBe(true);

      const before = keysHeld(project);

      // One expectation for the lot: a `Result` for each, and the ones that answered another reason.
      const wrong = [
        ...forApply.map((each) => ({
          ...each,
          entry: "apply",
          answered: answer(project.apply(kept(each.signed))),
        })),
        ...forCreated.map((each) => ({
          ...each,
          entry: "created",
          answered: answer(Project.created(each.signed)),
        })),
      ]
        .filter((each) => each.answered !== each.reason)
        .map(
          (each) => `${each.entry} ${each.cls} ${each.note}: ${each.answered}, not ${each.reason}`,
        );

      expect(wrong, "each answers its reason and none throws").toEqual([]);
      expect(keysHeld(project), "refusals changed nothing").toEqual(before);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
