import { Text, type TextProps } from "@manti-ui/react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import { STATE, type State, type Writer } from "./data.ts";

// The parts design A's three windows share: the six text styles, the description list, a
// writer's mark, a state's mark and word, and text with `code` in backticks. Each is the decided
// sketch in the design notes, kept here until the design package holds them.

/** The six text styles, spread onto Manti's `Text` and `Heading`. */
export const textStyles = {
  title: { size: "2xl/semibold" },
  heading: { size: "xl/semibold" },
  strong: { size: "base/medium" },
  body: { size: "base" },
  quiet: { size: "base", emphasis: "muted" },
  label: { size: "sm", emphasis: "muted" },
} as const satisfies Record<string, TextProps>;
export type TextStyle = keyof typeof textStyles;

/** A run of text in one text style, inline. */
export const T = ({ s, ...props }: TextProps<"span"> & { readonly s: TextStyle }) => (
  <Text as="span" {...textStyles[s]} {...props} />
);

export const DescriptionList = (props: ComponentProps<"dl">) => <dl {...props} />;
export const DescriptionTerm = (props: TextProps<"dt">) => <Text as="dt" {...textStyles.label} {...props} />;
export const DescriptionDetails = ({ textStyle = "body", ...props }: TextProps<"dd"> & { textStyle?: TextStyle }) => (
  <Text as="dd" {...textStyles[textStyle]} {...props} />
);

const SPARK = (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M5 0.8 6.1 3.9 9.2 5 6.1 6.1 5 9.2 3.9 6.1 0.8 5 3.9 3.9Z" fill="currentColor" />
  </svg>
);

/**
 * Who wrote a fact, as a mark: a person a circle with their initial, an agent a rounded square
 * with a spark, a service a square with its first letter. The shape says the kind, so the mark is
 * never color alone. The words beside it say the name.
 */
export function Mark({ by }: { readonly by: Writer }): ReactNode {
  return (
    <span className={`dA-mark ${by._tag}`} aria-hidden="true">
      {by._tag === "agent" ? SPARK : by.id.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** A state's mark and word, in its color: `✓ done`, `● running`, `? unknown`. */
export function StateWord({ state, children }: { readonly state: State; readonly children?: ReactNode }): ReactNode {
  const { mark, word } = STATE[state];
  return (
    <span className="dA-state" data-state={state}>
      <span className="dA-state-mark" aria-hidden="true">
        {mark}
      </span>
      <Text as="span" size="base/medium" className="dA-state-word">
        {word}
      </Text>
      {children}
    </span>
  );
}

/** Text with `code` in backticks drawn in code type: mono only for typed words. */
export function Ticks({ text }: { readonly text: string }): ReactNode {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 === 1 ? (
          // the parts of one string, in order, never moved
          <code key={i} className="dA-code">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** Is a key typed into a field, where the window's own keys stay out of the way. */
export const typing = (e: KeyboardEvent): boolean =>
  e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;

/**
 * Move focus to the next or previous row of a list: J and K, or the arrows, as Linear's lists
 * move. The rows are the elements under `root` with `data-row`. Returns whether it moved.
 */
export const moveRow = (root: HTMLElement, e: KeyboardEvent): boolean => {
  const down = e.key === "j" || e.key === "ArrowDown";
  const up = e.key === "k" || e.key === "ArrowUp";

  if ((!down && !up) || e.metaKey || e.ctrlKey || e.altKey) {
    return false;
  }

  const rows = [...root.querySelectorAll<HTMLElement>("[data-row]")];
  const at = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
  const next = rows[at === -1 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (down ? 1 : -1)))];
  next?.focus();
  next?.scrollIntoView({ block: "nearest" });
  return true;
};
