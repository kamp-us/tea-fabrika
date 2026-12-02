import { Heading } from "@manti-ui/react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { clock, span, STATE, type Trace } from "./data.ts";
import { moveRow, T, Ticks, textStyles, typing } from "./parts.tsx";

// Design A's trace: the ticket's runs on one time axis, each step a row with its bar. The ticks
// are as many as the tile's width holds, never overlapping. A step that waits or runs reaches to
// now and says how long in words beside its name. No accent: the ask is drawn in the ticket (P2).

/** Tick steps in minutes, the smallest that keeps ticks at least `gap` px apart wins. */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120];

const ticksOf = (from: number, to: number, width: number, gap = 64): readonly number[] => {
  const minutes = (to - from) / 60_000;
  const step = STEPS.find((s) => (width / minutes) * s >= gap) ?? STEPS.at(-1) ?? 60;
  const first = Math.ceil(from / (step * 60_000)) * step * 60_000;
  const out: number[] = [];

  for (let t = first; t <= to; t += step * 60_000) {
    out.push(t);
  }

  return out;
};

export function TraceA({ view }: { readonly view: Trace }): ReactNode {
  const track = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const head = useId();

  useEffect(() => {
    const el = track.current;

    if (el === null) {
      return;
    }

    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    setWidth(el.clientWidth);
    return () => watch.disconnect();
  }, []);

  const from = Math.min(...view.spans.map((s) => s.from));
  const to = view.now;
  const at = (t: number) => `${((t - from) / (to - from)) * 100}%`;
  const ticks =
    width === 0
      ? []
      : ticksOf(from, to, width).filter((t) => {
          const x = ((t - from) / (to - from)) * width;
          return x >= 18 && x <= width - 22;
        });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!typing(e) && root.current !== null && moveRow(root.current, e)) {
      e.preventDefault();
    }
  };
  return (
    <div className="view dA dA-trace" ref={root} onKeyDown={onKeyDown}>
      <header className="dA-trace-head">
        <Heading level={1} id={head} {...textStyles.strong} className="dA-trace-title">
          <Ticks text={view.title} />
        </Heading>
        <T s="label">
          #{view.number} · {view.spans.length} steps · {span(to - from)} in all
        </T>
      </header>
      <div className="dA-axis" aria-hidden="true">
        <span />
        <div className="dA-axis-track" ref={track}>
          {ticks.map((t) => (
            <T key={t} s="label" className="dA-tick" style={{ insetInlineStart: at(t) }}>
              {clock(t)}
            </T>
          ))}
        </div>
      </div>
      <ol className="dA-spans" aria-labelledby={head}>
        {view.spans.map((s) => {
          const end = s.to ?? to;
          const words = `${STATE[s.state].word}, ${span(end - s.from)}${s.to === null ? " so far" : ""}`;
          return (
            <li key={s.name}>
              <button
                type="button"
                data-row
                className="dA-span"
                data-state={s.state}
                aria-label={`${s.name}, ${words}`}
              >
                <span className="dA-span-name">
                  <T s="body">{s.name}</T>
                  <T s="label" className="dA-span-words">
                    <span aria-hidden="true">{STATE[s.state].mark} </span>
                    {span(end - s.from)}
                    {s.to === null ? " so far" : ""}
                  </T>
                </span>
                <span className="dA-span-track">
                  {ticks.map((t) => (
                    <span key={t} className="dA-grid" style={{ insetInlineStart: at(t) }} />
                  ))}
                  <span
                    className="dA-bar"
                    data-state={s.state}
                    data-open={s.to === null || undefined}
                    style={{ insetInlineStart: at(s.from), inlineSize: `calc(${at(end)} - ${at(s.from)})` }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
