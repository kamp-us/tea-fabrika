/**
 * Every line the approval page and its commands show a person, in one place, so a change of words is one edit here.
 * The browser runs `when` and `visible` too (`ApprovalScreen.ts`), so neither may use anything outside itself.
 */

/** A title, and the lines under it. */
export interface Words {
  readonly title: string;
  readonly lines: readonly string[];
}
/** One answer, for the page and for the terminal. */
export interface Told {
  readonly page: Words & { readonly code?: string };
  readonly line: string;
}

/** Shows each control, direction and other unseen character as a mark, so a name can't hide or reorder words. */
export const visible = (text: string): string =>
  text.replace(
    /[\p{C}\p{Zl}\p{Zp}]/gu,
    (char) => "⟨U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0") + "⟩",
  );
/** A saved time, in the reader's own time zone: `22 December 2026 at 14:05`. */
export const when = (at: number): string => {
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return date.format(at) + " at " + time.format(at);
};
const minutes = (wait: number) => {
  const [count, unit] =
    wait < 60_000 ? [Math.round(wait / 1000), "second"] : [Math.round(wait / 60_000), "minute"];
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
};

const close = "You can close this page.";
const told = (title: string, reason: string, line: string): Told => ({
  page: { title, lines: [`${reason} ${close}`] },
  line,
});
const ending = (approve: boolean, reason: string) =>
  told(
    approve ? "Not approved" : "Not added",
    reason[0]!.toUpperCase() + reason.slice(1) + ".",
    (approve ? "not approved · " : "nothing was added · ") + reason,
  );
/** How a request ends when nobody approved. `approve` is false on the page that adds a passkey. */
export const endings = (approve: boolean, wait: number) => ({
  declined: ending(approve, "you said no"),
  closed: ending(approve, "the page was closed"),
  expired: ending(approve, `nobody answered in ${minutes(wait)}`),
  unknown: {
    page: { title: "Can't tell yet", lines: ["Run the same line again in your terminal to see."] },
    line: "can't tell yet · run the same line again to see",
  },
});

/** The page's own words. `{when}` is a passkey's date, which the browser writes in its reader's time zone. */
export const page = {
  approve: "Approve with passkey",
  decline: "Don't approve",
  code: "Your terminal shows the same code:",
  added: "Your passkey was added on {when}.",
  exact: "Show exactly what you sign",
  again: "Your browser gave no passkey. Try again.",
  addTitle: "Add a passkey for {name}",
  addLine: "You use it to approve things only you may approve.",
  add: "Add passkey",
  used: {
    title: "This link was already opened",
    lines: ["If that wasn't you, run the command again."],
  },
  nothing: { title: "Nothing to approve here", lines: ["Open the link your terminal shows."] },
};
export const typeCode: Words = { title: "Type this code in your terminal", lines: [] };
/** The browser gave a passkey this project can't check later. */
export const unusable = ending(false, "this passkey can't be used here");

/** `kalfa passkey check`: an approval that changes nothing. */
export const check = {
  asking: (name: string) => `${visible(name)} · check your passkey`,
  words: {
    title: "Check your passkey?",
    lines: ["This only checks that your passkey works. Nothing else happens."],
  },
  approved: told("Approved", "Your passkey works.", "approved · your passkey works"),
  refused: ending(true, "this passkey can't approve it"),
  notMember: ending(true, "this computer is no longer in the project"),
};

/** The lines of the terminal. */
export const terminal = {
  opening: (link: string, code: string) => `Opening ${link} · check that the page shows ${code}`,
  open: (link: string, code: string) => `Open ${link} and check that it shows ${code}`,
  uses: (added: number) => `It uses your passkey, added ${when(added)}`,
  noPasskey: "you have no passkey here · add one with kalfa passkey",
  noPage: "this project has no approval page",
  tooOld: "this project is too old for passkeys · update it first",

  addOpening: (link: string) => `Opening ${link} · add your passkey, then type the code it shows:`,
  addOpen: (link: string) => `Open ${link} · add your passkey, then type the code it shows:`,
  addFirst: "add your passkey on the page first · then type the code it shows:",
  added: (human: string, at: number) => `passkey added for ${human} on ${when(at)}`,
  keep: "Keep it: you can't add another yet.",
  already: (name: string, added: number) =>
    `you already have a passkey for ${visible(name)}, added ${when(added)}`,
  removed: "your passkey here was removed · you can't add another yet",
  wrongCode: "that is not the code · nothing was added",
  notMember: "nothing was added · this computer is no longer in the project",
  /** The laptop was refused, so it can't know how a page or a grant ended. */
  cannotAsk: "can't tell if it was saved · this computer is no longer in the project",
  badLink: "this project sent a link that is not an approval page · nothing was opened",
  noDevice: "this computer can't add a passkey · use the one you set up first",

  nextTrust: "setup isn't finished · next: let this Mac trust the page with trust",
  nextPasskey: "setup isn't finished · next: add your passkey with passkey",
  /** Where kalfa can't look, the person's browser decides. */
  cannotTell: "kalfa can't tell if this browser trusts the page · if it warns, stop there",
  trustFirst: "trust the page first with trust · then add your passkey",
  stopping: "setup isn't finished · you can work, but not approve · next time: passkey",
  finished: "setup finished",
};

