import { Button, Heading, Kbd, Text } from "@manti-ui/react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  buildWords,
  clock,
  type Row,
  type Signed,
  span,
  signerOf,
  STATE,
  statusOf,
  statusWords,
  type Ticket,
} from "./data.ts";
import {
  DescriptionDetails,
  DescriptionList,
  DescriptionTerm,
  Mark,
  moveRow,
  StateWord,
  T,
  Ticks,
  textStyles,
  typing,
} from "./parts.tsx";

// Design A's ticket: an issue page, as Linear draws one, where the work in flight lives in the
// activity. Each row is one signed fact. A step says its state in a mark and a word, and a running
// one says what it does and for how long. An unknown says what is lost. The ask is the one row
// that takes the accent, on its one button. Opening a row shows the fact's fields and its
// signature: who wrote it, for whom, from which build, and where on the ledger.
//
//   J, K or the arrows   move between rows
//   Enter or a click     open or close a row
//   the pick's letter    answer the ask: A for approve, N for no

const said = (pick: string) => pick.slice(0, 1).toUpperCase() + pick.slice(1);

/** The pick's key: its first letter. */
const keyOf = (pick: string) => pick.slice(0, 1).toUpperCase();

/** The newest build any row was signed with. */
const newestBuild = (rows: readonly Row[]) => rows.findLast((r) => r.signed.build !== null)?.signed.build ?? null;

/** The signature line: `lane, owner's agent · build 9bbd88e · ledger pos 5`. */
function Signature({ signed }: { readonly signed: Signed }): ReactNode {
  return (
    <>
      <DescriptionTerm>Signed</DescriptionTerm>
      <DescriptionDetails textStyle="quiet">
        {signerOf(signed.by)} · {clock(signed.at)}
      </DescriptionDetails>
      <DescriptionTerm>Build</DescriptionTerm>
      <DescriptionDetails textStyle="quiet">
        {signed.build === null ? (
          "no build stamp"
        ) : (
          <>
            <code className="dA-code">{signed.build.revision.slice(0, 7)}</code> · version {signed.build.version}
          </>
        )}
      </DescriptionDetails>
      <DescriptionTerm>Ledger</DescriptionTerm>
      <DescriptionDetails textStyle="quiet">position {signed.pos}</DescriptionDetails>
    </>
  );
}

/** A step's row: who, what ran, its state, and what it said; open, its fields and signature. */
function StepRow({
  row,
  now,
  open,
  toggle,
}: {
  readonly row: Extract<Row, { _tag: "step" }>;
  readonly now: number;
  readonly open: boolean;
  readonly toggle: () => void;
}): ReactNode {
  const detail = useId();
  const { state } = row;
  const took = state._tag === "running" ? `${span(now - row.started)} so far` : span(state.ended - row.started);
  return (
    <li className="dA-row" data-kind="step" data-state={state._tag} data-open={open || undefined}>
      <button type="button" data-row className="dA-line" aria-expanded={open} aria-controls={detail} onClick={toggle}>
        <Mark by={row.signed.by} />
        <span className="dA-what">
          <T s="strong" className="dA-who">
            {row.signed.by.id}
          </T>
          <T s="body" className="dA-name">
            {row.name}
          </T>
          <StateWord state={state._tag} />
          <T s="quiet" className="dA-said">
            <Ticks text={state.said} />
          </T>
        </span>
        <T s="label" className="dA-took">
          {took}
        </T>
        <T s="label" className="dA-at">
          {clock(row.signed.at)}
        </T>
      </button>
      {state._tag === "running" ? (
        // Quiet still talks: what runs says what it does and how long it has been quiet (P3).
        <T s="quiet" className="dA-sub" role="status">
          {state.quiet === null
            ? ""
            : state.quiet === row.started
              ? `It has said nothing since it started at ${clock(state.quiet)}.`
              : `Its last word came at ${clock(state.quiet)}, ${span(now - state.quiet)} ago.`}
        </T>
      ) : state._tag === "unknown" ? (
        // Unknown is a state: its own word and mark, and what is lost said whole (P4).
        <T s="quiet" className="dA-sub">
          <T s="strong">Reason lost.</T> {state.lost}
        </T>
      ) : null}
      <div id={detail} className="dA-detail" hidden={!open}>
        <DescriptionList className="dA-dl">
          {row.detail.map((p) => (
            <DetailPair key={p.term} term={p.term} value={p.value} typed={p.typed} quiet />
          ))}
          <Signature signed={row.signed} />
        </DescriptionList>
      </div>
    </li>
  );
}

