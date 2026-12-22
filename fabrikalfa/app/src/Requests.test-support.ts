// The request laws' world (D1 to D9 and D12 of the plan for ticket 3912): one draw gives each of the four bot asks, a GitHub that answers any of
// them as told, and what a law reads of a run. The whole route runs over a ledger with the real gate; a law hands the same ledger to each send.
import { createHmac } from "node:crypto";

import type * as GitHubTest from "@kalfa/github/test";
import { type RemoteLedger, Revision, TooBig, Unreachable } from "@kalfa/ledger";
import { Arbitrary, Deferred, Effect, Fiber, Redacted, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

import { gitData, routes as git } from "./commit-answers.test-support.ts";
import {
  APP_ID,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  GET_PULL_ROUTE,
  type Host,
  ISSUE_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  pull,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import * as Target from "./Target.ts";

/** One drawn scene: two askers with a token each, a repository, a number, a digest key, two request ids and the words of the contents. */
export const scene = Arbitrary.all({
  name: Law.askerName,
  other: Law.askerName,
  bearer: Law.token,
  otherBearer: Law.token,
  token: Law.token,
  hex: Law.token,
  key: Law.digestKey,
  otherKey: Law.digestKey,
  repository: Law.pick(Law.REPOSITORIES),
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
  word: Law.askerName,
  request: Law.requestId,
  otherRequest: Law.requestId,
}).pipe(
  Arbitrary.filter(
    (drawn) =>
      drawn.name !== drawn.other &&
      drawn.bearer !== drawn.otherBearer &&
      drawn.key !== drawn.otherKey &&
      drawn.request !== drawn.otherRequest,
  ),
);

export type Scene = typeof scene extends Arbitrary.Arbitrary<infer A> ? A : never;

export const KINDS = ["comment", "open", "close", "commit"] as const;

export type Kind = (typeof KINDS)[number];

/** The kinds whose unresolved write holds the next one on its target. */
export const HOLDING: ReadonlyArray<Kind> = ["close", "commit"];

/** An ask's JSON body. Its fields are in the order its schema writes them, which is the order the digest is taken over. */
export type Input = Schema.JsonObject;

/** The drawn text of every written field: letters with an accent in one code point, U+FFFD, and a mark no other text holds. */
const contentsOf = (drawn: Scene, field: string) =>
  `synthetic private ${field}-${drawn.word}-${drawn.hex.slice(0, 16)} caf\u00e9 \uFFFD`;

/** The bytes of the file a commit ask writes. */
export const fileOf = (drawn: Scene) => Buffer.from(contentsOf(drawn, "file"));

/** The commit ask's one repository: the only one a host commit takes. */
const COMMIT_REPOSITORY = "kamp-us/tea-fabrika";

/** Where an ask is sent: a commit's repository is fixed, the others' is drawn. */
const repositoryOf = (drawn: Scene, kind: Kind) =>
  kind === "commit" ? COMMIT_REPOSITORY : drawn.repository;

/** Each of the four asks of a scene, under `request`. */
export const inputOf = (drawn: Scene, kind: Kind, request: string = drawn.request): Input => {
  const on = { repository: drawn.repository, number: drawn.number };
  switch (kind) {
    case "comment":
      return { _tag: "CommentOnIssue", request, on, text: contentsOf(drawn, "text") };
    case "open":
      return {
        _tag: "OpenChangeRequest",
        request,
        repository: drawn.repository,
        source: `Work/${drawn.word}`,
        target: `Main-${drawn.word}`,
        title: contentsOf(drawn, "title"),
        description: contentsOf(drawn, "description"),
      };
    case "close":
      return { _tag: "CloseChangeRequest", request, on, note: contentsOf(drawn, "note") };
    case "commit":
      return {
        _tag: "CommitOnBranch",
        request,
        repository: COMMIT_REPOSITORY,
        on: {
          _tag: "OnBranch",
          branch: `fabrikalfa/try/${drawn.word}`,
          parent: `a${drawn.hex.slice(0, 39)}`,
        },
        changes: [
          [`private-path-${drawn.hex.slice(0, 16)}.txt`, fileOf(drawn).toString("base64")],
          [`private-gone-${drawn.hex.slice(0, 16)}.txt`, "absent"],
        ],
        message: contentsOf(drawn, "message"),
      };
  }
};

/** Every text of a scene that may leave in a request to GitHub and nowhere else. */
export const privateOf = (drawn: Scene): ReadonlyArray<string> => [
  ...["text", "title", "description", "note", "message", "file"].map((field) =>
    contentsOf(drawn, field),
  ),
  fileOf(drawn).toString("base64"),
  `private-path-${drawn.hex.slice(0, 16)}`,
  `private-gone-${drawn.hex.slice(0, 16)}`,
];

const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});

