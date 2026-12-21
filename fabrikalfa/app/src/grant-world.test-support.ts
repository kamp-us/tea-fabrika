import * as GitHubTest from "@kalfa/github/test";
import {
  defaults,
  type Entry,
  type Failure,
  LedgerMiddleware,
  type Refusal,
  RemoteLedger,
  Revision,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { PermissionsUnavailable, RelationshipStore } from "@kalfa/permissions";
import { Secrets } from "@kalfa/secrets";
import * as CloudflareStore from "@kalfa/secrets/cloudflare";
import * as SecretsLedger from "@kalfa/secrets/ledger";
import { BuildStamp, buildLayer } from "@kalfa/telemetry/ledger";
import {
  Cause,
  Effect,
  Exit,
  Layer,
  Logger,
  Predicate,
  Redacted,
  References,
  Schema,
  Stream,
  Tracer,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import * as BotWriteGate from "./BotWriteGate.ts";
import { type Seen, seenBy } from "./github-answers.test-support.ts";
import * as Grant from "./Grant.ts";
import { Commit } from "./Health.ts";
import { type Action, type Asker, settingsLayer, windows } from "./laws.test-support.ts";
import { GrantRecord, type GrantRecord as Kept, STREAM } from "./Record.ts";
import * as Relationships from "./Relationships.ts";
import * as Routes from "./Routes.ts";
import * as Settings from "./Settings.ts";

/**
 * How a law's ledger fails: at the k-th append of the run, unreachable before keeping, refusing the entry as too big, or keeping it and
 * losing the reply (`LostReply`: the entry is kept, the caller sees `Unreachable`).
 */
export interface Breaks {
  readonly at: number;
  readonly as: "Unreachable" | "TooBig" | "LostReply";
}

/** One ask's world: the settings file's text, the Worker's env, GitHub's answers and the ledger's break, if any. */
export interface World {
  readonly file: string;
  readonly env: Readonly<Record<string, unknown>>;
  readonly answers: ReadonlyArray<GitHubTest.Answer>;
  readonly breaks?: Breaks;
  readonly mapLedger?: (inner: RemoteLedger["Service"]) => Effect.Effect<RemoteLedger["Service"]>;
  /** The relationships cannot be read, so no permission check can run. */
  readonly permissionsDown?: true;
  /** A ledger kept from an earlier run, so a law can reopen the project over what it kept. A fresh one when left out. */
  readonly ledger?: RemoteLedger["Service"];
  readonly mapClient?: (inner: HttpClient.HttpClient) => HttpClient.HttpClient;
}

/** What one run did: the answer, every entry the ledger kept, the records, what GitHub saw, the appends tried, the spans and the logs. */
export interface Run {
  readonly status: number;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly body: string;
  readonly entries: ReadonlyArray<Entry>;
  readonly records: ReadonlyArray<Kept>;
  readonly seen: ReadonlyArray<Seen>;
  readonly appends: number;
  readonly reads: number;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
  readonly failures: ReadonlyArray<string>;
}

/** A RemoteLedger that passes every call to `inner`, and fails the `breaks.at`-th append as told; it counts every append. */
const counted = (
  inner: RemoteLedger["Service"],
  breaks: Breaks | undefined,
  count: { n: number },
): RemoteLedger["Service"] => ({
  ...inner,
  append: (stream, id, entry, options) =>
    Effect.suspend(() => {
      count.n += 1;
      if (breaks === undefined || count.n !== breaks.at) {
        return inner.append(stream, id, entry, options);
      }
      if (breaks.as === "LostReply") {
        return Effect.andThen(
          inner.append(stream, id, entry, options),
          Effect.fail(new Unreachable({ cause: Redacted.make("the law lost the reply") })),
        );
      }
      const broken: Refusal | Failure =
        breaks.as === "Unreachable"
          ? new Unreachable({ cause: Redacted.make("the law broke the ledger") })
          : new TooBig({ limit: 1, bytes: 2 });
      return Effect.fail(broken);
    }),
});

const decodeBody = Schema.decodeUnknownSync(Schema.toCodecJson(GrantRecord));

const decodeRecord = (entry: Entry): Kept => decodeBody(entry.body);

/** Every entry the ledger holds, in the order it kept them across its streams. */
const everything = (ledger: RemoteLedger["Service"]) =>
  ledger.streams("").pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.runCollect,
    Effect.orDie,
    Effect.map((all) => all.toSorted((a, b) => a.position - b.position)),
  );

/** A ledger as the Worker's Ledger object keeps one: with the bot write gate, the one admission list `worker.ts` uses. */
export const freshLedger: Effect.Effect<RemoteLedger["Service"]> = Effect.provide(
  RemoteLedger,
  MemoryLedger.layer(defaults, BotWriteGate.admissions).pipe(Layer.provide(BotWriteGate.layer)),
);

/** What a program in the world may need. */
type Needs =
  | RemoteLedger
  | Effect.Services<typeof Settings.group>
  | RelationshipStore
  | Secrets.Secrets
  | CloudflareStore.WorkerVersion
  | HttpClient.HttpClient
  | Digest.Digest
  | Mac.Mac
  | SecureRandom.SecureRandom;

/** Runs `program` in `world`, under a recording tracer and logger, and gives what happened. */
export const within = <A>(
  world: World,
  program: () => Effect.Effect<A, never, Needs>,
  answer: (value: A) => Effect.Effect<Pick<Run, "status" | "headers" | "body" | "failures">>,
): Effect.Effect<Run> =>
  Effect.gen(function* () {
    const github = GitHubTest.httpClient(world.answers);
    const mapClient = world.mapClient;
    const client =
      mapClient === undefined
        ? github.layer
        : Layer.effect(
            HttpClient.HttpClient,
            HttpClient.HttpClient.use((http) => Effect.succeed(mapClient(http))),
          ).pipe(Layer.provide(github.layer));
    const count = { n: 0 };
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];
    const delegate = yield* Tracer.Tracer;
    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });
    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const memory = world.ledger ?? (yield* freshLedger);
    const observed = counted(memory, world.breaks, count);
    // Every append is stamped with the Worker's build, as `LedgerWriter.start` stamps it.
    const ledger = LedgerMiddleware.wrapRemote(BuildStamp).pipe(
      Layer.provide([
        Layer.succeed(RemoteLedger, yield* world.mapLedger?.(observed) ?? Effect.succeed(observed)),
        buildLayer({ revision: COMMIT, version: "0.0.0" }),
      ]),
    );
    const settings = settingsLayer(world.file);
    const reads = { n: 0 };
    const relationships = Layer.effect(
      RelationshipStore,
      Effect.map(Effect.service(RelationshipStore), (store) =>
        RelationshipStore.of({
          ...store,
          read: Effect.suspend(() => {
            reads.n += 1;
            return world.permissionsDown === true
              ? Effect.fail(
                  new PermissionsUnavailable({
                    reason: new Unreachable({ cause: Redacted.make("the law broke the store") }),
                  }),
                )
              : store.read;
          }),
        }),
      ),
    ).pipe(
      Layer.provide(
        Layer.unwrap(
          Effect.map(Settings.group, (values) => Relationships.layer(values.relationships)),
        ),
      ),
      Layer.provide(settings),
    );
    const worker = CloudflareStore.layer({ env: world.env, version: { id: "law-version" } });
    const secrets = Layer.unwrap(
      Effect.map(Settings.group, (values) => Grant.secrets(values)),
    ).pipe(Layer.provide([settings, SecretsLedger.layer, worker]), Layer.provide(ledger));

    const value = yield* program().pipe(
      Effect.provide(
        Layer.mergeAll(
          settings,
          relationships,
          ledger,
          secrets,
          worker,
          client,
          Digest.layerWebCrypto,
          SecureRandom.layerWebCrypto,
          Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
        ),
      ),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.orDie,
    );
    const answered = yield* answer(value);
    const entries = yield* everything(memory);

    return {
      ...answered,
      entries,
      records: entries
        .filter(
          (entry) =>
            entry.stream === STREAM && ["Decided", "Granted", "GrantFailed"].includes(entry.type),
        )
        .map((entry) => decodeRecord(entry)),
      seen: seenBy(github),
      appends: count.n,
      reads: reads.n,
      spans,
      logs,
    };
  });

