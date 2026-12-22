/** Opens a link in the person's own browser, where this terminal runs beside one. */
import { spawn } from "node:child_process";

import { Effect } from "effect";

/** Starts a program with one argument. Gives its exit code, or nothing if it could not start. */
type Run = (command: string, link: string) => Effect.Effect<number | undefined>;
const commands: Partial<Record<NodeJS.Platform, string>> = { darwin: "open", linux: "xdg-open" };

/**
 * The link as the system's opener may get it, or nothing if it is no link to an approval page. `address` is the one in
 * this laptop's saved connection file. The whole parsed link is compared, so no name, password, path or query fits in.
 */
export const pageLink = (link: string, address: string): string | undefined => {
  const url = URL.canParse(link) ? new URL(link) : undefined;
  return url &&
    /^#[\w-]{43}$/u.test(url.hash) &&
    url.href === `https://${new URL(address).host}/approve${url.hash}`
    ? url.href
    : undefined;
};

export const opener =
  (run: Run, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) =>
  (link: string): Effect.Effect<boolean> => {
    const command = commands[platform];
    // Over SSH a browser would open on this computer, and the person is at another one.
    // An https link can't be read as an option, a file or another program's address.
    if (!command || !link.startsWith("https://") || env["SSH_CONNECTION"] || env["SSH_TTY"])
      return Effect.succeed(false);
    return Effect.map(run(command, link), (code) => code === 0);
  };

/** Some openers stay as long as the browser they started, so one that still runs after a moment has worked. */
const detached: Run = (command, link) =>
  Effect.callback<number | undefined>((resume) => {
    const child = spawn(command, [link], { detached: true, stdio: "ignore" });
    child.on("error", () => resume(Effect.succeed(undefined)));
    child.on("exit", (code) => resume(Effect.succeed(code ?? undefined)));
    child.unref();
  }).pipe(Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.succeed(0) }));
export const openLink = opener(detached, process.platform, process.env);
