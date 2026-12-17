import { Machine } from "@demlik/tea/effect";
import { hands } from "@kampus/libfabrika/runtime/Hands";
import { send } from "@kampus/libfabrika/runtime/Send";
import { Command } from "@kampus/libfabrika/tasks/Task";
import { Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

// One program under two identities. It counts `inc`, throws on `throw`, on `tell` mails an `inc`
// to another registered name, and on `ask` asks the hands for a task; `told` and `failed` record
// the answers its Cmds got.
const Model = Schema.Struct({
  count: Schema.Int,
  told: Schema.Int,
  failed: Schema.Array(Schema.String),
  text: Schema.String,
});

export const Msg = Schema.TaggedUnion({
  inc: { text: Schema.optionalKey(Schema.String), parent: Schema.optionalKey(Schema.String) },
  throw: { parent: Schema.optionalKey(Schema.String) },
  tell: { to: Schema.NonEmptyString, parent: Schema.optionalKey(Schema.String) },
  ask: { parent: Schema.optionalKey(Schema.String) },
});

export const worker = (name: string) => ({
  name,
  machine: Machine.make({
    model: Model,
    msg: Msg,
    cmds: [send, hands],
    init: (saved) => [saved ?? { count: 0, told: 0, failed: [], text: "" }, []],
    update: {
      inc: (s, m) => [{ ...s, count: s.count + 1, text: m.text ?? s.text }, []],
      throw: () => {
        throw new TypeError("quota wiring fixture");
      },
      tell: (s, m) => [s, [send({ to: m.to, m: Msg.cases.inc.make({}) })]],
      ask: (s) => [s, [hands({ command: Command.cases.git_version.make({}) })]],
      send_ok: (s) => [{ ...s, told: s.told + 1 }, []],
      send_err: (s, m) => [{ ...s, failed: [...s.failed, m.error._tag] }, []],
      hands_ok: (s) => [s, []],
      hands_err: (s, m) => [{ ...s, failed: [...s.failed, m.error._tag] }, []],
    },
  }),
  state: { v: 1, schema: Model, upgrades: [] },
  msg: Msg,
  view: { data: Model, select: (s: typeof Model.Type) => s },
  refuse: () => null,
  inputs: {
    inc: { _tag: "write", schema: Msg, description: "Count", personOnly: false },
    throw: { _tag: "write", schema: Msg, description: "Fail", personOnly: false },
    tell: { _tag: "write", schema: Msg, description: "Mail another name", personOnly: false },
    ask: { _tag: "write", schema: Msg, description: "Ask the hands", personOnly: false },
  },
  outputs: {},
  writes: {},
  wake: () => null,
});

export const View = Schema.Struct({ view: Model });

/** A built program's table row: its hash is the SHA-256 of its source, as the builder's is. */
const built = (source: string) =>
  Effect.runPromise(
    Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(source)),
    ).pipe(
      Effect.map((hash) => ({ hash, source })),
      Effect.provide(Digest.layerWebCrypto),
    ),
  );

export const counterCode = await built("counter");

export const checklistCode = await built("checklist");

export const tezgahCode = await built("tezgah");

export const alphaCode = await built("alpha");

export const betaCode = await built("beta");
