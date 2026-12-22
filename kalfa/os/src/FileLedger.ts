import { Entry, RoomId } from "@kalfa/kernel";
import { EntryId, type Transaction } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Equal, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Content, PrivateRows } from "./PostContent.ts";
import { Choice, previous, projection, refresh } from "./Profile.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { failure } from "./Send.ts";
import { Offer, Outcome } from "./Share.ts";
import { rows, strict } from "./TreeLedger.ts";

const Id = Schema.NonEmptyString.pipe(Schema.brand("FileId"));
const Revision = Schema.NonEmptyString.pipe(Schema.brand("FileRevision"));
const identity = { id: Id, revision: Revision };
export const At = Schema.Struct({
  room: RoomId,
  name: Entry.fields.name.check(Schema.isPattern(/^[^\0]+$/u)),
}).check(
  Schema.makeFilter((at) => (at.room === "home" && at.name !== "bin") || at.room === "home-bin"),
);
export type At = typeof At.Type;
export const Saved = Schema.Struct({ ...At.fields, ...identity }).check(
  Schema.makeFilter(({ room, name }) => Schema.is(At)({ room, name })),
);
export type Saved = typeof Saved.Type;
export type File = Saved & { readonly text: string };
const Base = Schema.TaggedUnion({ absent: {}, current: identity });
export const Change = Schema.Struct({
  request: Program.DeliveryId,
  at: At,
  base: Base,
  text: Schema.String,
});
export const Remove = Schema.Struct({ request: Program.DeliveryId, current: Saved });
const request = { key: Schema.String, comparison: Schema.String };
const Receipt = Schema.Union([
  Schema.Struct({ ...request, saved: Saved }),
  Schema.Struct({ ...request, refused: Schema.Literals(["conflict", "denied"]) }),
]);
export const LocalOffer = Schema.Struct({
  ...Offer.fields,
  openedAt: Schema.optionalKey(Schema.Int),
  settled: Schema.optionalKey(Schema.Literal(true)),
  file: Saved,
  owner: Schema.NonEmptyString,
  comparison: Schema.NonEmptyString,
  status: Schema.Union([
    Schema.Literals(["open", "accepted", "sending"]),
    Outcome.cases.ended,
    Outcome.cases.delivered,
  ]),
});
export type LocalOffer = typeof LocalOffer.Type;
const State = Schema.Struct({
  shares: Schema.optionalKey(Schema.Array(LocalOffer)),
  scope: Schema.NonEmptyString,
  files: Schema.Array(
    Schema.Struct({ ...Saved.fields, kind: Schema.Literal("file"), proof: Schema.String }),
  ),
  choices: Schema.Array(Choice),
  receipts: Schema.Array(Receipt),
});
export type State = typeof State.Type;
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ state: State, seal: Schema.String })),
  strict,
);
const live = (file: Saved) => JSON.stringify([file.id, file.revision]);
const same = (at: At) => (item: Saved) => at.room === item.room && at.name === item.name;
const stream = "os/files";
type Action = "created" | "saved" | "removed" | "accepted" | "declined" | "refused" | "share";
const Fact = Schema.Struct({ sentAt: Schema.Int });
const validFact = Schema.decodeUnknownSync(Fact, strict);

export function load(
  tx: Transaction,
  content: PrivateRows,
  scope: string,
  sender: Schema.Json,
): State {
  const facts = Result.getOrThrow(rows(tx, stream));
  const keys = content.keys();
  if (!facts.length && !keys.length)
    return { scope, files: [], choices: [], receipts: [] } satisfies State;
  const { state, seal } = decode(content.get("state"));
  if (
    !facts.length ||
    scope !== state.scope ||
    new Set(state.shares?.map((s) => s.offer)).size !== (state.shares?.length ?? 0) ||
    keys.length !== state.files.length + 1 ||
    new Set(state.choices.map((choice) => previous(choice).name)).size !== state.choices.length ||
    new Set(state.receipts.map((r) => r.key)).size !== state.receipts.length ||
    seal !== fingerprint([state, facts.map((f) => [f.id, f.type, f.body])])
  )
    throw new Error("private state mismatch");
  for (const row of facts) {
    validFact(row.body);
    if (
      !Equal.equals(row.metadata.writer, { _tag: "runner" }) ||
      !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: [sender] })
    )
      throw new Error("wrong file writer");
  }
  return state;
}

