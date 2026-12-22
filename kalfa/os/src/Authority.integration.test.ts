// What a browser lets the project's own authority vouch for (ticket 4199). The authority is the one a project made for
// itself, and its real key signs the certificates that the limit must refuse.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { get } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect } from "effect";

import { addPasskey, signHere } from "./ApprovalBrowser.test-support.ts";
import { extensionsOf, hex, hosts, keyName } from "./Authority.test-support.ts";
import { limit, makeAuthority } from "./Authority.ts";
import { authenticator, browser, serve, signed, skipped, visit } from "./Browser.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { house } from "./Passkey.test-support.ts";
import { room } from "./Project.test-support.ts";
import { mounted, projectService } from "./ProjectTLS.ts";

const temporary = Effect.acquireRelease(
  Effect.promise(async () => realpath(await mkdtemp(join(tmpdir(), "authority-")))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
);

// The fields are the lines of `limitedFields` in the Mac test of ticket 4199, word for word.
const lines = (host: string) => `[req]
distinguished_name=dn
x509_extensions=ext
prompt=no
string_mask=default
[dn]
CN=Kalfa project p
[ext]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
extendedKeyUsage=serverAuth
subjectKeyIdentifier=hash
nameConstraints=critical,permitted;DNS:${host},excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:0:0:0:0:0:0:0:0/0:0:0:0:0:0:0:0
`;
// Plants: leave out the IPv6 addresses; leave out a critical mark; make it with `selfsigned`.
it.live.prop(
  "A1 for any host name, every field, mark and the order equal the bytes that openssl writes from the Mac test's own lines",
  { host: hosts },
  ({ host }) =>
    Effect.gen(function* () {
      const folder = yield* temporary;
      const theirs = yield* Effect.promise(async () => {
        const run = (...args: string[]) => promisify(execFile)("openssl", args, { cwd: folder });
        await writeFile(join(folder, "a.cnf"), lines(host.toLowerCase()));
        await run("ecparam", "-genkey", "-name", "prime256v1", "-noout", "-out", "a.key");
        const request = "req -x509 -new -sha256 -days 1 -config a.cnf -key a.key -out a.pem";
        await run(...request.split(" "));
        return readFile(join(folder, "a.pem"), "utf8");
      });
      const mine = yield* Effect.promise(() =>
        makeAuthority({ project: "p", hostname: host, expires: Date.now() + 86_400_000 }),
      );
      const fields = (pem: string) =>
        extensionsOf(pem).map((field) => {
          // The keys differ, so each key's name is held to the rule for it, and then left out of the comparison.
          if (field.type !== "2.5.29.14") return hex(field.rawData);
          expect(hex(field.value)).toBe("0414" + keyName(pem));
          return `key name, ${field.critical ? "critical" : "not critical"}`;
        });
      expect(fields(mine.cert)).toEqual(fields(theirs));
      expect(limit(theirs, { project: "p", hostname: host })).toBe("exact");
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 8, full: 40 }) } },
);