function DetailPair({
  term,
  value,
  typed,
  quiet = false,
}: {
  readonly term: string;
  readonly value: string;
  readonly typed: boolean;
  readonly quiet?: boolean;
}): ReactNode {
  return (
    <>
      <DescriptionTerm>{term}</DescriptionTerm>
      <DescriptionDetails textStyle={quiet ? "quiet" : "body"}>
        {typed ? <code className="dA-code">{value}</code> : value}
      </DescriptionDetails>
    </>
  );
}

/** The ask: the one row that waits on the person, and the one place the accent goes. */
function AskRow({
  row,
  now,
  answer,
}: {
  readonly row: Extract<Row, { _tag: "ask" }>;
  readonly now: number;
  readonly answer: (pick: string) => void;
}): ReactNode {
  const q = useId();
  const others = row.picks.filter((p) => p !== row.rec.pick);
  return (
    <li className="dA-row dA-ask" data-kind="ask" aria-labelledby={q}>
      <div className="dA-line dA-ask-line">
        <Mark by={row.signed.by} />
        <span className="dA-what">
          <T s="strong" className="dA-who">
            {row.signed.by.id}
          </T>
          <T s="body">asks you</T>
          <StateWord state="turn" />
        </span>
        <T s="label" className="dA-took">
          waiting {span(now - row.signed.at)}
        </T>
        <T s="label" className="dA-at">
          {clock(row.signed.at)}
        </T>
      </div>
      <div className="dA-ask-body">
        <Heading level={3} id={q} {...textStyles.strong} className="dA-question">
          {row.question}
        </Heading>
        <DescriptionList className="dA-rec">
          <DescriptionTerm>Recommended</DescriptionTerm>
          <DescriptionDetails textStyle="heading">
            {said(row.rec.pick)} <T s="label">{row.rec.sure}% sure</T>
          </DescriptionDetails>
        </DescriptionList>
        <Text {...textStyles.quiet} className="dA-why">
          {row.why}
        </Text>
        <div className="dA-picks">
          <Button
            size="sm"
            variant="primary"
            data-row
            aria-keyshortcuts={keyOf(row.rec.pick)}
            onClick={() => answer(row.rec.pick)}
          >
            {said(row.rec.pick)}
          </Button>
          {others.map((p) => (
            <Button key={p} size="sm" variant="tertiary" aria-keyshortcuts={keyOf(p)} onClick={() => answer(p)}>
              {said(p)}
            </Button>
          ))}
          <T s="label" className="dA-keys" aria-hidden="true">
            {row.picks.map((p, i) => (
              <span key={p}>
                {i > 0 ? " · " : ""}
                <Kbd>{keyOf(p)}</Kbd> {p}
              </span>
            ))}
          </T>
        </div>
      </div>
    </li>
  );
}

/** The person's answer, drawn at once: the ask leaves, and with it the accent. */
function AnsweredRow({ pick, now }: { readonly pick: string; readonly now: number }): ReactNode {
  return (
    <li className="dA-row" data-kind="answered">
      <div className="dA-line">
        <Mark by={{ _tag: "person", id: "you" }} />
        <span className="dA-what">
          <T s="strong" className="dA-who">
            you
          </T>
          <T s="body">answered</T>
          <span className="dA-state" data-state="started">
            <span className="dA-state-mark" aria-hidden="true">
              →
            </span>
            <T s="strong">{said(pick)}</T>
          </span>
          <T s="quiet" className="dA-said">
            saving to the ledger
          </T>
        </span>
        <span />
        <T s="label" className="dA-at">
          {clock(now)}
        </T>
      </div>
    </li>
  );
}

/** The side column's facts, as a description list: what the rows add up to, then the ticket's own. */
function Props({ view, answered }: { readonly view: Ticket; readonly answered: boolean }): ReactNode {
  const status = statusOf(view.rows);
  const build = newestBuild(view.rows);
  return (
    <DescriptionList className="dA-props">
      <DescriptionTerm>Status</DescriptionTerm>
      <DescriptionDetails textStyle="strong">
        <span className="dA-state" data-state={answered ? "started" : status}>
          <span className="dA-state-mark" aria-hidden="true">
            {answered ? "→" : STATE[status].mark}
          </span>
          {answered ? "Answered" : statusWords(status)}
        </span>
      </DescriptionDetails>
      {view.props.map((p) => (
        <DetailPair key={p.term} term={p.term} value={p.value} typed={p.typed} />
      ))}
      <DescriptionTerm>Last build</DescriptionTerm>
      <DescriptionDetails>
        {build === null ? "no build stamp" : <code className="dA-code">{build.revision.slice(0, 7)}</code>}
      </DescriptionDetails>
      <DescriptionTerm>Trace</DescriptionTerm>
      <DescriptionDetails>
        <code className="dA-code">trace --ticket {view.number}</code>
      </DescriptionDetails>
    </DescriptionList>
  );
}

