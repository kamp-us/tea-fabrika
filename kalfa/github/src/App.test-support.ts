// What the laws of the App login share (ticket 1953): two throwaway RSA keys and one Ed25519 key made once per process, the app's
// declared signing keys and their proof keys, a memory Secrets world whose one store can be made to fail and counts each sign, a guard
// whose own error refuses a sign, the routes the laws call, the classes of the plan's generators, and the JWT checks. The stand-in for
// `fetch` and the recording tracer and logger are GitHubLive.test-support.ts's, shared with the live Layer's laws. Each law applies, to each value it draws, one made from it for every class, so every
// class is reached in every run.
import { generateKeyPairSync, type KeyObject, verify } from "node:crypto";
import * as Secrets from "@kalfa/secrets";
import * as MemoryStore from "@kalfa/secrets/memory";
import { Arbitrary, Context, Effect, Layer, Option, Predicate, Redacted, Ref, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import { between, IssuePayload, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { APP_INSTALLATIONS, CREATE_ISSUE, GET_REPO, INSTALLATION_TOKEN, ZEN } from "./Octokit.test-support.ts";

// ---- the keys: made once per process, never written to disk

/** A throwaway key pair of `node:crypto`. */
interface Pair {
  readonly publicKey: KeyObject;
  readonly privateKey: KeyObject;
}

const rsa = (): Pair => generateKeyPairSync("rsa", { modulusLength: 2048 });

/** The first RSA key, the second one that is put over it, and an Ed25519 key, which no App login signs with. */
export const PAIRS = { first: rsa(), second: rsa(), ed: generateKeyPairSync("ed25519") } as const;

/** A private key's PKCS#8 PEM text, hidden, as a person would put it in a store. */
const pem = (pair: Pair): Redacted.Redacted<string> =>
  Redacted.make(String(pair.privateKey.export({ type: "pkcs8", format: "pem" })));

// ---- the app's side: its declared keys and the proof keys of its permissions

/** The proof key of the test app's permission to sign with its App key, as `MaySignWith` is a real app's. */
export class MayAppSign extends Context.Service<MayAppSign, Secrets.Proof>()("@kalfa/github/test/MayAppSign") {}

/** The proof key of the test app's permission to sign with its Ed25519 key. */
export class MayEdSign extends Context.Service<MayEdSign, Secrets.Proof>()("@kalfa/github/test/MayEdSign") {}

/** The App key, as an app declares it: a given RSA key in the place `memory`. */
export const AppKey = Secrets.SigningKey.given("github/app-key", {
  algorithm: Secrets.Signature.rsaPkcs1v15Sha256,
  sign: MayAppSign,
  place: "memory",
});

/** An Ed25519 key, declared as the app declares any given key: the types refuse it as an App key, so a law forces it in. */
export const EdKey = Secrets.SigningKey.given("github/ed-key", {
  algorithm: Secrets.Signature.ed25519,
  sign: MayEdSign,
  place: "memory",
});

/** The App key's item in the store, and the Ed25519 key's. */
export const ITEM = "app-key";

export const ED_ITEM = "ed-key";

/** What the test guard fails a sign with: the `E` of a `SigningKey.Any`, an app's own refusal. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  object: Schema.String,
}) {}

/** The App key behind a test guard that refuses every sign with its own error, before Secrets is asked. */
export const refusing: Secrets.SigningKey.Any<Secrets.Signature.RsaPkcs1v15, MayAppSign, Refused> = {
  ...AppKey,
  sign: () => Effect.fail(new Refused({ object: AppKey.object })),
};

// ---- the store: the memory store's contents, behind a store that counts each sign and can be made to fail

/** Whether the store is down, and how many signs it was asked for. */
class StoreState extends Context.Service<
  StoreState,
  { readonly down: Ref.Ref<boolean>; readonly signs: Ref.Ref<number> }
>()("@kalfa/github/test/StoreState") {}

/** A store over the memory store's contents: it counts each sign it is asked for, and fails as a store that cannot answer while down. */
const counted = Secrets.Store.make({
  id: "counted",
  item: Schema.NonEmptyString,
  place: "memory",
  signs: {
    sign: (item: string, name, algorithm, bytes) =>
      Effect.gen(function* () {
        const state = yield* StoreState;

        yield* Ref.update(state.signs, (count) => count + 1);

        if (yield* Ref.get(state.down)) {
          return yield* new Secrets.StoreFailed({ cause: Redacted.make("the test store is down") });
        }

        return yield* MemoryStore.Contents.use((held) => held.sign(item, name, algorithm, bytes));
      }),
    current: (item: string, name, algorithm) => MemoryStore.Contents.use((held) => held.current(item, name, algorithm)),
  },
});

/** The keys read through Secrets' own `Signer`, as a person's put would read them. */
class Keys extends Context.Service<
  Keys,
  {
    readonly first: Secrets.Signer.PrivateKey;
    readonly second: Secrets.Signer.PrivateKey;
    readonly ed: Secrets.Signer.PrivateKey;
  }
>()("@kalfa/github/test/Keys") {}

const keys = Layer.effect(
  Keys,
  Effect.gen(function* () {
    const signer = yield* Secrets.Signer.Signer;
    const rsaKey = Secrets.Signature.rsaPkcs1v15Sha256;

    return {
      first: yield* signer.read(rsaKey, pem(PAIRS.first)),
      second: yield* signer.read(rsaKey, pem(PAIRS.second)),
      ed: yield* signer.read(Secrets.Signature.ed25519, pem(PAIRS.ed)),
    };
  }).pipe(Effect.orDie),
).pipe(Layer.provide(Secrets.Signer.layer));

const routes = Schema.decodeUnknownSync(Secrets.SecretsSettings.routes.schema)([
  { name: AppKey.name, store: "counted", item: ITEM },
  { name: EdKey.name, store: "counted", item: ED_ITEM },
]);

/**
 * The memory Secrets world: `Secrets` started for the two declared keys over the counting store, the memory contents (empty: a law puts
 * what its class needs), the recorder and what it recorded, the kept public keys, both proof keys, the store's state and the read keys.
 */
export const world = Secrets.Secrets.layer({
  stores: [counted],
  declared: [AppKey, EdKey],
  settings: { routes },
}).pipe(
  Layer.orDie,
  Layer.provideMerge(
    Layer.mergeAll(
      MemoryStore.layer(),
      MemoryStore.recorder,
      MemoryStore.publicKeys,
      Layer.succeed(MayAppSign, { object: AppKey.object }),
      Layer.succeed(MayEdSign, { object: EdKey.object }),
      Layer.effect(StoreState, Effect.all({ down: Ref.make(false), signs: Ref.make(0) }, { concurrency: "unbounded" })),
      keys,
    ),
  ),
);

/** Puts a read key at an item. */
export const putKey = (item: string, choose: (held: Keys["Service"]) => Secrets.Signer.PrivateKey) =>
  Effect.gen(function* () {
    const held = yield* Keys;

    yield* MemoryStore.Contents.use((contents) => contents.putKey(item, choose(held)));
  });

/** The first key at the App key's item: version 1. */
export const putFirst = putKey(ITEM, (held) => held.first);

/** Takes down the store, or brings it back. */
export const setDown = (down: boolean) => StoreState.use((state) => Ref.set(state.down, down));

/** How many signs the store was asked for. */
export const signsAsked = StoreState.use((state) => Ref.get(state.signs));

/** Every `Signed` fact the recorder holds, in order. */
export const signedFacts = MemoryStore.Recorded.use((recorded) => recorded.facts).pipe(
  Effect.map((facts) => facts.filter((fact) => Predicate.isTagged(fact, "Signed"))),
);

/** Every fact the recorder holds. */
export const allFacts = MemoryStore.Recorded.use((recorded) => recorded.facts);

// ---- the routes the laws call

/** A route sent as the App: the App's installations. */
export const AppRead = GitHub.route(APP_INSTALLATIONS, { auth: "app" });

/** A write sent as the App: an installation's token. */
export const AppWrite = GitHub.route(INSTALLATION_TOKEN, { auth: "app" });

/** A read and a write sent as the login. */
const LoginRead = GitHub.route(GET_REPO);

const LoginWrite = GitHub.route(CREATE_ISSUE, { payload: IssuePayload });

/** A read and a write sent as nobody. */
const NoneRead = GitHub.route(ZEN, { body: "text", auth: "none" });

const NoneWrite = GitHub.route(CREATE_ISSUE, { auth: "none", payload: IssuePayload });

const PARAMS = { owner: "o", repo: "r" } as const;

const ISSUE = { title: "t" } as const;

/** (g) A route of each auth, a GET and a POST, each with what it is sent as and the call that sends it. */
export const ROUTES = [
  { name: "g: login, a GET", auth: "login", route: GET_REPO, call: GitHub.call(LoginRead, { params: PARAMS }) },
  {
    name: "g: login, a POST",
    auth: "login",
    route: CREATE_ISSUE,
    call: GitHub.call(LoginWrite, { params: PARAMS, payload: ISSUE }),
  },
  { name: "g: app, a GET", auth: "app", route: APP_INSTALLATIONS, call: GitHub.call(AppRead, {}) },
  {
    name: "g: app, a POST",
    auth: "app",
    route: INSTALLATION_TOKEN,
    call: GitHub.call(AppWrite, { params: { installation_id: 1 } }),
  },
  { name: "g: none, a GET", auth: "none", route: ZEN, call: GitHub.call(NoneRead, {}) },
  {
    name: "g: none, a POST",
    auth: "none",
    route: CREATE_ISSUE,
    call: GitHub.call(NoneWrite, { params: PARAMS, payload: ISSUE }),
  },
] as const;

// ---- the classes of the plan's generators

/** What every App law draws once: the words, a time, a key's seed and the counts. */
export const appTexture = Arbitrary.all({
  digits: between(1, 99_999_999),
  client: word,
  marked: word,
  seconds: between(978_307_200, 4_102_444_799),
  millis: between(0, 499),
  marker: word,
  token: word,
  together: between(2, 8),
});

type AppTexture = typeof appTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Letters and digits of a drawn word, never empty. */
const plain = (text: string): string => `x${text.replace(/[^A-Za-z0-9]/gu, "")}`;

/**
 * (a) An App id of digits; a client id of `Iv23li` and letters and digits; a text with a quote, a backslash, a letter past ASCII and a
 * control character, which the claims' JSON must escape.
 */
export const appIds = (texture: AppTexture): ReadonlyArray<{ readonly name: string; readonly appId: string }> => [
  { name: "a: digits", appId: String(texture.digits) },
  { name: "a: a client id", appId: `Iv23li${plain(texture.client)}` },
  { name: "a: marks JSON escapes", appId: `"${texture.marked}\\é\u0001` },
];

/** (b) A time of whole seconds, and one with milliseconds of half a second or more, from 2001 to 2100. */
export const clocks = (texture: AppTexture): ReadonlyArray<{ readonly name: string; readonly millis: number }> => [
  { name: "b: whole seconds", millis: texture.seconds * 1000 },
  { name: "b: milliseconds", millis: texture.seconds * 1000 + 500 + texture.millis },
];

/** (i) How long after the first token a second call is made, and whether that call must sign a new token. */
export const AGES = [
  { name: "i: at once", millis: 0, fresh: false },
  { name: "i: 1 s", millis: 1000, fresh: false },
  { name: "i: 7 min 59 s", millis: 479_000, fresh: false },
  { name: "i: 8 min", millis: 480_000, fresh: true },
  { name: "i: 9 min", millis: 540_000, fresh: true },
] as const;

/** (j) A marker in the App id: it is in the claims, so in the signed bytes. */
export const markedAppId = (texture: AppTexture): string => `Iv23li${plain(texture.marker)}mk`;

/** (h) A plain token of `token68` text, for a token login. */
export const plainToken = (texture: AppTexture): string => `ghp_${plain(texture.token)}`;

// ---- reading a JWT

/** The text of one base64url part, or `undefined` when it is no base64url. */
export const decodedText = (part: string): string | undefined =>
  Result.match(Base64Url.decode(part), {
    onFailure: () => undefined,
    onSuccess: (bytes) => new TextDecoder().decode(bytes),
  });

/** The bytes of one base64url part, empty when it is no base64url. */
const decodedBytes = (part: string): Uint8Array =>
  Result.match(Base64Url.decode(part), { onFailure: () => new Uint8Array(), onSuccess: (bytes) => bytes });

/** A JWT's three parts, as written: the header, the claims, the signature. */
interface Jwt {
  readonly header: string;
  readonly claims: string;
  readonly signature: string;
}

/** The three parts of a JWT, or `undefined` when it is not three parts, or a part is empty (a JWT sent with no signature). */
export const jwtParts = (token: string): Jwt | undefined => {
  const [header, claims, signature, ...rest] = token.split(".");

  return header === undefined ||
    claims === undefined ||
    signature === undefined ||
    rest.length > 0 ||
    [header, claims, signature].includes("")
    ? undefined
    : { header, claims, signature };
};

/** Whether a part is unpadded base64url: letters, digits, `-` and `_`, and not empty. */
export const isBase64Url = (part: string): boolean => /^[A-Za-z0-9_-]+$/u.test(part);

/** Whether the signature verifies against a public key over the ASCII of the first two parts and the dot. */
export const verifiesWith = (jwt: Jwt, publicKey: KeyObject): boolean =>
  verify("sha256", new TextEncoder().encode(`${jwt.header}.${jwt.claims}`), publicKey, decodedBytes(jwt.signature));

/** Whether a token sent on the wire is a JWT whose signature verifies against the first key, the one the laws' stores hold. */
export const signedByFirst = (token: string | undefined): boolean => {
  const jwt = jwtParts(token ?? "");

  return jwt !== undefined && verifiesWith(jwt, PAIRS.first.publicKey);
};

/** The claims a JWT must hold for an App id at a time in milliseconds. */
export const claimsAt = (appId: string, millis: number) => {
  const now = Math.floor(millis / 1000);

  return { iat: now - 60, exp: now + 540, iss: appId };
};

/** The claims an App token holds: the three GitHub reads, and no other key. */
const Claims = Schema.fromJsonString(Schema.Struct({ iat: Schema.Int, exp: Schema.Int, iss: Schema.String }));

/** The claims a JWT holds, or `undefined` when they are no JSON, lack a claim, hold one of another kind or hold another key. */
export const claims = (jwt: Jwt): typeof Claims.Type | undefined =>
  Option.getOrUndefined(
    Schema.decodeUnknownOption(Claims)(decodedText(jwt.claims) ?? "", { onExcessProperty: "error" }),
  );

/** The forms a token is looked for in: the token, its signature part and its signed-bytes part, each as written and decoded. */
export const tokenParts = (token: string): ReadonlyArray<string> => {
  const jwt = jwtParts(token);

  if (jwt === undefined) {
    return [token];
  }

  return [token, jwt.signature, `${jwt.header}.${jwt.claims}`, jwt.claims, decodedText(jwt.claims) ?? ""];
};
