/**
 * fabrikalfa's own Worker, and its Ledger object. The runbook is `.kalfa/runbooks/deploy-fabrikalfa.md`.
 *
 * **Details**
 *
 * Init reads two values, and Alchemy binds each on the Worker at deploy: `FABRIKALFA_COMMIT`, the commit it runs, which the package's
 * `deploy` script sets from `git rev-parse HEAD`, and `FABRIKALFA_SETTINGS`, the settings snapshot `alchemy.run.ts` takes from the settings
 * file. Init starts the settings from the snapshot and the relationship store from the settings, so a missing or malformed commit, a
 * snapshot that does not fit, or a row the model refuses fails the deploy before any upload.
 *
 * Each request gets the Worker's env and version, which Secrets' Cloudflare store reads the App's key from and the grant route reads the
 * askers' hashes and the digest key from. Every record goes to the app's one Ledger object, `Records`, over its stub, which runs the bot write gate
 * (`BotWriteGate.admissions`) on every append. `Records` stays an Alchemy class: it builds
 * `@kalfa/ledger/cloudflare`'s `layer` over the platform's own storage and answers `serve`'s promises through Alchemy's bridge, and the stub
 * reaches it through the platform's own namespace in the Worker's env, as an app on the platform's own tools does (ticket 3221).
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the Worker itself, which is handed its env and gives it to the request's layers (X1)
import * as Cloudflare from "@alchemy.run/cloudflare";
import { defaults } from "@kalfa/ledger";
import {
  type Calls,
  layer as ledgerLayer,
  serve as ledgerCalls,
  Reader,
  stub,
  Waker,
} from "@kalfa/ledger/cloudflare";
// oxlint-disable-next-line no-restricted-imports -- edge: the Worker gives the store its env and version, once per request (X1)
import * as CloudflareStore from "@kalfa/secrets/cloudflare";
import * as SecretsLedger from "@kalfa/secrets/ledger";
import { Config, Effect, Layer, Scope } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { FetchHttpClient, type HttpClient } from "effect/http";

import packageJson from "../package.json" with { type: "json" };
import * as BotWriteGate from "./BotWriteGate.ts";
import * as Grant from "./Grant.ts";
import * as LedgerWriter from "./LedgerWriter.ts";
import * as Relationships from "./Relationships.ts";
import * as Routes from "./Routes.ts";
import * as Settings from "./Settings.ts";

/** The binding name of the app's Ledger object: its class's name, under which Alchemy binds its namespace in the Worker's env. */
const RECORDS = "FabrikalfaLedger";

/** What the Ledger object answers through Alchemy's bridge, which runs Effects: each call an Effect of `serve`'s promise. A read's byte stream crosses as it is. */
type Served = {
  readonly [K in keyof Calls]: (
    call: Parameters<Calls[K]>[0],
  ) => Effect.Effect<Awaited<ReturnType<Calls[K]>>>;
};

/**
 * The app's Ledger object: every record, and Secrets' own facts, are kept here.
 *
 * @category resources
 */
export class Records extends Cloudflare.DurableObject<Records, Served>()(RECORDS) {}

/**
 * The Worker that answers fabrikalfa's routes.
 *
 * @category resources
 */
export class Fabrikalfa extends Cloudflare.Worker<Fabrikalfa, Record<never, never>, Records>()(
  "Fabrikalfa",
) {}

/** The name of the app's one Ledger object. */
const LEDGER = "fabrikalfa";

/** The name the Worker reads the Ledger as. The Worker never waits, so no wait of it is parked and no wake goes to it. */
const READER = "fabrikalfa-worker";

/** The Ledger object's Waker: fabrikalfa has no reader object, as its Worker never waits, so no wake goes out and this one reaches nobody. */
const nobody = Waker.layer(() => Effect.void);

/**
 * The Ledger object: the full Ledger on its own SQLite, the platform's storage under Alchemy's state, built once for its life, and the calls it answers.
 *
 * @category resources
 */
export const RecordsLive = Records.make(
  Effect.succeed(
    Effect.gen(function* () {
      const state = yield* Cloudflare.DurableObjectState;
      const built = yield* Layer.buildWithScope(
        ledgerLayer(state.raw, defaults, BotWriteGate.admissions).pipe(
          Layer.provide([nobody, BotWriteGate.layer]),
        ),
        yield* Scope.make(),
      ).pipe(Effect.orDie);
      const calls = yield* ledgerCalls.pipe(Effect.provide(built));
      const lifted = <A>(answer: () => Promise<A>) => Effect.promise(answer);
      const served: Served = {
        append: (call) => lifted(() => calls.append(call)),
        read: (call) => lifted(() => calls.read(call)),
        wait: (call) => lifted(() => calls.wait(call)),
        streams: (call) => lifted(() => calls.streams(call)),
      };

      return served;
    }),
  ),
);

/**
 * The platform's own namespace of the app's Ledger object, read from the Worker's env when a call is made: while Alchemy plans, there is no env.
 *
 * @category resources
 */
export const records = Effect.map(
  Cloudflare.WorkerEnvironment,
  (env): Parameters<typeof stub>[0] => ({
    getByName: (name) => env[RECORDS].getByName(name),
  }),
);

/**
 * The Worker's Init over the HTTP client GitHub is reached with: the real Worker's is `fetch`, and a test Worker's is a stand-in.
 *
 * @category resources
 */
export const program = (http: Layer.Layer<HttpClient.HttpClient>) =>
  Effect.gen(function* () {
    const { commit, wrap } = yield* LedgerWriter.start(packageJson);
    const snapshot = yield* Config.String("FABRIKALFA_SETTINGS");
    // The binding is declared here; the stub reaches the platform's own namespace.
    yield* Records.from(Fabrikalfa);

    const ledger = wrap(stub(yield* records, LEDGER).pipe(Layer.provide(Reader.layer(READER))));
    const version = yield* Cloudflare.Workers.VersionMetadata();

    // Built once, when the Worker starts: the settings, the store of their relationships, the ledger and the platform's services.
    const settings = Settings.fromSnapshot(snapshot);
    const started = yield* Layer.build(
      Layer.mergeAll(
        settings,
        Layer.unwrap(
          Effect.map(Settings.group, (values) => Relationships.layer(values.relationships)),
        ).pipe(Layer.provide(settings)),
        ledger,
        http,
        SecureRandom.layerWebCrypto,
        Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
      ).pipe(Layer.provideMerge(Digest.layerWebCrypto)),
    ).pipe(Effect.mapError(Settings.asConfigError));

    return {
      fetch: Effect.gen(function* () {
        const env = yield* Cloudflare.WorkerEnvironment;
        const worker = CloudflareStore.layer({ env, version: yield* version });
        const secrets = Layer.unwrap(
          Effect.map(Settings.group, (values) => Grant.secrets(values)),
        ).pipe(Layer.provide([SecretsLedger.layer, worker]));

        return yield* Routes.serve(commit).pipe(
          Effect.provide(Layer.merge(secrets, worker)),
          Effect.provide(started),
          // A route that fails or dies is the Worker's own fault: it answers 500 and holds nothing of the request.
          Effect.catchCause(() => Effect.succeed(Routes.failed)),
        );
      }),
    };
  }).pipe(Effect.provide(Layer.mergeAll(RecordsLive, Cloudflare.Workers.VersionMetadataBinding)));

export default Fabrikalfa.make(
  { name: "fabrikalfa", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  program(FetchHttpClient.layer),
);
