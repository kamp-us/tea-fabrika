// A software passkey, two people who hold one, and a small caller of the approval service. The signatures and the
// challenge are Node's own, made from the documented text, so nothing here repeats the code under test.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import { expect } from "@effect/vitest";
import {
  Change,
  type HumanId,
  PasskeyId,
  type Presence,
  Project,
  ProjectId,
} from "@kalfa/identity";
import { EntryId, Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Arbitrary, Context, Duration, Effect, Redacted, Result, Schema, Stream } from "effect";

import { approvals, type Ask, DecideFailed, type End, type Pages, type Proof } from "./Approval.ts";
import { fixture } from "./Tree.test-support.ts";
import { rows, take } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
const b64 = (data: Uint8Array) => Buffer.from(data).toString("base64url");
/** The text a passkey signs, as Identity's README writes it. */
export const challengeOf = (stream: string, id: string, body: string) =>
  b64(sha(`kalfa-identity-passkey-v1\n${JSON.stringify([stream, id, b64(sha(body))])}\n`));

export const policies: readonly Presence.Policy[] = [
  { origin: "https://mini.local:8443", rpId: "mini.local" },
  { origin: "https://approve.project.example", rpId: "project.example" },
];
interface Signing {
  readonly origin: string;
  readonly rpId: string;
  readonly flags?: number;
}
/** A platform passkey that answers what a browser would send. */
export const passkey = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const point = spki.subarray(-65);
  const id = randomBytes(20);
  const key = PasskeyId.make("es256:" + b64(point));
  const registration = { credential: b64(id), backupEligible: true, backedUp: true };
  const client = (type: string, challenge: string, origin: string, more: object = {}) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false, ...more }));
  const head = (rpId: string, flags: number) =>
    Buffer.concat([sha(rpId), Buffer.from([flags]), Buffer.alloc(4)]);
  return {
    key,
    registration,
    granted: (project: ProjectId) =>
      Change.Granted.make({ project, kind: "passkey", key, passkey: registration }),
    approve: (challenge: string, { origin, rpId, flags = 29 }: Signing): Presence.Assertion => {
      const data = client("webauthn.get", challenge, origin);
      const auth = head(rpId, flags);
      return {
        credential: registration.credential,
        clientDataJSON: b64(data),
        authenticatorData: b64(auth),
        signature: b64(sign("sha256", Buffer.concat([auth, sha(data)]), privateKey)),
      };
    },
    register: (challenge: string, { origin, rpId, flags = 93 }: Signing) => ({
      credential: registration.credential,
      publicKey: b64(spki),
      clientDataJSON: b64(client("webauthn.create", challenge, origin)),
      authenticatorData: b64(
        Buffer.concat([
          head(rpId, flags),
          Buffer.alloc(16),
          Buffer.from([0, id.length]),
          id,
          Buffer.from("a5010203262001215820", "hex"),
          point.subarray(1, 33),
          Buffer.from("225820", "hex"),
          point.subarray(33),
        ]),
      ),
    }),
  };
};
export type Passkey = ReturnType<typeof passkey>;

const base = { project: ProjectId, request: EntryId };
/** The three bodies the named callers will ask about. */
export const Offer = Schema.TaggedUnion({
  restart: { ...base, name: Schema.String, id: Schema.String, failed: Schema.Int },
  replace: {
    ...base,
    turn: Schema.String,
    unresolved: Schema.Array(Schema.String),
    extra: Schema.Int,
  },
  release: {
    ...base,
    target: Schema.String,
    candidate: Schema.String,
    plan: Schema.String,
    question: Schema.String,
  },
});
export type Offer = typeof Offer.Type;
const text = Arbitrary.schema(
  Schema.Literals([
    "tracker",
    "<b>x</b>",
    "a\u202eb",
    "line\nnext",
    "\u001b[31mred",
    "茶\"'",
    "plan-7",
  ]),
);
const count = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })));
export const draws = {
  id: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999_999 }))),
  word: count,
  order: Arbitrary.schema(Schema.Boolean),
  kind: Arbitrary.schema(Schema.Literals(["restart", "replace", "release"])),
  a: text,
  b: text,
  n: count,
};
type Draw = {
  readonly id: number;
  readonly word: number;
  readonly order: boolean;
  readonly kind: Offer["_tag"];
  readonly a: string;
  readonly b: string;
  readonly n: number;
};
export const offer = (draw: Draw, project: ProjectId, request: string): Offer => {
  const common = { project, request: EntryId.make(request) };
  switch (draw.kind) {
    case "restart":
      return Offer.cases.restart.make({ ...common, name: draw.a, id: draw.b, failed: draw.n });
    case "replace":
      return Offer.cases.replace.make({
        ...common,
        turn: draw.a,
        unresolved: [draw.b],
        extra: draw.n,
      });
    case "release":
      return Offer.cases.release.make({
        ...common,
        target: draw.a,
        candidate: draw.b,
        plan: String(draw.n),
        question: "q",
      });
  }
};

