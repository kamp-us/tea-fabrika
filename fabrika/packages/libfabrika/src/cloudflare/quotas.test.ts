// P34c Q14 and the strict Worker handoff, fabrika/. RPC encodings use product schemas.
import { describe, expect, it } from "@effect/vitest";
import * as Snapshot from "@kalfa/config/Snapshot";
import { ByteSize, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";
import { expectTypeOf } from "vitest";

import { Appended } from "../ledger/Log.ts";
import { Selection } from "../ledger/Referee.ts";
import { Writer } from "../ledger/WritePolicy.ts";
import { MailRefusal } from "../processes/ProgramMail.ts";
import type { QuotasError, RecoveryReserveExhausted } from "../processes/Quotas.ts";
import * as Declarations from "../settings/Declarations.ts";
import * as Sources from "../settings/Fabrika.ts";
import { CommitReply, MailReplies } from "./bindings.ts";
import * as QuotaSettings from "./QuotaSettings.ts";

const Nat = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }));

const Tape = Schema.Array(Schema.Struct({ pick: Nat, bytes: Nat })).check(
  Schema.isMinLength(2),
  Schema.isMaxLength(12),
);

const empty = { value: {}, spans: [] };

const defaults = Effect.fnUntraced(function* (writes = 13_760, bytes = 1_000_000_000) {
  const resolved = yield* Sources.resolve(Declarations.all, {
    flags: Sources.flags({}),
    env: Sources.env({}),
    repo: Sources.file("repo.toml", empty),
    person: Sources.file("person.toml", {
      value: { limits: { writes, storage: `${bytes} B` } },
      spans: [],
    }),
  });

  return yield* Snapshot.make(Declarations.all, resolved);
});

describe("P34c typed quota boundaries", () => {
  it.prop(
    "Q14 append, mail and commit preserve the closed quota refusal",
    { word: Schema.String },
    ({ word }) => {
      const refused = Appended.cases.refused.make({ reason: "quota" });
      expectTypeOf<typeof refused.reason>().toEqualTypeOf<
        typeof Appended.cases.refused.Type.reason
      >();
      expectTypeOf<QuotasError["reason"]["_tag"]>().toEqualTypeOf<
        "Exceeded" | "RecoveryReserveExhausted" | "Storage" | "BadRow"
      >();
      expectTypeOf<RecoveryReserveExhausted["resource"]>().toEqualTypeOf<"writes" | "storage">();
      expectTypeOf<RecoveryReserveExhausted["location"]>().toEqualTypeOf<"project" | "process">();
      const codec = Schema.fromJsonString(Appended);
      expect(Schema.decodeSync(codec)(Schema.encodeSync(codec)(refused))).toEqual(refused);
      const commit = CommitReply.cases.ok.make({ value: refused });
      expect(Schema.decodeSync(Schema.fromJsonString(CommitReply))(JSON.stringify(commit))).toEqual(
        commit,
      );
      const mail = MailReplies.cases.refused.make({ reason: "quota" });
      expect(Schema.decodeSync(Schema.fromJsonString(MailReplies))(JSON.stringify(mail))).toEqual(
        mail,
      );

      if (
        ![
          "bad_line",
          "bad_parent",
          "bad_trace",
          "seen_ahead",
          "id_reused",
          "too_big",
          "forbidden",
          "quota",
        ].includes(word)
      ) {
        expect(Schema.decodeUnknownResult(Appended)({ ...refused, reason: word })._tag).toBe(
          "Failure",
        );
      }

      expect(Schema.is(MailRefusal)("quota")).toBe(true);
    },
    { arbitrary: { seed: 119120, runs: 100 } },
  );

  // 0214: the writer trusted code names around a write, and the ledger read accounting asks for,
  // are each one tagged case, so no reader tells them apart by which key a value happens to hold.
  it.prop(
    "Q14 the trusted writer and the accounting read are closed tagged unions",
    { word: Schema.String, pos: Nat },
    ({ word, pos }) => {
      expectTypeOf<Writer["_tag"]>().toEqualTypeOf<"runtime" | "own">();
      expectTypeOf<Selection["_tag"]>().toEqualTypeOf<"all" | "stream" | "entry">();
      const writer = (pos % 2 === 0 ? Writer.cases.runtime : Writer.cases.own).make({
        process: word,
      });
      const writers = Schema.fromJsonString(Writer);
      expect(Schema.decodeSync(writers)(Schema.encodeSync(writers)(writer))).toEqual(writer);
      // A value that names both cases, or neither, is no writer.
      expect(Schema.decodeUnknownResult(Writer)({ runtime: word, own: word })._tag).toBe("Failure");
      expect(Schema.decodeUnknownResult(Writer)({ process: word })._tag).toBe("Failure");
      const read = Selection.cases.entry.make({ stream: `${word}/inbox`, pos });
      const reads = Schema.fromJsonString(Selection);
      expect(Schema.decodeSync(reads)(Schema.encodeSync(reads)(read))).toEqual(read);
      expect(Schema.decodeUnknownResult(Selection)({ stream: word, at: pos })._tag).toBe("Failure");
    },
    { arbitrary: { seed: 119120, runs: 100 } },
  );

  it.effect.prop(
    "Q11 Worker accepts only the checked complete snapshot and never supplies a quota fallback",
    { tape: Tape },
    ({ tape }) =>
      Effect.gen(function* () {
        let writes = 13_760;
        let bytes = 1_000_000_000;

        for (const cell of tape) {
          writes = 1 + ((writes + cell.pick) % 13_760);
          bytes = 1 + ((bytes + cell.bytes) % 1_000_000_000);
          const saved = yield* defaults(writes, bytes);
          const good = yield* QuotaSettings.read(saved);
          expect(good.writes).toBe(writes);
          expect(ByteSize.toNumberUnsafe(good.storage)).toBe(bytes);
          const paths = ["limits.writes", "limits.storage", "limits.recovery"];
          const path = paths[cell.pick % paths.length]!;
          const missing = { ...saved, values: { ...saved.values } };
          delete missing.values[path];
          expect(yield* Effect.result(QuotaSettings.read(missing))).toMatchObject({
            _tag: "Failure",
          });
          const corrupted = {
            ...saved,
            values: { ...saved.values, [path]: { invalid: cell.bytes } },
          };
          expect(yield* Effect.result(QuotaSettings.read(corrupted))).toMatchObject({
            _tag: "Failure",
          });
          expect(yield* Effect.result(QuotaSettings.read(undefined))).toMatchObject({
            _tag: "Failure",
          });
        }
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    { arbitrary: { seed: 119120, runs: 100 } },
  );
});
