// P1, P1b, E1, P2, P3 and P4: what the package's own files say. It stands alone (decision on small libraries usable alone): it names no other package of
// this repository but `@kalfa/diagnostics`, for `NoteError`'s hidden cause, and it has three errors of its own, `FormatError`, `NoSharedVersion` and
// `NoteError`, with no `Unreachable` and no `TransportUnavailable` (a socket that cannot be reached is the socket Layer's `SocketError`, never Transport's word). The hello says `features`,
// and today's word `has` appears nowhere. The two Cloudflare entry points are loaded by `import()` inside the test, so a Cloudflare file that
// is not there fails its own laws and no other.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Effect, Predicate, Schema } from "effect";
import manifest from "../package.json" with { type: "json" };
import * as Root from "./index.ts";
import * as MemorySocket from "./MemorySocket.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const Manifest = Schema.Struct({
  name: Schema.String,
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optional(Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean }))),
  optionalDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

// The names are written in two halves so this file does not hold them whole.
const OTHERS = [`@kal${"fa"}/`, `@kam${"pus"}/`, `@tea-fab${"rika"}/`, `@dem${"lik"}/`];

const EXPORTS = [".", "./memory", "./cloudflare", "./cloudflare/memory", "./Settings", "./package.json"];

/** Alchemy's two packages: the test workers deploy through them, so they are dev dependencies, and nothing a user installs names them. */
const ALCHEMY = ["@alchemy.run/cloudflare", "alchemy"];

/** The platform's own types: named by the product's types, installed for this package's own checks at one exact version. */
const WORKERS_TYPES = "@cloudflare/workers-types";

// Plant: keep `alchemy` an optional peer; make the platform's types a range (`^5.20261027.1`); put them in the dependencies; drop
// `./cloudflare/memory` from the exports; point `./memory` at a file that is not there.
it("P1 scenario: the manifest names effect as the one peer with no peer settings, Alchemy's two packages as dev dependencies from the catalog, the platform's types as a dev dependency at an exact version, exports exactly the plan's list, and each export is a file", () => {
  const parsed = Schema.decodeUnknownSync(Manifest)(manifest);

  expect(parsed.optionalDependencies ?? {}, "no optional dependencies").toEqual({});
  expect(Object.keys(parsed.peerDependencies), "the one peer is effect").toEqual(["effect"]);
  expect(parsed.peerDependenciesMeta, "no peer settings").toBeUndefined();

  for (const name of ALCHEMY) {
    expect(parsed.devDependencies[name], `${name} is a dev dependency from the catalog`).toBe("catalog:");
    expect(Object.keys(parsed.dependencies ?? {}), `${name} is no dependency`).not.toContain(name);
  }

  expect(
    parsed.devDependencies[WORKERS_TYPES],
    "the platform's types are a dev dependency at an exact version",
  ).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(Object.keys(parsed.dependencies ?? {}), "the platform's types are no dependency").not.toContain(WORKERS_TYPES);
  expect(Object.keys(parsed.peerDependencies), "and no peer").not.toContain(WORKERS_TYPES);
  expect(Object.keys(parsed.exports).sort()).toEqual([...EXPORTS].sort());

  for (const [name, target] of Object.entries(parsed.exports)) {
    expect(
      existsSync(fileURLToPath(new URL(target, new URL("../", import.meta.url)))),
      `${name} is the file ${target}`,
    ).toBe(true);
  }
});

/** The packages of this repository the package may name, and how: `@kalfa/diagnostics` for `NoteError`'s hidden cause, and `@kalfa/config` for
 * the settings of `./Settings` (ticket 2069), each a workspace link. */
const DIAGNOSTICS = "@kalfa/diagnostics";

const CONFIG = "@kalfa/config";

const OWN = [DIAGNOSTICS, CONFIG];

// Plant: move `@kalfa/diagnostics` to the dev dependencies: the dependencies are not exactly the two, red; write `@kalfa/config` as a range
// (`^0.0.0`): red; add `@kalfa/github` to the dependencies: red; add a tea package (`@demlik/tea`) to the peers: red.
it("P1b scenario: the dependencies are exactly @kalfa/diagnostics and @kalfa/config as workspace links, and no other package of this repository and no tea package is named anywhere in the manifest", () => {
  const parsed = Schema.decodeUnknownSync(Manifest)(manifest);

  const names = [
    ...Object.keys(devOnly(parsed.devDependencies)),
    ...Object.keys(parsed.peerDependencies),
    ...Object.keys(parsed.dependencies ?? {}),
    ...Object.keys(parsed.optionalDependencies ?? {}),
    ...Object.keys(parsed.peerDependenciesMeta ?? {}),
  ];

  expect(
    parsed.dependencies ?? {},
    "the dependencies are Diagnostics and Configuration, linked in the workspace",
  ).toEqual({
    [DIAGNOSTICS]: "workspace:*",
    [CONFIG]: "workspace:*",
  });
  expect(
    names.filter((name) => !OWN.includes(name) && OTHERS.some((other) => name.startsWith(other))),
    "no other package of this repository and no tea package",
  ).toEqual([]);
  expect(
    Object.keys(parsed.peerDependencies).filter((name) => OWN.includes(name)),
    "and neither is a peer",
  ).toEqual([]);
});

