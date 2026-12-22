import { availableParallelism } from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import { failure } from "./BuildError.ts";

// Bound open files by the parallelism Node reports for this process.
export const parallel = { concurrency: availableParallelism() };
export const synchronous = Layer.merge(NodePath.layer, NodeCrypto.layerDigest);
export const services = Layer.merge(synchronous, NodeFileSystem.layer);
export const input = (cause: unknown) => failure("input", cause);

const names = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));
export const manifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.optional(Schema.NonEmptyString),
      dependencies: names,
      peerDependencies: names,
      optionalDependencies: names,
    }),
  ),
);
export const dependencies = (data: Effect.Success<ReturnType<typeof manifest>>) =>
  Object.keys({ ...data.dependencies, ...data.peerDependencies, ...data.optionalDependencies });

const encoder = new TextEncoder();
export const hash = (bytes: Uint8Array) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes)).pipe(
    Effect.catchDefect((cause) => Effect.fail(input(cause))),
  );
export const checksum = (value: unknown) => hash(encoder.encode(JSON.stringify(value)));