/** The one route of each kind that changes GitHub for good, whose answer a law breaks. */
const WRITES: { readonly [K in Kind]: string } = {
  comment: COMMENT_ROUTE,
  open: POST_PULL_ROUTE,
  close: CLOSE_PULL_ROUTE,
  commit: git.move,
};

export interface Options {
  /** Who may do what: everything for both askers, or nothing but the app's key fetch. */
  readonly allowed?: boolean;
  readonly host?: Host;
  /** How GitHub answers the write itself. `moved` is a branch another commit moved first: only a commit's write answers it. */
  readonly write?: "refused" | "lost" | "moved";
  /** How GitHub answers a close's note. */
  readonly note?: "refused" | "lost";
  /** GitHub's id for the repository under the asked path: another one once the path passed to another repository. */
  readonly repositoryId?: number;
  /** The relationships cannot be read. */
  readonly permissionsDown?: true;
  /** The digest key's binding: the drawn key when left out, else this value; an `undefined` value is no binding at all. */
  readonly digestKey?: { readonly value: unknown };
  readonly appKey?: "missing";
}

const askersOf = (drawn: Scene): ReadonlyArray<Law.Asker> => [
  { name: drawn.name, binding: Law.bindingOf(drawn.name), token: drawn.bearer },
  { name: drawn.other, binding: Law.bindingOf(drawn.other), token: drawn.otherBearer },
];

/** The world an ask of `kind` runs in, with a GitHub of its own that has seen nothing yet. */
export const world = (drawn: Scene, kind: Kind, options: Options = {}): World.World => {
  const repository = repositoryOf(drawn, kind);
  const askers = askersOf(drawn);
  const parent = `a${drawn.hex.slice(0, 39)}`;
  const fixture = {
    repository,
    number: drawn.number,
    source: `Work/${drawn.word}`,
    target: `Main-${drawn.word}`,
  };
  const commits = gitData({
    commits: [parent],
    branches: [
      [
        `fabrikalfa/try/${drawn.word}`,
        options.write === "moved" ? `d${drawn.hex.slice(0, 39)}` : parent,
      ],
    ],
    made: `c${drawn.hex.slice(0, 39)}`,
    files: [`private-gone-${drawn.hex.slice(0, 16)}.txt`],
  });
  const answers: ReadonlyArray<GitHubTest.Answer> = [
    ...Law.answers({
      appId: APP_ID,
      repository,
      installationToken: `ghs_law_${drawn.token}`,
      host: options.host ?? "good",
      ...(options.repositoryId === undefined ? {} : { repositoryId: options.repositoryId }),
    }),
    {
      route: ISSUE_ROUTE,
      reply: ({ params }) => json({ number: Number(params["issue_number"]) }),
    },
    {
      route: COMMENT_ROUTE,
      reply: () =>
        json(
          {
            id: drawn.number,
            html_url: `https://github.com/${repository}/issues/${drawn.number}#issuecomment-1`,
          },
          201,
        ),
    },
    { route: LIST_PULLS_ROUTE, reply: () => json([]) },
    { route: POST_PULL_ROUTE, reply: () => json(pull(fixture), 201) },
    { route: GET_PULL_ROUTE, reply: () => json(pull(fixture)) },
    { route: CLOSE_PULL_ROUTE, reply: () => json(pull({ ...fixture, state: "Closed" })) },
    ...commits.answers,
  ];
  const {
    GITHUB_APP_KEY,
    [Law.DIGEST_BINDING]: _,
    ...hashes
  } = Law.envOf(Law.keyAt(0).pkcs8, askers);
  const digestKey = options.digestKey ?? { value: drawn.key };

  return {
    file: Law.tomlOf({
      appId: APP_ID,
      askers,
      rows: [
        ...(options.allowed === false
          ? []
          : askers.flatMap((asker) =>
              Law.ACTIONS.map((action) => Law.holds(asker.name, action, repository)),
            )),
        Law.FETCHER,
      ],
    }),
    env: {
      ...hashes,
      ...(options.appKey === "missing" ? {} : { GITHUB_APP_KEY }),
      ...(digestKey.value === undefined ? {} : { [Law.DIGEST_BINDING]: digestKey.value }),
    },
    answers: answers.map((answer) => {
      const broken =
        answer.route === WRITES[kind]
          ? options.write
          : kind === "close" && answer.route === COMMENT_ROUTE
            ? options.note
            : undefined;
      return broken === undefined || broken === "moved"
        ? answer
        : {
            route: answer.route,
            reply: () => json({ message: "synthetic refusal" }, broken === "refused" ? 403 : 502),
          };
    }),
    ...(options.permissionsDown === undefined ? {} : { permissionsDown: true }),
  };
};

