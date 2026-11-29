// The lint settings. `pnpm lint` runs them through oxlint-plugins/lint.ts.
// Generated once from the old .oxlintrc.json; edit it by hand from here on.
// Each import ban (one entry of a no-restricted-imports `paths` or `patterns` list) is written once,
// below, as a named constant, and each block lists the bans it needs by name. A block's list still
// replaces an earlier block's list whole, so a block names every ban its files keep.
import type { OxlintConfig } from "oxlint";

const radixUiColors = {
  name: "@radix-ui/colors",
  message: "Code never reaches a primitive: read a token. Only packages/fabrika-design/src/build/ imports Radix.",
};

const playwrightElectron = {
  name: "playwright",
  importNames: ["_electron"],
  message: "Launch a test window through apps/fabrika/test-window.ts.",
};

const playwrightTestElectron = {
  name: "@playwright/test",
  importNames: ["_electron"],
  message: "Launch a test window through apps/fabrika/test-window.ts.",
};

const radixUiColorsAny = {
  group: ["@radix-ui/colors/*"],
  message: "Code never reaches a primitive: read a token. Only packages/fabrika-design/src/build/ imports Radix.",
};

const nodeOsHomedir = {
  name: "node:os",
  importNames: ["homedir"],
};

const osHomedir = {
  name: "os",
  importNames: ["homedir"],
};

const nodeFsLstatLstatSync = {
  name: "node:fs",
  importNames: ["lstat", "lstatSync", "realpath", "realpathSync", "readlink", "readlinkSync"],
};

const fsLstatLstatSync = {
  name: "fs",
  importNames: ["lstat", "lstatSync", "realpath", "realpathSync", "readlink", "readlinkSync"],
};

const nodeFsPromisesLstatRealpath = {
  name: "node:fs/promises",
  importNames: ["lstat", "realpath", "readlink"],
};

const fsPromisesLstatRealpath = {
  name: "fs/promises",
  importNames: ["lstat", "realpath", "readlink"],
};

const effectPlatformNodeL8 = {
  group: [
    "@effect/platform-node",
    "@effect/platform-node/*",
    "node:fs",
    "node:fs/*",
    "@radix-ui/colors",
    "@radix-ui/colors/*",
  ],
  message: "L8: settings laws use an in-memory FileSystem, never a real file system. Radix tokens remain restricted.",
};

const decimalturnTomlPatch = {
  name: "@decimalturn/toml-patch",
  message: "L10 (T877): only settings/TomlParser.ts imports the TOML serializer. Edit through the Toml service.",
};

const tomlEslintParser = {
  name: "toml-eslint-parser",
  message:
    "L15 (T664): only settings/TomlParser.ts imports toml-eslint-parser. Read TOML through the settings module's Toml service.",
};

const reactUseState = {
  name: "react",
  importNames: ["useState"],
  message: "P14 L19: state lives in a tea machine, never useState (Elm first). Read it through tea's useRuntime.",
};

const anyOxlintPluginsPlantTs = {
  group: ["**/oxlint-plugins/plant.ts", "**/oxlint-plugins/plant"],
  message:
    "CI paths, law 20: only a test on the reader list in .github/ci/changes.mjs imports the exam's plant helper, so a comment-only change still runs it. Put the test on that list, and in the exemption override at the end of this file.",
};

const decimalturnTomlPatchAny = {
  group: ["@decimalturn/toml-patch/**"],
  message: "L10 (T877): only settings/TomlParser.ts imports the TOML serializer. Edit through the Toml service.",
};

const tomlEslintParserAny = {
  group: ["toml-eslint-parser/**"],
  message:
    "L15 (T664): only settings/TomlParser.ts imports toml-eslint-parser. Read TOML through the settings module's Toml service.",
};

const anySettingsTomlParserTs = {
  group: [
    "**/settings/TomlParser.ts",
    "**/settings/TomlParser",
    "@kampus/libfabrika/settings/TomlParser",
    "**/config/src/TomlParser.ts",
    "**/config/src/TomlParser",
    "@kalfa/config/TomlParser",
  ],
  message:
    "L15 (T664): only the settings module, its Node loader and start code in next/apps choose the TOML adapter. A machine never reads a settings file: it is handed its values.",
};

const kampusLibfabrikaCloudflare = {
  name: "@kampus/libfabrika/cloudflare",
  message:
    "Desk S2b L22: Tuval draws the window and runs in a tab; it never imports the brain's side of libfabrika. cloudflare/ and node/ are the platforms the brain runs on (layer-rules.json layers 9 and 10) and gateway/ is the brain's door. Reach the brain through the client/ module's window machine and the wire, and import only shapes and pure functions (client/, tezgah/, transport/).",
};

const kampusLibfabrikaNode = {
  name: "@kampus/libfabrika/node",
  message:
    "Desk S2b L22: Tuval draws the window and runs in a tab; it never imports the brain's side of libfabrika. cloudflare/ and node/ are the platforms the brain runs on (layer-rules.json layers 9 and 10) and gateway/ is the brain's door. Reach the brain through the client/ module's window machine and the wire, and import only shapes and pure functions (client/, tezgah/, transport/).",
};

const kampusLibfabrikaGateway = {
  name: "@kampus/libfabrika/gateway",
  message:
    "Desk S2b L22: Tuval draws the window and runs in a tab; it never imports the brain's side of libfabrika. cloudflare/ and node/ are the platforms the brain runs on (layer-rules.json layers 9 and 10) and gateway/ is the brain's door. Reach the brain through the client/ module's window machine and the wire, and import only shapes and pure functions (client/, tezgah/, transport/).",
};

const kampusLibfabrikaCloudflareAny = {
  group: [
    "@kampus/libfabrika/cloudflare/**",
    "@kampus/libfabrika/node/**",
    "@kampus/libfabrika/gateway/**",
    "**/libfabrika/src/cloudflare/**",
    "**/libfabrika/src/node/**",
    "**/libfabrika/src/gateway/**",
  ],
  message:
    "Desk S2b L22: Tuval draws the window and runs in a tab; it never imports the brain's side of libfabrika. cloudflare/ and node/ are the platforms the brain runs on (layer-rules.json layers 9 and 10) and gateway/ is the brain's door. Reach the brain through the client/ module's window machine and the wire, and import only shapes and pure functions (client/, tezgah/, transport/).",
};

const demlikTea = {
  name: "@demlik/tea",
  message:
    "T766 L2: the typecheck's port imports no @demlik/tea, so its own program (scripts/tsconfig.json) needs no duplicate-package allowance. Use Effect.",
};

const demlikTeaAny = {
  group: ["@demlik/tea/**"],
  message:
    "T766 L2: the typecheck's port imports no @demlik/tea, so its own program (scripts/tsconfig.json) needs no duplicate-package allowance. Use Effect.",
};

const anyInternalAny = {
  group: ["./*/internal/**", "../*/internal/**", "./../*/internal/**", "../../*/internal/**", "./../../*/internal/**"],
  message:
    "Nobody outside a module imports its internal/ (libfabrika has one folder per subject, and the rule file says who may import whom, rule 8). Import the module's front file.",
};

const ledgerAZAny = {
  // A front file of ledger/, PascalCase by the case override below. Its `internal/` is the
  // `internal/` entry's, so one import is reported once: oxlint reads a `!` in any group
  // as a pass for every group.
  group: ["../ledger/[A-Z]*", "./../ledger/[A-Z]*", "../../ledger/[A-Z]*", "./../../ledger/[A-Z]*"],
  message:
    "runtime/, access/ and gateway/ never import ledger/, two layers down (libfabrika has one folder per subject, and the rule file says who may import whom, rule 11): use the service of the module below, in its own words and errors.",
};

const anyObjectContractsImport = {
  group: ["**", "!alchemy", "!alchemy/**", "!@alchemy.run", "!@alchemy.run/**"],
  allowTypeImports: true,
  message: "Object contracts import only Alchemy values and erased types.",
};

const nodeModuleCreateRequire = {
  name: "node:module",
  importNames: ["createRequire"],
  message: "The Electron binary comes from test-window.ts.",
};

const kampusTuval = {
  name: "@kampus/tuval",
  message: "The inbox program imports only libfabrika; Tuval holds the tile store.",
};

const kampusTuvalAny = {
  group: ["@kampus/tuval/*", "**/tuval/**"],
  message: "The inbox program imports only libfabrika.",
};

const anySettingsRuntimeImportsOnly = { group: ["**", "!effect"], message: "SettingsRuntime imports only Effect." };

const effectLayerManagedRuntime = {
  name: "effect",
  importNames: ["Layer", "ManagedRuntime", "ScopedCache"],
  message: "A service file holds only its contract.",
};

const anySettingsContractsUse = {
  group: ["**", "!effect", "!./Start.ts", "!./Starts.ts", "!@kalfa/config/Snapshot", "!./Declarations.ts"],
  message: "Settings contracts use Effect and settings-owned types only.",
};

const electron = {
  group: [
    "electron",
    "electron/**",
    "node:*",
    "@types/node",
    "@types/node/**",
    "@types/electron",
    "@types/electron/**",
    "@types/web",
    "@types/web/**",
    "lib.dom",
    "lib.dom.*",
    "**/node/**",
    "**/electron/**",
    "**/cloudflare/**",
    "**/gateway/**",
    "cloudflare:*",
    "@cloudflare/**",
    "miniflare",
    "miniflare/**",
    "workerd",
    "wrangler",
  ],
  message:
    "P21 L11 and L12: desktop uses platform-free contracts, never gateway or platform types and implementations.",
};

const effectLayerP21 = {
  name: "effect",
  importNames: ["Layer"],
  message: "P21 L12: PersonCheck holds only its contract. Its Layer is a sibling file.",
};

const effectLayerP212 = {
  group: ["effect/Layer"],
  message: "P21 L12: the service contract imports no Layer implementation.",
};

const effectScheduleAScheduledJob = {
  name: "effect/Schedule",
  message: "A scheduled job wakes through its Process alarm.",
};

const effectScheduleAScheduledJob2 = {
  name: "effect",
  importNames: ["Schedule"],
  message: "A scheduled job wakes through its Process alarm.",
};

const kampusAnyQ8 = {
  group: ["@kampus/*", "@tea-fabrika/*"],
  message:
    "Q8 (testing, linting and formatting live in @kalfa/quality): @kalfa/quality reaches no product. It imports no @kampus or @tea-fabrika package; the repo's own values come in through its Settings, handed in at the edge.",
};

const anyNextAnyQ8 = {
  group: ["**/next/**", "**/packages/**", "**/.github/**"],
  message:
    "Q8 (testing, linting and formatting live in @kalfa/quality): @kalfa/quality imports no path into next/, packages/ or .github/. The repo's catalog and settings reach it as data, at the edge in .github/ci/plants.ts.",
};

const strykerMutatorAny = {
  group: ["@stryker-mutator/*"],
  message:
    "Q15 (testing, linting and formatting live in @kalfa/quality): importing @kalfa/quality/stryker loads no Stryker. Plant.ts and index.ts hold only schemas; the instrumenter and the runner load in node/MutantsStryker.ts.",
};

const kalfaAnyV3 = {
  group: ["@kalfa/*", "@kalfa/*/**"],
  message:
    "V3 (@kalfa/quality/vitest): what this folder ships imports no kalfa package, so a repo's tests stay light. Its laws may import the package by its own name.",
};

const nodeSqlite = {
  name: "node:sqlite",
  message:
    "V4 (@kalfa/quality/vitest): importing the root loads no native database module. Only TestDatabase.ts imports node:sqlite, and it is read through @kalfa/quality/vitest/TestDatabase.",
};

const sqlite = {
  name: "sqlite",
  message:
    "V4 (@kalfa/quality/vitest): importing the root loads no native database module. Only TestDatabase.ts imports node:sqlite, and it is read through @kalfa/quality/vitest/TestDatabase.",
};

const testDatabase = {
  group: ["./TestDatabase", "./TestDatabase.ts"],
  message:
    "V4 (@kalfa/quality/vitest): importing the root loads no native database module. TestDatabase is read through @kalfa/quality/vitest/TestDatabase, never from the root.",
};

const kalfaAnyO15 = {
  group: ["@kalfa/*", "@kalfa/*/**"],
  message:
    "O15 (@kalfa/quality/oxlint): what this folder ships imports no kalfa package, so any repo can load the entry point alone. Its laws may import the package by its own name.",
};

const anyOxlintPluginsAny = {
  group: ["**/oxlint-plugins/**"],
  message:
    "O15 (@kalfa/quality/oxlint): what this folder ships imports no path into oxlint-plugins/. The package carries its own copy of the helpers its rules share, in internal/Syntax.ts.",
};

const effectConsole = {
  name: "effect/Console",
  message:
    "D14 (@kalfa/diagnostics never prints): it reports through the Diagnostics service and the command that provides it prints.",
};

const effectStdio = {
  name: "effect/Stdio",
  message:
    "D14 (@kalfa/diagnostics never prints): it reports through the Diagnostics service and the command that provides it prints.",
};

const effectTerminal = {
  name: "effect/Terminal",
  message:
    "D14 (@kalfa/diagnostics never prints): it reports through the Diagnostics service and the command that provides it prints.",
};

const effectRuntimeD14 = {
  name: "effect/Runtime",
  message:
    "D14 (@kalfa/diagnostics never picks an exit code): Effect's Runtime picks the exit code of a program, and only the command that prints diagnostics runs one.",
};

const effectConsoleStdio = {
  name: "effect",
  importNames: ["Console", "Stdio", "Terminal"],
  message:
    "D14 (@kalfa/diagnostics never prints): it reports through the Diagnostics service and the command that provides it prints.",
};

const effectRuntimeD142 = {
  name: "effect",
  importNames: ["Runtime"],
  message:
    "D14 (@kalfa/diagnostics never picks an exit code): Effect's Runtime picks the exit code of a program, and only the command that prints diagnostics runs one.",
};

const effectPlatformNodeD14 = {
  name: "@effect/platform-node",
  message:
    "D14 (@kalfa/diagnostics never picks an exit code): the platform's runMain sets one, and only the command that prints diagnostics runs a program.",
};

const process = {
  name: "process",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const console = {
  name: "console",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const fs = {
  name: "fs",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const fsPromises = {
  name: "fs/promises",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const tty = {
  name: "tty",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const readline = {
  name: "readline",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const readlinePromises = {
  name: "readline/promises",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const childProcess = {
  name: "child_process",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const workerThreads = {
  name: "worker_threads",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const cluster = {
  name: "cluster",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const module = {
  name: "module",
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const nodeAnyD14 = {
  group: ["node:*", "node:*/**"],
  message:
    "D14 (@kalfa/diagnostics needs no Node module): it never prints, never picks an exit code and never touches the machine; a diagnostic is data.",
};

const effectPlatformNodeAnyD14 = {
  group: ["@effect/platform-node/**"],
  message:
    "D14 (@kalfa/diagnostics never picks an exit code): the platform's runMain sets one, and only the command that prints diagnostics runs a program.",
};

const kalfaAnyD13 = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**"],
  message:
    "D13 (@kalfa/diagnostics ranks below every other package): it imports no kalfa or repo package, so any of them can import it.",
};

const anyD13 = {
  group: ["../../**"],
  message: "D13 (@kalfa/diagnostics ranks below every other package): it imports no path out of its own folder.",
};

const effectPlatformNodeKalfaGitThe = {
  name: "@effect/platform-node",
  message: "@kalfa/git: the app provides the Node layer at the top, so this package never imports it.",
};

const effectVitestKalfaGitTest = {
  name: "@effect/vitest",
  message: "@kalfa/git: test tools load only in /test (the Test.ts files) and in test files.",
};

const vitestKalfaGitTest = {
  name: "vitest",
  message: "@kalfa/git: test tools load only in /test (the Test.ts files) and in test files.",
};

const fastCheckKalfaGitGenerators = {
  name: "fast-check",
  message: "@kalfa/git: generators use Effect's Arbitrary, so this package needs no fast-check.",
};

const nodeAnyKalfaGitImports = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
  ],
  message:
    "@kalfa/git imports no Node module, so it runs wherever the app joins a spawner (NodeServices.layer from @effect/platform-node at the top). Both spellings are refused: node:fs/promises and fs/promises.",
};

const effectProcessKalfaGitOnly = {
  group: ["effect/process", "effect/process/**"],
  message:
    "@kalfa/git: only ProcessRepository.ts spawns a process. Memory and the contract stay free of effect/process.",
};

const effectPlatformNodeAnyKalfaGitNo = {
  group: ["@effect/platform-node/**", "@effect/vitest/**", "vitest/**"],
  message: "@kalfa/git: no Node layer and no test tools in product files.",
};

const kalfaAnyKalfaGitImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**"],
  message:
    "@kalfa/git imports no other package of this repository (it ranks lowest, and each kalfa package stands alone).",
};

const anyNextAnyKalfaGitImports = {
  group: ["**/next/**", "../../**"],
  message: "@kalfa/git imports no path out of its own folder.",
};

const nodeAnyKalfaGitImports2 = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "!effect/process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
  ],
  message:
    "@kalfa/git imports no Node module, so it runs wherever the app joins a spawner (NodeServices.layer from @effect/platform-node at the top). Both spellings are refused: node:fs/promises and fs/promises.",
};

const effectPlatformNodeKalfaLedgerThe = {
  name: "@effect/platform-node",
  message: "@kalfa/ledger: the app provides the Node layer at the top, so this package never imports it.",
};

const effectVitestKalfaLedgerTest = {
  name: "@effect/vitest",
  message: "@kalfa/ledger: test tools load only in /test (the Test.ts files) and in test files.",
};

const vitestKalfaLedgerTest = {
  name: "vitest",
  message: "@kalfa/ledger: test tools load only in /test (the Test.ts files) and in test files.",
};

const fastCheckKalfaLedgerGenerators = {
  name: "fast-check",
  message: "@kalfa/ledger: generators use Effect's Arbitrary, so this package needs no fast-check.",
};

const fastSha256 = {
  name: "fast-sha256",
  message: "@kalfa/ledger: only EntryId.ts hashes (L2), so the one dependency is imported in one place.",
};

const nodeAnyKalfaLedgerImports = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
  ],
  message:
    "@kalfa/ledger imports no Node module, so it runs in a browser, a Worker and Node alike. Both spellings are refused: node:crypto and crypto.",
};

const opentelemetryAnyKalfaLedgerImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/ledger imports no Telemetry: its spans are made with Effect.fn (decision 0063).",
};

const effectProcessKalfaLedgerSpawns = {
  group: ["effect/process", "effect/process/**"],
  message: "@kalfa/ledger spawns no process.",
};

const effectPlatformAnyKalfaLedgerNo = {
  group: [
    "@effect/platform-*",
    "@effect/platform-*/**",
    "@effect/vitest/**",
    "vitest/**",
    "fast-check/**",
    "fast-sha256/**",
  ],
  message: "@kalfa/ledger: no platform package and no test tools in product files.",
};

const kalfaAnyKalfaLedgerImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "@demlik/**", "!@kalfa/diagnostics/Hidden"],
  message:
    "@kalfa/ledger imports `@kalfa/diagnostics/Hidden`, the hidden cause its failures hold, and no other package of this repository (it ranks just above Diagnostics, and each kalfa package stands alone).",
};

const anyNextAnyKalfaLedgerImports = {
  group: ["**/next/**", "../../**"],
  message: "@kalfa/ledger imports no path out of its own folder.",
};

const effectPlatformAnyKalfaLedgerNo2 = {
  group: ["@effect/platform-*", "@effect/platform-*/**", "@effect/vitest/**", "vitest/**", "fast-check/**"],
  message: "@kalfa/ledger: no platform package and no test tools in product files.",
};

const effectPlatformAnyKalfaLedgerNo3 = {
  group: ["@effect/platform-*", "@effect/platform-*/**", "fast-check/**", "fast-sha256/**"],
  message:
    "@kalfa/ledger: no platform package, and no test tool but the roots of `vitest` and `@effect/vitest` (the Test.ts file).",
};