const FORBIDDEN = ["Unreachable", "TransportUnavailable"];

/** Every name a module gives: its exports, and the members of each export that is an object or a class. */
const namesIn = (module: object): ReadonlyArray<string> =>
  Object.entries(module).flatMap(([name, value]) => [
    name,
    ...(Predicate.isObject(value) || Predicate.isFunction(value) ? Object.getOwnPropertyNames(value) : []),
  ]);

/** The exports that are error classes: a function whose instances are errors. */
const errorClasses = (module: object): ReadonlyArray<string> =>
  Object.entries(module)
    .filter(([, value]) => Predicate.isFunction(value) && value.prototype instanceof Error)
    .map(([name]) => name);

/** A module of the package that would not load: a fault of the file under test, so it fails the law that asked for it. */
class ModuleNotLoaded extends Schema.TaggedError<ModuleNotLoaded, { readonly brand: unique symbol }>()(
  "ModuleNotLoaded",
  { cause: Schema.Defect() },
) {}

const loaded = <A>(module: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise({ try: module, catch: (cause) => new ModuleNotLoaded({ cause }) }));

const cloudflare = Effect.all(
  [loaded(() => import("./cloudflare/index.ts")), loaded(() => import("./cloudflare/MemoryGateway.ts"))],
  { concurrency: "unbounded" },
);

// Plant: export a `challenge` helper from `Gateway.ts` and re-export it from the index; export the internal `Held` schema from the index; export a
// second name from `MemoryGateway.ts`; export a `route` helper from the index; export `AttachmentError`, or leave `Target` out (ticket 3223);
// (ticket 2069) leave `ConnectWait` out of the root.
it.effect(
  "P3 scenario: the root gives Stalled and ConnectWait beside today's names, the Cloudflare entry points give exactly the slices' exports, and no name of a route, a sign-in or a challenge",
  () =>
    Effect.gen(function* () {
      const [index, memory] = yield* cloudflare;

      expect(Object.keys(Root).sort(), "the root's names").toEqual(
        ["ConnectWait", "Format", "FormatError", "NoSharedVersion", "Stalled", "TraceState", "Transport"].sort(),
      );

      // The types `HeldSocket` and `Connection` have no value, so they are not here: `Gateway.types.test.ts` holds them.
      expect(
        Object.keys(index).sort(),
        "/cloudflare gives Gateway, Hibernation, serve, ConnectionId, CloseCode, CloseReason, NoteError, Tag and Target",
      ).toEqual([
        "CloseCode",
        "CloseReason",
        "ConnectionId",
        "Gateway",
        "Hibernation",
        "NoteError",
        "Tag",
        "Target",
        "serve",
      ]);
      expect(Object.keys(memory).sort(), "/cloudflare/memory gives make").toEqual(["make"]);

      for (const name of [...namesIn(index), ...namesIn(memory)]) {
        expect(name, `${name} names no route, no sign-in and no challenge`).not.toMatch(/route|sign.?in|challenge/i);
      }
    }),
);

// Plant: rename `FormatError` to `TransportUnavailable`; rename `NoteError` to `TransportUnavailable`; export an `Unreachable` class from `Format.ts`; export a
// `ConnectError` class from `Hello.ts`; add a `RefusedError` class to `Gateway.ts` and export it from the index; (ticket 2069) leave `Stalled`
// out of the root.
it.effect(
  "E1 scenario: no export or member of any of the four entry points is named Unreachable or TransportUnavailable, and FormatError, NoSharedVersion, NoteError and Stalled are the error classes",
  () =>
    Effect.gen(function* () {
      const [index, memory] = yield* cloudflare;
      const entries = [Root, MemorySocket, index, memory];

      for (const word of FORBIDDEN) {
        expect(entries.flatMap(namesIn), `no name is ${word}`).not.toContain(word);
      }

      expect(entries.flatMap(errorClasses).toSorted(), "the error classes of the package").toEqual(
        ["FormatError", "NoSharedVersion", "NoteError", "Stalled"].sort(),
      );
      expect(new Root.FormatError({ reason: "text" })._tag, "its tag").toBe("FormatError");
    }),
);

/** The product files of the package: every `.ts` file under `src`, tests and test support left out. */
const productFiles = (folder: URL): ReadonlyArray<URL> =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? productFiles(new URL(`${entry.name}/`, folder))
      : entry.name.endsWith(".ts") && !/\.test(-support|\.types|\.integration)?\.ts$/u.test(entry.name)
        ? [new URL(entry.name, folder)]
        : [],
  );