/** The same facts in one line, under the title, for a tile too narrow for the side column. */
function PropsLine({ view, answered }: { readonly view: Ticket; readonly answered: boolean }): ReactNode {
  const status = statusOf(view.rows);
  const build = newestBuild(view.rows);
  const cost = view.props.find((p) => p.term === "Cost")?.value;
  return (
    <p className="dA-propsline" aria-hidden="true">
      <span className="dA-state" data-state={answered ? "started" : status}>
        <span className="dA-state-mark">{answered ? "→" : STATE[status].mark}</span>
        <T s="strong">{answered ? "Answered" : statusWords(status)}</T>
      </span>
      {cost === undefined ? null : <T s="label"> · {cost}</T>}
      <T s="label"> · {buildWords(build)}</T>
    </p>
  );
}

export function TicketA({ view }: { readonly view: Ticket }): ReactNode {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [answer, setAnswer] = useState<string | null>(null);
  const [heard, setHeard] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const actId = useId();
  const filed = view.rows.find((r) => r._tag === "filed");
  const ask = view.rows.find((r) => r._tag === "ask");
  const toggle = (pos: number) =>
    setOpen((was) => (was.has(pos) ? new Set([...was].filter((p) => p !== pos)) : new Set([...was, pos])));
  // An ask that waits is never under the fold: the page opens scrolled just enough to show it
  // whole, as a chat opens at its newest message. The title scrolls off first in a short tile.
  useEffect(() => {
    root.current?.querySelector('[data-kind="ask"]')?.scrollIntoView({ block: "nearest" });
  }, []);
  const answerWith = (pick: string) => {
    setAnswer(pick);
    setHeard(`You answered ${pick}. Saving it to the ledger.`);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (typing(e) || root.current === null) {
      return;
    }

    if (moveRow(root.current, e)) {
      e.preventDefault();
      return;
    }

    const pick = ask?.picks.find((p) => keyOf(p) === e.key.toUpperCase());

    if (answer === null && pick !== undefined && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      answerWith(pick);
    }
  };

  const where = view.repo === null ? `#${view.number}` : `${view.repo.split("/").at(-1)} #${view.number}`;
  return (
    <div className="view dA dA-ticket" ref={root} onKeyDown={onKeyDown}>
      <div className="dA-page">
        <article className="dA-main" aria-labelledby={titleId}>
          <T s="label" className="dA-kicker">
            {where}
            {filed === undefined ? null : ` · filed by ${filed.signed.by.id} · ${clock(filed.signed.at)}`}
          </T>
          <Heading level={1} id={titleId} {...textStyles.title} className="dA-title">
            <Ticks text={view.title} />
          </Heading>
          <PropsLine view={view} answered={answer !== null} />
          <div className="dA-body">
            {view.body
              .split(/\n\s*\n/)
              .filter((p) => p.trim() !== "")
              .map((p, i) => (
                // the paragraphs of one body, in order
                <Text key={i} {...textStyles.body}>
                  <Ticks text={p} />
                </Text>
              ))}
          </div>
          <section className="dA-activity" aria-labelledby={actId}>
            <header className="dA-act-head">
              <Heading level={2} id={actId} {...textStyles.strong}>
                Activity
              </Heading>
              <T s="label">{view.rows.length}</T>
              <T s="label" className="dA-hint" aria-hidden="true">
                <Kbd>J</Kbd> <Kbd>K</Kbd> move · <Kbd>↵</Kbd> open
              </T>
            </header>
            <ol className="dA-rows">
              {view.rows.map((row) =>
                row._tag === "filed" ? (
                  <li key={row.signed.pos} className="dA-row" data-kind="filed">
                    <div className="dA-line">
                      <Mark by={row.signed.by} />
                      <span className="dA-what">
                        <T s="strong" className="dA-who">
                          {row.signed.by.id}
                        </T>
                        <T s="body">filed it</T>
                      </span>
                      <span />
                      <T s="label" className="dA-at">
                        {clock(row.signed.at)}
                      </T>
                    </div>
                  </li>
                ) : row._tag === "step" ? (
                  <StepRow
                    key={row.signed.pos}
                    row={row}
                    now={view.now}
                    open={open.has(row.signed.pos)}
                    toggle={() => toggle(row.signed.pos)}
                  />
                ) : answer === null ? (
                  <AskRow key={row.signed.pos} row={row} now={view.now} answer={answerWith} />
                ) : (
                  <AnsweredRow key={row.signed.pos} pick={answer} now={view.now} />
                ),
              )}
            </ol>
            <p className="sr" aria-live="polite">
              {heard}
            </p>
          </section>
        </article>
        <aside className="dA-side" aria-label="Properties">
          <Props view={view} answered={answer !== null} />
        </aside>
      </div>
    </div>
  );
}
