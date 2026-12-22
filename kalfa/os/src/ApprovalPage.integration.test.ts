// B2 (ticket 4199): what other sites in the person's own browser can do to an open approval. A real Chrome decides what
// they may send, frame and sign, and the project's door and check do the rest.
import type { RequestListener } from "node:http";
import { createServer } from "node:https";

import { NodeHttpServer } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { Effect } from "effect";
import type { Page } from "playwright";

import { challengeOf } from "./Approval.test-support.ts";
import { approvalPage, untraced } from "./ApprovalPage.ts";
import { authenticator, browser, certificates, skipped, visit } from "./Browser.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { count, granted, house, request } from "./Passkey.test-support.ts";

/** One https server on a free port. */
const serve = (tls: { readonly key: string; readonly cert: string }, listener?: RequestListener) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly port: number; readonly server: ReturnType<typeof createServer> }>(
      (resume) => {
        const server = createServer(tls, listener);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("no port");
          resume(Effect.succeed({ port: address.port, server }));
        });
      },
    ),
    ({ server }) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );

// Plants: drop the check of `Origin`; drop `frame-ancestors`; compare the name in the proof and not the whole address.
it.live(
  "B2 scenario (Linux only): another site, another port and a name under the project's own can't open, answer, frame or sign for an approval",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const tls = yield* certificates("mini.local", "x.mini.local", "evil.example");
      const { port, server } = yield* serve(tls);
      const evil = yield* serve(tls, (_, response) => {
        response.setHeader("content-type", "text/html");
        response.end("<!doctype html><title>another site</title><body>");
      });
      const policy = { origin: `https://mini.local:${port}`, rpId: "mini.local" };
      const h = yield* house({ id: 1, word: 1, order: true }, { policy });
      const { pages } = h.project.now;
      if (!pages) return expect.fail("no pages");
      server.on(
        "request",
        yield* untraced(
          NodeHttpServer.makeHandler(approvalPage({ policy, pages, bytes: 65_536 }), {
            scope: yield* Effect.scope,
          }),
        ),
      );
      const chrome = yield* browser({
        trusted: [tls.ca],
        hosts: ["mini.local", "x.mini.local", "evil.example"],
      });
      const press = (page: Page, button: string) =>
        Effect.promise(() => page.getByRole("button", { name: button, exact: true }).click());

      const add = yield* h.ask(h.mine, { _tag: "addPasskey", request });
      if (add._tag !== "addPage") return expect.fail("no page");
      const { page } = yield* visit(chrome, policy.origin);
      yield* authenticator(page);
      yield* Effect.promise(() => page.goto(add.link));
      yield* press(page, "Add passkey");
      const code = yield* Effect.promise(() => page.locator(".code").innerText());
      const made = yield* h.ask(h.mine, { _tag: "newPasskey", request, code });
      if (made._tag !== "registered") return expect.fail("not registered: " + made._tag);
      const { key, passkey } = made;
      const grant = (project: typeof h.f.project) =>
        Change.Granted.make({ project, kind: "passkey", key, passkey });
      yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, { granted: grant }) });
      yield* count(h, 1);

      const asked = { _tag: "checkPasskey", request: delivery("r2") } as const;
      const waits = Effect.map(h.ask(h.mine, { ...asked, _tag: "lookPasskey" }), (state) =>
        expect(state).toEqual({ _tag: "waiting" }),
      );
      const check = yield* h.ask(h.mine, asked);
      if (check._tag !== "checkPage") return expect.fail("no page");
      const link = check.link.split("#")[1]!;
      const sites = ["evil.example", "mini.local", "x.mini.local"].map(
        (name) => `https://${name}:${evil.port}`,
      );
      // The worst case: the other site knows the link.
      const attack = (secret: string) =>
        Effect.forEach(sites, (site) =>
          Effect.gen(function* () {
            const { page } = yield* visit(chrome, site);
            const seen = yield* Effect.promise(() =>
              page.evaluate(
                async ({ origin, link, secret }) => {
                  const post = (path: string, body: object, init: RequestInit) =>
                    fetch(origin + "/approve/" + path, {
                      method: "POST",
                      body: JSON.stringify(body),
                      ...init,
                    }).then(
                      (response) => response.type,
                      () => "blocked",
                    );
                  const own = { "content-type": "application/json", "x-approval-tab": secret };
                  const sent = [
                    await post("claim", { link }, { mode: "no-cors" }),
                    await post("claim", { link }, { headers: own }),
                    await post("decline", {}, { mode: "no-cors" }),
                    await post("decline", {}, { headers: own }),
                  ];
                  const frame = document.createElement("iframe");
                  const loaded = new Promise((resume) => frame.addEventListener("load", resume));
                  frame.src = origin + "/approve#" + link;
                  document.body.append(frame);
                  await loaded;
                  return sent;
                },
                { origin: policy.origin, link, secret },
              ),
            );
            expect(seen, site).toEqual(["opaque", "blocked", "opaque", "blocked"]);
            const [, frame] = page.frames();
            expect(yield* Effect.promise(() => frame!.content()), site).not.toContain("approve");
            yield* waits;
            yield* Effect.promise(() => page.close());
          }),
        );
      yield* attack("none");
      const { view, tab } = yield* h.claim(check.link);
      if (view.kind !== "approve") return expect.fail("not an approval");
      yield* attack(tab);

      // A page on a name under the project's own gets a good signature from the person. The address in it is wrong.
      yield* Effect.promise(() => page.goto(sites[2]!));
      const signed = yield* Effect.promise(() =>
        page.evaluate(
          async ({ challenge, id }) => {
            const bytes = (text: string) =>
              Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
                char.charCodeAt(0),
              );
            const text = (value: ArrayBuffer) =>
              btoa(String.fromCharCode(...new Uint8Array(value)))
                .replaceAll("+", "-")
                .replaceAll("/", "_")
                .replaceAll("=", "");
            const got = (await navigator.credentials.get({
              publicKey: {
                challenge: bytes(challenge),
                rpId: "mini.local",
                userVerification: "required",
                allowCredentials: [{ type: "public-key", id: bytes(id) }],
              },
            })) as PublicKeyCredential;
            const answer = got.response as AuthenticatorAssertionResponse;
            return {
              credential: text(got.rawId),
              authenticatorData: text(answer.authenticatorData),
              clientDataJSON: text(answer.clientDataJSON),
              signature: text(answer.signature),
            };
          },
          {
            challenge: challengeOf(view.stream, view.id, view.body),
            id: view.credentials[0]!,
          },
        ),
      );
      expect(signed.signature.length).toBeGreaterThan(80);
      const refused = yield* pages.answer(tab, signed);
      expect(refused).toMatchObject({
        told: { line: "not approved · this passkey can't approve it" },
      });
      expect(yield* h.checks).toHaveLength(0);
    }).pipe(Effect.scoped),
);
