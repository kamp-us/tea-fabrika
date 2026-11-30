// A1 to A6 and G1, the project: what a created change starts, what the signer's checks refuse and why, what a grant makes, what the model of the plan answers for every history, and that a
// project is a pure value. They run in memory on every pull request. Each law that names a class of the plan makes one value of that class in every run, so every class is reached in every run.
import { expect, it } from "@effect/vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { Effect, Option, Result } from "effect";
import { Base64Url } from "effect/encoding";
import * as Change from "./Change.ts";
import { holdings, throws } from "./Frozen.test-support.ts";
import {
  agentFor,
  agentsFor,
  agentsHeld,
  answer,
  contextFor,
  created,
  createdSigned,
  finalFixture,
  fixedScene,
  fold,
  formed,
  FORMS,
  GRANT_KINDS,
  granted,
  type GrantKind,
  historyFor,
  judge,
  kept,
  keysFor,
  keysHeld,
  livesIn,
  misnamed,
  type Model,
  modelAfter,
  modelCreated,
  type Move,
  N,
  revoked,
  type Scene,
  sceneTexture,
  signedMove,
  signText,
  startProject,
  succeeded,
} from "./History.test-support.ts";
import * as Ids from "./Ids.ts";
import { inviteFixture } from "./Invite.test-support.ts";
import { Join, Origin, State } from "./Key.ts";
import { between, bytes, looseOnlySignature, NON_CANONICAL, notAPoint, SEED, utf8 } from "./Keys.test-support.ts";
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

/** The fixture's own project and keys, and a few shorthands every class law uses. */
const world = (scene: Scene) => {
  const fixture = finalFixture(scene);
  const { ctx } = fixture;
  const pair = ctx.world;

  return { fixture, ctx, pair, project: fixture.project };
};

const grant = (signer: number, target: number, kind: GrantKind = "window"): Move => ({
  _: "grant",
  signer,
  target,
  kind,
});