// A sealed decision can be recovered without opening today's files.
// Before disclosure, check the current rows and their content proofs too.
export function verifyFiles(state: State, content: Content) {
  const names = new Set<string>();
  for (const { kind, proof, ...file } of state.files) {
    const name = JSON.stringify([file.room, file.name]);
    const text = content.get(live(file));
    if (
      !Schema.is(Saved)(file) ||
      names.has(name) ||
      kind !== "file" ||
      text === undefined ||
      proof !== fingerprint([file, text])
    )
      throw new Error("invalid current file");
    names.add(name);
  }
}

export const current = (state: State, content: Content, at: At): File | undefined => {
  const file = state.files.find(same(at));
  if (!file) return;
  return {
    room: file.room,
    name: file.name,
    id: file.id,
    revision: file.revision,
    text: content.get(live(file))!,
  };
};

/** A throw aborts both the Ledger draft and all edits to the staged private rows. */
export function commit(
  tx: Transaction,
  content: PrivateRows,
  state: State,
  action: Action,
  sentAt: number,
  write?: (draft: Content) => void,
) {
  const before = Result.getOrThrow(rows(tx, stream));
  const id = EntryId.make(SecureRandom.uuidV4Unsafe());
  const body = { sentAt };
  const seal = fingerprint([
    state,
    [...before.map((f) => [f.id, f.type, f.body]), [id, action, body]],
  ]);
  content.stage((draft) => {
    write?.(draft);
    if (before.length) draft.remove("state");
    draft.put("state", JSON.stringify({ state, seal }));
    Result.getOrThrow(tx.append(stream, id, { type: action, body }));
  });
}

export const conflict = () => Result.fail(failure("conflict"));
export const isProfile = (at: At) => at.room === "home" && at.name === "profile.fab";
export function change(
  state: State,
  home: string,
  request: typeof Change.Type | typeof Remove.Type,
  comparison: string,
) {
  const at = "at" in request ? request.at : request.current;
  const file = state.files.find(same(at));
  const base =
    "base" in request
      ? Base.match(request.base, { absent: () => undefined, current: (b) => b })
      : request.current;
  if (base ? file?.id !== base.id || file.revision !== base.revision : !!file) return conflict();
  const text = "text" in request ? request.text : undefined;
  const saved: Saved =
    text === undefined
      ? { ...at, id: file!.id, revision: file!.revision }
      : {
          ...at,
          id: file?.id ?? Id.make(SecureRandom.uuidV4Unsafe()),
          revision: Revision.make(SecureRandom.uuidV4Unsafe()),
        };
  const files = state.files.filter((item) => item !== file);
  if (text !== undefined) files.push({ ...saved, kind: "file", proof: fingerprint([saved, text]) });
  let choices = state.choices;
  if (isProfile(at)) {
    const result = projection(
      text ?? "",
      { path: home + "/profile.fab", revision: saved.revision },
      home,
    );
    if ("sources" in result) choices = refresh(choices, result.sources);
  }
  const receipts = [...state.receipts, { key: fingerprint(request.request), comparison, saved }];
  const action: Action = text === undefined ? "removed" : file ? "saved" : "created";
  const write = (draft: Content) => {
    if (file) draft.remove(live(file));
    if (text !== undefined) draft.put(live(saved), text);
  };
  return Result.succeed({ state: { ...state, files, receipts, choices }, saved, action, write });
}
