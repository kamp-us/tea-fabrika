import { expect, it } from "@effect/vitest";
import { Unify, Cause, Effect, Exit, Layer, Result } from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";

import * as Errors from "./Errors.ts";
import { declare, fetchAs, settings } from "./Fetch.test-support.ts";
import { model, name, pathOf, read, ports } from "./FileStore.test-support.ts";
import * as FileStore from "./FileStore.ts";
import { declareGenerated, facts, generateAs, rotateAs, signOwn } from "./Generate.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import {
  marker,
  needles,
  wordValue,
  SEED,
  showsAny,
  spanText,
  watched,
  written,
  writtenExit,
} from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";

// Keep only booleans in failed assertions. A leak may be a value inside a larger encoded field.
const leaks = (renderings: readonly string[], patterns: readonly string[]) =>
  showsAny(renderings, patterns).length > 0;

it.effect.prop(
  "F4 descriptor close failures stay typed and hidden at the port and through Secrets",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const fs = model();
      const path = yield* pathOf(name);
      const secret = declare(name);
      const key = declareGenerated(name);
      const privateRoutes = settings([{ name, item: name, store: "file" }]).routes;
      const deps = Layer.mergeAll(fs.layer(), MemoryStore.recorder, MemoryStore.publicKeys);
      fs.hooks.quote = text;
      fs.hooks.failure = "close";
      const patterns = needles(wordValue(text));
      for (const writing of [false, true]) {
        if (writing) fs.entries.delete(path);
        else fs.put(path, text);
        const direct = Unify.unify(
          writing ? ports().generate(name, name, Signature.ed25519) : read(),
        );
        const portError = yield* direct.pipe(Effect.provide(deps), Effect.flip);
        expect(portError._tag).toBe("StoreFailed");
        expect(leaks(written(Errors.StoreFailed, portError), patterns)).toBe(false);
        const layer = Secrets.layer({
          stores: [FileStore.store],
          declared: [writing ? key : secret],
          settings: { routes: [], privateRoutes },
        }).pipe(Layer.provide(deps));
        const op = Unify.unify(
          writing ? generateAs(key, key.object) : fetchAs(secret, secret.object),
        );
        const routed = yield* op.pipe(Effect.provide(layer), Effect.flip);
        if (routed._tag !== "SecretsUnavailable")
          return expect.unreachable("expected SecretsUnavailable");
        expect(routed.reason._tag).toBe("StoreFailed");
        expect(leaks(written(Errors.SecretsUnavailable, routed), patterns)).toBe(false);
        expect(fs.entries.has(path)).toBe(!writing);
      }
    }),
  { arbitrary: { runs: 6, seed: SEED } },
);

