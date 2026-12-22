// A real Chrome that trusts one project's authority the way a person's laptop would: the authority sits in the
// certificate store of a fresh home, and Chrome reads that home. Linux only, since a Mac keeps its trust in the person's
// own keychain, which no test may touch.
//
// The virtual authenticator skips Chrome's own certificate check for passkeys, so a passkey that works proves nothing
// about the certificate. A law here first shows that the same page is refused without the trust. No switch that ignores
// certificate errors may ever be added, Playwright's `ignoreHTTPSErrors` included: it hides the same fault.
import { NodeServices } from "@effect/platform-node";
import { Duration, Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { type BrowserContext, chromium, type Page } from "playwright";
import { generate } from "selfsigned";

/** Why these laws are skipped away from Linux, for the reader of the run. */
export const skipped =
  "needs Linux: Chrome reads its trust from a folder there, and from the person's own keychain on a Mac";

class BrowserFailed extends Schema.TaggedError<BrowserFailed>()("BrowserFailed", {
  step: Schema.String,
  cause: Schema.Unknown,
}) {}
const attempt = <A>(step: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new BrowserFailed({ step, cause }) });

const days = (count: number) => new Date(Date.now() + Duration.toMillis(Duration.days(count)));

/** An authority and its certificate for these names, with the fields `ProjectTLS.ts` gives its own. */
export const certificates = (hostname: string, ...others: readonly string[]) =>
  attempt("make the certificates", async () => {
    const root = await generate([{ name: "commonName", value: "browser-law" }], {
      keyType: "ec",
      algorithm: "sha256",
      notAfterDate: days(30),
      extensions: [
        { name: "basicConstraints", cA: true, critical: true, pathLenConstraint: 0 },
        { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
      ],
    });
    const leaf = await generate([{ name: "commonName", value: hostname }], {
      keyType: "ec",
      algorithm: "sha256",
      ca: { key: root.private, cert: root.cert },
      notAfterDate: days(7),
      extensions: [
        { name: "basicConstraints", cA: false, critical: true },
        { name: "keyUsage", digitalSignature: true },
        { name: "extKeyUsage", serverAuth: true },
        {
          name: "subjectAltName",
          altNames: [hostname, ...others].map((value) => ({ type: 2, value })),
        },
      ],
    });
    return { ca: root.cert, key: leaf.private, cert: leaf.cert };
  });

/** A new home whose certificate store trusts exactly these authorities, or none. */
const homeFor = Effect.fnUntraced(function* (trusted: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "browser-home-" });
  const store = path.join(home, ".pki", "nssdb");
  yield* fs.makeDirectory(store, { recursive: true });
  const certutil = Effect.fnUntraced(function* (...args: readonly string[]) {
    const code = yield* spawner.exitCode(
      ChildProcess.make("certutil", ["-d", `sql:${store}`, ...args], {
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
    if (code !== 0) return yield* new BrowserFailed({ step: `certutil ${args[0]}`, cause: code });
  });
  yield* certutil("-N", "--empty-password");
  for (const [index, ca] of trusted.entries()) {
    const file = path.join(home, `authority-${index}.pem`);
    yield* fs.writeFileString(file, ca);
    yield* certutil("-A", "-t", "C,,", "-n", `authority-${index}`, "-i", file);
  }
  return home;
});

/** Chrome with a home of its own, sending each of `hosts` to this machine. It closes with the scope. */
export const browser = Effect.fnUntraced(function* (options: {
  readonly trusted: readonly string[];
  readonly hosts: readonly string[];
}) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* homeFor(options.trusted);
  const profile = yield* fs.makeTempDirectoryScoped({ prefix: "browser-profile-" });
  return yield* Effect.acquireRelease(
    attempt("start Chrome", () =>
      chromium.launchPersistentContext(profile, {
        channel: "chrome",
        env: {
          PATH: process.env.PATH,
          HOME: home,
          // A cloud session's Chrome gives every launch one shared home unless told not to, and the trust would leak
          // from one browser into the other. Elsewhere nothing reads this.
          CHROMIUM_KEEP_HOME: "1",
        },
        args: [
          `--host-resolver-rules=${options.hosts.map((host) => `MAP ${host} 127.0.0.1`).join(",")}`,
          "--no-proxy-server",
        ],
      }),
    ),
    (context) => Effect.promise(() => context.close()),
  );
}, Effect.provide(NodeServices.layer));

/** Opens a page and says what came of it: its title, or Chrome's own name for the error. */
export const visit = (context: BrowserContext, url: string) =>
  attempt("open a page", async () => {
    const page = await context.newPage();
    try {
      await page.goto(url);
      return { page, title: await page.title() };
    } catch (error) {
      return { page, error: /net::(\w+)/u.exec(String(error))?.[1] ?? String(error) };
    }
  });

/** Gives a page a built-in authenticator that answers each prompt with a yes, as a finger on the sensor would. */
export const authenticator = (page: Page) =>
  attempt("add an authenticator", async () => {
    const session = await page.context().newCDPSession(page);
    await session.send("WebAuthn.enable");
    await session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  });