const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });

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
      expect(keysHeld(project), "the device and the sheet, in and from created").toEqual(keysFor(ctx, modelCreated));
      expect(
        keysHeld(project).map((key) => `${key.kind}`),
        "of kind human and kind recovery",
      ).toEqual(["human", "recovery"]);

      const probes = [
        probe("(s)", "the sheet signs", signText(body, sheet), "BadSignature"),
        probe("(s)", "a stranger signs", signText(body, stranger), "BadSignature"),
        probe("(s)", "the device is named, the sheet signs", signText(body, sheet, device), "BadSignature"),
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
        probe("(t)", "the device is the sheet", signText(Change.text(created(ctx, N.D, N.D)), device), "KeyKnown"),
        probe("(v)", "a granted change", signText(Change.text(granted(ctx, N.S, "human")), device), "NotCreated"),
        probe("(v)", "a revoked change", signText(Change.text(revoked(ctx, N.S)), device), "NotCreated"),
        ...FORMS.map((form) => probe("(i)", `${form}`, signText(formed(change, form), device), "NotAChange")),
        // (x): a sheet that is no point. The body passes the pattern and the write-back; the point check refuses it, so no project starts with a sheet that can never sign.
        probe(
          "(x)",
          "a sheet that is no point",
          signText(
            body.replace(sheet.key, `ed25519:${Buffer.from(notAPoint(scene.salt)).toString("base64url")}`),
            device,
          ),
          "NotAChange",
        ),
        // (n): a sheet written as a second text for a real point (y = p + k). A loose decode takes it; the strict one refuses it.
        ...NON_CANONICAL.map((point, index) =>
          probe(
            "(n)",
            `a sheet that is non-canonical point ${index}`,
            signText(body.replace(sheet.key, `ed25519:${Buffer.from(point).toString("base64url")}`), device),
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

      expect([...new Set(probes.map((each) => each.cls))], "the generator reaches every class of created").toEqual([
        "(s)",
        "tampered",
        "(t)",
        "(v)",
        "(i)",
        "(x)",
        "(n)",
        "garbage",
      ]);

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
      const malformed = (signer: number) => signedMove(ctx, { _: "form", signer, target: 300, form: "no line feed" });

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
        probe("(e)", "an out key signs a created", signedMove(ctx, { _: "created", signer: N.P }), "KeyOut"),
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
          new Signed.Signed({ key: pair(N.D).key, body: "not json", signature: new Uint8Array(64) }),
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
        probe("(k)", "a created, by D", signedMove(ctx, { _: "created", signer: N.D }), "AlreadyCreated"),
        probe("(k)", "a created, by L", signedMove(ctx, { _: "created", signer: N.L }), "AlreadyCreated"),
      ];

      expect([...new Set(probes.map((each) => each.cls))], "the generator reaches every class of apply").toEqual([
        "(f)",
        "(e)",
        "(d)",
        "(g)",
        "(h)",
        "(i)",
        "(w)",
        "garbage",
        "(j)",
        "(k)",
      ]);

      const before = keysHeld(project);

      for (const each of probes) {
        expect(answer(project.apply(kept(each.signed))), `${each.cls} ${each.note}`).toBe(each.reason);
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
      expect(answer(project.apply(kept(grantBy(N.D)))), "and a plain grant by a human key is taken").toBe("ok");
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

    expect(Buffer.from(signature.subarray(0, 32)).toString("hex"), "R is the identity written as y = p + 1").toBe(
      `ee${"ff".repeat(30)}7f`,
    );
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

// G1. Plant: check only keys that are in ((n) is taken); delete the known check ((m) is taken); record the granted key as granted by the first device (the origin of a grant by L); give a granted key the
// kind of its granter; add the new key at the front of the list; let a grant of a kind change the humans.
it.effect.prop(
  "G1 grants: a key of kind human lets in a new key of each of the five kinds, with its human, granted by it and in, last in the list, and a grant of a key that is in or of a key that is out is KeyKnown",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { fixture, ctx, pair, project } = world(scene);

      for (const signer of [N.D, N.L]) {
        for (const [index, kind] of GRANT_KINDS.entries()) {
          const target = 200 + index;
          const next = project.apply(kept(signedMove(ctx, grant(signer, target, kind))));

          const key = {
            id: pair(target).key,
            kind,
            human: ctx.human,
            origin: Origin.cases.granted.make({ grantedBy: pair(signer).key }),
            state: State.cases.in.make({}),
          };

          expect(answer(next), `key ${signer} grants a key of kind ${kind}`).toBe("ok");
          expect(
            keysHeld(succeeded(next)),
            `${signer} grants ${kind}: the new key is last, the others are as they were`,
          ).toEqual([...keysHeld(project), key]);
          expect(succeeded(next).humans, "and the humans are as they were").toEqual(project.humans);
        }
      }

      // Each of the five kinds, through the model that says what the grant makes.
      for (const [index, kind] of GRANT_KINDS.entries()) {
        const move: Move = { _: "grant", signer: N.D, target: 400 + index, kind };
        const verdict = judge(fixture.model, move);
        const next = project.apply(kept(signedMove(ctx, move)));

        expect(answer(next), `a grant of kind ${kind}`).toBe("ok");
        expect(verdict._, `the model takes it`).toBe("ok");
        expect(keysHeld(succeeded(next)).at(-1)?.kind, `the kind is ${kind}`).toBe(kind);
      }

      // (m): a key that is in. (n): a key that is out.
      for (const n of livesIn(fixture.model)) {
        expect(answer(project.apply(kept(signedMove(ctx, grant(N.D, n))))), `(m) key ${n} is in: KeyKnown`).toBe(
          "KeyKnown",
        );
      }

      for (const n of fixture.model.rows.filter((row) => row.out !== undefined).map((row) => row.n)) {
        expect(answer(project.apply(kept(signedMove(ctx, grant(N.L, n))))), `(n) key ${n} is out: KeyKnown`).toBe(
          "KeyKnown",
        );
      }
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

// G2. Plant: check only ids of agents whose key is in ((n1)'s out line is red); count an out agent's name as taken ((n3) is red); drop the name check ((n2) is red);
// drop the struct check ((n4) is taken).
it.effect.prop(
  "G2 agent grants: a key of kind human lets in an agent's key, and the agent comes onto the project's agents last, with its id, its name, the signer's human and its key; an id an agent had, its key in or out, is AgentKnown; a name an agent of the human holds while its key is in is NameTaken; a name whose agent's key is out is free; and an agent field that does not fit the kind is NotAChange",
  { scene: sceneTexture, at: between(0, 1_000_000) },
  ({ scene, at }) =>
    Effect.sync(() => {
      const { fixture, ctx, pair, project } = world(scene);
      const id = (text: string) => Ids.AgentId.make(`${text}${at}`);
      const name = (text: string) => Ids.AgentName.make(`${text}${at}`);
      const agentGrant = (
        signer: number,
        target: number,
        agent: { readonly id: Ids.AgentId; readonly name: Ids.AgentName },
      ): Extract<Move, { readonly _: "grant" }> => ({
        _: "grant",
        signer,
        target,
        kind: "agent",
        agent,
      });
      const lands = (move: Extract<Move, { readonly _: "grant" }>, label: string) => {
        const next = project.apply(kept(signedMove(ctx, move)));
        const agent = move.agent ?? agentFor(move.target);

        expect(answer(next), `${label}: taken`).toBe("ok");
        expect(agentsHeld(succeeded(next)), `${label}: the agent is last, the others as they were`).toEqual([
          ...agentsHeld(project),
          { id: agent.id, name: agent.name, human: ctx.human, key: Option.some(pair(move.target).key) },
        ]);
        expect(keysHeld(succeeded(next)).at(-1)?.id, `${label}: and its key is in`).toBe(pair(move.target).key);
      };

      expect(agentsHeld(project), "the fixture's agents: A, in, and R2, out").toEqual(agentsFor(ctx, fixture.model));
      expect(agentsHeld(project).length, "two agents").toBe(2);

      // A fresh agent, granted by the device and by a second human key, with the scene's drawn id and name, and with a fresh one.
      for (const signer of [N.D, N.L]) {
        const drawn = {
          id: scene.agentIds[at % scene.agentIds.length] ?? id("d"),
          name: scene.agentNames[at % scene.agentNames.length] ?? name("d"),
        };
        const move = agentGrant(signer, 600 + signer, drawn);
        const verdict = judge(fixture.model, move);

        if (verdict._ === "ok") {
          lands(move, `key ${signer} grants a drawn agent`);
        } else {
          expect(
            answer(project.apply(kept(signedMove(ctx, move)))),
            `key ${signer}, a drawn agent the model refuses`,
          ).toBe(verdict.reason);
        }

        lands(agentGrant(signer, 610 + signer, { id: id("f"), name: name("f") }), `key ${signer} grants a fresh agent`);
      }

      // (n1): A's id, A in; R2's id, R2 out.
      for (const [label, n] of [
        ["in", N.A],
        ["out", N.R2],
      ] as const) {
        expect(
          answer(project.apply(kept(signedMove(ctx, agentGrant(N.D, 620, { id: agentFor(n).id, name: name("n1") }))))),
          `(n1) the id of an agent whose key is ${label}`,
        ).toBe("AgentKnown");
      }

      // (n2): A's name, A in.
      expect(
        answer(project.apply(kept(signedMove(ctx, agentGrant(N.L, 621, { id: id("n2"), name: agentFor(N.A).name }))))),
        "(n2) the name of an agent whose key is in",
      ).toBe("NameTaken");

      // (n3): R2's name, R2 out.
      lands(
        agentGrant(N.D, 622, { id: id("n3"), name: agentFor(N.R2).name }),
        "(n3) the name of an agent whose key is out",
      );

      // (n4): an agent field that does not fit the kind, signed validly by the device.
      for (const { id: label, body } of misnamed(ctx, 623)) {
        expect(answer(project.apply(kept(signText(body, pair(N.D))))), `(n4) ${label}`).toBe("NotAChange");
      }

      // A revoke of A frees its name, and never its id.
      const freed = succeeded(project.apply(kept(signedMove(ctx, revoke(N.D, N.A)))));

      expect(
        answer(freed.apply(kept(signedMove(ctx, agentGrant(N.D, 624, { id: id("n5"), name: agentFor(N.A).name }))))),
        "A's name, once A is out",
      ).toBe("ok");
      expect(
        answer(freed.apply(kept(signedMove(ctx, agentGrant(N.D, 625, { id: agentFor(N.A).id, name: name("n5") }))))),
        "A's id, once A is out",
      ).toBe("AgentKnown");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

const A3_RUNS = 300;

/** What A3 saw across its runs: each answer and each kind of move. */
const tally = new Map<string, number>();

const counted = (kind: string): void => {
  tally.set(kind, (tally.get(kind) ?? 0) + 1);
};

// A3. Plant: let a grant of kind human hang under its granter for the cascade ((a): the human key goes out with its granter); refuse a revoke whose key let nothing in ((c)); drop the cascade;
// put every key a revoked key let in out, of any kind; leave a key's origin as `created` after a grant; check NameTaken before AgentKnown (a grant that hits both gets the
// other reason); add the agent before the KeyKnown check.
it.effect.prop(
  "A3 model: for every history, each step's answer, accepted or refused and with which reason, every key's id, kind, human, origin and state after it, and every agent's id, name, human and key, are the model's",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);
      counted("case");

      for (const [index, step] of steps.entries()) {
        const result = project.apply(kept(step.signed));
        const label = `step ${index} ${JSON.stringify(step.move)}`;

        counted(`move ${step.move._}`);
        counted(step.verdict._ === "ok" ? "ok" : step.verdict.reason);

        if (step.move._ === "grant" && step.move.kind === "agent") {
          counted(`agent grant ${step.verdict._ === "ok" ? "ok" : step.verdict.reason}`);
        }

        if (step.verdict._ === "ok") {
          expect(answer(result), `${label}: taken`).toBe("ok");
          project = succeeded(result);
          expect(keysHeld(project), `${label}: the keys after it`).toEqual(keysFor(ctx, step.verdict.model));
          expect(agentsHeld(project), `${label}: the agents after it`).toEqual(agentsFor(ctx, step.verdict.model));
        } else {
          expect(answer(result), `${label}: refused with the model's reason`).toBe(step.verdict.reason);
        }
      }

      expect(keysHeld(project), "the keys after the history").toEqual(keysFor(ctx, modelAfter(steps)));
      expect(agentsHeld(project), "the agents after the history").toEqual(agentsFor(ctx, modelAfter(steps)));
    }),
  { arbitrary: { runs: A3_RUNS, seed: SEED } },
);

it("A3.1 scenario: the histories of A3 reached every answer and every kind of move", () => {
  // scenario: the tally of the law above, read in the same file after it ran; a run filtered to this test alone sees no tally and checks nothing.
  if (tally.size === 0) {
    return;
  }

  expect(tally.get("case") ?? 0, "A3 drew its whole count").toBeGreaterThanOrEqual(A3_RUNS);

  for (const kind of [
    "ok",
    "NotAChange",
    "AlreadyCreated",
    "OtherProject",
    "UnknownKey",
    "KeyOut",
    "BadSignature",
    "NotHuman",
    "KeyKnown",
    "NotIn",
    "SelfRevoke",
    "SheetNotRevoked",
    "AgentKnown",
    "NameTaken",
    "agent grant ok",
    "move grant",
    "move revoke",
    "move created",
    "move other",
    "move form",
    "move kind",
    "move swapped",
    "move forged",
  ]) {
    expect(tally.get(kind) ?? 0, `${kind}: drawn`).toBeGreaterThan(0);
  }
});

/** What must hold of a project after any accepted history: one human, at least one key of kind human that is in, and exactly one sheet that is in. */
const holds = (project: Project): ReadonlyArray<string> => {
  const live = keysHeld(project).filter((key) => State.guards.in(key.state));

  return [
    ...(project.humans.length === 1 ? [] : ["one human"]),
    ...(live.some((key) => key.kind === "human") ? [] : ["a key of kind human in"]),
    ...(live.filter((key) => key.kind === "recovery").length === 1 ? [] : ["exactly one sheet in"]),
  ];
};

// A4. Plant: change the keys list in place and return `this` (a project that was applied changes); allow a self revoke (the sole key of kind human goes out: the last line); let a grant add a
// second sheet; build the answer with a clock or a counter (the same signed value on the same project gives two answers).
it.effect.prop(
  "A4 pure: apply never changes the project it is called on, accepted or refused, the same signed value on the same project gives an equal answer twice, and after any accepted history the human holds a key of kind human that is in and exactly one sheet that is in",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);

      // The sole key of kind human, and the last one a history left: neither revokes itself.
      const selfRevokes = (from: Project, model: Model, label: string) => {
        for (const row of model.rows.filter((each) => each.kind === "human" && each.out === undefined)) {
          const result = from.apply(kept(signedMove(ctx, revoke(row.n, row.n))));

          expect(
            Result.isSuccess(result) ? holds(result.success) : [],
            `${label}: a self revoke leaves the invariants true`,
          ).toEqual([]);
        }
      };

      selfRevokes(project, modelCreated, "the project as created");

      for (const [index, step] of steps.entries()) {
        const before = keysHeld(project);
        const humans = [...project.humans];
        const first = project.apply(kept(step.signed));
        const second = project.apply(kept(step.signed));

        expect(answer(second), `step ${index}: the same answer twice`).toBe(answer(first));
        expect(keysHeld(project), `step ${index}: the project is as it was`).toEqual(before);
        expect([...project.humans], `step ${index}: and its humans`).toEqual(humans);

        if (Result.isSuccess(first) && Result.isSuccess(second)) {
          expect(keysHeld(second.success), `step ${index}: and the same keys twice`).toEqual(keysHeld(first.success));
          expect(holds(first.success), `step ${index}: the invariants hold`).toEqual([]);
          project = first.success;
        }
      }

      selfRevokes(project, modelAfter(steps), "the project after the history");
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// A5. Plant: drop the freeze of each `Key` (an assignment to a key's state goes through); drop the token check (the construct line makes a project); drop the freeze of
// `agents` (a push to the agents goes through); don't freeze an agent's key (an assignment to its value goes through, and the agent's sender is lost); drop the
// freeze of `invites` (a push to the invites goes through).
it.effect.prop(
  "A5 frozen: after any accepted history, in a project with agents in and out, and in one with a second human and invites open, accepted and granted, the keys, the humans, the invites, the agents, every key, its origin and its state, every human, its joins and each join, every invite, what it brings, its state and its sheet, and every agent and its key are frozen, a push or an assignment from untyped code throws, and the constructor without the module's token throws",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      const projects = [startProject(ctx)];

      for (const step of steps) {
        const last = projects.at(-1) ?? startProject(ctx);
        const next = last.apply(kept(step.signed));

        if (Result.isSuccess(next)) {
          projects.push(next.success);
        }
      }

      const project = projects.at(-1) ?? startProject(ctx);
      const withAgents = finalFixture(scene).project;
      const withInvites = inviteFixture(scene, scene.picks[0] ?? 0).project;
      projects.push(withAgents, withInvites);
      const stranger = {
        id: ctx.world(N.Z).key,
        kind: "human",
        human: ctx.human,
        origin: { _tag: "created" },
        state: { _tag: "in" },
      };

      for (const each of projects) {
        for (const [name, held] of holdings(each)) {
          expect(Object.isFrozen(held), `${name} is frozen`).toBe(true);
        }
      }

      const before = keysHeld(project);
      const untyped: Record<string, unknown> = Object(project);
      const keys: Array<unknown> = Object(project.keys);
      const humans: Array<unknown> = Object(project.humans);
      const first: Record<string, unknown> = Object(project.keys[0]);
      const state: Record<string, unknown> = Object(project.keys[0]?.state);
      const origin: Record<string, unknown> = Object(project.keys.at(-1)?.origin);

      expect(
        throws(() => keys.push(stranger)),
        "a push to the keys",
      ).toBe(true);
      expect(
        throws(() => humans.push({ id: ctx.human })),
        "a push to the humans",
      ).toBe(true);
      expect(
        throws(() => (keys[0] = stranger)),
        "an assignment into the keys",
      ).toBe(true);
      expect(
        throws(() => (first["kind"] = "window")),
        "an assignment to a key's kind",
      ).toBe(true);
      expect(
        throws(() => (state["_tag"] = "out")),
        "an assignment to a key's state",
      ).toBe(true);
      expect(
        throws(() => (origin["grantedBy"] = stranger.id)),
        "an assignment to a key's origin",
      ).toBe(true);
      expect(
        throws(() => (untyped["keys"] = [stranger])),
        "an assignment of the project's keys",
      ).toBe(true);
      expect(keysHeld(project), "and the project holds what it held").toEqual(before);

      const agents: Array<unknown> = Object(withAgents.agents);
      const agent: Record<string, unknown> = Object(withAgents.agents[0]);
      const agentKey: Record<string, unknown> = Object(withAgents.agents[0]?.key);
      const agentsBefore = agentsHeld(withAgents);
      const sendersBefore = withAgents.keys.map((key) => withAgents.sender(key.id));

      expect(withAgents.agents.length, "the fixture holds agents").toBeGreaterThan(0);
      expect(
        throws(() => agents.push(agent)),
        "a push to the agents",
      ).toBe(true);
      expect(
        throws(() => (agent["name"] = "taken")),
        "an assignment to an agent's name",
      ).toBe(true);
      expect(
        throws(() => (agentKey["value"] = stranger.id)),
        "an assignment to an agent's key",
      ).toBe(true);
      expect(agentsHeld(withAgents), "and the agents are as they were").toEqual(agentsBefore);

      const invites: Array<unknown> = Object(withInvites.invites);
      const inviteState: Record<string, unknown> = Object(withInvites.invites[0]?.state);

      expect(withInvites.invites.length, "the invite fixture holds invites").toBeGreaterThan(0);
      expect(
        throws(() => invites.push(withInvites.invites[0])),
        "a push to the invites",
      ).toBe(true);
      expect(
        throws(() => (inviteState["_tag"] = "open")),
        "an assignment to an invite's state",
      ).toBe(true);
      expect(
        withAgents.keys.map((key) => withAgents.sender(key.id)),
        "and every key's sender is as it was",
      ).toEqual(sendersBefore);

      // No project but those `created` and `apply` make: the constructor takes the module's own token, which no caller holds.
      expect(
        throws(() => Reflect.construct(Project, [Symbol("@kalfa/identity/Project"), project.id, [], [stranger]])),
        "a construct with another token",
      ).toBe(true);
      expect(
        throws(() => Reflect.construct(Project, [project.id, [], [stranger]])),
        "a construct with no token",
      ).toBe(true);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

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
      // A project with a key of every kind that signs, all in: the device and a second human key, and a window, an agent, a hands and a command key, with the sheet. Each is a key the signature is checked for.
      const ctx = contextFor(scene);
      const pair = ctx.world;

      const fixture = fold(ctx, undefined, [
        grant(N.D, N.L, "human"),
        grant(N.D, N.W, "window"),
        grant(N.L, N.A, "agent"),
        grant(N.D, N.H, "hands"),
        grant(N.L, N.C, "command"),
      ]);

      const { project } = fixture;

      // Every length the schema refuses is a length under 64 or over it: the edges of both sides are tried in every run, and a length drawn on each side.
      const lengths = [0, 63, 65, short, long];
      const keyBytes = [0, 31, 33, keyShort, keyLong];

      // A signed value past the types, as a caller who does not use `make` could build one.
      const pastTypes = (key: Ids.KeyId, body: string, signature: Uint8Array): Signed.Signed =>
        new Signed.Signed({ key, body, signature }, { disableChecks: true });

      const resized = (real: Uint8Array, length: number, style: (typeof HOWS)[number]): Uint8Array => {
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
        Ids.KeyId.make(`ed25519:${Base64Url.encode(noise.slice(0, count))}`, { disableChecks: true });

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
              pastTypes(key, grantBody, resized(realGrant, length, "the real signature cut or run on")),
              "UnknownKey",
            ),
          );
          forCreated.push(
            probe(
              "key",
              `${count} bytes, a signature of ${length}`,
              pastTypes(key, createdBody, resized(realCreated, length, "the real signature cut or run on")),
              "BadSignature",
            ),
          );
        }
      }

      expect([...new Set(forApply.map((each) => each.cls))], "the generator reaches both classes of apply").toEqual([
        "signature",
        "key",
      ]);
      expect([...new Set(forCreated.map((each) => each.cls))], "and both of created").toEqual(["signature", "key"]);
      expect(
        lengths.some((length) => length < 64) && lengths.some((length) => length > 64) && !lengths.includes(64),
        "the signature lengths are short and long, and never 64",
      ).toBe(true);
      expect(
        keyBytes.some((count) => count < 32) && keyBytes.some((count) => count > 32) && !keyBytes.includes(32),
        "the key sizes are short and long, and never 32",
      ).toBe(true);

      const before = keysHeld(project);

      // One expectation for the lot: a `Result` for each, and the ones that answered another reason.
      const wrong = [
        ...forApply.map((each) => ({ ...each, entry: "apply", answered: answer(project.apply(kept(each.signed))) })),
        ...forCreated.map((each) => ({ ...each, entry: "created", answered: answer(Project.created(each.signed)) })),
      ]
        .filter((each) => each.answered !== each.reason)
        .map((each) => `${each.entry} ${each.cls} ${each.note}: ${each.answered}, not ${each.reason}`);

      expect(wrong, "each answers its reason and none throws").toEqual([]);
      expect(keysHeld(project), "refusals changed nothing").toEqual(before);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// A7. Plant: start at 0; skip the count in the revoke path.
it.effect.prop(
  "A7 revision: created gives a project at revision 1, each accepted apply one more, a refusal none, and the field is frozen",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);
      const reached = { grant: 0, revoke: 0 };

      expect(project.revision, "created gives 1").toBe(1);

      for (const step of steps) {
        const before = project.revision;
        const applied = project.apply(kept(step.signed));

        expect(project.revision, "apply never changes the project it is called on").toBe(before);

        if (Result.isSuccess(applied)) {
          expect(applied.success.revision, `an accepted ${step.move._} is one more`).toBe(before + 1);
          project = applied.success;

          if (step.move._ === "grant" || step.move._ === "revoke") {
            reached[step.move._] += 1;
          }
        }
      }

      expect(project.revision, "the count of accepted changes, and the created").toBe(
        1 + steps.filter((step) => step.verdict._ === "ok").length,
      );
      expect(Reflect.set(project, "revision", 0), "the field is frozen").toBe(false);
      expect(project.revision).toBe(1 + reached.grant + reached.revoke);

      // Both paths are reached across the history and the fixture: a grant and a revoke each count once.
      const fixture = finalFixture(scene);

      expect(fixture.project.revision, "the fixture's created, grants and revokes").toBe(fixture.signed.length);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