it.effect.prop(
  "F7 routed use keeps both public keys and records only successful uses without exposing private text",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const bytes = new TextEncoder().encode(text);
      for (const algorithm of Signature.all) {
        const fs = model();
        const secret = declare("transport/turn");
        const key = declareGenerated(name, algorithm);
        const declared = [secret, key];
        const privateRoutes = settings(
          declared.map((each) => ({ name: each.name, item: each.name, store: "file" })),
        ).routes;
        const deps = Layer.mergeAll(fs.layer(true), MemoryStore.recorder, MemoryStore.publicKeys);
        const layer = Secrets.layer({
          stores: [FileStore.store],
          declared,
          settings: { routes: [], privateRoutes },
        }).pipe(Layer.provideMerge(deps));
        const path = yield* pathOf(name);
        const value = yield* pathOf(Name.SecretName.make(secret.name));
        fs.put(value, text);
        const active = new Set<string>();
        fs.hooks.observe = Effect.currentSpan.pipe(
          Effect.map((span) => {
            active.add(span.name);
          }),
          Effect.orDie,
        );
        const privateTexts = [...needles(wordValue(text))];
        const channels: Record<
          "facts" | "logs" | "spans" | "exits" | "errors" | "codecs",
          string[]
        > = { facts: [], logs: [], spans: [], exits: [], errors: [], codecs: [] };
        const remember = () => {
          const stored = fs.entries.get(path)?.text ?? "";
          const lines = stored
            .split("\\n")
            .slice(1, -1)
            .filter((line) => line.length >= 12 && !line.startsWith("-"));
          expect(lines.length > 0).toBe(true);
          for (const line of lines) privateTexts.push(...needles(wordValue(line)));
        };
        const fetch = fetchAs(secret, secret.object);
        const generate = generateAs(key, key.object);
        const rotate = rotateAs(key, key.object);
        const sign = signOwn(key, bytes);
        const success = Effect.gen(function* () {
          yield* fetch;
          const first = yield* generate;
          remember();
          const a = yield* sign;
          expect(yield* key.publicKey).toEqual(first);
          const second = yield* rotate;
          remember();
          const b = yield* sign;
          const keys = yield* key.publicKeys;
          expect(keys).toEqual([second, first]);
          expect(first.version).not.toBe(second.version);
          const signer = yield* Signer.Signer;
          expect(yield* signer.verify(first, a.signature, bytes)).toBe(true);
          expect(yield* signer.verify(second, b.signature, bytes)).toBe(true);
          expect([a.version, b.version]).toEqual([first.version, second.version]);
          expect([...active].sort()).toEqual([
            "secrets.fetch",
            "secrets.generate",
            "secrets.public-key",
            "secrets.public-keys",
            "secrets.rotate",
            "secrets.sign",
          ]);
          const recorded = yield* facts;
          expect(recorded.map((f) => f._tag)).toEqual([
            "Fetched",
            "Generated",
            "Signed",
            "Rotated",
            "Signed",
          ]);
          expect(recorded.slice(1).map((f) => f.version)).toEqual([
            first.version,
            first.version,
            second.version,
            second.version,
          ]);
          expect(recorded.every((f) => f.store === "file")).toBe(true);
          channels.facts.push(JSON.stringify(recorded));
          fs.put(path, "kalfa-key-v1\n" + text);
          yield* Effect.flip(sign);
          fs.hooks.quote = text;
          fs.hooks.failure = "stat";
          for (const op of [fetch, generate, rotate, sign, key.publicKey, key.publicKeys]) {
            const observed = yield* watched(Unify.unify(op));
            if (Exit.isSuccess(observed.exit)) return expect.unreachable("a failed store answered");
            const cause = observed.exit.cause;
            const error = Result.getOrUndefined(Cause.findError(cause));
            if (error?._tag !== "SecretsUnavailable")
              return expect.unreachable("expected SecretsUnavailable");
            channels.logs.push(...observed.logs);
            channels.spans.push(...observed.spans.map(spanText));
            channels.errors.push(Cause.pretty(cause));
            channels.codecs.push(...written(Errors.SecretsUnavailable, error));
            channels.exits.push(...writtenExit(Errors.SecretsUnavailable, observed.exit));
          }
          expect(yield* facts).toEqual(recorded);
        });
        const { exit, logs, spans } = yield* watched(success.pipe(Effect.provide(layer)));
        if (Exit.isFailure(exit)) return yield* Effect.failCause(exit.cause);
        expect(spans.map((span) => span.name)).toEqual(
          expect.arrayContaining([
            "secrets.fetch",
            "secrets.generate",
            "secrets.sign",
            "secrets.public-key",
            "secrets.rotate",
            "secrets.public-keys",
          ]),
        );
        channels.logs.push(...logs);
        channels.spans.push(...spans.map(spanText));
        channels.exits.push(JSON.stringify(exit));
        for (const [channel, rendered] of Object.entries(channels)) {
          expect(leaks(rendered, privateTexts), channel).toBe(false);
          for (const encode of [Base64.encode, Base64Url.encode, Hex.encode]) {
            expect(leaks([...rendered, encode(text)], privateTexts), channel).toBe(true);
          }
        }
      }
    }),
  { arbitrary: { runs: 2, seed: SEED }, timeout: 60_000 },
);
