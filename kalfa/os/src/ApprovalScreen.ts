/**
 * What the approval page is made of: its document, its style and the script that the browser runs. The document says
 * the same to everyone. Only the script learns what a link is for, and it sets every text as text, never as markup.
 */
import type { View } from "./Approval.ts";
import { page, visible, when, type Words } from "./ApprovalWords.ts";

export const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${page.nothing.title}</title>
<link rel="stylesheet" href="/approve.css">
<script type="module" src="/approve.js"></script>
<main><h1>${page.nothing.title}</h1><p class="quiet">${page.nothing.lines.join(" ")}</p></main>
</html>
`;

// The values are the design's own (kalfa/design/src/tokens.css), and a law compares them. The page brings only what it
// uses, since it must stand alone on the project computer.
export const css = `:root {
  color-scheme: light dark;
  --surface: light-dark(#fcfcfd, #111113);
  --surface-sunken: light-dark(#f9f9fb, #0c0d0e);
  --turn-fill: #3e63dd;
  --turn-fill-hover: light-dark(#3358d4, #5472e4);
  --turn-fg: #ffffff;
  --border: light-dark(#00002f26, #d6ebfd30);
  --focus: light-dark(#00051d74, #dfebfd6d);
  --text-faint: light-dark(#0007149f, #f1f7feb5);
  --text-primary: light-dark(#1c2024, #edeef0);
  --font: Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
  --fs-title: 22px;
  --fs-head: 15px;
  --fs-body: 13px;
  --fs-small: 12px;
  --s-1: 4px;
  --s-2: 8px;
  --s-3: 12px;
  --s-4: 16px;
  --s-5: 20px;
  --s-6: 24px;
  --r: 6px;
  --row-2h: 44px;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--surface); color: var(--text-primary); font: 400 var(--fs-body)/1.5 var(--font); }
main { max-width: 380px; min-height: 100dvh; margin: auto; padding: var(--s-6); display: grid; align-content: center; gap: var(--s-5); }
h1 { margin: 0; font-size: var(--fs-title); font-weight: 600; line-height: 1.25; overflow-wrap: anywhere; }
h1:focus { outline: none; }
p { margin: 0; overflow-wrap: anywhere; }
.quiet { color: var(--text-faint); }
.small { color: var(--text-faint); font-size: var(--fs-small); }
.code { color: var(--text-primary); font: 600 var(--fs-head)/1.5 var(--mono); letter-spacing: .06em; white-space: nowrap; }
.big { font-size: var(--fs-title); }
.lines { display: grid; gap: var(--s-1); }
.row { display: flex; flex-wrap: wrap; gap: var(--s-2); }
button { flex: 1 1 auto; height: var(--row-2h); padding: 0 var(--s-4); border: 1px solid var(--border); border-radius: var(--r); background: transparent; color: var(--text-primary); font: 500 var(--fs-body)/1 var(--font); cursor: pointer; }
button.go { border-color: var(--turn-fill); background: var(--turn-fill); color: var(--turn-fg); }
button.go:hover { background: var(--turn-fill-hover); }
button:disabled { opacity: .5; cursor: default; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
summary { color: var(--text-faint); font: 500 var(--fs-body)/1.5 var(--font); cursor: pointer; }
pre { direction: ltr; unicode-bidi: bidi-override; margin: var(--s-2) 0 0; padding: var(--s-3); border-radius: var(--r); background: var(--surface-sunken); font: 400 var(--fs-small)/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
`;

/** Runs in the browser from its own text, so it may use only its arguments and what a browser has. */
const screen = async (
  words: typeof page,
  shown: (text: string) => string,
  date: (at: number) => string,
) => {
  type Over = { readonly _tag: "over"; readonly page: Words & { readonly code?: string } };
  type Answer =
    | Over
    | { readonly _tag: "view"; readonly view: View; readonly tab?: string }
    | { readonly _tag: "used" | "nothing" | "invalid" };
  if (location.pathname !== "/approve") return;
  const main = document.querySelector("main")!;
  const key = "approval-tab";
  const link = location.hash.slice(1);
  // The link leaves the address bar and the history before anything else happens.
  history.replaceState(null, "", location.pathname);
  addEventListener("hashchange", () => location.reload());
  let tab = link ? null : sessionStorage.getItem(key);
  if (!link && !tab) return;
  main.replaceChildren();

  const post = (path: string, body: unknown = {}) =>
    fetch("/approve/" + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(tab ? { "x-approval-tab": tab } : {}),
      },
      body: JSON.stringify(body),
    });
  const ask = async (path: string, body?: unknown) =>
    (await (await post(path, body)).json()) as Answer;

  const make = (tag: string, style: string, ...inside: (string | Node)[]) => {
    const element = document.createElement(tag);
    element.className = style;
    element.append(...inside);
    return element;
  };
  let name = "";
  const show = (title: string, ...inside: Node[]) => {
    const heading = make("h1", "", title);
    heading.tabIndex = -1;
    document.title = title;
    main.replaceChildren(...(name ? [make("p", "small", name)] : []), heading, ...inside);
    heading.focus();
  };
  const plain = ({ title, lines }: Words) =>
    show(title, ...(lines.length ? [make("p", "quiet", lines.join(" "))] : []));
  let ended = false;
  const pause = () => new Promise((resume) => setTimeout(resume, 1000));
  const over = ({ page: { code, ...said } }: Over) => {
    if (ended) return;
    ended = true;
    plain(said);
    if (code) main.append(make("p", "code big", code));
  };

  const text = (bytes: ArrayBuffer | null) =>
    btoa(String.fromCharCode(...new Uint8Array(bytes ?? new ArrayBuffer(0))))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  const bytes = (encoded: string) =>
    Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
      char.charCodeAt(0),
    );
  const hash = async (value: string) =>
    text(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

  const sign = async (view: View) => {
    if (view.kind === "add") {
      const made = (await navigator.credentials.create({
        publicKey: {
          challenge: bytes(view.challenge),
          rp: { id: view.rpId, name: view.name },
          user: { id: bytes(view.user.id), name: view.user.name, displayName: view.user.name },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
          attestation: "none",
        },
      })) as PublicKeyCredential;
      const answer = made.response as AuthenticatorAttestationResponse;
      return {
        credential: text(made.rawId),
        publicKey: text(answer.getPublicKey()),
        authenticatorData: text(answer.getAuthenticatorData()),
        clientDataJSON: text(answer.clientDataJSON),
      };
    }
    // What is signed is made here from the text that is shown, so the two can't differ.
    const tuple = JSON.stringify([view.stream, view.id, await hash(view.body)]);
    const got = (await navigator.credentials.get({
      publicKey: {
        challenge: bytes(await hash(`kalfa-identity-passkey-v1\n${tuple}\n`)),
        rpId: view.rpId,
        userVerification: "required",
        allowCredentials: view.credentials.map((id) => ({ type: "public-key", id: bytes(id) })),
      },
    })) as PublicKeyCredential;
    const answer = got.response as AuthenticatorAssertionResponse;
    return {
      credential: text(got.rawId),
      authenticatorData: text(answer.authenticatorData),
      clientDataJSON: text(answer.clientDataJSON),
      signature: text(answer.signature),
    };
  };

  const open = (view: View) => {
    name = view.name;
    const note = make("p", "quiet");
    note.setAttribute("role", "status");
    const go = make("button", "go", view.kind === "add" ? words.add : words.approve);
    const no = make("button", "", words.decline);
    const buttons = view.kind === "add" ? [go] : [go, no];
    const busy = (yes: boolean) => {
      for (const button of buttons) button.toggleAttribute("disabled", yes);
    };
    const send = async (path: string, answer: () => Promise<unknown>) => {
      busy(true);
      note.remove();
      const again = () => {
        if (ended) return;
        note.textContent = words.again;
        main.append(note);
        busy(false);
      };
      const body = await answer().catch(() => undefined);
      if (!body) return again();
      // A post that was lost is sent again, quietly: the project gives a second one the first one's end.
      while (!ended) {
        const reply = await ask(path, body).catch(() => undefined);
        if (reply?._tag === "invalid") return again();
        if (reply) return receive(reply);
        await pause();
      }
    };
    go.addEventListener("click", () => send("answer", () => sign(view)));
    no.addEventListener("click", () => send("decline", async () => ({})));
    const row = make("div", "row", ...buttons);
    if (view.kind === "add")
      return show(
        words.addTitle.replace("{name}", () => name),
        make("p", "quiet", words.addLine),
        row,
      );
    const exact = make("details", "", make("summary", "", words.exact));
    exact.append(make("pre", "", shown(view.body.trimEnd())));
    return show(
      view.title,
      make("div", "lines", ...view.lines.map((line) => make("p", "", line))),
      make("p", "quiet", words.code + " ", make("span", "code", view.code)),
      row,
      make(
        "div",
        "lines",
        ...view.added.map((at) =>
          make(
            "p",
            "small",
            words.added.replace("{when}", () => date(at)),
          ),
        ),
        exact,
      ),
    );
  };
  const receive = (answer: Answer) => {
    if (ended) return;
    if (answer._tag === "view") return open(answer.view);
    ended = true;
    if (answer._tag === "over") {
      ended = false;
      return over(answer);
    }
    return plain(answer._tag === "used" ? words.used : words.nothing);
  };

  const first = await (link ? ask("claim", { link }) : ask("view")).catch((): Answer => ({
    _tag: "nothing",
  }));
  if (first._tag === "view" && first.tab) sessionStorage.setItem(key, (tab = first.tab));
  receive(first);
  // One request stays open for as long as this page does. That is how the project sees it close, and how it says that
  // the request ended.
  while (!ended) {
    try {
      const stream = await post("stay");
      if (!stream.ok) receive(await ask("view"));
      else over(JSON.parse((await stream.text()).trim()) as Over);
    } catch {
      await pause();
    }
  }
};
export const script = `(${screen.toString()})(${JSON.stringify(page)}, ${visible.toString()}, ${when.toString()});\n`;