const ORIGIN = "https://fabrikalfa.invalid";

/** The commit the Worker of every law runs. */
export const COMMIT = Commit.make("0123456789abcdef0123456789abcdef01234567");

export interface RequestInput {
  readonly method: string;
  readonly path?: string;
  readonly authorization?: string;
  readonly body?: string;
}

export const requestIn = (request: RequestInput) =>
  Routes.serve(COMMIT).pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request(`${ORIGIN}${request.path ?? "/grants"}`, {
          method: request.method,
          headers:
            request.authorization === undefined ? {} : { authorization: request.authorization },
          ...(request.body === undefined ? {} : { body: request.body }),
        }),
      ),
    ),
  );

export const responseOf = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.gen(function* () {
    const web = HttpServerResponse.toWeb(response);
    const body = yield* Effect.orDie(
      HttpClientResponse.fromWeb(HttpClientRequest.get(ORIGIN), web).text,
    );
    return { status: web.status, headers: [...web.headers.entries()], body, failures: [] };
  });

/** Sends one request to the grant route in `world`. */
export const send = (world: World, request: RequestInput): Effect.Effect<Run> =>
  within(world, () => requestIn(request), responseOf);

/** Runs `Grant.grant` itself as `asker`, so a stop's whole cause is seen: `failures` holds its `Cause.pretty`. */
export const grantDirect = (
  world: World,
  asker: Asker,
  wanted: { readonly repository: string; readonly actions: ReadonlyArray<Action> },
): Effect.Effect<Run> =>
  within(
    world,
    () =>
      Effect.exit(
        Grant.grant(
          Schema.decodeSync(Settings.AskerName)(asker.name),
          Schema.decodeUnknownSync(Grant.Wanted)(wanted),
        ),
      ),
    (exit) =>
      Effect.succeed({
        status: 0,
        headers: [],
        body:
          Exit.isSuccess(exit) && "records" in exit.value ? JSON.stringify(exit.value.records) : "",
        failures: Exit.isFailure(exit) ? [Cause.pretty(exit.cause)] : [],
      }),
  );