/** The signed request that carries `body`, a JSON value or its text, from the scene's first asker or its other one. */
export const signed = (drawn: Scene, body: unknown, from: "first" | "other" = "first") => ({
  method: "POST",
  authorization: `Bearer ${from === "first" ? drawn.bearer : drawn.otherBearer}`,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/** The writes of a run that GitHub saw: every request that changes something, the token's own mint and revoke left out. */
export const writes = (run: World.Run) =>
  run.seen.filter(({ route }) => Object.values(WRITES).includes(route));

/** The starts a ledger holds. */
export const starts = (run: World.Run) =>
  run.entries.filter(
    ({ stream, type }) => stream.startsWith(Target.PREFIX) && type === "WriteStarted",
  );

/** The starts and results a ledger holds, in order. */
export const attemptsOf = (run: World.Run) =>
  run.entries.filter(({ stream }) => stream.startsWith(Target.PREFIX));

const Requested = Schema.Struct({ ask: Schema.String, digest: Schema.String });

/** What the ledger keeps for one asker's request: its first entry, as JSON. */
export const requestedOf = (run: World.Run, asker: string, request: string) => {
  const found = run.entries.find(
    ({ stream, type }) =>
      stream === `fabrikalfa/requests/${asker}/${request}` && type === "Requested",
  );
  if (found === undefined) throw new Error("no Requested is kept for this request");
  return Schema.decodeUnknownSync(Requested)(found.body);
};

/** The refusal of a request, as the route writes it. */
export const refusal = (refused: string, more: object = {}) => ({ records: [], refused, ...more });

/**
 * Sends `request` and stops it for good while GitHub has the token's mint (`grant`) or the write itself (`write`) and no reply has come back.
 */
export const interrupted = (
  setup: World.World,
  request: World.RequestInput,
  at: "grant" | "write",
): Effect.Effect<World.Run> =>
  Effect.gen(function* () {
    const stalled = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    return yield* World.within(
      { ...setup, mapClient: stallAt(at, stalled, Deferred.await(release)) },
      () =>
        Effect.gen(function* () {
          const asking = yield* Effect.forkChild(World.requestIn(request));
          yield* Effect.raceFirst(Deferred.await(stalled), Effect.asVoid(Fiber.await(asking)));
          const stopping = yield* Effect.forkChild(Fiber.interrupt(asking), {
            startImmediately: true,
          });
          // A mint in flight is waited for, so its token can be revoked: the reply comes only once the ask is told to stop.
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(stopping);
        }),
      () => Effect.succeed({ status: 0, headers: [], body: "", failures: [] }),
    );
  });

/** Holds the reply of the token's mint or of a write until `release`, telling `stalled` that GitHub has the request. */
export const stallAt = (
  at: "grant" | "write",
  stalled: Deferred.Deferred<void>,
  release: Effect.Effect<unknown>,
): ((inner: HttpClient.HttpClient) => HttpClient.HttpClient) =>
  HttpClient.transform((reply, request) => {
    const path = new URL(request.url).pathname;
    const mint = path.endsWith("/access_tokens");
    const write = path.startsWith("/repos/") && request.method !== "GET";
    return (at === "grant" ? mint : write)
      ? Effect.tap(reply, () => Effect.andThen(Deferred.succeed(stalled, undefined), release))
      : reply;
  });

/** (d) One field changed, each in turn, and (f) each written text swapped for one that looks the same. */
export const changesOf = (drawn: Scene, kind: Kind): ReadonlyArray<readonly [string, Input]> => {
  const input = inputOf(drawn, kind);
  const elsewhere = drawn.repository === "o/r" ? "kamp-us/other" : "o/r";
  const on = { repository: drawn.repository, number: drawn.number };
  const alike = (field: string): ReadonlyArray<readonly [string, Input]> => {
    const text = String(input[field]);
    return [
      [`${field}: other words`, { ...input, [field]: `${text} and more` }],
      [
        `${field}: one accent as two code points`,
        { ...input, [field]: text.replace("\u00e9", "e\u0301") },
      ],
      [`${field}: a space at the end`, { ...input, [field]: `${text} ` }],
      [
        `${field}: a lone surrogate for U+FFFD`,
        { ...input, [field]: text.replace("\uFFFD", "\uD800") },
      ],
    ];
  };
  const target: ReadonlyArray<readonly [string, Input]> = [
    ["repository", { ...input, on: { ...on, repository: elsewhere } }],
    ["number", { ...input, on: { ...on, number: drawn.number + 1 } }],
  ];
  switch (kind) {
    case "comment":
      return [...target, ...alike("text")];
    case "close":
      return [...target, ...alike("note")];
    case "open": {
      const { description: _, ...bare } = input;
      return [
        ["repository", { ...input, repository: elsewhere }],
        ["source", { ...input, source: `Work/${drawn.word}-2` }],
        ["target", { ...input, target: `Main-${drawn.word}-2` }],
        ["description: absent", bare],
        ["description: empty", { ...input, description: "" }],
        ...alike("title"),
        ...alike("description"),
      ];
    }
    case "commit": {
      const branch = `fabrikalfa/try/${drawn.word}`;
      const parent = `a${drawn.hex.slice(0, 39)}`;
      const [path, gone] = [
        `private-path-${drawn.hex.slice(0, 16)}.txt`,
        `private-gone-${drawn.hex.slice(0, 16)}.txt`,
      ];
      const file = fileOf(drawn);
      const flipped = file.map((byte, at) => (at === file.length - 1 ? byte ^ 1 : byte));
      const asked = [path, file.toString("base64")];
      const removed = [gone, "absent"];
      const edit = (...changes: ReadonlyArray<Schema.Json>): Input => ({ ...input, changes });
      return [
        ["branch", { ...input, on: { _tag: "OnBranch", branch: `${branch}-2`, parent } }],
        [
          "parent",
          { ...input, on: { _tag: "OnBranch", branch, parent: `b${drawn.hex.slice(0, 39)}` } },
        ],
        ["file: one byte", edit([path, Buffer.from(flipped).toString("base64")], removed)],
        ["file: absent", edit([path, "absent"], removed)],
        ["path", edit(asked, [`${gone}.bak`, "absent"])],
        ["a change left out", edit(asked)],
        ...alike("message"),
      ];
    }
  }
};

/** Fails the appends of `type` that `fails` picks by their number from 1: before keeping, after keeping, or as too big. */
export const failing =
  (type: string, how: "Unreachable" | "TooBig" | "LostReply", fails: (n: number) => boolean) =>
  (inner: RemoteLedger["Service"]) => {
    let tries = 0;
    return Effect.succeed({
      ...inner,
      append: (stream, id, value, placement) =>
        Effect.suspend(() => {
          const append = inner.append(stream, id, value, placement);
          if (value.type !== type || !fails(++tries)) return append;
          if (how === "TooBig") return Effect.fail(new TooBig({ limit: 1, bytes: 2 }));
          const lost = Effect.fail(new Unreachable({ cause: Redacted.make("synthetic fault") }));
          return how === "LostReply" ? Effect.andThen(append, lost) : lost;
        }),
    } satisfies RemoteLedger["Service"]);
  };

/** The digest as the plan states it, from Node's own HMAC. */
export const nodeDigest = (key: string, asker: string, input: Input) =>
  createHmac("sha256", Buffer.from(key, "base64"))
    .update(JSON.stringify(["fabrikalfa bot write 1", asker, input]))
    .digest("hex");

// ---- one request sent again and again (N1 to N11 and N13 of the plan for ticket 4079)

/** A place in a run a law stops or holds it at: the run says it is there, and goes on once let go. */
export interface Hold {
  readonly stalled: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

export const hold: Effect.Effect<Hold> = Effect.all({
  stalled: Deferred.make<void>(),
  release: Deferred.make<void>(),
});

const waitAt = (at: Hold) =>
  Effect.andThen(Deferred.succeed(at.stalled, undefined), Deferred.await(at.release));

/** One append or one request to GitHub of a run: its number among them from 1, and its entry's type or its method and path. */
export type Pick = (n: number, what: string) => boolean;

/** The n-th append of entries of `type`. */
export const nth = (type: string, at = 1) => {
  let seen = 0;
  return (_: number, what: string) => what === type && ++seen === at;
};

/**
 * What happens to the entry a law picks: no try of it is kept (`unkept`), it is kept and every reply is lost (`unanswered`), it is kept and
 * the first reply is lost (`lost once`), or the run is held just before or just after it is kept.
 */
export type AppendFault =
  | "unkept"
  | "unanswered"
  | "lost once"
  | { readonly before: Hold }
  | { readonly after: Hold };

/** Breaks one append of a run, every try of it, and leaves the rest as they are. */
export const breakAppend =
  (pick: Pick, fault: AppendFault) =>
  (inner: RemoteLedger["Service"]): Effect.Effect<RemoteLedger["Service"]> => {
    let n = 0;
    let picked: string | undefined;
    let tries = 0;
    return Effect.succeed({
      ...inner,
      append: (stream, id, value, placement) =>
        Effect.suspend(() => {
          const append = inner.append(stream, id, value, placement);
          const entry = `${stream} ${id}`;
          if (picked === undefined && pick(++n, value.type)) picked = entry;
          if (picked !== entry) return append;
          tries += 1;
          const lost = Effect.fail(new Unreachable({ cause: Redacted.make("synthetic fault") }));
          if (fault === "unkept") return lost;
          if (fault === "unanswered") return Effect.andThen(append, lost);
          if (fault === "lost once") return tries === 1 ? Effect.andThen(append, lost) : append;
          return "before" in fault
            ? Effect.andThen(waitAt(fault.before), append)
            : Effect.tap(append, () => waitAt(fault.after));
        }),
    });
  };

/** Holds one request of a run, just before GitHub gets it or once GitHub has answered it. */
const holdRequest =
  (pick: Pick, at: { readonly before: Hold } | { readonly after: Hold }) =>
  (inner: HttpClient.HttpClient): HttpClient.HttpClient => {
    let n = 0;
    return HttpClient.transform(inner, (reply, request) =>
      Effect.suspend(() => {
        if (!pick(++n, `${request.method} ${new URL(request.url).pathname}`)) return reply;
        return "before" in at
          ? Effect.andThen(waitAt(at.before), reply)
          : Effect.tap(reply, () => waitAt(at.after));
      }),
    );
  };

/** How one send of a law's request goes: its world, and where its run breaks. */
export interface Sending extends Options {
  readonly append?: readonly [Pick, AppendFault];
  readonly http?: readonly [Pick, { readonly before: Hold } | { readonly after: Hold }];
  /** Another body than the ask's own. */
  readonly body?: Input;
}

/** The writes a full run of each ask sends, as GitHub sees them: a close is two. */
const SENDS: { readonly [K in Kind]: ReadonlyArray<RegExp> } = {
  comment: [/^POST \/repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/u],
  open: [/^POST \/repos\/[^/]+\/[^/]+\/pulls$/u],
  close: [
    /^PATCH \/repos\/[^/]+\/[^/]+\/pulls\/\d+$/u,
    /^POST \/repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/u,
  ],
  commit: [/^PATCH \/repos\/[^/]+\/[^/]+\/git\/refs\//u],
};

/** One ledger, one request of `kind`, and every request any send of it brought to GitHub, in order. */
export const room = (drawn: Scene, kind: Kind) =>
  Effect.gen(function* () {
    const ledger = yield* World.freshLedger;
    const wire: Array<string> = [];
    const record = (inner: HttpClient.HttpClient): HttpClient.HttpClient =>
      HttpClient.transform(inner, (reply, request) =>
        Effect.suspend(() => {
          wire.push(`${request.method} ${new URL(request.url).pathname}`);
          return reply;
        }),
      );
    const send = ({ append, http, body, ...options }: Sending = {}): Effect.Effect<World.Run> =>
      World.send(
        {
          ...world(drawn, kind, options),
          ledger,
          mapClient: (inner) =>
            http === undefined ? record(inner) : holdRequest(...http)(record(inner)),
          ...(append === undefined ? {} : { mapLedger: breakAppend(...append) }),
        },
        signed(drawn, body ?? inputOf(drawn, kind)),
      );
    const entries = (stream: string) =>
      ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect, Effect.orDie);
    const requestStream = `fabrikalfa/requests/${drawn.name}/${drawn.request}`;
    return {
      ledger,
      wire,
      send,
      /** Sends, and gives the run's fiber once it is at `at` or over. */
      sendUntil: (at: Hold, sending: Sending) =>
        Effect.gen(function* () {
          // Detached: a dead process is a run that is never let go, and nothing of it may run when the law ends.
          const running = yield* Effect.forkDetach(send(sending));
          yield* Effect.raceFirst(Deferred.await(at.stalled), Effect.asVoid(Fiber.await(running)));
          return running;
        }),
      /** What the ledger holds for the request, in order. */
      request: entries(requestStream),
      requestStream,
      /** The one permit kept, as JSON, or none. */
      permits: Effect.map(entries(requestStream), (all) =>
        all.flatMap(({ type, body }) =>
          type === "Permitted" ? [Schema.decodeUnknownSync(Holder)(body)] : [],
        ),
      ),
      /** The starts and results on every target, in order. */
      attempts: ledger.streams(Target.PREFIX).pipe(
        Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
        Stream.runCollect,
        Effect.orDie,
        Effect.map((all) => all.toSorted((a, b) => a.position - b.position)),
      ),
    };
  });

export type Room = Effect.Success<ReturnType<typeof room>>;

const Holder = Schema.Struct({ ask: Schema.String });

/** How often GitHub saw each write of `kind`, in the order a run sends them. */
export const sentOf = (kind: Kind, wire: ReadonlyArray<string>): ReadonlyArray<number> =>
  SENDS[kind].map((write) => wire.filter((each) => write.test(each)).length);

/** Each write of `kind` seen `times` times. */
export const each = (kind: Kind, times: number) => SENDS[kind].map(() => times);

const Body = Schema.fromJsonString(
  Schema.Struct({
    records: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
    refused: Schema.optionalKey(Schema.String),
    ask: Schema.optionalKey(Schema.String),
  }),
);

export const bodyOf = (run: World.Run) => Schema.decodeUnknownSync(Body)(run.body);

/** An answer with nothing of its own ask: its status, and its body without ask ids. */
export const bare = (run: World.Run) => {
  const { records, ...rest } = bodyOf(run);
  return [run.status, { ...rest, records: records.map((record) => ({ ...record, ask: "" })) }];
};

/** Sends, and interrupts the run once it is at `at`: what it was waiting for comes back only once it is told to stop. */
export const interruptAt = (on: Room, at: Hold, sending: Sending) =>
  Effect.gen(function* () {
    const running = yield* on.sendUntil(at, sending);
    const stopping = yield* Effect.forkChild(Fiber.interrupt(running), { startImmediately: true });
    yield* Deferred.succeed(at.release, undefined);
    yield* Fiber.join(stopping);
  });
