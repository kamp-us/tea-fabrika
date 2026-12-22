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

const ending = (approve: boolean, reason: string): Told => ({
  page: {
    title: approve ? "Not approved" : "Not added",
    lines: [reason[0]!.toUpperCase() + reason.slice(1) + "."],
  },
  line: (approve ? "not approved · " : "nothing was added · ") + reason,
});
/** How a request ends when nobody approved. `approve` is false on the page that adds a passkey. */
export const endings = (approve: boolean, wait: number) => ({
  declined: ending(approve, "you said no"),
  closed: ending(approve, "the page was closed"),
  expired: ending(approve, `nobody answered in ${minutes(wait)}`),
  unknown: {
    page: { title: "Can't tell yet", lines: ["Look at your terminal."] },
    line: "can't tell yet · run the same line again to see",
  },
});
