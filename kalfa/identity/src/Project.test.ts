import { expect, it } from "@effect/vitest";
// A1 to A4 and G1, the project: what a created change starts, what the signer's checks refuse and why, what a grant makes, what the model of the plan answers for every history, and that a
// project is a pure value. They run in memory on every pull request. Each law that names a class of the plan makes one value of that class in every run, so every class is reached in every run.
import { ed25519 } from "@noble/curves/ed25519.js";
import { Effect, Result } from "effect";
import * as Change from "./Change.ts";
import {
  answer,
  contextFor,
  created,
  createdSigned,
  finalFixture,
  FORMS,
  formed,
  GRANT_KINDS,
  granted,
  type GrantKind,
  revoked,
  historyFor,
  judge,
  keysHeld,
  keysFor,
  livesIn,
  modelAfter,
  modelCreated,
  N,
  type Scene,
  SEED,
  sceneTexture,
  signedMove,
  signText,
  startProject,
  succeeded,
  utf8,
  type Model,
  type Move,
} from "./Identity.test-support.ts";
import { Origin, State } from "./Key.ts";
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
// give the sheet the kind `human`; read the signature before the body (the garbage line answers BadSignature); check the signature against the sheet.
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
        { id: ctx.human, origin: Origin.cases.created.make({}) },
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
            signature: ed25519.sign(utf8(Change.text(created(ctx, N.D, N.L))), device.secret),
          }),
          "BadSignature",
        ),
        probe("(t)", "the device is the sheet", signText(Change.text(created(ctx, N.D, N.D)), device), "KeyKnown"),
        probe("(v)", "a granted change", signText(Change.text(granted(ctx, N.S, "human")), device), "NotCreated"),
        probe("(v)", "a revoked change", signText(Change.text(revoked(ctx, N.S)), device), "NotCreated"),
        ...FORMS.map((form) => probe("(i)", `${form}`, signText(formed(change, form), device), "NotAChange")),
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
        "garbage",
      ]);

      for (const each of probes) {
        expect(answer(Project.created(each.signed)), `${each.cls} ${each.note}`).toBe(each.reason);
      }
    }),
  { arbitrary: { runs: 60, seed: SEED } },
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
        expect(answer(project.apply(each.signed)), `${each.cls} ${each.note}`).toBe(each.reason);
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
        answer(other.apply(signedMove(ctx, { _: "other", signer: N.D, target: 300 }))),
        "(j) the grant is valid in the project it names",
      ).toBe("ok");
      expect(answer(project.apply(grantBy(N.D))), "and a plain grant by a human key is taken").toBe("ok");
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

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
          const next = project.apply(signedMove(ctx, grant(signer, target, kind)));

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
        const next = project.apply(signedMove(ctx, move));

        expect(answer(next), `a grant of kind ${kind}`).toBe("ok");
        expect(verdict._, `the model takes it`).toBe("ok");
        expect(keysHeld(succeeded(next)).at(-1)?.kind, `the kind is ${kind}`).toBe(kind);
      }

      // (m): a key that is in. (n): a key that is out.
      for (const n of livesIn(fixture.model)) {
        expect(answer(project.apply(signedMove(ctx, grant(N.D, n)))), `(m) key ${n} is in: KeyKnown`).toBe("KeyKnown");
      }

      for (const n of fixture.model.rows.filter((row) => row.out !== undefined).map((row) => row.n)) {
        expect(answer(project.apply(signedMove(ctx, grant(N.L, n)))), `(n) key ${n} is out: KeyKnown`).toBe("KeyKnown");
      }
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);

const A3_RUNS = 150;

/** What A3 saw across its runs: each answer and each kind of move. */
const tally = new Map<string, number>();

const counted = (kind: string): void => {
  tally.set(kind, (tally.get(kind) ?? 0) + 1);
};

// A3. Plant: let a grant of kind human hang under its granter for the cascade ((a): the human key goes out with its granter); refuse a revoke whose key let nothing in ((c)); drop the cascade;
// put every key a revoked key let in out, of any kind; leave a key's origin as `created` after a grant.
it.effect.prop(
  "A3 model: for every history, each step's answer, accepted or refused and with which reason, and every key's id, kind, human, origin and state after it, are the model's",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.sync(() => {
      const { ctx, steps } = historyFor(scene);
      let project = startProject(ctx);
      counted("case");

      for (const [index, step] of steps.entries()) {
        const result = project.apply(step.signed);
        const label = `step ${index} ${JSON.stringify(step.move)}`;

        counted(`move ${step.move._}`);
        counted(step.verdict._ === "ok" ? "ok" : step.verdict.reason);

        if (step.verdict._ === "ok") {
          expect(answer(result), `${label}: taken`).toBe("ok");
          project = succeeded(result);
          expect(keysHeld(project), `${label}: the keys after it`).toEqual(keysFor(ctx, step.verdict.model));
        } else {
          expect(answer(result), `${label}: refused with the model's reason`).toBe(step.verdict.reason);
        }
      }

      expect(keysHeld(project), "the keys after the history").toEqual(keysFor(ctx, modelAfter(steps)));
    }),
  { arbitrary: { runs: A3_RUNS, seed: SEED } },
);

it("A3.1 scenario: the histories reached every answer and every kind of move, when A3 drew its whole count", () => {
  // scenario: the tally of the law above, read in the same file after it ran; a capped run draws too few cases to reach every kind, so it skips the kinds.
  if (tally.size === 0) {
    return;
  }

  const drawn = tally.get("case") ?? 0;
  const cap = Number(process.env["MUTATE_RUNS"]) || A3_RUNS;

  expect(drawn, "A3 drew its cases").toBe(Math.min(A3_RUNS, cap));
  expect(drawn >= A3_RUNS, "A3 is read at full depth only").toBe(cap >= A3_RUNS);

  if (drawn < A3_RUNS) {
    return;
  }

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
          const result = from.apply(signedMove(ctx, revoke(row.n, row.n)));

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
        const first = project.apply(step.signed);
        const second = project.apply(step.signed);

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
  { arbitrary: { runs: 60, seed: SEED } },
);
