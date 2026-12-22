// B0 (ticket 4199): the ground the approval page's browser laws stand on. The runner's own Chrome must judge the
// project's certificate itself, or every law above it would pass on a page a person's browser refuses.
import { createServer } from "node:https";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { authenticator, browser, certificates, skipped, visit } from "./Browser.test-support.ts";

const host = "mini.local";

/** One page on a free port, and the count of requests that reached it. */
const page = (tls: { readonly key: string; readonly cert: string }) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly origin: string; readonly served: () => number; close(): void }>(
      (resume) => {
        let served = 0;
        const server = createServer(tls, (_, response) => {
          served += 1;
          response.setHeader("content-type", "text/html");
          response.end("<!doctype html><title>the page</title>");
        });
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("no port");
          resume(
            Effect.succeed({
              origin: `https://${host}:${address.port}`,
              served: () => served,
              close: () => {
                server.close();
                server.closeAllConnections();
              },
            }),
          );
        });
      },
    ),
    (server) => Effect.sync(() => server.close()),
  );

// Plant: trust the authority in both homes, share one home, or start Chrome with `ignoreHTTPSErrors`: the first visit
// opens.
it.live(
  "B0 scenario (Linux only): Chrome refuses the page over its certificate until its own home trusts the authority, then opens it and makes a passkey there",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const tls = yield* certificates(host);
      const server = yield* page(tls);
      const [stranger, laptop] = yield* Effect.all(
        [browser({ trusted: [], hosts: [host] }), browser({ trusted: [tls.ca], hosts: [host] })],
        { concurrency: "unbounded" },
      );

      const refused = { error: "ERR_CERT_AUTHORITY_INVALID" };
      expect(yield* visit(stranger, server.origin)).toMatchObject(refused);
      expect(server.served()).toBe(0);

      const opened = yield* visit(laptop, server.origin);
      expect(opened).toMatchObject({ title: "the page" });
      yield* authenticator(opened.page);
      const made = yield* Effect.promise(() =>
        opened.page.evaluate(async (id) => {
          const made = await navigator.credentials.create({
            publicKey: {
              challenge: crypto.getRandomValues(new Uint8Array(32)),
              rp: { id, name: id },
              user: { id: new Uint8Array(16), name: "ada", displayName: "ada" },
              pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              authenticatorSelection: { userVerification: "required" },
            },
          });
          return made?.type;
        }, host),
      );
      expect(made).toBe("public-key");

      // The trust stayed in its own home.
      expect(yield* visit(stranger, server.origin)).toMatchObject(refused);
    }).pipe(Effect.scoped),
);