/** The text of a file with its comment lines taken out. */
const withoutComments = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/u.test(line))
    .join("\n");

/** The code blocks of a Markdown file. */
const codeBlocks = (text: string): string =>
  [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/gu)].map(([, code]) => code).join("\n");

// `has` as a key or a property: `has:`, `has?:`, `"has"` and `'has'`. A call like `Set.has(` is no key.
const HAS = /(^|[^\w.])has\s*\??\s*:|["']has["']/u;

// Plant: add `has: Schema.Array(Schema.String)` to the hello value in `Hello.ts`.
it("P2 scenario: today's `has` appears nowhere: no key or property named has in a product file with its comments taken out, or in a code block of the README", () => {
  const files = productFiles(new URL("./", import.meta.url));
  expect(files.length > 0, "the product files are found").toBe(true);

  for (const file of files) {
    expect(HAS.test(withoutComments(readFileSync(file, "utf8"))), `${file.pathname}: no key named has`).toBe(false);
  }

  // The law is no empty promise: the hello's own file is there, and it says `features`.
  const hello = files.find((file) => file.pathname.endsWith("/Hello.ts"));
  expect(hello === undefined ? "" : withoutComments(readFileSync(hello, "utf8")), "Hello.ts says features").toMatch(
    /features\s*:/u,
  );

  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  expect(HAS.test(codeBlocks(readme)), "the README's code blocks: no key named has").toBe(false);
});

/** The module each import or export of a file names, with how it is written: `import type` or not. */
const importsOf = (text: string): ReadonlyArray<{ readonly from: string; readonly typeOnly: boolean }> =>
  [
    ...text.matchAll(
      /^\s*(import|export)(\s+type)?\b[^;]*?\bfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gmu,
    ),
  ].map((found) => ({ from: found[3] ?? found[4] ?? found[5] ?? "", typeOnly: found[2] !== undefined }));

/** A module of Alchemy's, or the platform's runtime module: neither may reach a product file. */
const banned = (from: string): boolean =>
  from === "alchemy" ||
  from.startsWith("alchemy/") ||
  from.startsWith("@alchemy.run/") ||
  from === "cloudflare:workers";

// P4. Plant: `import type { WebSocketAttachmentError } from "@alchemy.run/cloudflare"` back in `Gateway.ts`; `import * as cf from
// "@cloudflare/workers-types"` (a value import) in `Hibernation.ts`; `import { DurableObject } from "cloudflare:workers"` in `MemoryGateway.ts`.
it("P4 scenario: no product file imports Alchemy or cloudflare:workers, every import of the platform's types is import type, and the README's code blocks name no Alchemy module", () => {
  const files = productFiles(new URL("./", import.meta.url));
  expect(files.length > 0, "the product files are found").toBe(true);

  for (const file of files) {
    const imports = importsOf(withoutComments(readFileSync(file, "utf8")));

    expect(
      imports.filter(({ from }) => banned(from)).map(({ from }) => from),
      `${file.pathname}: no Alchemy module and no cloudflare:workers`,
    ).toEqual([]);
    expect(
      imports.filter(({ from, typeOnly }) => from === WORKERS_TYPES && !typeOnly).map(({ from }) => from),
      `${file.pathname}: the platform's types only by import type`,
    ).toEqual([]);
  }

  // The law is no empty promise: the gateway's Layer names the platform's types.
  expect(
    files.some((file) =>
      importsOf(withoutComments(readFileSync(file, "utf8"))).some(({ from }) => from === WORKERS_TYPES),
    ),
    "a product file names the platform's types",
  ).toBe(true);

  const readme = codeBlocks(readFileSync(new URL("../README.md", import.meta.url), "utf8"));
  expect(
    importsOf(readme)
      .filter(({ from }) => from === "alchemy" || from.startsWith("alchemy/") || from.startsWith("@alchemy.run/"))
      .map(({ from }) => from),
    "the README's code blocks name no Alchemy module",
  ).toEqual([]);
});

// P5 (ticket 2069). Plant: import `CONNECT_WAIT` from `Settings.ts` in `Ping.ts` (the core then loads config: red); import `@kalfa/config` in
// `Gateway.ts` (red).
it("P5 scenario: only src/Settings.ts imports @kalfa/config: no other product file, of the core or of /cloudflare, names it", () => {
  const files = productFiles(new URL("./", import.meta.url));

  const naming = files
    .filter((file) =>
      importsOf(withoutComments(readFileSync(file, "utf8"))).some(
        ({ from }) =>
          from === CONFIG || from.startsWith(`${CONFIG}/`) || from.endsWith("/Settings.ts") || from === "./Settings.ts",
      ),
    )
    .map((file) => file.pathname.slice(file.pathname.lastIndexOf("/src/") + 1));

  expect(naming, "the files that import @kalfa/config or the settings").toEqual(["src/Settings.ts"]);
});
