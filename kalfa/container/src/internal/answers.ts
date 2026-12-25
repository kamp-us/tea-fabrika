/**
 * This package's one reader of the container tool's JSON. A shape it does not know is a refusal. The shapes are the ones that
 * container 1.8.0 gave on a Mac, kept in `fixtures/container-1.8.0.json`.
 */
import { Effect, Predicate, Schema } from "effect";

import { type Found, Refused } from "../values.ts";

const read =
  <A>(shape: Schema.Codec<A, unknown>) =>
  (json: Uint8Array): Effect.Effect<A, Refused> =>
    Schema.decodeUnknownEffect(Schema.fromJsonString(shape))(new TextDecoder().decode(json)).pipe(
      Effect.mapError(
        () => new Refused({ reason: "failed", detail: "its JSON does not have the known shape" }),
      ),
    );

const Things = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    configuration: Schema.Struct({ labels: Schema.Record(Schema.String, Schema.String) }),
  }),
);

/** What `list`, `volume list` and `network list` answer. A container's, volume's or network's id is its name. */
export const things = (json: Uint8Array): Effect.Effect<ReadonlyArray<Found>, Refused> =>
  read(Things)(json).pipe(
    Effect.map((all) => all.map(({ id, configuration: { labels } }) => ({ name: id, labels }))),
  );

const Inspected = Schema.Tuple([
  Schema.Struct({
    configuration: Schema.Struct({
      /** What the container was made from. The image's name can move to another one, and this stays. */
      image: Schema.Struct({
        descriptor: Schema.Struct({
          digest: Schema.String.check(Schema.isPattern(/^sha256:[0-9a-f]{64}$/)),
        }),
      }),
      mounts: Schema.Array(
        Schema.Struct({
          /** One key, the kind of mount. A volume's holds the volume's name. */
          type: Schema.Record(Schema.String, Schema.Unknown),
          destination: Schema.String,
        }),
      ),
    }),
    status: Schema.Struct({
      state: Schema.String,
      networks: Schema.Array(
        Schema.Struct({
          network: Schema.String,
          ipv4Gateway: Schema.String.check(Schema.isPattern(/^\d{1,3}(\.\d{1,3}){3}$/)),
        }),
      ),
    }),
  }),
]);

/** What `inspect` answers for one container. A mount that is neither a named volume nor in memory has neither field. */
export const container = (json: Uint8Array) =>
  read(Inspected)(json).pipe(
    Effect.map(([{ configuration, status }]) => ({
      state: status.state,
      image: configuration.image.descriptor.digest,
      networks: status.networks,
      mounts: configuration.mounts.map(({ type, destination }) => {
        const [kind, ...more] = Object.keys(type);
        const { volume } = type;
        return {
          destination,
          tmpfs: kind === "tmpfs" && more.length === 0,
          volume:
            more.length === 0 && Predicate.hasProperty(volume, "name") ? volume.name : undefined,
        };
      }),
    })),
  );

/** The word `system status` has for the service. It says so with an exit code of 1 as well, and then the word is all. */
export const status = (json: Uint8Array): Effect.Effect<string, Refused> =>
  read(Schema.Struct({ status: Schema.String }))(json).pipe(Effect.map(({ status }) => status));

const Image = Schema.Tuple([
  Schema.Struct({
    configuration: Schema.Struct({ descriptor: Schema.Struct({ digest: Schema.String }) }),
  }),
]);

/** The digest of the one image `image inspect` was asked about. */
export const digest = (json: Uint8Array): Effect.Effect<string, Refused> =>
  read(Image)(json).pipe(Effect.map(([image]) => image.configuration.descriptor.digest));