/** How long ago, in one short unit: `12m`. */
const since = (millis: number) => {
  const seconds = Math.max(0, Math.floor(millis / 1000));
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  if (seconds < 86_400) return Math.floor(seconds / 3600) + "h";
  return Math.floor(seconds / 86_400) + "d";
};
interface Restart {
  readonly name: string;
  readonly id: string;
  readonly failed: string;
  readonly since: number;
}
const which = (project: string, { id, failed }: Restart) =>
  `${visible(project)} · id ${id} · failed pid ${failed}`;
/** One more life for a service that ran out of restarts: in fabsh, in a terminal and on the page. */
export const restart = {
  /** The row in the log, after the service's own name. */
  question: (project: string, offer: Restart) =>
    `any member: restart ${offer.name} once? ${which(project, offer)}`,
  /** The line that answers it, and what follows that line on the row above the prompt. */
  answer: (name: string) => `@${name} restart`,
  waits: (millis: number) => `any member may   waiting ${since(millis)}`,
  found: (project: string, offer: Restart, now: number) =>
    `${offer.name} · ${which(project, offer)} · exhausted ${since(now - offer.since)} ago`,
  approve: "approve one more attempt with your passkey",
  attempt: (name: string, human: string, ago: number, pid: string) =>
    `${name} · same attempt in progress · approved by ${human} ${since(ago)} ago · pid ${pid}`,
  words: (project: string, offer: Restart): Words => ({
    title: `Restart ${offer.name} once?`,
    lines: [
      which(project, offer),
      "Its own restarts ran out. It runs the failed work one more time, with its own permissions.",
    ],
  }),
  approved: (name: string, pid: string): Told => {
    const again = `${name} runs again as pid ${pid}`;
    return told("Approved", again + ".", "approved · " + again);
  },
  same: (name: string, human: string, ago: number, pid: string): Told =>
    told(
      "Already approved",
      `${human} approved this attempt ${since(ago)} ago. It is pid ${pid}.`,
      restart.attempt(name, human, ago, pid),
    ),
  nothing: (name: string): Told =>
    told("Nothing to restart", `${name} has nothing to restart.`, `${name} · nothing to restart`),
  missing: (name: string): Told =>
    told(
      "Not restarted",
      `The project's computer no longer has the version ${name} ran.`,
      `${name} · not restarted · the project's computer no longer has the version it ran`,
    ),
  refused: (name: string) => `you may not restart ${name}`,
  mayNot: (name: string): Told =>
    told("Not approved", `You may not restart ${name}.`, `to you · ${restart.refused(name)}`),
  notHere: "this computer can't approve a restart · use the one you set up first",
};

/** A saved time as a day, in the reader's own time zone: `22 December 2026`. */
const day = (at: number) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(at);
/** `kalfa trust` and `kalfa trust stop`. */
export const trust = {
  asking: (name: string, host: string, until: number) => [
    `Trust ${visible(name)}'s page on this Mac?`,
    `Your browser will open https://${host} without a warning. It covers that name only, for you only.`,
    `It lasts until ${day(until)}.`,
    "Your Mac asks for your password. Undo it any time with kalfa trust stop.",
    "Type yes to go on. Anything else changes nothing.",
  ],
  trusts: (name: string) => `this Mac trusts ${visible(name)}'s page`,
  already: (name: string) => `this Mac already trusts ${visible(name)}'s page`,
  nothing: "nothing changed",
  stopped: (name: string) =>
    `this Mac no longer trusts ${visible(name)}'s page · approvals here won't open`,
  still: "still trusted · run kalfa trust stop again",
  /** Something of it is left, but no browser trusts the page. */
  leftover: "not trusted, but its certificate is still in your keychain · run kalfa trust stop",
  cannotTell: (authority: string) =>
    `can't tell what this Mac trusts · look in Keychain Access for "${authority}"`,
  ssh: "your Mac can't ask for your password here · run this at the laptop itself",
  notMac: "kalfa can change this only on a Mac · nothing changed",
  noDevice: "nothing to trust here · run it on the laptop you set up first",
  tooWide: "this project's certificate could vouch for more than its page · nothing changed",
  oldHome: "this home has no approval page · set up again in a new, empty home",
};