/** The text a span holds: its name, its attributes, its events, and the cause it ended with, if it failed. */
export const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
      ? Cause.pretty(span.status.exit.cause)
      : "",
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : JSON.stringify(value)}`,
    ),
    JSON.stringify(Predicate.hasProperty(span, "events") ? span.events : [], (_, each) =>
      Predicate.isBigInt(each) ? String(each) : each,
    ),
  ].join("\n");

/** Secret marks found in what the Worker exposed, excluding the stand-in's private wire log. */
export const leaks = (
  run: Run,
  marks: ReadonlyArray<string>,
  keyWindows?: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const shown = [
    ...run.spans.map(spanText),
    ...run.logs,
    ...run.entries.map((entry) => JSON.stringify(entry)),
    run.body,
    JSON.stringify(run.headers),
    ...run.failures,
  ];
  const matched = marks.filter((mark) => shown.some((text) => text.includes(mark)));
  return keyWindows !== undefined &&
    shown.some((text) => windows(text).some((window) => keyWindows.has(window)))
    ? [...matched, "App key fragment"]
    : matched;
};

/** Asks for a grant through the route as `asker`, with a JSON body of `wanted`. */
export const ask = (
  world: World,
  asker: Asker,
  wanted: { readonly repository: string; readonly actions: ReadonlyArray<Action> },
): Effect.Effect<Run> =>
  send(world, {
    method: "POST",
    authorization: `Bearer ${asker.token}`,
    body: JSON.stringify(wanted),
  });