/** The project as this transaction reads it. */
export const projectAt = (tx: Transaction): Project => {
  let project: Project | undefined;
  for (const row of Result.getOrThrow(rows(tx, "identity/membership")))
    project = Result.getOrThrow(take(project, row));
  if (!project) throw new Error("no project");
  return project;
};

export type Answer =
  | { readonly _tag: "written"; readonly by: string; readonly pid: number }
  | { readonly _tag: "refused" };
export const wait = Duration.minutes(5);
export const grace = Duration.seconds(15);

/** Two people with a passkey each, and a caller whose row is one failure, whoever approves it. */
export const scene = Effect.fnUntraced(function* (draw: Draw, policy: Presence.Policy) {
  const f = yield* fixture(draw);
  const people = [
    { human: f.owner, passkey: passkey(), signer: f.device },
    { human: f.member, passkey: passkey(), signer: f.other },
  ] as const;
  for (const { passkey, signer } of people) yield* f.submit(passkey.granted(f.project), signer);
  const start = (from = policy) =>
    approvals({ policy: from, project: f.project, name: "mini", ledger: f.ledger, wait, grace });
  // The project's own Ledger takes a row only with its sender.
  const { runner: ledger } = yield* stamped(Context.make(Ledger, f.ledger), [f.host]);
  const stream = "test/retries";
  const row = EntryId.make("row:" + draw.id);
  // What the project knows about the failure. A law changes it while a page is open.
  const world = { value: (request: string) => offer(draw, f.project, request) };
  const decided: Proof<Offer>[] = [];
  /** The caller's own transaction: find the row first, then read again, then check. */
  const commit = (human: HumanId, request: string, proof: Proof<Offer>) =>
    ledger
      .transaction((tx): Answer => {
        const prior = tx.get(stream, row);
        if (prior._tag === "Some")
          return Schema.decodeUnknownSync(
            Schema.TaggedStruct("written", { by: Schema.String, pid: Schema.Int }),
          )(prior.value.body);
        const present = proof.check(projectAt(tx), world.value(request));
        if (Result.isFailure(present)) return { _tag: "refused" };
        const body = { _tag: "written", by: human, pid: 8 } as const;
        Result.getOrThrow(tx.append(stream, row, { type: "retry", body }));
        return body;
      })
      .pipe(Effect.mapError((cause) => new DecideFailed({ cause: Redacted.make(cause) })));
  const ask = (
    human: HumanId,
    request: string,
    patch: Partial<Ask<Offer, typeof Offer.Encoded, Answer>> = {},
  ): Ask<Offer, typeof Offer.Encoded, Answer> => ({
    human,
    stream,
    id: row,
    schema: Offer,
    value: offer(draw, f.project, request),
    words: (value) => ({ title: "Retry " + value._tag + "?", lines: [draw.a, draw.b] }),
    decide: (proof) => {
      decided.push(proof);
      return commit(human, request, proof);
    },
    result: (answer) =>
      answer._tag === "written"
        ? { page: { title: "Approved", lines: ["pid " + answer.pid] }, line: "pid " + answer.pid }
        : { page: { title: "Not approved", lines: ["too late"] }, line: "too late" },
    ...patch,
  });
  const saved = Stream.runCollect(f.ledger.read(stream, Revision.make(0)));
  return { f, people, start, stream, row, world, decided, commit, ask, saved };
});
export type Scene = Effect.Success<ReturnType<typeof scene>>;

/** Opens a link as the page's script does, and gives what a finger on the sensor would send. */
export const enter = Effect.fnUntraced(function* (pages: Pages, link: string) {
  const shown = yield* pages.claim(link.split("#")[1] ?? "");
  if (shown._tag !== "view" || shown.view.kind !== "approve")
    return expect.fail("no view: " + shown._tag);
  const { tab, view } = shown;
  const signed = (passkey: Passkey, policy: Presence.Policy) =>
    passkey.approve(challengeOf(view.stream, view.id, view.body), policy);
  return { tab, view, signed };
});
export const line = (end: End | { readonly _tag: string }) =>
  "told" in end ? end.told.line : end._tag;