/** The authority that a project computer made for itself, with its key, from the project's own folder. */
const own = Effect.gen(function* () {
  const { f, host } = yield* room({ id: 41, word: 16, order: true });
  const folder = yield* temporary;
  const service = projectService(host, f.runner, folder);
  const at = { hostname: "mini.local", name: "sample", port: 0, bind: "127.0.0.1" };
  yield* Effect.scoped(service.setup(at));
  const saved = yield* Effect.promise(() => readFile(join(folder, host.root + "-1.json"), "utf8"));
  return JSON.parse(saved) as { readonly key: string; readonly cert: string };
});
const titled =
  (title: string): Parameters<typeof serve>[1] =>
  (_, response) => {
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><title>${title}</title>`);
  };
/** Whether this server answers at all. Without that, a browser that can't open it proves nothing about the limit. */
const answers = (address: string, port: number, ca: string) =>
  Effect.callback<boolean>((resume) => {
    const asked = get(
      { host: address, port, ca, checkServerIdentity: () => undefined, rejectUnauthorized: false },
      (response) => {
        response.resume();
        resume(Effect.succeed(response.statusCode === 200));
      },
    );
    asked.on("error", () => resume(Effect.succeed(false)));
  });
const byName = "mini.local";

// Plants: leave out the IPv4 addresses, and 127.0.0.1 opens; leave out the name, and other.local opens; trust the
// authority in both homes, and the first visit opens.
it.live(
  "B3 scenario (Linux only): a browser that trusts the project's own authority opens its page and the names under it, and refuses every other name, address and bare common name over the certificate",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const authority = yield* own;
      const main = yield* serve(yield* signed(authority, { dns: [byName, "x.mini.local"] }));
      const { port, server } = main;
      const policy = { origin: `https://mini.local:${port}`, rpId: byName };
      const h = yield* house({ id: 1, word: 1, order: true }, { policy });
      const { pages } = h.project.now;
      if (!pages) return expect.fail("no pages");
      server.on("request", yield* mounted({ policy, pages, bytes: 65_536 }));
      const names = [byName, "x.mini.local", "other.local", "named.local"];
      const [stranger, chrome] = yield* Effect.all(
        [
          browser({ trusted: [], hosts: names }),
          browser({ trusted: [authority.cert], hosts: names }),
        ],
        { concurrency: "unbounded" },
      );
      // Without the trust nothing opens. Only then does an open page prove the trust, and a refusal the limit.
      expect(yield* visit(stranger, policy.origin)).toMatchObject({
        error: "ERR_CERT_AUTHORITY_INVALID",
      });
      const refused = [
        { host: "other.local", names: { dns: ["other.local"] }, error: "ERR_CERT_INVALID" },
        { host: "127.0.0.1", names: { ip: "127.0.0.1" }, error: "ERR_CERT_INVALID" },
        {
          host: "named.local",
          names: { subject: "named.local" },
          error: "ERR_CERT_COMMON_NAME_INVALID",
        },
      ];
      for (const { host, names, error } of refused) {
        const { port } = yield* serve(yield* signed(authority, names), titled("open"));
        expect(yield* answers("127.0.0.1", port, authority.cert)).toBe(true);
        expect(yield* visit(chrome, `https://${host}:${port}`), host).toMatchObject({ error });
      }
      const { page } = yield* visit(chrome, policy.origin);
      yield* Effect.promise(() =>
        page.getByRole("heading", { name: "Nothing to approve here", exact: true }).waitFor(),
      );
      yield* authenticator(page);
      yield* addPasskey(h, page);

      const check = yield* h.ask(h.mine, { _tag: "checkPasskey", request: delivery("r2") });
      if (check._tag !== "checkPage") return expect.fail("no page");
      const { view, tab } = yield* h.claim(check.link);
      if (view.kind !== "approve") return expect.fail("not an approval");
      const under = yield* serve(
        yield* signed(authority, { dns: ["x.mini.local"] }),
        titled("a name under it"),
      );
      const other = `https://x.mini.local:${under.port}`;
      yield* Effect.promise(() => page.goto(other));
      expect(yield* Effect.promise(() => page.title())).toBe("a name under it");
      const proof = yield* signHere(page, view);
      expect(proof.signature.length).toBeGreaterThan(80);
      expect(yield* pages.answer(tab, proof)).toMatchObject({
        told: { line: "not approved · this passkey can't approve it" },
      });
      expect(yield* h.checks).toHaveLength(0);
    }).pipe(Effect.scoped),
);

// Plant: leave out the IPv6 addresses.
it.live(
  "B3 scenario (Linux with IPv6 only): a browser that trusts the project's own authority refuses [::1] over the certificate",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const authority = yield* own;
      const tls = yield* signed(authority, { ip: "::1" });
      const there = yield* Effect.option(serve(tls, titled("open"), "::1"));
      if (there._tag === "None" || !(yield* answers("::1", there.value.port, authority.cert)))
        return context.skip("not run: this machine has no ::1, so a refusal would prove nothing");
      const chrome = yield* browser({ trusted: [authority.cert], hosts: [byName] });
      expect(yield* visit(chrome, `https://[::1]:${there.value.port}`)).toMatchObject({
        error: "ERR_CERT_INVALID",
      });
    }).pipe(Effect.scoped),
);
