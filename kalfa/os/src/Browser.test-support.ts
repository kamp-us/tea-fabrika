// A real Chrome that trusts one project's authority the way a person's laptop would: the authority sits in the
// certificate store of a fresh home, and Chrome reads that home. Linux only, since a Mac keeps its trust in the person's
// own keychain, which no test may touch.
//
// The virtual authenticator skips Chrome's own certificate check for passkeys, so a passkey that works proves nothing
// about the certificate. A law here first shows that the same page is refused without the trust. No switch that ignores
// certificate errors may ever be added, Playwright's `ignoreHTTPSErrors` included: it hides the same fault.
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import { createServer as createPlain } from "node:net";

import { NodeServices } from "@effect/platform-node";
import { Duration, Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { type BrowserContext, chromium, type Page } from "playwright";
import { generate } from "selfsigned";

import { makeAuthority } from "./Authority.ts";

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

/** A certificate for one server, signed by this authority. `ip` and `nameless` are what a limit must refuse. */
export const signed = (
  ca: { readonly key: string; readonly cert: string },
  names: { readonly dns?: readonly string[]; readonly ip?: string; readonly subject?: string },
) =>
  attempt("sign a certificate", async () => {
    const altNames = [
      ...(names.dns ?? []).map((value) => ({ type: 2 as const, value })),
      ...(names.ip ? [{ type: 7 as const, ip: names.ip }] : []),
    ];
    const leaf = await generate(
      [{ name: "commonName", value: names.subject ?? "Kalfa test page" }],
      {
        keyType: "ec",
        algorithm: "sha256",
        ca,
        notAfterDate: days(7),
        extensions: [
          { name: "basicConstraints", cA: false, critical: true },
          { name: "keyUsage", digitalSignature: true },
          { name: "extKeyUsage", serverAuth: true },
          ...(altNames.length ? [{ name: "subjectAltName" as const, altNames }] : []),
        ],
      },
    );
    return { key: leaf.private, cert: leaf.cert };
  });

/** An authority as the product makes it, limited to this name, and its certificate for the name and those under it. */
export const certificates = Effect.fnUntraced(function* (
  hostname: string,
  ...under: readonly string[]
) {
  const authority = yield* attempt("make the authority", () =>
    makeAuthority({ project: "browser-law", hostname, expires: days(30).getTime() }),
  );
  const leaf = yield* signed(authority, { dns: [hostname, ...under], subject: hostname });
  return { ca: authority.cert, authority, ...leaf };
});

/** A port that nothing uses now. */
export const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createPlain().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close();
      if (!address || typeof address === "string") reject(new Error("no port"));
      else resolve(address.port);
    });
  });

/** One https server on a free port. It fails where this machine has no such address. */
export const serve = (
  tls: { readonly key: string; readonly cert: string },
  listener?: RequestListener,
  bind = "127.0.0.1",
) =>
  Effect.acquireRelease(
    attempt(
      "listen on " + bind,
      () =>
        new Promise<{ readonly port: number; readonly server: ReturnType<typeof createServer> }>(
          (resolve, reject) => {
            const server = createServer(tls, listener);
            server.once("error", reject);
            server.listen(0, bind, () => {
              const address = server.address();
              if (!address || typeof address === "string") reject(new Error("no port"));
              else resolve({ port: address.port, server });
            });
          },
        ),
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );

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

/**
 * Gives a page an authenticator that answers each prompt with a yes, as a finger on the sensor would. A security key
 * brings the features Chrome uses without being asked, so its new passkeys say more than the key alone.
 */
export const authenticator = (page: Page, kind: "built in" | "security key" = "built in") =>
  attempt("add an authenticator", async () => {
    const session = await page.context().newCDPSession(page);
    await session.send("WebAuthn.enable");
    const { authenticatorId } = await session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ...(kind === "built in"
          ? { transport: "internal" }
          : {
              ctap2Version: "ctap2_1",
              transport: "usb",
              hasCredBlob: true,
              hasMinPinLength: true,
              hasPrf: true,
            }),
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    return {
      /** Whether the next finger is the person's. */
      verified: (isUserVerified: boolean) =>
        attempt("change the finger", () =>
          session.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified }),
        ),
    };
  });