const kampusAnyTheConfigEngine = {
  group: [
    "@kampus/*",
    "@kampus/**",
    "@tea-fabrika/*",
    "@tea-fabrika/**",
    "@kalfa/*",
    "@kalfa/**",
    "!@kalfa/diagnostics/Hidden",
    "!@kalfa/diagnostics/Diagnostic",
    "**/next/**",
  ],
  message:
    "The config engine imports no workspace package at runtime but `@kalfa/diagnostics/Hidden`, the hidden cause its errors hold, and `@kalfa/diagnostics/Diagnostic`, the shape its errors hand back as data (decision 0084 gave it Diagnostics); tests also take `@kalfa/diagnostics/Diagnostics` and `@kalfa/diagnostics/TestDiagnostics`, and keep only their test toolbox.",
};

const kampusAnyTheConfigEngine2 = {
  group: [
    "@kampus/*",
    "@kampus/**",
    "!@kampus/vitest",
    "!@kampus/vitest/**",
    "@tea-fabrika/*",
    "@tea-fabrika/**",
    "@kalfa/*",
    "@kalfa/**",
    "!@kalfa/diagnostics/Hidden",
    "!@kalfa/diagnostics/Diagnostic",
    "!@kalfa/diagnostics/Diagnostics",
    "!@kalfa/diagnostics/TestDiagnostics",
    "**/next/**",
  ],
  message:
    "The config engine imports no workspace package at runtime but `@kalfa/diagnostics/Hidden`, the hidden cause its errors hold, and `@kalfa/diagnostics/Diagnostic`, the shape its errors hand back as data (decision 0084 gave it Diagnostics); tests also take `@kalfa/diagnostics/Diagnostics` and `@kalfa/diagnostics/TestDiagnostics`, and keep only their test toolbox.",
};

const kampusAnyTheParserAdapter = {
  group: ["@kampus/*", "@kampus/**", "@tea-fabrika/*", "@tea-fabrika/**", "@kalfa/*", "@kalfa/**", "**/next/**"],
  message: "The parser adapter imports no workspace package.",
};

const kalfaAnyKalfaMarkdownImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message: "@kalfa/markdown imports no kalfa package and nothing of this repo (decision 0047): it is usable alone.",
};

const opentelemetryAnyKalfaMarkdownImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/markdown imports no Telemetry: its span is made with Effect.fn.",
};

const nodeAnyKalfaMarkdownTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/markdown takes text and does no IO: no Node module and no platform package.",
};

const kalfaAnyKalfaGithubImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message: "@kalfa/github imports no kalfa package and nothing of this repo (decision 0047): it is usable alone.",
};

const opentelemetryAnyKalfaGithubImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/github imports no Telemetry: its span is made with Effect.fn.",
};

const nodeAnyKalfaGithubTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/github takes values and does no IO: no Node module and no platform package.",
};

const httpAgentKalfaGithubTakes = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
    "!effect/http",
    "!effect/http/**",
  ],
  message:
    "@kalfa/github takes values and does no IO: no Node module, written without its node: prefix either. Effect's own `effect/http` is no Node module: the live Layer takes it.",
};

const octokitOpenapiTypes = {
  group: ["@octokit/openapi-types", "@octokit/openapi-types/**"],
  allowTypeImports: true,
  message: "@octokit/openapi-types has no JavaScript to load: import its `paths` with `import type`.",
};

const octokit = {
  group: [
    "octokit",
    "octokit/**",
    "@octokit/[!o]*",
    "@octokit/[!o]*/**",
    "@octokit/oauth-*",
    "@octokit/oauth-*/**",
    "@octokit/openapi",
    "@octokit/openapi/**",
    "@octokit/openapi-[!t]*",
    "@octokit/openapi-[!t]*/**",
    "@octokit/openapi-types-*",
    "@octokit/openapi-types-*/**",
    "openapi-typescript",
    "openapi-typescript/**",
  ],
  message: "@kalfa/github reads GitHub's description through @octokit/openapi-types only, as types.",
};

const kalfaAnySettingsTsImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**", "!@kalfa/config"],
  message:
    "Settings.ts imports `@kalfa/config`'s root and nothing else of ours: not its other entry points, not `@kalfa/secrets`, not `@kampus/vitest`, and nothing of this repo.",
};

const effectHttp = {
  group: ["effect/http", "effect/http/**"],
  message: "Settings.ts declares settings: it makes no request, so it takes no HTTP client.",
};

const gitHubTs = {
  group: ["./GitHub.ts", "./GitHubLive.ts", "./Login.ts", "./TestGitHub.ts", "./internal/**"],
  message:
    "Settings.ts is read alone, by an app that has not loaded the client: it imports no other file of the package.",
};

const httpAgentKalfaGithubTakes2 = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
  ],
  message: "@kalfa/github takes values and does no IO: no Node module, written without its node: prefix either.",
};

const kalfaAnyKalfaSecretsImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**", "!@kalfa/config", "!@kalfa/diagnostics/Hidden"],
  message:
    "@kalfa/secrets imports `@kalfa/config`'s root and `@kalfa/diagnostics/Hidden`, the hidden cause its errors hold, and nothing else of ours: not their other entry points, not another kalfa package, not `@kampus/vitest`, and nothing of this repo (decision 0047).",
};

const effectCrypto = {
  group: ["effect/crypto", "effect/crypto/**"],
  message:
    "@kalfa/secrets reaches Effect's crypto in src/Signer.ts and nowhere else: the rest of the package asks the `Signer` service for what it needs.",
};

const opentelemetryAnyKalfaSecretsImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/secrets imports no Telemetry: its span is made with Effect.fn.",
};

const nodeAnyKalfaSecretsTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/secrets takes values and does no IO: no Node module and no platform package.",
};

const httpAgentKalfaSecretsTakes = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
  ],
  message: "@kalfa/secrets takes values and does no IO: no Node module, written without its node: prefix either.",
};

const httpAgentKalfaSecretsTakes2 = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
    "!effect/crypto",
    "!effect/crypto/**",
  ],
  message: "@kalfa/secrets takes values and does no IO: no Node module, written without its node: prefix either.",
};

const kalfaAnyMemoryStoreTsIs = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message:
    "MemoryStore.ts is a store any app may swap for another: it imports no kalfa package at all, `@kalfa/config` included, and nothing of this repo (decision 0047).",
};

const effectVitestKalfaCodehostTest = {
  name: "@effect/vitest",
  message: "@kalfa/codehost: test tools load only in /test (CodeHostTest.ts) and in test files.",
};

const vitestKalfaCodehostTest = {
  name: "vitest",
  message: "@kalfa/codehost: test tools load only in /test (CodeHostTest.ts) and in test files.",
};

const effectVitestAnyKalfaCodehostTest = {
  group: ["@effect/vitest/**", "vitest/**"],
  message: "@kalfa/codehost: test tools load only in /test (CodeHostTest.ts) and in test files.",
};

const kalfaAnyKalfaCodehostImports = {
  group: [
    "@kalfa/**",
    "@kampus/**",
    "@tea-fabrika/**",
    "../../**",
    "!@kalfa/config",
    "!@kalfa/git/CommitId",
    "!@kalfa/git/Ref",
  ],
  message:
    "@kalfa/codehost imports `@kalfa/config`'s root, `@kalfa/git/CommitId` and `@kalfa/git/Ref`, and nothing else of ours: not their other entry points, not another kalfa package, not `@kampus/vitest`, and nothing of this repo (decision 0047).",
};

const opentelemetryAnyKalfaCodehostImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/codehost imports no Telemetry: its span is made with Effect.fn.",
};

const nodeAnyKalfaCodehostTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/codehost takes values and does no IO: no Node module and no platform package.",
};

const httpAgentKalfaCodehostTakes = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
  ],
  message: "@kalfa/codehost takes values and does no IO: no Node module, written without its node: prefix either.",
};

const kalfaAnyMemoryHostTsIs = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message:
    "MemoryHost.ts is a host any app may swap for another: it imports no kalfa package at all, `@kalfa/git` and `@kalfa/config` included, and nothing of this repo (decision 0047).",
};

const kalfaAnyCodeHostTestTsIs = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message:
    "CodeHostTest.ts is loaded by the runner of any host adapter: it imports no kalfa package at all, `@kalfa/git` and `@kalfa/config` included, and nothing of this repo (decision 0047).",
};

const effectVitestKalfaTransportTest = {
  name: "@effect/vitest",
  message: "@kalfa/transport: test tools load only in test files.",
};

const vitestKalfaTransportTest = {
  name: "vitest",
  message: "@kalfa/transport: test tools load only in test files.",
};

const fastCheckKalfaTransportGenerators = {
  name: "fast-check",
  message: "@kalfa/transport: generators use Effect's Arbitrary, so this package needs no fast-check.",
};

const nodeAnyKalfaTransportImports = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
    "assert/**",
    "async_hooks/**",
    "buffer/**",
    "child_process/**",
    "cluster/**",
    "console/**",
    "constants/**",
    "crypto/**",
    "dgram/**",
    "diagnostics_channel/**",
    "dns/**",
    "domain/**",
    "events/**",
    "fs/**",
    "http/**",
    "http2/**",
    "https/**",
    "inspector/**",
    "module/**",
    "net/**",
    "os/**",
    "path/**",
    "perf_hooks/**",
    "process/**",
    "punycode/**",
    "querystring/**",
    "readline/**",
    "repl/**",
    "stream/**",
    "string_decoder/**",
    "sys/**",
    "timers/**",
    "tls/**",
    "trace_events/**",
    "tty/**",
    "url/**",
    "util/**",
    "v8/**",
    "vm/**",
    "wasi/**",
    "worker_threads/**",
    "zlib/**",
  ],
  message:
    "@kalfa/transport imports no Node module, so it runs in a browser and in Node alike: the app joins a socket Layer at the top. Both spellings are refused: node:fs/promises and fs/promises.",
};

const effectPlatformAnyKalfaTransportImports = {
  group: ["@effect/platform-*", "@effect/platform-*/**"],
  message:
    "@kalfa/transport imports no platform package: the app provides the socket Layer (NodeSocket.layerWebSocket and its kin) at the top.",
};

const effectVitestAnyKalfaTransportNo = {
  group: ["@effect/vitest/**", "vitest/**", "fast-check/**"],
  message: "@kalfa/transport: no test tools in product files.",
};

const opentelemetryAnyKalfaTransportImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/transport imports no Telemetry: its span is made with Effect's own calls (decision 0063).",
};

const kalfaAnyKalfaTransportImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "@demlik/**"],
  message:
    "@kalfa/transport imports no other package of this repository and no tea package (it ranks lowest, and each kalfa package stands alone).",
};

const anyNextAnyKalfaTransportImports = {
  group: ["**/next/**", "../../**"],
  message: "@kalfa/transport imports no path out of its own folder.",
};

const alchemy = {
  group: ["alchemy", "alchemy/**", "@alchemy.run/**"],
  message: "L2: the core of @kalfa/transport imports no Alchemy. Only src/cloudflare/** reaches it.",
};

const cloudflareAnyL2 = {
  group: ["./cloudflare/**", "**/cloudflare/**"],
  message:
    "L2: the core of @kalfa/transport imports nothing from src/cloudflare/**: the Cloudflare entry points sit above the core.",
};

const nodeAnyKalfaTransportImports2 = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
    "assert/**",
    "async_hooks/**",
    "buffer/**",
    "child_process/**",
    "cluster/**",
    "console/**",
    "constants/**",
    "crypto/**",
    "dgram/**",
    "diagnostics_channel/**",
    "dns/**",
    "domain/**",
    "events/**",
    "fs/**",
    "http/**",
    "http2/**",
    "https/**",
    "inspector/**",
    "module/**",
    "net/**",
    "os/**",
    "path/**",
    "perf_hooks/**",
    "process/**",
    "punycode/**",
    "querystring/**",
    "readline/**",
    "repl/**",
    "stream/**",
    "string_decoder/**",
    "sys/**",
    "timers/**",
    "tls/**",
    "trace_events/**",
    "tty/**",
    "url/**",
    "util/**",
    "v8/**",
    "vm/**",
    "wasi/**",
    "worker_threads/**",
    "zlib/**",
    "!effect/http",
    "!effect/http/**",
  ],
  message:
    "@kalfa/transport imports no Node module, so it runs in a browser and in Node alike: the app joins a socket Layer at the top. Both spellings are refused: node:fs/promises and fs/promises.",
};

const kalfaAnyKalfaTransportImports2 = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "@demlik/**", "!@kalfa/diagnostics/Hidden"],
  message:
    "@kalfa/transport imports `@kalfa/diagnostics/Hidden`, the hidden cause of NoteError, in src/cloudflare/** alone, and no other package of this repository (it ranks just above Diagnostics, and each kalfa package stands alone).",
};

const alchemyRunCloudflareAny = {
  group: ["@alchemy.run/cloudflare/**"],
  importNames: ["RawWebSocket"],
  message:
    "L1: `RawWebSocket` is the platform's own socket type. A slot takes `HeldSocket`, Alchemy's wrapper, and never the raw one.",
};

const cloudflareAnyL1 = {
  group: [
    "cloudflare:*",
    "cloudflare:**",
    "@cloudflare/**",
    "miniflare",
    "miniflare/**",
    "workerd",
    "workerd/**",
    "wrangler",
    "wrangler/**",
    "@alchemy.run/cloudflare-runtime",
    "@alchemy.run/cloudflare-runtime/**",
  ],
  message:
    "L1: Cloudflare is reached only through Alchemy (`@alchemy.run/cloudflare`): no `cloudflare:*`, no `@cloudflare/**`, no miniflare, workerd, wrangler, and no Alchemy runtime package.",
};

const anyL2 = {
  group: ["../**", "!../index.ts", "!../MemorySocket.ts"],
  message: "L2: src/cloudflare/** reads the core only through `../index.ts` and `../MemorySocket.ts`.",
};

const internalJsonRpcAnyTheStreamFunctions = {
  group: ["./internal/jsonRpc*", "**/internal/jsonRpc*", "**/jsonRpc", "**/jsonRpc.ts"],
  message:
    "The stream functions and the hello call the format through `Format`, never the JSON-RPC frame's own writer: a test Layer replaces the format with no change to them.",
};

const internalJsonRpcAnyMemorySocketTsIs = {
  group: [
    "./internal/jsonRpc*",
    "**/internal/jsonRpc*",
    "**/jsonRpc",
    "**/jsonRpc.ts",
    "./Format.ts",
    "./Format",
    "**/Format.ts",
    "**/Format",
    "./Transport.ts",
    "./Transport",
    "**/Transport.ts",
    "**/Transport",
  ],
  message:
    "MemorySocket.ts is a socket and knows no format: it imports neither the JSON-RPC frame, Format.ts nor Transport.ts.",
};

const kalfaAnyKalfaPermissionsImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message:
    "@kalfa/permissions imports no kalfa package and nothing of this repo in this slice (decision 0047): it is usable alone.",
};

const opentelemetryAnyKalfaPermissionsImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/permissions imports no Telemetry: its spans are made with Effect's own.",
};

const nodeAnyKalfaPermissionsTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/permissions takes values and does no IO: no Node module and no platform package.",
};

const httpAgentKalfaPermissionsTakes = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
  ],
  message: "@kalfa/permissions takes values and does no IO: no Node module, written without its node: prefix either.",
};

const kalfaAnyKalfaProgramImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../**"],
  message:
    "@kalfa/program imports no kalfa package and nothing of this repo in this slice (decision 0047): it is usable alone.",
};

const opentelemetryAnyKalfaProgramImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/program imports no Telemetry: its spans are made with Effect's own.",
};

const effectCli = {
  group: ["effect/cli", "effect/cli/**", "effect/ai", "effect/ai/**"],
  message: "@kalfa/program is a core: it imports no command line and no model client (effect/cli, effect/ai).",
};

const demlikAnyL2 = {
  group: ["@demlik/**"],
  message: "L2 (T2126): only src/internal/** imports tea. A file beside the root names no @demlik package.",
};

const nodeAnyKalfaProgramTakes = {
  group: ["node:*", "node:*/**", "@effect/platform-*", "@effect/platform-*/**"],
  message: "@kalfa/program takes values and does no IO: no Node module and no platform package.",
};

const httpAgentKalfaProgramTakes = {
  group: [
    "_http_agent",
    "_http_agent/**",
    "_http_client",
    "_http_client/**",
    "_http_common",
    "_http_common/**",
    "_http_incoming",
    "_http_incoming/**",
    "_http_outgoing",
    "_http_outgoing/**",
    "_http_server",
    "_http_server/**",
    "_tls_common",
    "_tls_common/**",
    "_tls_wrap",
    "_tls_wrap/**",
    "assert",
    "assert/**",
    "assert/strict",
    "async_hooks",
    "async_hooks/**",
    "buffer",
    "buffer/**",
    "child_process",
    "child_process/**",
    "cluster",
    "cluster/**",
    "console",
    "console/**",
    "constants",
    "constants/**",
    "crypto",
    "crypto/**",
    "dgram",
    "dgram/**",
    "diagnostics_channel",
    "diagnostics_channel/**",
    "dns",
    "dns/**",
    "dns/promises",
    "domain",
    "domain/**",
    "events",
    "events/**",
    "fs",
    "fs/**",
    "fs/promises",
    "http",
    "http/**",
    "http2",
    "http2/**",
    "https",
    "https/**",
    "inspector",
    "inspector/**",
    "inspector/promises",
    "module",
    "module/**",
    "net",
    "net/**",
    "os",
    "os/**",
    "path",
    "path/**",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "perf_hooks/**",
    "process",
    "process/**",
    "punycode",
    "punycode/**",
    "querystring",
    "querystring/**",
    "readline",
    "readline/**",
    "readline/promises",
    "repl",
    "repl/**",
    "stream",
    "stream/**",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "string_decoder/**",
    "sys",
    "sys/**",
    "timers",
    "timers/**",
    "timers/promises",
    "tls",
    "tls/**",
    "trace_events",
    "trace_events/**",
    "tty",
    "tty/**",
    "url",
    "url/**",
    "util",
    "util/**",
    "util/types",
    "v8",
    "v8/**",
    "vm",
    "vm/**",
    "wasi",
    "wasi/**",
    "worker_threads",
    "worker_threads/**",
    "zlib",
    "zlib/**",
  ],
  message: "@kalfa/program takes values and does no IO: no Node module, written without its node: prefix either.",
};

const kalfaAnyKalfaProgramImports2 = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "../../../**"],
  message:
    "@kalfa/program imports no kalfa package and nothing of this repo in this slice (decision 0047): it is usable alone.",
};

const demlikAnyL22 = {
  group: ["@demlik/**", "!@demlik/tea", "!@demlik/tea/effect", "!@demlik/tea/mem"],
  message:
    "L2 (T2126): tea comes in by its root, @demlik/tea/effect and @demlik/tea/mem only, and by no other @demlik package.",
};

// The lint settings. `pnpm lint` runs them through oxlint-plugins/lint.ts, which fails on any
// diagnostic but advice: a fire of the five old advice rules in a folder a warn override at the end
// still names (a lint rule blocks wherever its code is clean).
export default {
  plugins: ["eslint", "typescript", "unicorn", "oxc", "react", "jsx-a11y", "vitest", "import", "promise"],
  // Custom rules, copied from the pipeline this repo rebuilds, and this repo's own. See
  // oxlint-plugins/README.md. After them, the anti-slop plugin's two plugins, as they ship (we use the anti-slop plugin as it ships, never our own copy of its rules):
  // their code sits unchanged in vendor/anti-slop/, and only the rules the owner took are on, each in
  // its own block at the end.
  jsPlugins: [
    "./oxlint-plugins/index.ts",
    { name: "anti-slop", specifier: "./vendor/anti-slop/src/index.ts" },
    { name: "anti-slop-effect", specifier: "./vendor/anti-slop/src/effect/index.ts" },
  ],
  // Each rule is named here, so a new oxlint release adds none on its own.
  categories: { correctness: "off" },
  options: { reportUnusedDisableDirectives: "error" },
  // `.claude/skills/*` are symlinks into `.agents/skills/`: walked there too, a file of `.agents/` is
  // read a second time outside its override, where an edge comment looks unused and fails.
  // `vendor/**` is code we take as it ships and never edit (we use the anti-slop plugin as it ships, never our own copy of its rules), so none of our rules read it.
  ignorePatterns: [
    "**/fixtures/**",
    "**/experiments/results/**",
    "unreachable-ledger.json",
    "agents-ledger.json",
    ".claude/**",
    "vendor/**",
  ],
  rules: {
    // These two block in every folder at zero (a lint rule blocks wherever its code is clean), a new folder included. An override near the
    // end sets them "warn" for today's frozen version only, and the dirty-folder lines come last.
    "fabrika/no-effect-promise": "error",
    "fabrika/no-raw-try-catch": "error",

    "fabrika/no-bare-tell": "error",
    // Decision 0097: no em dash and no real home folder path, in every file oxlint lints and, through
    // oxlint-plugins/tracked-text.ts, in every other tracked text file. Each `allow` list leaves out its own
    // rule only, and a whole run fails on an entry that matches no file with a hit, so a list only shrinks.
    // The em dash list: the patches hold upstream text, and the two compare diffs are recorded review vectors
    // with no escape syntax. The home path list: the rule's own test spells the shapes.
    "fabrika/no-em-dash": [
      "error",
      { allow: ["patches/**", "fixtures/review/compare-first.diff", "fixtures/review/compare-final.diff"] },
    ],
    "fabrika/no-home-path": ["error", { allow: ["oxlint-plugins/no-home-path.test.ts"] }],
    "fabrika/no-context-tag": "error",
    "fabrika/no-data-taggederror": "error",
    "fabrika/no-implicit-effect-concurrency": "error",
    "fabrika/no-numeric-duration": "error",
    // In next/'s test files, a law over real IO reads the test depth (the merge line runs only fast checks, and main's full run the slow ones); a law in memory keeps its
    // own count. The rule scopes itself to next/; oxlint-plugins/README.md has its false-alarm count.
    "fabrika/runs-from-depth": "error",
    "fabrika/no-throw-in-effect-gen": "error",
    "fabrika/no-type-assertions": "error",
    // P16: the package keeps its pure entry; a real window is always './window'.
    "fabrika/program-package-layout": "error",
    // P17a counted before enabling: 53 retired-door statements, 1 throwing saved decoder.
    // All inspected: app door code moves; runner's saved Cmd decode needs a typed result.
    "fabrika/door-is-library": "error",
    // A trusted lint rule replaces ours where it catches as much: this entry stands beside `fabrika/no-data-taggederror` and the Effect checker's
    // preferSchemaTaggedError, as extra cover for the value forms in every file oxlint lints. Ours
    // stays, since only it refuses `Data.TaggedError` in a type position. An override replaces a
    // rule's options, so every block that sets this rule writes the entry out again
    // (oxlint-plugins/plants.test.ts, L2).
    "eslint/no-restricted-properties": [
      "error",
      {
        object: "Data",
        property: "TaggedError",
        message:
          "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
      },
    ],
    "fabrika/outside-input-constructor": "error",

    // Where a Claude run's settings come from is said by `ownRules` alone, so its file is left
    // out below (experiment 155). So are tests: they write the options' shape to check it, and
    // none starts a live run.
    "fabrika/no-project-settings": "error",
    // A secret is read as a `Redacted`, never as a plain string from `process.env`.
    // Experiments are left out below: they are outside
    // this rule's first change, and README counts what it would find there.
    "fabrika/no-secret-env": "error",
    // `Redacted.value` only where a secret goes out. Each file left out below says why.
    "fabrika/no-redacted-value": "error",

    // Node runs the .ts files as they are, so a relative import names its file whole.
    "fabrika/use-import-extensions": "error",

    // An ignore comment names its rules and says why. It blocks, and an ignore comment cannot
    // silence it.
    "fabrika/no-bare-disable": "error",

    // A blank line between top-level statements and between class members (owner, 2026-11-09). `pnpm format` adds them.
    "fabrika/padding-line-between-statements": "error",

    // Braces on every if, else, for, while and do, even on one line (owner, 2026-11-09).
    "eslint/curly": ["error", "all"],
    "eslint/eqeqeq": ["error", "always", { null: "ignore" }],
    "eslint/no-fallthrough": ["error", { allowEmptyCase: true }],
    "eslint/no-labels": ["error", { allowLoop: true, allowSwitch: true }],
    "eslint/no-unused-vars": [
      "error",
      {
        args: "all",
        varsIgnorePattern: "^_",
        argsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
        destructuredArrayIgnorePattern: "^_",
        ignoreRestSiblings: true,
      },
    ],
    "eslint/no-use-before-define": [
      "error",
      {
        functions: false,
        classes: false,
        variables: false,
        enums: false,
        typedefs: false,
        ignoreTypeReferences: true,
      },
    ],
    "eslint/prefer-const": ["error", { ignoreReadBeforeAssign: true }],
    "typescript/ban-ts-comment": [
      "error",
      { "ts-ignore": true, "ts-expect-error": false, "ts-nocheck": false, "ts-check": false },
    ],
    "typescript/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
    "typescript/no-empty-object-type": "error",

    // `x!` throws away the compiler's proof.
    "typescript/no-non-null-assertion": "error",

    // Code never reaches a primitive (design language, call 3): it reads a token. Only the token
    // build imports Radix, so it is turned off for that folder alone below.
    // A test window is launched only through apps/fabrika/test-window.ts, which keeps it out of a
    // person's way (AGENTS.md, "Go easy on the machine"). On main before ticket 733, 3 of 3
    // `_electron` imports were real bypasses. An override replaces a rule's options, so every
    // override of this rule repeats the two `_electron` entries.
    "eslint/no-restricted-imports": [
      "error",
      {
        paths: [radixUiColors, playwrightElectron, playwrightTestElectron],
        patterns: [radixUiColorsAny],
      },
    ],

    "eslint/array-callback-return": ["error", { checkForEach: true }],
    "eslint/constructor-super": "error",
    "eslint/default-case-last": "error",
    "eslint/for-direction": "error",
    "eslint/getter-return": "error",
    "eslint/no-array-constructor": "error",
    "eslint/no-async-promise-executor": "error",
    "eslint/no-case-declarations": "error",
    "eslint/no-class-assign": "error",
    "eslint/no-compare-neg-zero": "error",
    "eslint/no-cond-assign": "error",
    "eslint/no-const-assign": "error",
    "eslint/no-constant-condition": "error",
    "eslint/no-constructor-return": "error",
    "eslint/no-control-regex": "error",
    "eslint/no-debugger": "error",
    "eslint/no-dupe-class-members": "error",
    "eslint/no-dupe-else-if": "error",
    "eslint/no-dupe-keys": "error",
    "eslint/no-duplicate-case": "error",
    "eslint/no-empty-character-class": "error",
    "eslint/no-empty-pattern": "error",
    "eslint/no-eval": "error",
    "eslint/no-ex-assign": "error",
    "eslint/no-extra-boolean-cast": "error",
    "eslint/no-extra-label": "error",
    "eslint/no-func-assign": "error",
    "eslint/no-global-assign": "error",
    "eslint/no-import-assign": "error",
    "eslint/no-inner-declarations": "error",
    "eslint/no-irregular-whitespace": "error",
    "eslint/no-label-var": "error",
    "eslint/no-lone-blocks": "error",
    "eslint/no-loss-of-precision": "error",
    "eslint/no-misleading-character-class": "error",
    "eslint/no-new-native-nonconstructor": "error",
    "eslint/no-nonoctal-decimal-escape": "error",
    "eslint/no-obj-calls": "error",
    "eslint/no-proto": "error",
    "eslint/no-prototype-builtins": "error",
    "eslint/no-regex-spaces": "error",
    "eslint/no-self-assign": "error",
    "eslint/no-self-compare": "error",
    "eslint/no-sequences": ["error", { allowInParentheses: false }],
    "eslint/no-setter-return": "error",
    "eslint/no-shadow-restricted-names": "error",
    "eslint/no-sparse-arrays": "error",
    "eslint/no-template-curly-in-string": "error",
    "eslint/no-this-before-super": "error",
    "eslint/no-unneeded-ternary": "error",
    "eslint/no-unreachable": "error",
    "eslint/no-unsafe-finally": "error",
    "eslint/no-unsafe-negation": "error",
    "eslint/no-unsafe-optional-chaining": "error",
    "eslint/no-unused-labels": "error",
    "eslint/no-unused-private-class-members": "error",
    "eslint/no-useless-backreference": "error",
    "eslint/no-useless-catch": "error",
    "eslint/no-useless-constructor": "error",
    "eslint/no-useless-escape": "error",
    "eslint/no-useless-rename": "error",
    "eslint/no-with": "error",
    "eslint/prefer-arrow-callback": "error",
    "eslint/prefer-exponentiation-operator": "error",
    "eslint/prefer-numeric-literals": "error",
    "eslint/prefer-object-has-own": "error",
    "eslint/prefer-regex-literals": "error",
    "eslint/prefer-rest-params": "error",
    "eslint/prefer-template": "error",
    "eslint/radix": "error",
    "eslint/require-yield": "error",
    "eslint/use-isnan": "error",
    "eslint/valid-typeof": "error",
    "jsx-a11y/alt-text": "error",
    "jsx-a11y/anchor-ambiguous-text": "error",
    "jsx-a11y/anchor-has-content": "error",
    "jsx-a11y/anchor-is-valid": "error",
    "jsx-a11y/aria-activedescendant-has-tabindex": "error",
    "jsx-a11y/aria-props": "error",
    "jsx-a11y/aria-proptypes": "error",
    "jsx-a11y/aria-role": "error",
    "jsx-a11y/aria-unsupported-elements": "error",
    "jsx-a11y/autocomplete-valid": "error",
    "jsx-a11y/click-events-have-key-events": "error",
    "jsx-a11y/heading-has-content": "error",
    "jsx-a11y/html-has-lang": "error",
    "jsx-a11y/iframe-has-title": "error",
    "jsx-a11y/img-redundant-alt": "error",
    "jsx-a11y/interactive-supports-focus": "error",
    "jsx-a11y/label-has-associated-control": "error",
    "jsx-a11y/lang": "error",
    "jsx-a11y/media-has-caption": "error",
    "jsx-a11y/mouse-events-have-key-events": "error",
    "jsx-a11y/no-access-key": "error",
    "jsx-a11y/no-aria-hidden-on-focusable": "error",
    "jsx-a11y/no-autofocus": "error",
    "jsx-a11y/no-distracting-elements": "error",
    "jsx-a11y/no-interactive-element-to-noninteractive-role": "error",
    "jsx-a11y/no-noninteractive-element-to-interactive-role": "error",
    "jsx-a11y/no-noninteractive-tabindex": "error",
    "jsx-a11y/no-redundant-roles": "error",
    "jsx-a11y/no-static-element-interactions": "error",
    "jsx-a11y/role-has-required-aria-props": "error",
    "jsx-a11y/role-supports-aria-props": "error",
    "jsx-a11y/scope": "error",
    "jsx-a11y/tabindex-no-positive": "error",
    "oxc/approx-constant": "error",
    "oxc/bad-min-max-func": "error",
    "oxc/misrefactored-assign-op": "error",
    "oxc/no-const-enum": "error",
    "react/button-has-type": "error",
    // An effect that reads a value but should not run when it changes reads it in a `useEffectEvent`.
    "react/exhaustive-deps": "error",
    "react/jsx-key": "error",
    "react/jsx-no-comment-textnodes": "error",
    "react/jsx-no-duplicate-props": "error",
    "react/jsx-no-script-url": "error",
    "react/jsx-no-target-blank": "error",
    "react/jsx-no-useless-fragment": "error",
    "react/no-danger": "error",
    "react/no-danger-with-children": "error",
    "react/no-namespace": "error",
    "react/no-render-return-value": "error",
    "react/no-string-refs": "error",
    "react/void-dom-elements-no-children": "error",
    "typescript/adjacent-overload-signatures": "error",
    "typescript/no-duplicate-enum-values": "error",
    "typescript/no-empty-interface": "error",
    "typescript/no-extra-non-null-assertion": "error",
    "typescript/no-misused-new": "error",
    "typescript/no-non-null-asserted-optional-chain": "error",
    "typescript/no-this-alias": "error",
    "typescript/no-unnecessary-type-constraint": "error",
    "typescript/no-unsafe-declaration-merging": "error",
    "typescript/no-useless-empty-export": "error",
    "typescript/prefer-function-type": "error",
    "typescript/prefer-literal-enum-member": "error",
    "typescript/prefer-namespace-keyword": "error",
    "unicorn/no-document-cookie": "error",
    "unicorn/no-instanceof-array": "error",
    "unicorn/no-static-only-class": "error",
    "unicorn/no-thenable": "error",
    "unicorn/no-useless-switch-case": "error",
    "unicorn/prefer-array-flat-map": "error",
    "unicorn/prefer-array-index-of": "error",
    "unicorn/prefer-date-now": "error",
    "unicorn/prefer-node-protocol": "error",
    "unicorn/prefer-number-properties": "error",
    "vitest/no-duplicate-hooks": "error",
    "vitest/no-focused-tests": "error",
    "vitest/no-identical-title": "error",
    "typescript/no-wrapper-object-types": "error",
    "typescript/no-unsafe-function-type": "error",

    // Each fired 0 times on the tree when it went on (lint audit, 2026-11-09). oxlint-plugins/plants.test.ts
    // plants a line for each, so a rule that stops working is seen.
    "eslint/no-constant-binary-expression": "error",
    "eslint/no-unassigned-vars": "error",
    "eslint/no-invalid-regexp": "error",
    "eslint/no-unreachable-loop": "error",
    "eslint/no-throw-literal": "error",
    "eslint/preserve-caught-error": "error",
    "eslint/no-implied-eval": "error",
    "eslint/no-new": "error",
    "eslint/no-extend-native": "error",
    "eslint/no-extra-bind": "error",
    "eslint/no-useless-call": "error",
    "eslint/no-caller": "error",
    "eslint/no-iterator": "error",
    "eslint/no-delete-var": "error",
    "eslint/no-empty-static-block": "error",
    "eslint/block-scoped-var": "error",
    "eslint/no-unexpected-multiline": "error",
    "eslint/no-new-wrappers": "error",
    "eslint/no-object-constructor": "error",
    "eslint/prefer-promise-reject-errors": "error",
    "eslint/symbol-description": "error",
    "eslint/no-var": "error",
    "eslint/no-return-assign": "error",
    "eslint/no-useless-computed-key": "error",
    "eslint/guard-for-in": "error",
    "eslint/default-param-last": "error",
    "eslint/yoda": "error",
    "oxc/missing-throw": "error",
    "oxc/const-comparisons": "error",
    "oxc/double-comparisons": "error",
    "oxc/erasing-op": "error",
    "oxc/bad-comparison-sequence": "error",
    "oxc/bad-char-at-comparison": "error",
    "oxc/bad-replace-all-arg": "error",
    "oxc/bad-match-all-arg": "error",
    "oxc/bad-object-literal-comparison": "error",
    "oxc/bad-array-method-on-arguments": "error",
    "oxc/number-arg-out-of-range": "error",
    "oxc/uninvoked-array-callback": "error",
    "oxc/only-used-in-recursion": "error",
    "oxc/bad-bitwise-operator": "error",
    "unicorn/no-unnecessary-await": "error",
    "unicorn/no-await-in-promise-methods": "error",
    "unicorn/no-single-promise-in-promise-methods": "error",
    "unicorn/no-invalid-fetch-options": "error",
    "unicorn/no-invalid-remove-event-listener": "error",
    "unicorn/no-useless-length-check": "error",
    "unicorn/prefer-set-size": "error",
    "unicorn/no-accessor-recursion": "error",
    "unicorn/no-empty-file": "error",
    "unicorn/no-instanceof-builtins": "error",
    "unicorn/no-negation-in-equality-check": "error",
    "unicorn/no-typeof-undefined": "error",
    "unicorn/prefer-optional-catch-binding": "error",
    "unicorn/prefer-string-slice": "error",
    "unicorn/prefer-includes": "error",
    "unicorn/prefer-regexp-test": "error",
    "unicorn/prefer-array-some": "error",
    "unicorn/prefer-array-flat": "error",
    "unicorn/prefer-math-min-max": "error",
    "unicorn/error-message": "error",
    "typescript/prefer-as-const": "error",
    "typescript/no-confusing-non-null-assertion": "error",
    "typescript/no-non-null-asserted-nullish-coalescing": "error",
    "typescript/no-require-imports": "error",
    "typescript/no-var-requires": "error",
    "typescript/no-namespace": "error",
    "typescript/triple-slash-reference": "error",
    "typescript/no-unnecessary-parameter-property-assignment": "error",
    "typescript/consistent-generic-constructors": "error",
    "typescript/consistent-type-assertions": "error",
    "typescript/unified-signatures": "error",
    "typescript/prefer-ts-expect-error": "error",
    "vitest/valid-describe-callback": "error",
    "vitest/valid-expect-in-promise": "error",
    "vitest/require-awaited-expect-poll": "error",
    "vitest/hoisted-apis-on-top": "error",
    "vitest/no-conditional-tests": "error",
    "vitest/no-disabled-tests": "error",
    "vitest/no-test-return-statement": "error",
    "vitest/no-mocks-import": "error",
    "import/no-self-import": "error",
    "import/no-absolute-path": "error",
    "import/first": "error",
    "import/no-mutable-exports": "error",
    "import/no-empty-named-blocks": "error",
    "import/no-named-default": "error",
    "import/no-amd": "error",
    "import/no-commonjs": "error",
    "import/no-webpack-loader-syntax": "error",
    "promise/no-multiple-resolved": "error",
    "promise/no-new-statics": "error",
    "promise/valid-params": "error",
    "promise/no-return-in-finally": "error",
    "promise/no-callback-in-promise": "error",
    "promise/no-promise-in-callback": "error",
    "react/error-boundaries": "error",
    "react/forward-ref-uses-ref": "error",
    "react/globals": "error",
    "react/hooks": "error",
    "react/iframe-missing-sandbox": "error",
    "react/incompatible-library": "error",
    "react/jsx-no-constructed-context-values": "error",
    "react/jsx-no-undef": "error",
    "react/jsx-props-no-spread-multi": "error",
    "react/no-deriving-state-in-effects": "error",
    "react/no-did-mount-set-state": "error",
    "react/no-did-update-set-state": "error",
    "react/no-direct-mutation-state": "error",
    "react/no-find-dom-node": "error",
    "react/no-is-mounted": "error",
    "react/no-this-in-sfc": "error",
    "react/no-unknown-property": "error",
    "react/no-unsafe": "error",
    "react/no-unstable-nested-components": "error",
    "react/no-will-update-set-state": "error",
    "react/set-state-in-render": "error",
    "react/static-components": "error",
    "react/use-memo": "error",
    "react/void-use-memo": "error",
    "react/memo-dependencies": "error",
    "react/capitalized-calls": "error",
    "react/style-prop-object": "error",
    "react/require-render-return": "error",
  },
  overrides: [
    {
      // No reduce callback or loop spreads its running result back into itself. An error, with
      // no warn line and no inline ignore: a hit is rewritten, or it goes to the owner. Today's app
      // keeps its hits and is not in `files`.
      files: ["next/**", "kalfa/**", ".agents/**", "oxlint-plugins/**", ".github/ci/**"],
      rules: { "oxc/no-accumulating-spread": "error" },
    },
    {
      // L5 plant: import homedir or a filesystem namespace to inspect inherited homes.
      files: ["scripts/vitest.setup.ts", "scripts/testhome.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              nodeOsHomedir,
              osHomedir,
              nodeFsLstatLstatSync,
              fsLstatLstatSync,
              nodeFsPromisesLstatRealpath,
              fsPromisesLstatRealpath,
              playwrightElectron,
              playwrightTestElectron,
              radixUiColors,
            ],
            patterns: [radixUiColorsAny],
          },
        ],
      },
    },
    {
      files: ["apps/fabrika/src/host/settings.laws.test.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [playwrightElectron, playwrightTestElectron],
            patterns: [effectPlatformNodeL8],
          },
        ],
      },
    },
    {
      // Test files and their support files: a `declare const` has no value at run time, and vitest runs the file.
      files: ["**/*.test.ts", "**/*.test-support.ts"],
      rules: { "fabrika/no-declare-in-tests": "error" },
    },
    {
      // Test files only: an `expect` that sits only inside an `if` may never run.
      // `!` is allowed here: a test that hits a missing value fails on its own. Shared law suites
      // (test files keep to the layers too) hold the laws their runner registers, so they are test files here too.
      files: [
        "**/*.test.ts",
        "next/packages/libfabrika/src/telemetry/RecordPartTest.ts",
        "next/programs/inbox/src/RunnerTest.ts",
      ],
      rules: {
        "fabrika/no-expect-in-if": "error",
        "typescript/no-non-null-assertion": "off",
        // Tests hold made-up secrets and read them back to check them.
        "fabrika/no-redacted-value": "off",
        // Tests write the options' shape to check it, and none starts a live run.
        "fabrika/no-project-settings": "off",
      },
    },
    {
      // In `packages/`, a `.ts` file's `use` or `useKey` is Effect's or vitest's,
      // not a hook: 19 of 19 fires there were false alarms. So hooks are checked in every window
      // file, and in `.ts` only where windows live.
      files: ["**/*.tsx", "apps/**/*.ts", "programs/**/*.ts"],
      rules: { "react/rules-of-hooks": "error" },
    },
    {
      // There is no JSX in a .ts file: its one `children` prop is what `createElement`'s types ask.
      files: ["**/*.tsx"],
      rules: { "react/no-children-prop": "error" },
    },
    {
      // The token build reads Radix's steps and writes them out as tokens (design foundations, PR 2).
      // It keeps the top level's `_electron` ban (ticket 733): an override replaces a rule's options.
      files: ["packages/fabrika-design/src/build/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [playwrightElectron, playwrightTestElectron],
          },
        ],
      },
    },
    {
      // `ownRules` is the one place that says where a Claude run's settings come from.
      files: ["packages/fabrika/src/agents/claude/rules.ts"],
      rules: { "fabrika/no-project-settings": "off" },
    },
    {
      // The bearer token as a WebSocket subprotocol: a browser socket sends no header.
      files: ["packages/fabrika/src/host/http.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // The door's secret in the ledger child's env, and in its locker file (mode 0600).
      files: ["packages/fabrika/src/host/local.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // The Worker's bindings: a one-way hash of the local secret, and GitHub's token.
      files: ["packages/fabrika/src/host/worker-options.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // A token's one-way hash, the only form the ledger keeps.
      files: ["packages/fabrika/src/host/door.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // A login's answer on the wire: the token goes to the one who logged in.
      files: ["packages/fabrika/src/host/durable-object.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // An SSH key file's text, handed to sshsig.ts's parser (which may import nothing, so it
      // takes a string) and kept from then on as a WebCrypto key that cannot be exported.
      files: ["packages/fabrika/src/host/signer.ts"],
      rules: { "fabrika/no-redacted-value": "off" },
    },
    {
      // Our own source exports by name, never by default. A default the platform loads, a
      // Cloudflare Worker's, is an inline edge on its one line, never an override here.
      files: ["next/**", "kalfa/**", "packages/**", "programs/**", "apps/**"],
      rules: { "import/no-default-export": "error" },
    },
    {
      // Tooling and config a tool loads by its default stay out of the named-exports rule. Only these: a platform
      // edge in our source is never listed here. `fixtures/` is in `ignorePatterns`, and
      // `oxlint-plugins/` and the top level's configs sit outside the globs above.
      files: [
        "**/vitest.config.ts",
        "**/rslib.config.ts",
        "**/stylelint.config.ts",
        "**/alchemy.run.ts",
        "**/scripts/**",
      ],
      rules: { "import/no-default-export": "off" },
    },
    {
      // The new version's exam rules (Tier 1, P2). They block from the start, and their fires on PR
      // 223's tree were read by hand (oxlint-plugins/README.md). An edge is one line under an edge
      // comment, which `edge-comment` holds to its shape (P35). No override below turns the two
      // edge rules off for a `next/` file that is not a test, and `edge-comment.test.ts` checks it.
      // The `.agents/` override below repeats this rule block: change both together
      // (`edge-comment.test.ts` checks they are equal).
      //
      // T664, L15: nothing imports the TOML parser but `settings/TomlParser.ts`, and no program or
      // window chooses the TOML adapter. An override replaces a rule's options, so the Radix entry
      // of the base rule is repeated here. next/apps and libfabrika's own overrides below replace
      // this rule there.
      files: ["next/**"],
      rules: {
        "fabrika/no-promises": "error",
        "fabrika/no-ledger-sql": "error",
        "fabrika/no-node-imports": "error",
        "fabrika/no-effect-run-outside-edge": "error",
        "fabrika/edge-comment": "error",
        "fabrika/effect-functions": "error",
        "fabrika/written-service-type": "error",
        "fabrika/no-cause-squash": "error",
        "fabrika/no-of": "error",
        // A question word is never a name. oxlint's own rule holds every name written as an
        // identifier; ours holds a quoted, computed or template key, which it does not decode.
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
        "fabrika/no-question-word-key": "error",
        "fabrika/no-hand-tag": "error",
        "fabrika/one-store-hook": "error",
        "fabrika/one-machine-per-file": "error",
        "fabrika/no-stage-word": "error",
        // p65: each import of a next/ file stays inside what its package lists and exports (a test that reads files as text declares its reads, and shape checks are lint rules).
        "fabrika/package-deps": "error",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // The config engine moved to kalfa/config (our tooling is a few @kalfa packages grouped by domain) keeps the next/** rule block below, as its own
      // override, so the next/** block stays exactly next/** (edge-config.test.ts reads it by that). The glob names no package, so a new package cannot be
      // left out of the kalfa rules: oxlint-plugins/config-blocks.test.ts (K1) holds that every kalfa package's product files are reached.
      files: ["kalfa/*/src/**", "kalfa/config/*.ts"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx"],
      rules: {
        "fabrika/no-promises": "error",
        "fabrika/no-ledger-sql": "error",
        "fabrika/no-node-imports": "error",
        "fabrika/no-effect-run-outside-edge": "error",
        "fabrika/edge-comment": "error",
        "fabrika/effect-functions": "error",
        "fabrika/written-service-type": "error",
        "fabrika/no-cause-squash": "error",
        "fabrika/no-of": "error",
        // A question word is never a name. oxlint's own rule holds every name written as an
        // identifier; ours holds a quoted, computed or template key, which it does not decode.
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
        "fabrika/no-question-word-key": "error",
        "fabrika/no-hand-tag": "error",
        "fabrika/one-store-hook": "error",
        "fabrika/one-machine-per-file": "error",
        "fabrika/no-stage-word": "error",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // kalfa/config's tests (@kalfa is our namespace for tooling packages, which live in kalfa/): the kalfa block's rules less the twelve next/'s tests set off, here so
      // every later override reaches them as it reaches next/'s tests. The edge rules are left unset.
      files: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx"],
      rules: {
        "fabrika/no-ledger-sql": "error",
        "fabrika/no-node-imports": "error",
        "fabrika/edge-comment": "error",
        "fabrika/written-service-type": "error",
        "fabrika/no-cause-squash": "error",
        "fabrika/no-of": "error",
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
        "fabrika/no-question-word-key": "error",
        "fabrika/no-stage-word": "error",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // p32 and p65, strict layers: the names of our own packages each part of next/ may import, as
      // written. `pnpm lint:layers` (code-graph, `layer-rules.json`) holds which part's files may
      // reach which; this holds the names, so it tells two front files of one module apart and
      // sees a stylesheet code-graph cannot place. A file's part is the first whose glob matches
      // it. next/apps is not judged, and a test only where its part has `tests`. Its own override,
      // so the `next/**` block above stays the `.agents/` block's twin.
      files: ["next/packages/**", "next/programs/**"],
      rules: {
        "fabrika/package-imports": [
          "error",
          {
            scope: "@kampus/",
            parts: [
              {
                // The test primitives (the shared test primitives live in one workspace package) sit below everything else of ours: none of our names,
                // and its tests name only the package itself.
                name: "test primitives",
                files: ["next/packages/vitest/**"],
                may: [],
                tests: ["@kampus/vitest"],
              },
              {
                // The library's shared suites and test kits: of our names, only the test primitives
                // (the shared test primitives live in one workspace package), which they read their case counts from, and their SQLite module, which opens
                // a test's file (ticket 1029). Its own tests stay as the library's part has them: macOS
                // matches these globs without case, so a `.test.ts` lands here.
                name: "library suites",
                files: ["next/packages/libfabrika/**/*Test.ts", "next/packages/libfabrika/**/*.test-support.ts"],
                may: ["@kampus/vitest", "@kampus/vitest/TestDatabase"],
                tests: ["@kampus/libfabrika", "@kampus/vitest"],
              },
              {
                // Every other file of the library package, wherever it sits: none of our names, so
                // its code never imports the test primitives. Its tests name only the library itself
                // and the test primitives, so no file of it imports tuval, a program or the app.
                name: "library",
                files: ["next/packages/libfabrika/**"],
                may: [],
                tests: ["@kampus/libfabrika", "@kampus/vitest"],
              },
              {
                name: "desktop",
                files: ["next/packages/tuval/src/desktop/**"],
                may: ["@kampus/libfabrika"],
              },
              {
                // A window is a client (the note's T3): the library's root, transport's and the
                // window client's front files, and the design package's public names.
                name: "window",
                files: ["next/packages/tuval/src/window/**"],
                may: [
                  "@kampus/libfabrika",
                  "@kampus/libfabrika/transport",
                  "@kampus/libfabrika/transport/Answer",
                  "@kampus/libfabrika/transport/ClientKey",
                  "@kampus/libfabrika/transport/ClientRows",
                  "@kampus/libfabrika/transport/Hello",
                  "@kampus/libfabrika/transport/Link",
                  "@kampus/libfabrika/transport/Sshsig",
                  "@kampus/libfabrika/transport/Webauthn",
                  "@kampus/libfabrika/transport/Wire",
                  "@kampus/libfabrika/client/WindowMachine",
                  "@kampus/libfabrika/client/WindowStart",
                  "@kampus/libfabrika/client/Headless",
                  // Desk S2b: the window's key table and prefix router (each window runs the prefix key itself, with no network wait) and its side of tezgah
                  // (the desk is one platform-free core, and its own state is a process in the brain). Desk S2a and S4: tezgah's wire shapes and the one drawn geometry a
                  // window folds its layout with (a process never knows its screen size, and each window folds the layout to its own).
                  "@kampus/libfabrika/client/Keys",
                  "@kampus/libfabrika/client/Tezgah",
                  "@kampus/libfabrika/tezgah/Layout",
                  "@kampus/libfabrika/tezgah/Workspace",
                  "@kampus/libfabrika/tezgah/Fold",
                  "@kampus/fabrika-design",
                  "@kampus/fabrika-design/tokens.css",
                ],
              },
              { name: "dom", files: ["next/packages/tuval/src/dom/**"], may: [] },
              {
                // Its key signs transport's helloText, and its layers meet transport's contracts.
                name: "browser",
                files: ["next/packages/tuval/src/browser/**"],
                may: [
                  "@kampus/libfabrika/transport",
                  "@kampus/libfabrika/transport/Answer",
                  "@kampus/libfabrika/transport/ClientKey",
                  "@kampus/libfabrika/transport/ClientRows",
                  "@kampus/libfabrika/transport/Hello",
                  "@kampus/libfabrika/transport/Link",
                  "@kampus/libfabrika/transport/Sshsig",
                  "@kampus/libfabrika/transport/Webauthn",
                  "@kampus/libfabrika/transport/Wire",
                ],
              },
              {
                // The menu bar signs what the door takes, so it also reaches coordination.
                name: "electron",
                files: ["next/packages/tuval/src/electron/**"],
                may: [
                  "@kampus/libfabrika/transport",
                  "@kampus/libfabrika/transport/Answer",
                  "@kampus/libfabrika/transport/ClientKey",
                  "@kampus/libfabrika/transport/ClientRows",
                  "@kampus/libfabrika/transport/Hello",
                  "@kampus/libfabrika/transport/Link",
                  "@kampus/libfabrika/transport/Sshsig",
                  "@kampus/libfabrika/transport/Webauthn",
                  "@kampus/libfabrika/transport/Wire",
                  "@kampus/libfabrika/coordination",
                ],
              },
              { name: "headless", files: ["next/packages/tuval/src/headless/**"], may: [] },
              {
                // A program's window: its `.tsx` files, which `./window` exports
                // (fabrika/program-package-layout). Public names only.
                name: "program window",
                files: ["next/programs/*/src/**/*.tsx"],
                may: ["@kampus/libfabrika", "@kampus/tuval"],
              },
              {
                // A program's shared suites and test kits: what the box may import, and the test
                // primitives (the shared test primitives live in one workspace package), which they read their case counts from, with their SQLite module
                // (ticket 1029).
                name: "program suites",
                files: ["next/programs/*/src/**/*Test.ts", "next/programs/*/src/**/*.test-support.ts"],
                may: ["@kampus/libfabrika", "@kampus/vitest", "@kampus/vitest/TestDatabase"],
              },
              {
                // What the box loads: no tuval and no React. `pnpm lint:layers` refuses a box file
                // that imports a window file.
                name: "program",
                files: ["next/programs/**"],
                may: ["@kampus/libfabrika"],
              },
            ],
          },
        ],
      },
    },
    {
      // Desk S2b L22 (the plan's fifth amendment): Tuval never imports libfabrika's brain side. The
      // brain's side is what layer-rules.json puts there: `cloudflare/` (next-workers, layer 9) and
      // `node/` (next-node, layer 10), the platforms, and `gateway/` (next-door), the brain's door.
      // After next/**, since an override replaces options: this repeats that block's import bans.
      files: ["next/packages/tuval/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              kampusLibfabrikaCloudflare,
              kampusLibfabrikaNode,
              kampusLibfabrikaGateway,
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              kampusLibfabrikaCloudflareAny,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // Lead tooling under `.agents/` is held to `next/`'s rules, since agents read it and copy its
      // habits (lead tooling under .agents/ follows next/'s code rules). What it broke on the day it joined is in `agents-ledger.json`, which only
      // shrinks. This rule block is the `next/**` block above, repeated: change both together.
      // `fabrika/no-stage-word` reads only `next/` paths (a running copy of fabrika is an instance, never a stage), so lead tooling keeps the word
      // for today's pipeline steps.
      files: [".agents/**/*.ts", ".agents/**/*.mjs"],
      rules: {
        "fabrika/no-promises": "error",
        "fabrika/no-ledger-sql": "error",
        "fabrika/no-node-imports": "error",
        "fabrika/no-effect-run-outside-edge": "error",
        "fabrika/edge-comment": "error",
        "fabrika/effect-functions": "error",
        "fabrika/written-service-type": "error",
        "fabrika/no-cause-squash": "error",
        "fabrika/no-of": "error",
        // A question word is never a name. oxlint's own rule holds every name written as an
        // identifier; ours holds a quoted, computed or template key, which it does not decode.
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
        "fabrika/no-question-word-key": "error",
        "fabrika/no-hand-tag": "error",
        "fabrika/one-store-hook": "error",
        "fabrika/one-machine-per-file": "error",
        "fabrika/no-stage-word": "error",
        // p65: each import of a next/ file stays inside what its package lists and exports (a test that reads files as text declares its reads, and shape checks are lint rules).
        "fabrika/package-deps": "error",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // The typecheck's port (no shell or Python script enters the repo, ticket 766) is lead tooling in scripts/, held to the same rules:
      // this rule block is the `.agents/` block above, repeated word for word, so change all three
      // together. It is a block of its own because edge-config.test.ts holds the `.agents/` block to
      // exactly its two globs. The T766 L2 block below then narrows its imports.
      files: [
        "scripts/typecheck.ts",
        "scripts/typecheck/**/*.ts",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      rules: {
        "fabrika/no-promises": "error",
        "fabrika/no-ledger-sql": "error",
        "fabrika/no-node-imports": "error",
        "fabrika/no-effect-run-outside-edge": "error",
        "fabrika/edge-comment": "error",
        "fabrika/effect-functions": "error",
        "fabrika/written-service-type": "error",
        "fabrika/no-cause-squash": "error",
        "fabrika/no-of": "error",
        // A question word is never a name. oxlint's own rule holds every name written as an
        // identifier; ours holds a quoted, computed or template key, which it does not decode.
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
        "fabrika/no-question-word-key": "error",
        "fabrika/no-hand-tag": "error",
        "fabrika/one-store-hook": "error",
        "fabrika/one-machine-per-file": "error",
        "fabrika/no-stage-word": "error",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // T766, L2: the typecheck's port is type-checked in a program of its own (scripts/tsconfig.json),
      // which holds no duplicate-package allowance: the base's one is `.agents/**` alone
      // (oxlint-plugins/duplicate-packages.test.ts). So no typecheck file imports @demlik/tea, which
      // today's code pins at another version. An override replaces a rule's options whole, so this
      // repeats the lead-tooling block's list above: change both together.
      files: [
        "scripts/typecheck.ts",
        "scripts/typecheck/**/*.ts",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              demlikTea,
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              demlikTeaAny,
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // A folder of libfabrika is a module and its rank is a layer, so the old words do not
      // come back as names in next/, tests included. oxlint's own rule (an existing, widely used tool comes before a hand-written one) reads declarations and
      // object keys only: a call such as `Math.floor(n)`, a property read, a comment and a string pass,
      // and those stay review work. A conversation room, which the module and layer rename keeps, takes a local
      // `oxlint-disable-next-line eslint/id-denylist -- <why>` on its one line. Its glob is
      // `next/**/*`, the same files as `next/**`: that exact key names the exam block above, which
      // `.agents/` repeats (lead tooling under .agents/ follows next/'s code rules), and this rule holds next/ alone (`terminology.test.ts`). A later
      // override replaces a rule's whole list, so this one repeats the five question words (a question word is never a name).
      files: ["next/**/*", "kalfa/**/*"],
      rules: {
        "fabrika/isolate-boundary": "error",
        "eslint/id-denylist": [
          "error",
          "where",
          "why",
          "what",
          "who",
          "how",
          "room",
          "rooms",
          "Room",
          "Rooms",
          "ROOM",
          "ROOMS",
          "floor",
          "floors",
          "Floor",
          "Floors",
          "FLOOR",
          "FLOORS",
          "otherRoom",
          "floorsByName",
          "floorRank",
          "floored",
          "unfloored",
        ],
      },
    },
    {
      // React's own rules, blocking as the owner set them. The
      // skip check, `pnpm lint:compiler`, holds the rest of the Compiler's rules.
      files: ["next/**/*.tsx", "kalfa/**/*.tsx"],
      rules: {
        "react/refs": "error",
        "react/immutability": "error",
        "react/display-name": "error",
        // React's purity rule refuses a clock read in render; ours refuses it in a handler too
        // (owner, 2026-11-05).
        "react/purity": "error",
        "fabrika/no-clock-in-view": "error",
      },
    },
    {
      // P12, L11 (a test that reads files as text declares its reads, and shape checks are lint rules): the page entry starts its one Effect program through `runMain` from
      // `@kampus/tuval/browser`, once, at module scope, and calls no other run function.
      // `one-page-runtime.test.ts` plants each break at this path.
      files: ["next/apps/fabrika/src/entry/browser.tsx"],
      rules: { "fabrika/one-page-runtime": "error" },
    },
    {
      // A3b: raw Node console output in the grant entry runs before `runMain` starts.
      files: ["next/apps/fabrika/grant.ts"],
      rules: { "eslint/no-console": "error" },
    },
    {
      // M12 (libfabrika writes output only through Effect's Console, so a test can see it): libfabrika writes output only through Effect's Console, so a raw `console` call is refused
      // in its files but its `*.test.ts`, whose laws may read what a spied console is given. oxlint's own rule.
      files: ["next/packages/libfabrika/src/**"],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: { "eslint/no-console": "error" },
    },
    {
      // Product code reads the time through Effect's `Clock` or `DateTime`, so a test sets it with
      // `TestClock`. A `.tsx` file has `no-clock-in-view`, which refuses more. Tests are left out below.
      files: ["next/**/*.ts", "kalfa/**/*.ts"],
      rules: { "fabrika/no-wall-clock": "error" },
    },
    {
      // A test helper is test code: it may read the clock as a test does.
      files: ["next/**/*.test-support.ts", "kalfa/**/*.test-support.ts"],
      rules: { "fabrika/no-wall-clock": "off" },
    },
    {
      // Shared law suites and helpers contain fixture machines, not exported product machines.
      files: ["next/**/*Test.ts", "kalfa/**/*Test.ts", "next/**/*.test-support.ts", "kalfa/**/*.test-support.ts"],
      rules: { "fabrika/one-machine-per-file": "off" },
    },
    {
      // A test's stand-in service is not a contract file, so its type may be inferred from a local
      // value. Product code writes a service's type out (a service file holds only its contract, and each layer is its own file).
      files: [
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        "next/**/*.test-support.ts",
        "kalfa/**/*.test-support.ts",
      ],
      rules: { "fabrika/written-service-type": "off" },
    },
    {
      // A test reads a failed `Exit` whole to assert on it, so tests, shared suites (test files keep to the layers too) and test
      // support may squash a cause. Product code may not: the `next/**` block above holds it.
      files: [
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        "next/**/*.test-support.ts",
        "kalfa/**/*.test-support.ts",
        ".agents/**/*.test.ts",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      rules: { "fabrika/no-cause-squash": "off" },
    },
    {
      // An error's hidden cause stays hidden when the error is written as JSON (ticket 1310). `Schema.Redacted` hides its value from every rendering but writes
      // it in full through `Schema.toCodecJson`, so a kalfa error that crosses a socket would carry a cause that quotes a secret. The rule refuses it in a
      // kalfa error class's fields, and any `cause` that is not `Schema.Defect()` or `Hidden.Cause` from `@kalfa/diagnostics/Hidden`, in every kalfa file.
      // A test makes errors with any cause to probe them, so tests and test support are left out; a shared suite such as `StoreTest.ts` is held.
      files: ["kalfa/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx", "kalfa/**/*.test-support.ts"],
      rules: { "fabrika/hidden-cause": "error" },
    },
    {
      // An error that holds an inner failure sets it as its `cause` (ticket 2018). Effect's printer follows `error.cause` and nothing else, so a wrapper that holds
      // its inner failure in `reason` and has no `cause` prints as its tag alone, and so does the exception a failed span records. The rule refuses a kalfa error
      // class that holds a failure in a field and has no `cause`, as hidden-cause's override above reads the same files. A test makes errors of any shape to
      // probe them, so tests and test support are left out; a shared suite such as `StoreTest.ts` is held.
      // `allow` names one class in one file (reflect-disables's `allow` is keyed by path too): `GitHubError` holds an inner failure and sets no cause, on purpose.
      // Its reason holds GitHub's text and the caller's input, and a failed span renders only message and cause, so a cause would put them in a trace (law C9
      // of kalfa/github/src/GitHub.test.ts; kalfa/github/README.md). An allowance is one class by name in one file, so another class there still fires.
      files: ["kalfa/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx", "kalfa/**/*.test-support.ts"],
      rules: { "fabrika/inner-cause": ["error", { allow: { "kalfa/github/src/GitHub.ts": ["GitHubError"] } }] },
    },
    {
      // A test that needs a real resource runs only in main's full run: a test file whose own code drives a real resource is named `*.integration.test.ts`, or
      // `*.visual.test.ts` for a browser or Electron, so Vitest keeps it off pull requests. Measured
      // on experiment 292's classified tree: 73 files fired, 72 drive a resource (oxlint-plugins/README.md).
      files: ["next/**/*.test.ts", "kalfa/**/*.test.ts", "next/**/*.test.tsx", "kalfa/**/*.test.tsx"],
      rules: { "fabrika/integration-test-name": "error" },
    },
    {
      // Ticket 1029, the rule that the shared test primitives live in one workspace package: a test, shared suite or test kit opens a SQLite file through
      // `@kampus/vitest/TestDatabase`, `make` for a file it owns and `open` for one another party
      // owns; only `":memory:"` keeps `new DatabaseSync`. Measured on `86a7668d6`: 62 calls in 53
      // files, none right as it was once `open` exists, so it blocks (oxlint-plugins/README.md).
      files: [
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        "next/**/*.test-support.ts",
        "kalfa/**/*.test-support.ts",
      ],
      rules: { "fabrika/test-database": "error" },
    },
    {
      // Ticket 1311: `it.effect` runs on Effect's `TestClock`, which moves only when a test adjusts it, so a real wait inside it never ends and the test
      // hangs until its timeout. A test waits in `it.live`, or moves the clock with `TestClock.adjust` in the same body.
      files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts", "**/*.test-support.ts"],
      rules: { "fabrika/no-sleep-on-test-clock": "error" },
    },
    {
      // A resource is released by the scope that acquired it, never by an after-hook that a thrown
      // error or a killed test can skip (anything that holds a resource is acquired in a scope, so the scope releases it). Setup hooks stay.
      files: ["next/**/*.ts", "kalfa/**/*.ts", "next/**/*.tsx", "kalfa/**/*.tsx"],
      rules: { "vitest/no-hooks": ["error", { allow: ["beforeAll", "beforeEach"] }] },
    },
    {
      // Tests are left out: they await vitest, feed raw frames and may plant a broken view.
      // `no-of` and the question-word rules stay on, since tests follow the same naming rules.
      // Tests also manufacture spans as input for the sink. Tracing plants use product paths.
      files: ["next/**/*.test.ts", "next/**/*.test.tsx"],
      rules: {
        "fabrika/prefer-schema-arbitrary": "error",
        "fabrika/no-promises": "off",
        "fabrika/no-effect-run-outside-edge": "off",
        "fabrika/effect-functions": "off",
        "fabrika/no-hand-tag": "off",
        "fabrika/one-machine-per-file": "off",
        "fabrika/one-store-hook": "off",
        "react/refs": "off",
        "react/immutability": "off",
        "react/display-name": "off",
        "react/purity": "off",
        "fabrika/no-clock-in-view": "off",
        "fabrika/no-wall-clock": "off",
      },
    },
    {
      // kalfa/config's tests take what next/'s test override sets, less the three edge rules, which stay
      // unset for them (edge-config.test.ts allows "off" for those only on next/ tests).
      files: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx"],
      rules: {
        "fabrika/prefer-schema-arbitrary": "error",
        "fabrika/effect-functions": "off",
        "fabrika/no-hand-tag": "off",
        "fabrika/one-machine-per-file": "off",
        "fabrika/one-store-hook": "off",
        "react/refs": "off",
        "react/immutability": "off",
        "react/display-name": "off",
        "react/purity": "off",
        "fabrika/no-clock-in-view": "off",
        "fabrika/no-wall-clock": "off",
      },
    },
    {
      // Shared law suites (test files keep to the layers too) hold the laws their runner registers. They are tests, as above, except
      // that it keeps the edge rules on and marks its Promise edges: only `next/`'s `.test.ts` files
      // may turn one off (`edge-comment.test.ts`).
      files: ["next/packages/libfabrika/src/telemetry/RecordPartTest.ts", "next/programs/inbox/src/RunnerTest.ts"],
      rules: {
        "fabrika/prefer-schema-arbitrary": "error",
        "fabrika/effect-functions": "off",
        "fabrika/no-hand-tag": "off",
        "fabrika/one-machine-per-file": "off",
        "fabrika/one-store-hook": "off",
      },
    },
    {
      // `.agents/` tests keep the edge rules on: only `next/`'s tests may turn one off
      // (`edge-comment.test.ts`). The rest is left out as for `next/`'s tests above.
      files: [".agents/**/*.test.ts", "scripts/typecheck.test.ts", "scripts/typecheck-lock.test.ts"],
      rules: {
        "fabrika/effect-functions": "off",
        "fabrika/no-hand-tag": "off",
        "fabrika/one-machine-per-file": "off",
        "fabrika/one-store-hook": "off",
      },
    },
    {
      // T664, L15, narrowed by T730's L9: only these start files in next/apps choose the TOML
      // adapter, `settings-start.test.ts` standing in for the start it tests. Every other app file,
      // tests included, keeps the `next/**` ban, and the parser stays banned here too.
      files: [
        "next/apps/fabrika/dev.ts",
        "next/apps/fabrika/cli.ts",
        "next/apps/fabrika/hands.ts",
        "next/apps/fabrika/src/settings-start.integration.test.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [anyOxlintPluginsPlantTs, radixUiColorsAny, decimalturnTomlPatchAny, tomlEslintParserAny],
          },
        ],
      },
    },
    {
      // E5 (a service file holds only its contract, and each layer is its own file): a service class holds no static member, so each layer is a sibling file. On
      // where the count is zero (oxlint-plugins/README.md): a slice adds its folder when it moves
      // that folder's layers, and the last one makes the list `next/**`. Tests, shared suites and
      // test support are left out: a test may build a stand-in service any way it likes.
      files: [
        "next/apps/**",
        "next/programs/**",
        "next/packages/libfabrika/src/ci/**",
        "next/packages/libfabrika/src/codehost/**",
        "next/packages/libfabrika/src/coordination/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/packs/**",
        "next/packages/libfabrika/src/permissions/**",
        "next/packages/libfabrika/src/repositories/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/settings/**",
        "kalfa/config/src/**",
        "next/packages/libfabrika/src/transport/**",
      ],
      excludeFiles: [
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        "next/**/*.test-support.ts",
        "kalfa/**/*.test-support.ts",
      ],
      rules: { "fabrika/no-static-layer": "error" },
    },
    {
      // Each law is a property or a labeled example (each law is a property that walks the machine, and each plant is run once, never kept). It blocks in every folder at zero, and
      // advises where the warn override at the end still names the folder (a lint rule blocks wherever its code is clean). A shared suite
      // (`SinkTest.ts`, test files keep to the layers too) holds laws too. Today's version's tests are left out: the laws-and-plants rule covers
      // next/, and .agents/ follows next/'s rules (lead tooling under .agents/ follows next/'s code rules).
      files: [
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        ".agents/**/*.test.ts",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      rules: {
        "fabrika/law-shape": "error",
      },
    },
    {
      // libfabrika's modules (libfabrika has one folder per subject, and the rule file says who may import whom, ticket 477). `fabrika/modules` holds four laws: no module re-exports
      // another module's names, `src/` holds only what is listed here, every export in an `internal/`
      // file is `@internal`, and the `values` files hold no service and no error. `folders` also
      // names what the product files still hold (`coordination`, until its `index.ts` goes) and the
      // platform folders. `data` left with `data/index.ts`. `Id` is not in `values`: it holds `IdError` and the `Generator` service.
      //
      // Nobody outside a module imports its `internal/`: oxlint's own rule says it (an existing, widely used tool comes before a hand-written one). A module's own
      // `./internal/x.ts` has no folder between, so it passes. An override replaces a rule's options,
      // so the Radix entry of the base rule is repeated here.
      //
      // T664, L15: TOML is read only through the settings module's `Toml` service. Only
      // `settings/TomlParser.ts` imports the parser, and only the settings module and its Node
      // loader under `node/settings/` take that adapter; the two overrides after this one say so.
      files: ["next/packages/libfabrika/src/**"],
      rules: {
        "fabrika/modules": [
          "error",
          {
            src: "next/packages/libfabrika/src",
            modules: [
              "desktop",
              "codehost",
              "ci",
              "telemetry",
              "ledger",
              "transport",
              "settings",
              "repositories",
              "permissions",
              "processes",
              "presence",
              "tasks",
              "packs",
              "access",
              "email",
              "runtime",
              "mcp",
              "gateway",
              "schedules",
              "client",
              "tezgah",
            ],
            folders: ["node", "cloudflare", "coordination"],
            files: ["index", "Id", "Testing", "ProcessId", "Sql", "Rev", "SpanTag"],
            values: ["ProcessId", "Sql", "Rev", "SpanTag"],
          },
        ],
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // T664, L15: the settings module and its Node loader take the TOML adapter. It comes after the
      // libfabrika modules override, so it replaces that rule's options here, and repeats the rest.
      files: [
        "next/packages/libfabrika/src/settings/**",
        "kalfa/config/src/**",
        "next/packages/libfabrika/src/node/settings/**",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
            ],
          },
        ],
      },
    },
    {
      // T664, L15: the adapter itself is the one file that imports the parser; in kalfa/config the file is the TOML format, `internal/toml.ts`, and the adapter `TomlParser.ts` only wraps it (ticket 1843 slice 1, L2).
      files: ["kalfa/config/src/internal/toml.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [radixUiColors, playwrightElectron, playwrightTestElectron],
            patterns: [anyOxlintPluginsPlantTs, radixUiColorsAny, anyInternalAny],
          },
        ],
      },
    },
    {
      // The module above never sees what is two layers down: `runtime/`, `access/` and `gateway/`
      // never import `ledger/`, types included, and tests keep the layers too (libfabrika has one folder per subject, and the rule file says who may import whom, rule 11 and
      // its amendments; the rule that test files keep to the layers). What they import today is in `next-ledger.json`. An override replaces
      // a rule's options, so the modules override's Radix, TOML (L15) and `internal/` entries are
      // repeated here.
      files: [
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/gateway/**",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              playwrightElectron,
              playwrightTestElectron,
              reactUseState,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              ledgerAZAny,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // A module's front file is PascalCase, tests and `.test-support` files too (libraries take Effect's file layout: PascalCase files, internal/ for private parts; libfabrika has one folder per subject, and the rule file says who may import whom), by
      // oxlint's own rule (an existing, widely used tool comes before a hand-written one). Every module is named, `transport` and `gateway` too, now that their
      // files are renamed and their barrels are gone.
      files: [
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/codehost/**",
        "next/packages/libfabrika/src/ci/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/permissions/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/presence/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/settings/**",
        "kalfa/config/src/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/repositories/**",
        "next/packages/libfabrika/src/desktop/**",
      ],
      rules: { "unicorn/filename-case": ["error", { case: "pascalCase" }] },
    },
    {
      // A module's `internal/` file is camelCase (libraries take Effect's file layout: PascalCase files, internal/ for private parts). It comes after the override above, so it wins there.
      files: [
        "next/packages/libfabrika/src/telemetry/internal/**",
        "next/packages/libfabrika/src/codehost/internal/**",
        "next/packages/libfabrika/src/ci/internal/**",
        "next/packages/libfabrika/src/ledger/internal/**",
        "next/packages/libfabrika/src/permissions/internal/**",
        "next/packages/libfabrika/src/processes/internal/**",
        "next/packages/libfabrika/src/presence/internal/**",
        "next/packages/libfabrika/src/tasks/internal/**",
        "next/packages/libfabrika/src/access/internal/**",
        "next/packages/libfabrika/src/runtime/internal/**",
        "next/packages/libfabrika/src/transport/internal/**",
        "next/packages/libfabrika/src/mcp/internal/**",
        "next/packages/libfabrika/src/gateway/internal/**",
        "next/packages/libfabrika/src/settings/internal/**",
        "kalfa/config/src/internal/**",
        "next/packages/libfabrika/src/schedules/internal/**",
        "next/packages/libfabrika/src/repositories/internal/**",
        "next/packages/libfabrika/src/desktop/internal/**",
      ],
      rules: { "unicorn/filename-case": ["error", { case: "camelCase" }] },
    },
    {
      // T502: object names must not load their implementations. Type imports erase at build time.
      // Last, so it replaces the libfabrika modules override's options for this one file; "**" with the
      // Alchemy negations also covers that override's Radix and internal/ bans.
      files: ["next/packages/libfabrika/src/cloudflare/objects.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [anyObjectContractsImport],
          },
        ],
      },
    },
    {
      // Ticket 733: an e2e script launches and sizes its window only through test-window.ts. The
      // top-level paths, plus the Electron binary and a window moved by hand. On main before it,
      // 3 of 3 `createRequire` calls in these scripts found that binary, and 2 of 2 `setBounds`
      // moved a test window: 0 false alarms in 8.
      files: ["apps/fabrika/e2e.ts", "apps/fabrika/*-e2e.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [radixUiColors, playwrightElectron, playwrightTestElectron, nodeModuleCreateRequire],
            patterns: [radixUiColorsAny],
          },
        ],
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          { property: "setBounds", message: "Size a test window with TestWindow.size." },
          { property: "setPosition", message: "Size a test window with TestWindow.size." },
        ],
      },
    },
    {
      // Ticket 733: the one file that launches a test window. The top-level paths without `_electron`.
      files: ["apps/fabrika/test-window.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [radixUiColors],
            patterns: [radixUiColorsAny],
          },
        ],
      },
    },
    {
      // Ticket 737 (next/ follows Effect's code style and doc comments): next/ decodes input with Effect Schema, so a bare JSON.parse is
      // reported, and a service ID carries the package and its file's path. The parse rule blocks in
      // every folder at zero, and advises where the warn override at the end still names the folder
      // (a lint rule blocks wherever its code is clean). A test oracle may keep a parse with a line exception and a reason. The ID rule
      // blocks since ticket 909 (an old lint break is fixed, never kept in a list). It reads only libfabrika's source folder, so its glob
      // can stay wide. Its glob is `next/**/*`, the same files as `next/**`: that exact key names the
      // exam block above, which `.agents/` repeats (lead tooling under .agents/ follows next/'s code rules), and this block holds next/ alone.
      // It also holds the Reflect ban (a field is read through its type or a decode, never past it with Reflect) for every folder of next/, a new one included. The warn
      // block and the client/ block near the end write its entries out again, since an override
      // replaces a rule's options and a file takes the last override that matches it.
      files: ["next/**/*"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
        ],
        "fabrika/service-id": ["error", { package: "@kampus/libfabrika", src: "next/packages/libfabrika/src" }],
      },
    },
    {
      // kalfa/ (@kalfa is our namespace for tooling packages, which live in kalfa/) takes the block above as its own copy, so that block names next/ folders only
      // (advice.test.ts, Reflect ban L4): the parse rule, the Reflect ban (a field is read through its type or a decode, never past it with Reflect) and the service ID rule.
      files: ["kalfa/**/*"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
        ],
        "fabrika/service-id": ["error", { package: "@kampus/libfabrika", src: "next/packages/libfabrika/src" }],
      },
    },
    {
      // M13 (libfabrika writes output only through Effect's Console, so a test can see it, owner ruling 2026-11-15): libfabrika writes output through Effect's Console, so a raw
      // `process.stdout` or `process.stderr` access is refused in its files but its `*.test.ts`, which may read
      // a child's output. Each of the three blocks that set this rule for libfabrika (next/**/*, the warn list and
      // client/**) has one copy of itself for those files, placed after it, with the two `process` entries added.
      // It is a copy, since an override replaces a rule's options and a file takes the last one that matches it
      // (plants.test.ts, M13). This is the copy of the next/**/* block.
      files: ["next/packages/libfabrika/src/**"],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "stdout",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "process",
            property: "stderr",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
        ],
      },
    },
    {
      // S1: after next/**, since an override replaces options. Keep its import bans too.
      files: ["next/programs/inbox/src/**/program.ts", "next/programs/inbox/src/**/tile.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              kampusTuval,
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              playwrightElectron,
              playwrightTestElectron,
              reactUseState,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              kampusTuvalAny,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // T753 L15: this shared holder has no platform or app dependency.
      files: ["next/packages/libfabrika/src/cloudflare/SettingsRuntime.ts"],
      rules: {
        "typescript/no-restricted-types": [
          "error",
          {
            types: {
              DurableObjectState: "The shared holder has no platform types.",
              DurableObjectStorage: "The shared holder has no platform types.",
              DurableObjectNamespace: "The shared holder has no platform types.",
              R2Bucket: "The shared holder has no platform types.",
              WorkerLoader: "The shared holder has no platform types.",
            },
          },
        ],
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [anySettingsRuntimeImportsOnly],
          },
        ],
      },
    },
    {
      // T753 L15: service contracts hold no Layer and no mutable readiness field.
      files: [
        "next/packages/libfabrika/src/settings/Starts.ts",
        "next/packages/libfabrika/src/settings/RecordedStart.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [effectLayerManagedRuntime],
            patterns: [anySettingsContractsUse],
          },
        ],
        "eslint/id-denylist": [
          "error",
          "where",
          "why",
          "what",
          "who",
          "how",
          "room",
          "rooms",
          "Room",
          "Rooms",
          "ROOM",
          "ROOMS",
          "floor",
          "floors",
          "Floor",
          "Floors",
          "FLOOR",
          "FLOORS",
          "otherRoom",
          "floorsByName",
          "floorRank",
          "floored",
          "unfloored",
          "layer",
          "ready",
          "recorded",
          "ensure",
        ],
      },
    },
    {
      // Ticket 649, L6: trace's speed laws count work through the built-ins
      // (programs/trace/src/work.test-support.ts), which cannot see a hand index loop. This catches
      // the plain one that only reads `a[i]`. A `while` loop, or an index loop that does arithmetic
      // on `i`, slips past both, and that gap is accepted (a speed law gates on a count of work, never on a clock).
      files: ["programs/trace/src/**/*.ts"],
      rules: { "typescript/prefer-for-of": "error" },
    },
    // P21 slice 1: retain every module ban when adding desktop and contract restrictions.
    {
      files: ["next/packages/libfabrika/src/desktop/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              playwrightElectron,
              playwrightTestElectron,
              reactUseState,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
              electron,
            ],
          },
        ],
        "typescript/no-restricted-types": [
          "error",
          {
            types: {
              Window: "P21 L11: a desktop contract names no platform type.",
              Document: "P21 L11: a desktop contract names no platform type.",
              NodeJS: "P21 L11: a desktop contract names no platform type.",
              "NodeJS.Timeout": "P21 L11: a desktop contract names no platform type.",
              Electron: "P21 L11: a desktop contract names no platform type.",
              "Electron.BrowserWindow": "P21 L11: a desktop contract names no platform type.",
              BrowserWindow: "P21 L11: a desktop contract names no platform type.",
              WebContents: "P21 L11: a desktop contract names no platform type.",
              HTMLElement: "P21 L11: a desktop contract names no platform type.",
              HTMLDocument: "P21 L11: a desktop contract names no platform type.",
              Element: "P21 L11: a desktop contract names no platform type.",
              Event: "P21 L11: a desktop contract names no platform type.",
              Buffer: "P21 L11: a desktop contract names no platform type.",
            },
          },
        ],
      },
    },
    {
      files: ["next/packages/libfabrika/src/desktop/PersonCheck.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              playwrightElectron,
              playwrightTestElectron,
              effectLayerP21,
              reactUseState,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
              electron,
              effectLayerP212,
            ],
          },
        ],
      },
    },
    {
      files: ["next/packages/libfabrika/src/desktop/**"],
      rules: { "fabrika/service-contract": "error" },
    },
    {
      files: ["next/packages/libfabrika/src/schedules/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              playwrightElectron,
              playwrightTestElectron,
              radixUiColors,
              tomlEslintParser,
              effectScheduleAScheduledJob,
              effectScheduleAScheduledJob2,
              decimalturnTomlPatch,
              reactUseState,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
              decimalturnTomlPatchAny,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "setTimeout", "setInterval"],
      },
    },
    {
      // Today's frozen version (today's version is frozen and takes no new work): the two top-level rules print as advice there, and a fire
      // there needs no fix. This override goes when the freeze quest takes these paths out of lint;
      // oxlint-plugins/advice.ts names the same globs so the stale check does not read them.
      files: ["apps/**", "programs/**", "packages/**", "bin/**"],
      rules: {
        "fabrika/no-effect-promise": "warn",
        "fabrika/no-raw-try-catch": "warn",
      },
    },
    {
      // The design package is shared by both versions and stays live (fabrika's design lives in one package both versions import), so it blocks. A
      // `files` list has no "except", so this later override takes it back out of the one above.
      files: ["packages/fabrika-design/**"],
      rules: {
        "fabrika/no-effect-promise": "error",
        "fabrika/no-raw-try-catch": "error",
      },
    },
    // The folders where each of the five old advice rules still advises, until a fill brings the
    // folder to zero (a lint rule blocks wherever its code is clean; an old lint break is fixed, never kept in a list). The rule blocks everywhere else. One glob per folder: a package's
    // `src/<name>/**`, the files right in `src/` as `src/*`, or one folder's own files as `<folder>/*`.
    // Delete a line when its folder reaches zero: a whole `pnpm lint` run fails until you do. Never
    // add a line for a folder that blocks, and never a file. Today's frozen version is not listed.
    {
      files: [
        "next/apps/fabrika/e2e/*",
        "next/apps/fabrika/src/*",
        "next/apps/fabrika/src/exam/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/presence/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/tuval/src/browser/**",
        "next/programs/counter/src/*",
        "next/programs/inbox/src/*",
      ],
      rules: { "fabrika/no-effect-promise": "warn" },
    },
    {
      files: [
        "next/apps/fabrika/e2e/*",
        "next/apps/fabrika/src/*",
        "next/apps/fabrika/src/exam/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/tuval/src/browser/**",
        "next/programs/pipeline/src/*",
      ],
      rules: { "fabrika/no-raw-try-catch": "warn" },
    },
    {
      // An override replaces a rule's options, so the JSON.parse entry and the Reflect ban (a field is read through its type or a decode, never past it with Reflect) are
      // written out again. Only the JSON.parse fire advises here: lint.ts blocks every other fire of
      // this rule at any level (advice.ts), so a Reflect call in these folders fails `pnpm lint`,
      // though a plain oxlint run in an editor shows it as a warning.
      files: [
        "next/apps/fabrika/e2e/*",
        "next/apps/fabrika/src/*",
        "next/apps/fabrika/src/exam/**",
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
      ],
      rules: {
        "eslint/no-restricted-properties": [
          "warn",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
        ],
      },
    },
    {
      // M13: the copy of the warn block above for libfabrika's files but its `*.test.ts`, with the two `process`
      // entries added. The warn level stays, so JSON.parse still advises here, and lint.ts blocks a `process` fire
      // at any level (advice.ts).
      files: [
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
      ],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "warn",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "stdout",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "process",
            property: "stderr",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
        ],
      },
    },
    {
      // A stand-in comes from a service's test layer, never from vi; a property law is it.prop with Schemas, and test hooks are not exported: the `vi` lock (see the `oxlint-plugins/**` block at the end) for libfabrika's folders that
      // reach zero, as a pair of blocks, since these folders took two different lists of this rule before and an
      // override replaces a rule's options. A folder joins `files` of both blocks in the slice that takes it to
      // zero, and leaves the JSON.parse warn blocks above for these two, so its JSON.parse is a blocking line from
      // then on: a warn line with no fire left in its folder fails `pnpm lint` (advice.ts, `stale`).
      // This one is for every file of the folder: the entries the folder's test files took from the JSON.parse
      // warn block (the same six, at error now), then the `vi` ones. The vitest rule is set here only.
      files: ["next/packages/libfabrika/src/node/repositories/**"],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            fn: "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
            mock: "Give the code a service and provide a test layer.",
            doMock: "Give the code a service and provide a test layer.",
            spyOn:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
            stubEnv:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // The copy of the block above for the folder's files but its `*.test.ts`, with the two `process` entries
      // added, as M13's blocks do for libfabrika (the entries the folder's product files took). It comes after
      // the block above, so a product file takes this one.
      files: ["next/packages/libfabrika/src/node/repositories/**"],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "stdout",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "process",
            property: "stderr",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // A stand-in comes from a service's test layer, never from vi; a property law is it.prop with Schemas, and test hooks are not exported: the `vi` lock for libfabrika's top files and its `gateway/`, `processes/` and `telemetry/`
      // folders, as a pair of blocks, the shape of the `node/repositories/**` pair above. These four sets take one
      // list of this rule today, the JSON.parse warn blocks' (the same six entries for a `*.test.ts` file, the
      // eight with the two `process` ones for the rest), and all four still hold a JSON.parse oracle that
      // advises, so they stay at warn and in those blocks: joining the pair above would turn that advice into a
      // blocking line. A `vi` fire blocks at warn too, since only a JSON.parse fire advises (advice.ts). The
      // `src/*` glob is the top files alone, as in the warn blocks (a `*` does not cross a folder). A folder joins
      // `files` of both blocks in the slice that takes its `vi` calls to zero, and none is taken off (no check reads a list that lets broken code pass). When a
      // folder's JSON.parse fires reach zero, it moves to the pair above and leaves the warn blocks.
      // This block is for every file of the four: the six entries the test files take, then the `vi` ones. The
      // vitest rule is set here only.
      files: [
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/telemetry/**",
      ],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            fn: "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
            mock: "Give the code a service and provide a test layer.",
            doMock: "Give the code a service and provide a test layer.",
            spyOn:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
            stubEnv:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
        "eslint/no-restricted-properties": [
          "warn",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // The copy of the block above for the same files but their `*.test.ts`, with the two `process` entries added,
      // as M13's blocks do for libfabrika. It comes after the block above, so a product file takes this one.
      files: [
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/telemetry/**",
      ],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "warn",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "stdout",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "process",
            property: "stderr",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // P18 L4: a window client's reconnects are the Link machine's (`transport/Link.ts`, `backoff`), so
      // nothing in the client retries a dial itself. This block comes after next/** and after the
      // JSON.parse warn block above, on purpose: an override replaces options and a file takes the last
      // override that matches it, so no glob added to the warn block can strip these retry entries or
      // turn JSON.parse into advice here, where the folder starts at zero. Keep it the last block that
      // sets this rule for next/ but the copy right after it, which leaves test files out (M13; L4 of the Reflect ban holds it,
      // and L10 holds the order).
      files: ["next/packages/libfabrika/src/client/**"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Effect",
            property: "retry",
            message:
              "P18: a client never retries a dial itself. The Link machine's retrying state and backoff own reconnects; the start dials once per dialing.",
          },
          {
            object: "Stream",
            property: "retry",
            message:
              "P18: a client never retries a dial itself. The Link machine's retrying state and backoff own reconnects; the start dials once per dialing.",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
        ],
      },
    },
    {
      // M13: the copy of the client/ block above for its files but its `*.test.ts`, with the two `process`
      // entries added. It stays the last block that sets this rule for next/ (plants.test.ts, L10).
      files: ["next/packages/libfabrika/src/client/**"],
      excludeFiles: ["next/packages/libfabrika/src/**/*.test.ts"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Effect",
            property: "retry",
            message:
              "P18: a client never retries a dial itself. The Link machine's retrying state and backoff own reconnects; the start dials once per dialing.",
          },
          {
            object: "Stream",
            property: "retry",
            message:
              "P18: a client never retries a dial itself. The Link machine's retrying state and backoff own reconnects; the start dials once per dialing.",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "stdout",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
          {
            object: "process",
            property: "stderr",
            message:
              "Write through Effect's Console; a raw stdout or stderr write takes a disable line with its reason (owner ruling, 2026-11-15).",
          },
        ],
      },
    },
    {
      // L5 of the Reflect ban (a field is read through its type or a decode, never past it with Reflect): no ignore comment lets a Reflect call through
      // no-restricted-properties outside the plan's 6 named lines, a has and a get in each of the
      // three hostile Proxies: runtime's, transport's (slice 4) and the app's (slice 14). Every other folder, cloudflare/ and e2e/ included, may
      // hold none. The JSON.parse oracles' ignore comments cover no Reflect line, so they are not
      // counted (reflect-disables.ts says how).
      files: ["next/**", ".agents/**", ".github/**", "oxlint-plugins/**"],
      rules: {
        "fabrika/reflect-disables": [
          "error",
          {
            allow: {
              "next/apps/fabrika/src/runtime.decode.test.ts": 2,
              "next/packages/libfabrika/src/runtime/Program.test.ts": 2,
              "next/packages/libfabrika/src/transport/Connection.test.ts": 2,
            },
          },
        ],
      },
    },
    {
      // A field is read through its type or a decode, never past it with Reflect: no Reflect.get, Reflect.set or Reflect.has, and no globalThis.Reflect, which
      // would hide the call from this rule. All of next/ holds the ban through the base blocks of
      // this rule above (next/**/*, client/** and the JSON.parse warn block), so a new folder is
      // covered the day it appears, and no block turns the ban off or down (an old lint break is fixed, never kept in a list; no check reads a list that lets broken code pass). This block
      // is the tooling, which no base block covers and which has no other entry for the rule.
      files: [".agents/**", ".github/**", "oxlint-plugins/**"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
        ],
      },
    },
    {
      // A stand-in comes from a service's test layer, never from vi; a property law is it.prop with Schemas, and test hooks are not exported: no test makes a stand-in or watches a call with vi. A folder joins `files` in the
      // slice that takes it to zero; the last one makes the list next/ and the three tooling folders.
      // The lock is a pair: oxlint's `vitest/no-restricted-vi-methods` does not refuse a call chained
      // onto the `vi` call (`vi.fn().mockReturnValue(1)`), so `eslint/no-restricted-properties` holds
      // the member access itself (oxc#29656). The vitest rule keeps what only it sees, `v.fn()` after
      // `import { vi as v }`. An override replaces a rule's options, so this block writes out again
      // the five entries the block above holds (L2 in plants.test.ts), then adds the `vi` entries.
      // It sits after that block, since a file takes the last block that matches it.
      files: ["oxlint-plugins/**"],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            fn: "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
            mock: "Give the code a service and provide a test layer.",
            doMock: "Give the code a service and provide a test layer.",
            spyOn:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
            stubEnv:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // A stand-in comes from a service's test layer, never from vi; a property law is it.prop with Schemas, and test hooks are not exported: no vi mock, spy, env stub or vi.fn in a law. A folder is listed whole
      // and joins the day its own slice of the mock sweep brings it to zero; none is ever taken off,
      // and no block turns the rule off or down for a folder with fires (an old lint break is fixed, never kept in a list; no check reads a list that lets broken code pass). oxlint takes
      // the last matching block's options for a rule, so a later block lists all five again. The
      // last slice folds the list into the next/**/* block.
      // The lock is a pair of oxlint's own rules over the same files. `vitest/no-restricted-vi-methods`
      // misses a call chained onto the vi call, such as `vi.fn().mockReturnValue(1)`
      // (https://github.com/oxc-project/oxc/issues/29656), and `no-restricted-properties` refuses the
      // member access `vi.fn` itself, so it holds that case; the vitest rule keeps what only it sees,
      // a renamed import. The properties half stays until oxc fixes the issue.
      // An override replaces a rule's options, so each block writes out again every entry of the
      // rule its files take from the blocks above, at that level: this one the warn block's
      // Data.TaggedError, JSON.parse and four Reflect entries. A vi fire still blocks at "warn":
      // `pnpm lint` lets only a JSON.parse fire of the rule advise (advice.ts).
      files: ["next/apps/fabrika/e2e/*"],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            fn: "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
            mock: "Give the code a service and provide a test layer.",
            doMock: "Give the code a service and provide a test layer.",
            spyOn:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
            stubEnv:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
        "eslint/no-restricted-properties": [
          "warn",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // The same lock for the e2e folder's node/ files, which take the `next/**/*` error block
      // above: its Data.TaggedError, JSON.parse and four Reflect entries are written out again.
      files: ["next/apps/fabrika/e2e/node/**"],
      rules: {
        "vitest/no-restricted-vi-methods": [
          "error",
          {
            fn: "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
            mock: "Give the code a service and provide a test layer.",
            doMock: "Give the code a service and provide a test layer.",
            spyOn:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
            stubEnv:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "vi",
            property: "fn",
            message:
              "A stand-in for a platform object is Stub.make; a watched call is a Recorder (@kalfa/quality/vitest is the whole list of test tooling, and calls are watched with a Recorder).",
          },
          { object: "vi", property: "mock", message: "Give the code a service and provide a test layer." },
          {
            object: "vi",
            property: "doMock",
            message: "Give the code a service and provide a test layer.",
          },
          {
            object: "vi",
            property: "spyOn",
            message:
              "Put the call behind a service and record it with a Recorder (a stand-in comes from a service's test layer, never from vi, and calls are watched with a Recorder).",
          },
          {
            object: "vi",
            property: "stubEnv",
            message:
              "Read through Config and provide a ConfigProvider layer (a stand-in comes from a service's test layer, never from vi).",
          },
        ],
      },
    },
    {
      // Each glob keeps the rule's own file kinds, so a warn line never turns it on for other files.
      files: [
        ".agents/skills/lead/scripts/*.test.ts",
        ".agents/skills/mutation/scripts/*.test.ts",
        ".agents/skills/step-commit/scripts/*.test.ts",
        "next/apps/fabrika/src/*{.test.ts,.test.tsx,Test.ts}",
        "next/apps/fabrika/src/exam/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/gateway/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/tasks/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/ledger/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/node/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/runtime/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/telemetry/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/packages/libfabrika/src/transport/**/*{.test.ts,.test.tsx,Test.ts}",
        "next/programs/counter/src/*{.test.ts,.test.tsx,Test.ts}",
      ],
      rules: { "fabrika/law-shape": "warn" },
    },
    {
      files: [
        "next/packages/libfabrika/src/*{.test.ts,.test.tsx}",
        "next/packages/libfabrika/src/access/**/*{.test.ts,.test.tsx}",
        "next/packages/libfabrika/src/node/**/*{.test.ts,.test.tsx}",
        "next/packages/libfabrika/src/runtime/**/*{.test.ts,.test.tsx}",
        "next/packages/libfabrika/src/settings/**/*{.test.ts,.test.tsx}",
        "next/packages/libfabrika/src/transport/**/*{.test.ts,.test.tsx}",
        "next/programs/chaos/src/*{.test.ts,.test.tsx}",
        "next/programs/pipeline/src/*{.test.ts,.test.tsx}",
      ],
      rules: { "fabrika/prefer-schema-arbitrary": "warn" },
    },
    {
      // E1 of the Effect-check sweep (no @stability tag until the first release, and each unstable Effect part is named once): no doc block carries `@stability` until libfabrika's
      // first release, and `pnpm format` deletes the line (`oxlint-plugins/no-stability-tag.ts`).
      files: ["next/**", "kalfa/**", ".agents/**", ".github/ci/**", "oxlint-plugins/**"],
      rules: { "fabrika/no-stability-tag": "error" },
    },
    {
      // E2 of the Effect-check sweep (libraries import Effect by namespace, programs and apps by the barrel): a library imports each Effect module by its path, and
      // `pnpm format` writes the form (`oxlint-plugins/prefer-namespace-import.ts`). On for the
      // folders libfabrika's and tuval's tsconfig hold at error for the same check; each later
      // import slice adds its folders to both.
      files: [
        "next/packages/libfabrika/src/*.ts",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/desktop/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/packs/**",
        "next/packages/libfabrika/src/permissions/**",
        "next/packages/libfabrika/src/presence/**",
        "next/packages/libfabrika/src/repositories/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/tezgah/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/packages/vitest/**",
      ],
      rules: { "fabrika/prefer-namespace-import": "error" },
    },
    {
      // E6 (next/ follows Effect's code style and doc comments; Effect code in next/ follows the eight Effect guidelines): every public export of a next/ library has an Effect-shaped doc block, and
      // its file a module block (`oxlint-plugins/jsdocs.ts`). It blocks in every folder at zero, so a
      // new folder blocks from its first file (a lint rule blocks wherever its code is clean, ticket 948). `since` stays `absent` until
      // libfabrika's first release (doc comments carry no @since tag until libfabrika has a released version).
      files: ["next/packages/*/src/**", "kalfa/*/src/**"],
      rules: { "fabrika/jsdocs": ["error", { since: "absent" }] },
    },
    {
      // Still advising here until a fill brings the folder to zero (a lint rule blocks wherever its code is clean; an old lint break is fixed, never kept in a list). Delete a line when
      // its folder reaches zero: a whole `pnpm lint` fails until you do. It sits after the block
      // above and before the "off" block below, so a warn line never turns the rule on for a file
      // that is not public.
      files: [
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/coordination/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/src/*",
        "next/packages/tuval/src/browser/**",
        "next/packages/tuval/src/window/**",
      ],
      rules: { "fabrika/jsdocs": ["warn", { since: "absent" }] },
    },
    {
      // Not public, so no doc block is asked: `internal/` (the modules rule asks `@internal` there),
      // tests, test support, shared suites (`*Test.ts`), fixtures and declaration files.
      files: [
        "next/**/internal/**",
        "kalfa/**/internal/**",
        "next/**/*.test.ts",
        "kalfa/**/*.test.ts",
        "next/**/*.test.tsx",
        "kalfa/**/*.test.tsx",
        "next/**/*.test-support.ts",
        "kalfa/**/*.test-support.ts",
        "next/**/*Test.ts",
        "kalfa/**/*Test.ts",
        "next/**/fixtures/**",
        "kalfa/**/fixtures/**",
        "next/**/*.d.ts",
        "kalfa/**/*.d.ts",
      ],
      rules: { "fabrika/jsdocs": "off" },
    },
    {
      // Q8 (testing, linting and formatting live in @kalfa/quality, .kalfa/quests/kalfa-quality-stryker-PLAN.md): @kalfa/quality reaches no product. An override replaces a rule's options, so this repeats the base entries and adds its own.
      files: ["kalfa/quality/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kampusAnyQ8,
              anyNextAnyQ8,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // Q15: the front file and the schemas load no Stryker. It repeats Q8's entries, which it replaces for these two files.
      files: ["kalfa/quality/src/stryker/index.ts", "kalfa/quality/src/stryker/Plant.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              strykerMutatorAny,
              kampusAnyQ8,
              anyNextAnyQ8,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // V3 (@kalfa/quality/vitest): what the folder ships imports no kalfa package, so a repo's tests stay light. Its laws may import the package by its own name, so its `*.test.ts` and `*.test-support.ts` files are left out; a `*Test.ts` file is a shipped suite and is held to the rule. An override replaces a rule's options, so this repeats Q8's entries and adds its own.
      files: ["kalfa/quality/src/vitest/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx", "kalfa/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyV3,
              kampusAnyQ8,
              anyNextAnyQ8,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // V4 (@kalfa/quality/vitest): the root loads no native database module. The four files the root reads import neither node:sqlite nor sqlite nor ./TestDatabase. It repeats V3's entries, which it replaces for these files, and a fifth root file has to be added to this list by hand.
      files: [
        "kalfa/quality/src/vitest/index.ts",
        "kalfa/quality/src/vitest/Depth.ts",
        "kalfa/quality/src/vitest/Recorder.ts",
        "kalfa/quality/src/vitest/Stub.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              nodeSqlite,
              sqlite,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyV3,
              kampusAnyQ8,
              anyNextAnyQ8,
              testDatabase,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // O15 (@kalfa/quality/oxlint): what the folder ships imports no kalfa package and no path into oxlint-plugins/, so any repo can load the entry point alone. Its laws may import the package by its own name, so its tests and test support are left out. It repeats V3's entries (which repeat Q8's) and adds its own.
      files: ["kalfa/quality/src/oxlint/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx", "kalfa/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyO15,
              anyOxlintPluginsAny,
              kampusAnyQ8,
              anyNextAnyQ8,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // D13 and D14 (@kalfa/diagnostics says what a diagnostic is and nothing about printing one): its source imports no kalfa or repo package and no path out of the package, no Node module in either spelling,
      // never prints (no Console, Stdio, Terminal, no console) and never picks an exit code (no process, no Runtime, no @effect/platform-node, whose runMain sets one). The global object is refused too, so
      // `globalThis.process` is no way round. Its tests are left out. An override replaces a rule's options, so this repeats the base entries and adds its own.
      files: ["kalfa/diagnostics/src/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx"],
      rules: {
        "eslint/no-console": "error",
        "eslint/no-restricted-globals": [
          "error",
          {
            name: "console",
            message:
              "D14 (@kalfa/diagnostics never prints): a diagnostic is data, and the command that prints it is CLI's.",
          },
          {
            name: "process",
            message:
              "D14 (@kalfa/diagnostics never picks an exit code): it reads no process and sets no exit code; the command that prints diagnostics picks the code.",
          },
          {
            name: "globalThis",
            message:
              "D14 (@kalfa/diagnostics never prints and never picks an exit code): `globalThis.console` and `globalThis.process` reach what `console` and `process` are refused for, so the global object itself is refused.",
          },
          {
            name: "global",
            message:
              "D14 (@kalfa/diagnostics never prints and never picks an exit code): `global` is Node's global object, the same way round as `globalThis`.",
          },
          {
            name: "self",
            message:
              "D14 (@kalfa/diagnostics never prints and never picks an exit code): `self` is the global object in a worker, the same way round as `globalThis`.",
          },
          {
            name: "window",
            message:
              "D14 (@kalfa/diagnostics never prints and never picks an exit code): `window` is the global object in a browser, the same way round as `globalThis`.",
          },
          "setTimeout",
          "setInterval",
        ],
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectConsole,
              effectStdio,
              effectTerminal,
              effectRuntimeD14,
              effectConsoleStdio,
              effectRuntimeD142,
              effectPlatformNodeD14,
              process,
              console,
              fs,
              fsPromises,
              tty,
              readline,
              readlinePromises,
              childProcess,
              workerThreads,
              cluster,
              module,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyD14,
              effectPlatformNodeAnyD14,
              kalfaAnyD13,
              anyD13,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // Source control (@kalfa/git) is a library with no Node import and no other package. An override replaces a rule's options, so this repeats the base entries and adds its own. Every pattern that means "and below" ends in /**, never /*.
      files: ["kalfa/git/src/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectPlatformNodeKalfaGitThe,
              effectVitestKalfaGitTest,
              vitestKalfaGitTest,
              fastCheckKalfaGitGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaGitImports,
              effectProcessKalfaGitOnly,
              effectPlatformNodeAnyKalfaGitNo,
              kalfaAnyKalfaGitImports,
              anyNextAnyKalfaGitImports,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
        "eslint/no-console": "error",
      },
      excludeFiles: ["**/*.test.ts", "**/*Test.ts", "**/*.test-support.ts", "kalfa/git/src/ProcessRepository.ts"],
    },
    {
      // Source control's one file that spawns: the same rows as above, less effect/process, which ProcessRepository.ts alone may import.
      files: ["kalfa/git/src/ProcessRepository.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectPlatformNodeKalfaGitThe,
              effectVitestKalfaGitTest,
              vitestKalfaGitTest,
              fastCheckKalfaGitGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaGitImports2,
              effectPlatformNodeAnyKalfaGitNo,
              kalfaAnyKalfaGitImports,
              anyNextAnyKalfaGitImports,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
        "eslint/no-console": "error",
      },
    },
    {
      // The Ledger (@kalfa/ledger, ticket 2082) is a library that imports `@kalfa/diagnostics/Hidden` and no other kalfa package, no Telemetry, no Node module and no platform package: its spans are made with `Effect.fn`, and the app joins the Node layer at the top. An override replaces a rule's options, so this repeats the base entries and adds its own. Every pattern that means "and below" ends in /**, never /*. `fast-sha256` is imported by `EntryId.ts` alone (the next override). Tests and test support are left out, and `LedgerTest.ts`, the one file that loads the test tools, has the override after the next one.
      files: ["kalfa/ledger/src/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectPlatformNodeKalfaLedgerThe,
              effectVitestKalfaLedgerTest,
              vitestKalfaLedgerTest,
              fastCheckKalfaLedgerGenerators,
              fastSha256,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaLedgerImports,
              opentelemetryAnyKalfaLedgerImports,
              effectProcessKalfaLedgerSpawns,
              effectPlatformAnyKalfaLedgerNo,
              kalfaAnyKalfaLedgerImports,
              anyNextAnyKalfaLedgerImports,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
        "eslint/no-console": "error",
      },
      excludeFiles: [
        "**/*.test.ts",
        "**/*.test-support.ts",
        "kalfa/ledger/src/EntryId.ts",
        "kalfa/ledger/src/LedgerTest.ts",
      ],
    },
    {
      // @kalfa/ledger's one file that hashes: the same rows as above, less `fast-sha256`, which EntryId.ts alone may import (L2).
      files: ["kalfa/ledger/src/EntryId.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectPlatformNodeKalfaLedgerThe,
              effectVitestKalfaLedgerTest,
              vitestKalfaLedgerTest,
              fastCheckKalfaLedgerGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaLedgerImports,
              opentelemetryAnyKalfaLedgerImports,
              effectProcessKalfaLedgerSpawns,
              effectPlatformAnyKalfaLedgerNo2,
              kalfaAnyKalfaLedgerImports,
              anyNextAnyKalfaLedgerImports,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
        "eslint/no-console": "error",
      },
    },
    {
      // The Ledger's `/test` entry point (@kalfa/ledger, ticket 2082, L1): the same rows as the package's own override, less the two test tools, which this file alone loads. It takes `vitest` and `@effect/vitest` by their roots and nothing else of what the rest of the package refuses: no kalfa package but `@kalfa/diagnostics/Hidden`, no Telemetry, no Node module, no platform package, no `fast-check` and no `fast-sha256`. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/ledger/src/LedgerTest.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectPlatformNodeKalfaLedgerThe,
              fastCheckKalfaLedgerGenerators,
              fastSha256,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaLedgerImports,
              opentelemetryAnyKalfaLedgerImports,
              effectProcessKalfaLedgerSpawns,
              effectPlatformAnyKalfaLedgerNo3,
              kalfaAnyKalfaLedgerImports,
              anyNextAnyKalfaLedgerImports,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
        "eslint/no-console": "error",
      },
    },
    {
      // CI paths, law 20 (the plan for CI paths, slice 2): the tests on the reader list in
      // .github/ci/changes.mjs, which a comment-only change still runs, may import the exam's plant
      // helper. Each block repeats the rule as its own folder's override has it, less the plant entry:
      // change them together.
      files: [
        "next/apps/fabrika/src/exam/**",
        "next/apps/fabrika/src/settings-generated.test.ts",
        "next/apps/fabrika/src/build.integration.test.ts",
        "next/apps/fabrika/src/build-command.integration.test.ts",
        "next/apps/fabrika/src/instance-one-file.integration.test.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [radixUiColorsAny, decimalturnTomlPatchAny, tomlEslintParserAny, anySettingsTomlParserTs],
          },
        ],
      },
    },
    {
      // The reader list's libfabrika folder: the rule as next/packages/libfabrika/src/** has it.
      files: ["next/packages/libfabrika/src/node/build/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },

    // The anti-slop rules the owner took, last, so nothing after them turns one down (we use the anti-slop plugin as it ships, never our own copy of its rules). Each
    // block is on as an error across the whole scope, and its `excludeFiles` names only the folders
    // where its rule still has hits. A new folder is on from its first file. A pull request that
    // brings a folder to zero removes it here, and a whole `pnpm lint` fails until it does
    // (oxlint-plugins/anti-slop.ts), so a list only shrinks. A rule is never "off" or "warn".
    {
      // A ternary deeper than two is hard to read, so it becomes a lookup, a named function or a machine: no ternary nests more than 2 deep.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".agents/**",
        ".github/ci/**",
        "kalfa/config/src/**",
        "kalfa/quality/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/ci/**",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/tezgah/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/pipeline/**",
        "oxlint-plugins/**",
        "scripts/typecheck/**",
      ],
      rules: { "anti-slop/max-ternary-depth": ["error", { maxDepth: 2 }] },
    },
    {
      // Every type cast carries a `SAFETY:` comment that says the fact the compiler cannot see.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".github/ci/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/desktop/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/tezgah/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/counter/**",
        "next/programs/pipeline/**",
        "oxlint-plugins/**",
        "scripts/typecheck.test.ts",
      ],
      rules: { "anti-slop/require-safety-comment-for-type-assertion": ["error", { markers: ["SAFETY"] }] },
    },
    {
      // We use the anti-slop plugin as it ships, never our own copy of its rules: no `unknown` parameter but a `cause` or a type guard's subject.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".agents/**",
        ".github/ci/**",
        "kalfa/config/src/**",
        "kalfa/quality/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/tezgah/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/chaos/**",
        "next/programs/counter/**",
        "next/programs/tezgah/**",
        "oxlint-plugins/**",
      ],
      rules: { "anti-slop/no-unknown-parameters": "error" },
    },
    {
      // We use the anti-slop plugin as it ships, never our own copy of its rules: no function returns `unknown`.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".github/ci/**",
        "kalfa/config/src/**",
        "kalfa/quality/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
        "next/programs/counter/**",
        "oxlint-plugins/**",
      ],
      rules: { "anti-slop/no-unknown-returns": "error" },
    },
    {
      // We use the anti-slop plugin as it ships, never our own copy of its rules: no runtime `typeof` check but a probe for a binding that may not exist.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".github/ci/**",
        "kalfa/quality/src/**",
        "kalfa/records/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
        "oxlint-plugins/**",
      ],
      rules: { "anti-slop/no-runtime-typeof": "error" },
    },
    {
      // Nothing shows an agent a banned shape, so shape rules cover tests and tooling too: no tagged value written by hand.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".agents/**",
        ".github/ci/**",
        "kalfa/config/**",
        "kalfa/quality/src/**",
        "kalfa/records/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/desktop/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/presence/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/checklist/**",
        "next/programs/counter/**",
        "next/programs/inbox/**",
        "next/programs/pipeline/**",
        "next/programs/tezgah/**",
        "oxlint-plugins/**",
        "scripts/typecheck-lock.test.ts",
        "scripts/typecheck.test.ts",
      ],
      rules: { "anti-slop-effect/no-manual-tagged-construction": "error" },
    },
    {
      // Nothing shows an agent a banned shape, so shape rules cover tests and tooling too: no tagged type written by hand.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".github/ci/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/desktop/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/mcp/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/checklist/**",
        "next/programs/counter/**",
        "next/programs/pipeline/**",
        "next/programs/tezgah/**",
        "oxlint-plugins/**",
      ],
      rules: { "anti-slop-effect/no-manual-tagged-type": "error" },
    },
    {
      // A tagged value is matched by its union's matcher or Effect's Match, never by comparing `_tag`.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".agents/**",
        ".github/ci/**",
        "kalfa/config/src/**",
        "kalfa/records/src/**",
        "next/apps/fabrika/**",
        "next/packages/libfabrika/src/*",
        "next/packages/libfabrika/src/access/**",
        "next/packages/libfabrika/src/ci/**",
        "next/packages/libfabrika/src/client/**",
        "next/packages/libfabrika/src/cloudflare/**",
        "next/packages/libfabrika/src/codehost/**",
        "next/packages/libfabrika/src/desktop/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/gateway/**",
        "next/packages/libfabrika/src/ledger/**",
        "next/packages/libfabrika/src/node/**",
        "next/packages/libfabrika/src/packs/**",
        "next/packages/libfabrika/src/permissions/**",
        "next/packages/libfabrika/src/presence/**",
        "next/packages/libfabrika/src/processes/**",
        "next/packages/libfabrika/src/runtime/**",
        "next/packages/libfabrika/src/schedules/**",
        "next/packages/libfabrika/src/settings/**",
        "next/packages/libfabrika/src/tasks/**",
        "next/packages/libfabrika/src/telemetry/**",
        "next/packages/libfabrika/src/tezgah/**",
        "next/packages/libfabrika/src/transport/**",
        "next/packages/tuval/**",
        "next/programs/chaos/**",
        "next/programs/checklist/**",
        "next/programs/pipeline/**",
        "next/programs/tezgah/**",
        "oxlint-plugins/**",
      ],
      rules: { "anti-slop-effect/no-manual-tag-comparison": "error" },
    },
    {
      // A tagged value is matched, never compared by its _tag by hand: a ternary chain over one value's literals is a Match.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: [
        ".agents/**",
        "kalfa/quality/src/**",
        "next/packages/libfabrika/src/email/**",
        "next/packages/libfabrika/src/mcp/**",
        "oxlint-plugins/**",
        "scripts/typecheck/**",
      ],
      rules: { "anti-slop-effect/prefer-effect-match": "error" },
    },
    {
      // We use the anti-slop plugin as it ships, never our own copy of its rules; a blank line sets statements apart, and every body has braces: a blank line before a `return` and every control statement, around a multi-line
      // binding, and between top-level statements, as the rule ships.
      files: [
        "next/**",
        "kalfa/**",
        ".agents/**",
        "oxlint-plugins/**",
        ".github/ci/**",
        "scripts/typecheck.ts",
        "scripts/typecheck/**",
        "scripts/typecheck.test.ts",
        "scripts/typecheck-lock.test.ts",
      ],
      excludeFiles: ["scripts/typecheck-lock.test.ts", "scripts/typecheck.test.ts", "scripts/typecheck/**"],
      rules: { "anti-slop/require-readable-spacing": "error" },
    },
    {
      files: ["kalfa/config/src/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              kampusAnyTheConfigEngine,
            ],
          },
        ],
      },
      excludeFiles: [
        "kalfa/config/src/**/*.test.ts",
        "kalfa/config/src/**/*.test-support.ts",
        "kalfa/config/src/internal/toml.ts",
      ],
    },
    {
      files: ["kalfa/config/src/**/*.test.ts", "kalfa/config/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
              playwrightElectron,
              playwrightTestElectron,
            ],
            patterns: [
              anyOxlintPluginsPlantTs,
              radixUiColorsAny,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anyInternalAny,
              kampusAnyTheConfigEngine2,
            ],
          },
        ],
      },
    },
    {
      files: ["kalfa/config/src/internal/toml.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [radixUiColors, playwrightElectron, playwrightTestElectron, reactUseState],
            patterns: [anyOxlintPluginsPlantTs, radixUiColorsAny, anyInternalAny, kampusAnyTheParserAdapter],
          },
        ],
      },
    },
    {
      files: ["kalfa/config/src/*.ts"],
      excludeFiles: ["kalfa/config/src/**/*.test.ts"],
      rules: {
        "unicorn/filename-case": [
          "error",
          {
            case: "pascalCase",
          },
        ],
      },
    },
    {
      // @kalfa/markdown (ticket 1926) takes text and gives data: it imports no kalfa or repo package, no Telemetry (its one span is made with `Effect.fn`), no Node module and no platform package, and prints nothing.
      // A bare builtin such as `fs` is refused for every file by `unicorn/prefer-node-protocol`; `fabrika/no-node-imports` checks nothing in kalfa/, so the `node:` group is here. `node:*` holds `node:fs` and not `node:fs/promises`, so both
      // spellings are listed. Its tests and test support are left out. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/markdown/src/**"],
      excludeFiles: ["kalfa/markdown/src/**/*.test.ts", "kalfa/markdown/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaMarkdownImports,
              opentelemetryAnyKalfaMarkdownImports,
              nodeAnyKalfaMarkdownTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/markdown prints nothing." },
          { name: "process", message: "@kalfa/markdown reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/markdown uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/markdown uses no Node global." },
          { name: "self", message: "@kalfa/markdown uses no global object." },
          { name: "window", message: "@kalfa/markdown uses no global object." },
        ],
      },
    },
    {
      // @kalfa/github (ticket 1944) declares a REST operation and calls it through a service: it imports no kalfa or repo package, no Telemetry (its one span is made with `Effect.fn`), no Node module and no platform package, reads GitHub's types
      // from `@octokit/openapi-types` as types only (the package has no JavaScript to load), and prints nothing. `node:*` holds `node:fs` and not `node:fs/promises`, so both spellings are listed, and every name of Node 26's
      // `require("node:module").builtinModules` is written bare below, subpaths included (regenerate the list with that call when Node moves). The other `@octokit` packages are listed by the shape of their names, not by a `!` exemption of the types package: oxlint reads the groups together, and an exemption in one group un-restricts a value import of that package in the other. The live Layer (ticket 1945) reaches the network through Effect's `HttpClient`, so `effect/http` is let through the bare-name Node group (its last two entries); `Settings.ts` has its own override below and refuses it again. Its tests and test support are left out. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/github/src/**"],
      excludeFiles: ["kalfa/github/src/**/*.test.ts", "kalfa/github/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaGithubImports,
              opentelemetryAnyKalfaGithubImports,
              nodeAnyKalfaGithubTakes,
              httpAgentKalfaGithubTakes,
              octokitOpenapiTypes,
              octokit,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/github prints nothing." },
          { name: "process", message: "@kalfa/github reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/github uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/github uses no Node global." },
          { name: "self", message: "@kalfa/github uses no global object." },
          { name: "window", message: "@kalfa/github uses no global object." },
          { name: "Function", message: "@kalfa/github builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/github does no IO: the live Layer reaches the network through Effect's HttpClient.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/github does no IO: the live Layer reaches the network through Effect's HttpClient.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/github does no IO: the live Layer reaches the network through Effect's HttpClient.",
          },
        ],
      },
    },
    {
      // @kalfa/github's settings (ticket 1945, slice 2) are the one file of the package that imports a kalfa package: `Settings.ts` declares
      // `github.api-url`, `github.poll-interval` and `github.redirects` through `@kalfa/config`'s root entry. An override replaces a rule's
      // options, so this repeats the package override's entries above, with `@kalfa/config` allowed and the rest of the package, `effect/http`
      // and the other kalfa packages still refused. Every other rule of the package override still applies to this file.
      files: ["kalfa/github/src/Settings.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnySettingsTsImports,
              effectHttp,
              gitHubTs,
              opentelemetryAnyKalfaGithubImports,
              nodeAnyKalfaGithubTakes,
              httpAgentKalfaGithubTakes2,
              octokitOpenapiTypes,
              octokit,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // @kalfa/cli (ticket 2076) reads no environment variable: what a subcommand needs is a setting it declares, so a run on one machine is the run on another.
      // It is the one kalfa package whose `bin` reads `process` (to wait for standard output before it exits), so `process` itself is not banned: its `env` is,
      // and so is the global object's way to it. An override replaces a rule's options, so this repeats the `kalfa/**/*` entries above. Its tests are left out.
      files: ["kalfa/cli/src/**"],
      excludeFiles: ["kalfa/**/*.test.ts", "kalfa/**/*.test.tsx"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          {
            object: "Data",
            property: "TaggedError",
            message:
              "Use Schema.TaggedError (a trusted lint rule replaces ours where it catches as much, the Effect checker's preferSchemaTaggedError).",
          },
          {
            object: "JSON",
            property: "parse",
            message:
              "Decode with Effect Schema (Schema.fromJsonString or Schema.UnknownFromJsonString), not a bare JSON.parse (next/ follows Effect's code style and doc comments).",
          },
          {
            object: "Reflect",
            property: "get",
            message:
              "Decode with Schema, or narrow first (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "set",
            message:
              "Assign through the type (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "Reflect",
            property: "has",
            message:
              "Narrow with Predicate.hasProperty (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "globalThis",
            property: "Reflect",
            message:
              "Name Reflect directly, so lint can read the call (a field is read through its type or a decode, never past it with Reflect).",
          },
          {
            object: "process",
            property: "env",
            message:
              "@kalfa/cli reads no environment variable: what a subcommand needs is a setting it declares and reads through its own Configuration.",
          },
          {
            object: "globalThis",
            property: "process",
            message:
              "@kalfa/cli reads no environment variable, and `globalThis.process` is the same door as `process`.",
          },
        ],
      },
    },
    {
      // @kalfa/secrets (ticket 2053) holds secrets by name and signs with keys. It imports `@kalfa/config` and no other kalfa or repo package (decision 0047: it is usable alone), no Telemetry (its spans are made with `Effect.fn`), no Node module and no platform package, and prints nothing: a console line is a place a value could land. `node:*` holds `node:fs` and not `node:fs/promises`, so both spellings are listed, and every name of Node 26's
      // `require("node:module").builtinModules` is written bare below, subpaths included (regenerate the list with that call when Node moves). `@kalfa/config`'s subpaths stay refused: only its root entry is let through. Its tests, test support and `StoreTest.ts` (the `/test` entry point, which loads `@effect/vitest`) are left out, and `MemoryStore.ts` has its own override below that refuses every kalfa package. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/secrets/src/**"],
      excludeFiles: [
        "kalfa/secrets/src/**/*.test.ts",
        "kalfa/secrets/src/**/*.test-support.ts",
        "kalfa/secrets/src/StoreTest.ts",
        "kalfa/secrets/src/MemoryStore.ts",
        "kalfa/secrets/src/Signer.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaSecretsImports,
              effectCrypto,
              opentelemetryAnyKalfaSecretsImports,
              nodeAnyKalfaSecretsTakes,
              httpAgentKalfaSecretsTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/secrets prints nothing." },
          { name: "process", message: "@kalfa/secrets reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/secrets uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/secrets uses no Node global." },
          { name: "self", message: "@kalfa/secrets uses no global object." },
          { name: "window", message: "@kalfa/secrets uses no global object." },
          { name: "Function", message: "@kalfa/secrets builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/secrets's signer (ticket 2053) is the one file of the package that imports Effect's crypto, `effect/crypto`, and the one that opens a held key's text with `Redacted.value` (`fabrika/no-redacted-value` is off here and nowhere else in the package): it reads the text once, hands it to Effect's `KeyFormat`, and keeps the key from then on as one that cannot be exported. Everything else is the package override's above, repeated, since an override replaces a rule's options.
      files: ["kalfa/secrets/src/Signer.ts"],
      rules: {
        "fabrika/no-redacted-value": "off",
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaSecretsImports,
              opentelemetryAnyKalfaSecretsImports,
              nodeAnyKalfaSecretsTakes,
              httpAgentKalfaSecretsTakes2,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/secrets prints nothing." },
          { name: "process", message: "@kalfa/secrets reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/secrets uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/secrets uses no Node global." },
          { name: "self", message: "@kalfa/secrets uses no global object." },
          { name: "window", message: "@kalfa/secrets uses no global object." },
          { name: "Function", message: "@kalfa/secrets builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/secrets's memory store (ticket 2053, the `/memory` entry point) imports no kalfa package at all, `@kalfa/config` included: a store is swapped for another one, so it holds nothing of ours but the package's own files (its ports are in `Store.ts`). Everything else is the package override's above, repeated, since an override replaces a rule's options.
      files: ["kalfa/secrets/src/MemoryStore.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyMemoryStoreTsIs,
              effectCrypto,
              opentelemetryAnyKalfaSecretsImports,
              nodeAnyKalfaSecretsTakes,
              httpAgentKalfaSecretsTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/secrets prints nothing." },
          { name: "process", message: "@kalfa/secrets reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/secrets uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/secrets uses no Node global." },
          { name: "self", message: "@kalfa/secrets uses no global object." },
          { name: "window", message: "@kalfa/secrets uses no global object." },
          { name: "Function", message: "@kalfa/secrets builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/secrets does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/codehost (ticket 1950) reads a change request from a code host. Its product files import `effect`, `@kalfa/config`'s root and `@kalfa/git/CommitId` and `@kalfa/git/Ref`, the commit and branch names a change request holds, and no other kalfa or repo package (decision 0047: it is usable alone). They import no Telemetry (its span is made with `Effect.withSpan`), no Node module, no platform package and no test tool, and print nothing. `MemoryHost.ts` and `CodeHostTest.ts` have their own overrides below, which refuse every kalfa package. An override replaces a rule's options, so this repeats the base entries; the Node module list is the one the secrets override holds.
      files: ["kalfa/codehost/src/**"],
      excludeFiles: [
        "kalfa/codehost/src/**/*.test.ts",
        "kalfa/codehost/src/**/*.test-support.ts",
        "kalfa/codehost/src/CodeHostTest.ts",
        "kalfa/codehost/src/MemoryHost.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              effectVitestKalfaCodehostTest,
              vitestKalfaCodehostTest,
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              effectVitestAnyKalfaCodehostTest,
              radixUiColorsAny,
              kalfaAnyKalfaCodehostImports,
              opentelemetryAnyKalfaCodehostImports,
              nodeAnyKalfaCodehostTakes,
              httpAgentKalfaCodehostTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/codehost prints nothing." },
          { name: "process", message: "@kalfa/codehost reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/codehost uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/codehost uses no Node global." },
          { name: "self", message: "@kalfa/codehost uses no global object." },
          { name: "window", message: "@kalfa/codehost uses no global object." },
          { name: "Function", message: "@kalfa/codehost builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/codehost's memory host (ticket 1950, the `/memory` entry point) imports no kalfa package at all, `@kalfa/git` and `@kalfa/config` included, and no test tool: a host is swapped for another one, so it holds nothing of ours but the package's own files. Everything else is the package override's above, repeated, since an override replaces a rule's options.
      files: ["kalfa/codehost/src/MemoryHost.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              effectVitestKalfaCodehostTest,
              vitestKalfaCodehostTest,
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              effectVitestAnyKalfaCodehostTest,
              radixUiColorsAny,
              kalfaAnyMemoryHostTsIs,
              opentelemetryAnyKalfaCodehostImports,
              nodeAnyKalfaCodehostTakes,
              httpAgentKalfaCodehostTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/codehost prints nothing." },
          { name: "process", message: "@kalfa/codehost reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/codehost uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/codehost uses no Node global." },
          { name: "self", message: "@kalfa/codehost uses no global object." },
          { name: "window", message: "@kalfa/codehost uses no global object." },
          { name: "Function", message: "@kalfa/codehost builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/codehost's laws (ticket 1950, the `/test` entry point) and the test support they load (`CodeHost.test-support.ts`) import no kalfa package at all, and `@effect/vitest`, which a suite of laws needs: a runner of another host adapter loads them, so they hold nothing of ours but the package's own files. Everything else is the package override's above, repeated, since an override replaces a rule's options.
      files: ["kalfa/codehost/src/CodeHostTest.ts", "kalfa/codehost/src/CodeHost.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyCodeHostTestTsIs,
              opentelemetryAnyKalfaCodehostImports,
              nodeAnyKalfaCodehostTakes,
              httpAgentKalfaCodehostTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/codehost prints nothing." },
          { name: "process", message: "@kalfa/codehost reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/codehost uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/codehost uses no Node global." },
          { name: "self", message: "@kalfa/codehost uses no global object." },
          { name: "window", message: "@kalfa/codehost uses no global object." },
          { name: "Function", message: "@kalfa/codehost builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/codehost does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/transport (ticket 2066) moves values over a socket it is given. It imports no other package of this repository and no tea package (decision 0047: it is usable alone), no Telemetry (its span is made with Effect's own calls, decision 0063), no platform package and no Node module (the app joins the socket Layer at the top), and no test tool. Tests, test support and the integration file are left out below: an override applies to product files only. An override replaces a rule's options, so this repeats the base entries and adds its own. Every pattern that means "and below" ends in /**, never /*.
      files: ["kalfa/transport/src/**"],
      excludeFiles: ["**/*.test.ts", "**/*.test-support.ts", "**/*.integration.test.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectVitestKalfaTransportTest,
              vitestKalfaTransportTest,
              fastCheckKalfaTransportGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaTransportImports,
              effectPlatformAnyKalfaTransportImports,
              effectVitestAnyKalfaTransportNo,
              opentelemetryAnyKalfaTransportImports,
              kalfaAnyKalfaTransportImports,
              anyNextAnyKalfaTransportImports,
              alchemy,
              cloudflareAnyL2,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // The Cloudflare half of @kalfa/transport (ticket 2067): `Gateway`, `Hibernation`, `serve` and the stand-in, in src/cloudflare/**. It alone may import `@kalfa/diagnostics/Hidden` (L1b), for `NoteError`'s hidden cause, as the Ledger does; the core's override keeps refusing every kalfa package. It repeats the package override's entries, WITHOUT the two Alchemy patterns the core refuses (this half imports `alchemy` and `@alchemy.run/cloudflare` on purpose), and adds L1: Cloudflare is reached only through Alchemy, so no `cloudflare:*`, no `@cloudflare/**`, no `miniflare`, `workerd`, `wrangler`, no `@alchemy.run/cloudflare-runtime`, no Alchemy `RawWebSocket` name, and no `WebSocketPair`, `WebSocketRequestResponsePair` or `Response` global. L2: it reads the core only through `../index.ts` and `../MemorySocket.ts`. @kalfa/transport (ticket 2066) moves values over a socket it is given. It imports no other package of this repository and no tea package (decision 0047: it is usable alone), no Telemetry (its span is made with Effect's own calls, decision 0063), no platform package and no Node module (the app joins the socket Layer at the top), and no test tool. Tests, test support and the integration file are left out below: an override applies to product files only. An override replaces a rule's options, so this repeats the base entries and adds its own. Every pattern that means "and below" ends in /**, never /*.
      files: ["kalfa/transport/src/cloudflare/**"],
      excludeFiles: ["**/*.test.ts", "**/*.test-support.ts", "**/*.integration.test.ts"],
      rules: {
        // `RawWebSocket` is the platform's own socket type (L1): refused as a name an import brings in. A path entry with `importNames` would also refuse `import * as Cloudflare`, which every file here writes.
        "eslint/id-denylist": ["error", "where", "why", "what", "who", "how", "RawWebSocket"],
        "eslint/no-restricted-globals": [
          "error",
          {
            name: "WebSocketPair",
            message:
              "L1: Cloudflare is reached only through Alchemy. Accept a socket with `Cloudflare.upgrade`, never `new WebSocketPair()`.",
          },
          {
            name: "WebSocketRequestResponsePair",
            message: "L1: Cloudflare is reached only through Alchemy. Accept a socket with `Cloudflare.upgrade`.",
          },
          {
            name: "Response",
            message:
              "L1: answer with Effect's HttpServerResponse (Alchemy's `Cloudflare.upgrade` gives it), never a raw `Response`.",
          },
        ],
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectVitestKalfaTransportTest,
              vitestKalfaTransportTest,
              fastCheckKalfaTransportGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaTransportImports2,
              effectPlatformAnyKalfaTransportImports,
              effectVitestAnyKalfaTransportNo,
              opentelemetryAnyKalfaTransportImports,
              kalfaAnyKalfaTransportImports2,
              anyNextAnyKalfaTransportImports,
              alchemyRunCloudflareAny,
              cloudflareAnyL1,
              anyL2,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // The stream functions (Transport.ts) and the hello (Hello.ts and the two files under internal/ it is built on) stay apart from the format: they call `Format`'s `write` and `read` and never the JSON-RPC frame's own writer (the line format a test passes in its place must work with no change here). The package override's entries, repeated, and one more.
      files: [
        "kalfa/transport/src/Transport.ts",
        "kalfa/transport/src/Hello.ts",
        "kalfa/transport/src/internal/message.ts",
        "kalfa/transport/src/internal/connection.ts",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectVitestKalfaTransportTest,
              vitestKalfaTransportTest,
              fastCheckKalfaTransportGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaTransportImports,
              effectPlatformAnyKalfaTransportImports,
              effectVitestAnyKalfaTransportNo,
              opentelemetryAnyKalfaTransportImports,
              kalfaAnyKalfaTransportImports,
              anyNextAnyKalfaTransportImports,
              alchemy,
              cloudflareAnyL2,
              internalJsonRpcAnyTheStreamFunctions,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // The memory pair (MemorySocket.ts) is a socket and knows no format and no stream function: it imports neither the JSON-RPC frame, `Format.ts` nor `Transport.ts`. The package override's entries, repeated, and more.
      files: ["kalfa/transport/src/MemorySocket.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              effectVitestKalfaTransportTest,
              vitestKalfaTransportTest,
              fastCheckKalfaTransportGenerators,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              nodeAnyKalfaTransportImports,
              effectPlatformAnyKalfaTransportImports,
              effectVitestAnyKalfaTransportNo,
              opentelemetryAnyKalfaTransportImports,
              kalfaAnyKalfaTransportImports,
              anyNextAnyKalfaTransportImports,
              alchemy,
              cloudflareAnyL2,
              internalJsonRpcAnyMemorySocketTsIs,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
      },
    },
    {
      // @kalfa/permissions (ticket 2092) declares a model of what a subject may do, and checks a permission against relationships. Slice 1 (the model) imports no kalfa or repo package (decision 0047: it is usable alone; slice 2 lets through the Ledger's error classes by name, decision 0091), no Telemetry (its spans are made with Effect's own), no Node module and no platform package, and prints nothing. `node:*` holds `node:fs` and not `node:fs/promises`, so both spellings are listed, and every name of Node 26's
      // `require("node:module").builtinModules` is written bare below, subpaths included (regenerate the list with that call when Node moves). Its tests and test support are left out. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/permissions/src/**"],
      excludeFiles: ["kalfa/permissions/src/**/*.test.ts", "kalfa/permissions/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaPermissionsImports,
              opentelemetryAnyKalfaPermissionsImports,
              nodeAnyKalfaPermissionsTakes,
              httpAgentKalfaPermissionsTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/permissions prints nothing." },
          { name: "process", message: "@kalfa/permissions reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/permissions uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/permissions uses no Node global." },
          { name: "self", message: "@kalfa/permissions uses no global object." },
          { name: "window", message: "@kalfa/permissions uses no global object." },
          { name: "Function", message: "@kalfa/permissions builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/permissions does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/permissions does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/permissions does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/program (ticket 2126) is a program with named states, run as a stream on a journal. Its core imports no kalfa or repo package (decision 0047), no Telemetry (its spans are made with Effect's own), no effect/cli or effect/ai, no Node module and no platform package, and prints nothing. L1 and L2: the files beside the root name no @demlik package; only src/internal/** imports tea.
      // `require("node:module").builtinModules` is written bare below, subpaths included (regenerate the list with that call when Node moves). Its tests and test support are left out. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/program/src/*.ts"],
      excludeFiles: ["kalfa/program/src/**/*.test.ts", "kalfa/program/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaProgramImports,
              opentelemetryAnyKalfaProgramImports,
              effectCli,
              demlikAnyL2,
              nodeAnyKalfaProgramTakes,
              httpAgentKalfaProgramTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/program prints nothing." },
          { name: "process", message: "@kalfa/program reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/program uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/program uses no Node global." },
          { name: "self", message: "@kalfa/program uses no global object." },
          { name: "window", message: "@kalfa/program uses no global object." },
          { name: "Function", message: "@kalfa/program builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/program does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/program does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/program does no IO: no network of its own.",
          },
        ],
      },
    },
    {
      // @kalfa/program, src/internal/**: the same limits as the files beside the root (L1), and tea comes in by its root, @demlik/tea/effect and @demlik/tea/mem only (L2). The relative ban is one level deeper here, so a path to a sibling of src/ is allowed and a path out of the package is not.
      // `require("node:module").builtinModules` is written bare below, subpaths included (regenerate the list with that call when Node moves). Its tests and test support are left out. An override replaces a rule's options, so this repeats the base entries.
      files: ["kalfa/program/src/internal/**"],
      excludeFiles: ["kalfa/program/src/**/*.test.ts", "kalfa/program/src/**/*.test-support.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              radixUiColors,
              playwrightElectron,
              playwrightTestElectron,
              decimalturnTomlPatch,
              tomlEslintParser,
              reactUseState,
            ],
            patterns: [
              radixUiColorsAny,
              kalfaAnyKalfaProgramImports2,
              opentelemetryAnyKalfaProgramImports,
              effectCli,
              demlikAnyL22,
              nodeAnyKalfaProgramTakes,
              httpAgentKalfaProgramTakes,
              anyOxlintPluginsPlantTs,
              decimalturnTomlPatchAny,
              tomlEslintParserAny,
              anySettingsTomlParserTs,
            ],
          },
        ],
        "eslint/no-console": "error",
        "eslint/no-new-func": "error",
        "eslint/no-restricted-globals": [
          "error",
          { name: "console", message: "@kalfa/program prints nothing." },
          { name: "process", message: "@kalfa/program reads no process and no environment." },
          { name: "Buffer", message: "@kalfa/program uses no Node global." },
          {
            name: "globalThis",
            message: "A ban on `process` alone misses `globalThis.process`: no global object here.",
          },
          { name: "global", message: "@kalfa/program uses no Node global." },
          { name: "self", message: "@kalfa/program uses no global object." },
          { name: "window", message: "@kalfa/program uses no global object." },
          { name: "Function", message: "@kalfa/program builds no function from text." },
          {
            name: "fetch",
            message: "@kalfa/program does no IO: no network of its own.",
          },
          {
            name: "XMLHttpRequest",
            message: "@kalfa/program does no IO: no network of its own.",
          },
          {
            name: "WebSocket",
            message: "@kalfa/program does no IO: no network of its own.",
          },
        ],
      },
    },
  ],
} satisfies OxlintConfig;
