// B2 (ticket 4199): what other sites in the person's own browser can do to an open approval. A real Chrome decides what
// they may send, frame and sign, and the project's door and check do the rest.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { addPasskey, signHere } from "./ApprovalBrowser.test-support.ts";
import {
  authenticator,
  browser,
  certificates,
  serve,
  skipped,
  visit,
} from "./Browser.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { house } from "./Passkey.test-support.ts";
import { mounted } from "./ProjectTLS.ts";

// Plants: drop the checks of `Origin` and of the type together; drop `frame-ancestors`; compare the name in the proof and
// not the whole address. Without the check of `Origin` alone this law stays green, since Chrome stops the post over its
// type first. W1 holds that check by itself.
it.live(
  "B2 scenario (Linux only): another site, another port and a name under the project's own can't open, answer, frame or sign for an approval",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const tls = yield* certificates("mini.local", "x.mini.local");
      // The project's authority can't vouch for another site, so that one has an authority of its own.
      const foreign = yield* certificates("evil.example");
      const { port, server } = yield* serve(tls);
      const evil = yield* serve(tls, (_, response) => {
        response.setHeader("content-type", "text/html");
        response.end("<!doctype html><title>another site</title><body>");
      });
      evil.server.addContext("evil.example", foreign);
      const policy = { origin: `https://mini.local:${port}`, rpId: "mini.local" };
      const h = yield* house({ id: 1, word: 1, order: true }, { policy });
      const { pages } = h.project.now;
      if (!pages) return expect.fail("no pages");
      server.on("request", yield* mounted({ policy, pages, bytes: 65_536 }));
      const chrome = yield* browser({
        trusted: [tls.ca, foreign.ca],
        hosts: ["mini.local", "x.mini.local", "evil.example"],
      });
      const { page } = yield* visit(chrome, policy.origin);
      yield* authenticator(page);
      yield* addPasskey(h, page);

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
      const signed = yield* signHere(page, view);
      expect(signed.signature.length).toBeGreaterThan(80);
      const refused = yield* pages.answer(tab, signed);
      expect(refused).toMatchObject({
        told: { line: "not approved · this passkey can't approve it" },
      });
      expect(yield* h.checks).toHaveLength(0);
    }).pipe(Effect.scoped),
);
