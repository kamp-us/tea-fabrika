import { Button, Heading, Text, Textarea } from "@manti-ui/react";
import { useRef, useState } from "react";

import { compile } from "../compile.ts";
import askBuilder from "../landing/ask_builder.fab";
import askOnce from "../landing/ask_builder_once.fab";
import askTwice from "../landing/ask_builder_twice.fab";
import land from "../landing/land.fab";
import { programs, landArgs } from "../landing/programs.ts";
import { StuckRun, sampleReplies } from "./stuck-run.ts";

const variants = [
  {
    label: "Ask every time",
    source: askBuilder,
    behavior: "Each new stuck event opens a new question.",
  },
  {
    label: "Ask once, then stop",
    source: askOnce,
    behavior: "The second stuck event stops the run.",
  },
  {
    label: "Ask twice, then stop",
    source: askTwice,
    behavior: "The third stuck event stops the run.",
  },
  {
    label: "Current guide",
    source: land,
    behavior: "Once, send the reason automatically. The second stuck event stops the run.",
  },
].map((variant) => ({ ...variant, compiled: compile("land", variant.source, programs, landArgs) }));

function StuckExample({ run, restart }: { run: StuckRun; restart: () => void }) {
  const [snapshot, setSnapshot] = useState(run.snapshot);
  const [notes, setNotes] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const stuck = useRef<HTMLButtonElement>(null);
  const restartButton = useRef<HTMLButtonElement>(null);
  const status = {
    running: "Builder working",
    waiting: "Waiting for you",
    stopped: "Run stopped",
    checking: "CI checking",
  }[snapshot.status];
  const waiting = snapshot.current;
  const trigger = () => {
    const next = run.stuck();
    setSnapshot(next);
    if (next.current) {
      setNotes("");
      requestAnimationFrame(() => textarea.current?.focus());
    } else if (next.status === "stopped")
      requestAnimationFrame(() => restartButton.current?.focus());
  };
  return (
    <section aria-labelledby="stuck-title" className="stuck-simulation">
      <div className="sectionhead">
        <Heading level={2} size="lg/semibold" id="stuck-title">
          Simulated builder
        </Heading>
        <Text size="sm" className="builder-status">
          {status}
        </Text>
      </div>
      <dl className="counts">
        <div>
          <dt>Stuck events</dt>
          <dd>{snapshot.count}</dd>
        </div>
        <div>
          <dt>Fixes received</dt>
          <dd>{snapshot.deliveries.length}</dd>
        </div>
        {snapshot.cap !== null && (
          <div>
            <dt>Limit used</dt>
            <dd>
              {snapshot.used} / {snapshot.cap}
            </dd>
          </div>
        )}
      </dl>
      <div className="actions">
        <Button
          ref={stuck}
          id="builder-stuck"
          variant="secondary"
          onClick={trigger}
          disabled={snapshot.status !== "running" || !snapshot.supported}
        >
          Builder gets stuck
        </Button>
        <Button
          variant="tertiary"
          onClick={() => {
            setSnapshot(run.push());
            requestAnimationFrame(() => restartButton.current?.focus());
          }}
          disabled={snapshot.status !== "running" || snapshot.count === 0}
        >
          Builder pushes
        </Button>
        <Button
          ref={restartButton}
          variant="tertiary"
          onClick={() => {
            restart();
            requestAnimationFrame(() => document.getElementById("builder-stuck")?.focus());
          }}
        >
          Restart simulation
        </Button>
      </div>
      {waiting ? (
        <form
          className="question-form"
          onSubmit={(e) => {
            e.preventDefault();
            const next = run.answer(waiting.id, "fix", notes);
            setSnapshot(next);
            if (next.status === "running") requestAnimationFrame(() => stuck.current?.focus());
          }}
        >
          <Heading level={3} size="base/medium">
            Forge needs your help
          </Heading>
          <Text id="builder-current-reason">{waiting.event.reason}</Text>
          <Text size="sm" emphasis="muted">
            Open question <code>{waiting.id}</code>
          </Text>
          <Textarea
            ref={textarea}
            label="Fix notes"
            aria-describedby="builder-current-reason"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            fullWidth
            rows={3}
            required
          />
          <div className="actions">
            <Button type="submit" variant="primary">
              Send fix
            </Button>
            <Button
              variant="tertiary"
              onClick={() => {
                setNotes(sampleReplies[Math.min(snapshot.count - 1, sampleReplies.length - 1)]!);
                textarea.current?.focus();
              }}
            >
              Use sample reply
            </Button>
          </div>
        </form>
      ) : (
        snapshot.last && (
          <div>
            <Text size="sm" emphasis="muted">
              Last stuck reason
            </Text>
            <Text>{snapshot.last.reason}</Text>
          </div>
        )
      )}
      <Text role="status" aria-live="polite">
        {snapshot.message}
      </Text>
      {snapshot.count > 0 && (
        <details>
          <summary>Retry the same event or reply</summary>
          <div className="actions">
            <Button variant="outline" onClick={() => setSnapshot(run.repeat())}>
              Repeat last stuck event
            </Button>
            {snapshot.firstReply && (
              <Button variant="outline" onClick={() => setSnapshot(run.replay())}>
                Replay first reply
              </Button>
            )}
          </div>
        </details>
      )}
      {snapshot.deliveries.length > 0 && (
        <section aria-labelledby="received-title" className="received">
          <Heading level={3} size="base/medium" id="received-title">
            Builder received
          </Heading>
          <ol>
            {snapshot.deliveries.map((delivery, index) => (
              <li key={index}>
                <Text>{delivery.notes}</Text>
                <Text size="sm" emphasis="muted">
                  {delivery.kind} fix
                  {delivery.question ? (
                    <>
                      {" "}
                      · Closed <code>{delivery.question}</code>
                    </>
                  ) : (
                    ""
                  )}
                </Text>
              </li>
            ))}
          </ol>
        </section>
      )}
      {snapshot.entries.length > 0 && (
        <details>
          <summary>Event log ({snapshot.entries.length})</summary>
          <ol className="log">
            {snapshot.entries.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

export function StuckApp() {
  const [selected, setSelected] = useState(0);
  const [generation, setGeneration] = useState(0);
  const variant = variants[selected]!;
  const [run, setRun] = useState(() => new StuckRun(variants[0]!.compiled));
  const choose = (index: number) => {
    setSelected(index);
    setRun(new StuckRun(variants[index]!.compiled));
    setGeneration((n) => n + 1);
  };
  return (
    <div className="frame">
      <header className="topbar">
        <span>tea-fabrika</span>
        <span>Tracker · Q16</span>
        <span>Offline prototype</span>
      </header>
      <main className="area window-area">
        <section className="tile focused" aria-label="Builder stuck prototype" aria-current="true">
          <header className="titlebar">
            <span className="tile-mark" aria-hidden="true">
              •
            </span>
            <span className="tile-name">compiler</span>
            <span className="tile-state">Compiled</span>
            <span className="tile-id">t1</span>
          </header>
          <div className="tile-body">
            <div className="program">
              <div className="intro">
                <nav aria-label="Prototype examples">
                  <a href="#review">Review changes examples</a>
                </nav>
                <Heading level={1} size="2xl/semibold" tabIndex={-1}>
                  When does a stuck builder ask for help?
                </Heading>
                <Text emphasis="muted">
                  Forge is adding a flag alias. Try what happens when it gets stuck, then gets stuck
                  again.
                </Text>
              </div>
              <div className="builder-layout">
                <div className="builder-choices">
                  <Heading level={2} size="lg/semibold">
                    Choose the stuck line
                  </Heading>
                  {variants.map((item, index) => (
                    <Button
                      key={item.label}
                      className="builder-choice"
                      variant="tertiary"
                      aria-pressed={selected === index}
                      onClick={() => choose(index)}
                    >
                      <span className="comparison-choice">
                        <span>
                          {item.label}
                          {selected === index ? " • Selected" : ""}
                        </span>
                        <code>
                          {
                            item.compiled.data.edges.find(
                              (edge) => edge.from === "builder" && edge.event === "stuck",
                            )?.text
                          }
                        </code>
                        <span className="choice-behavior">{item.behavior}</span>
                      </span>
                    </Button>
                  ))}
                  <details>
                    <summary>Full land.fab source</summary>
                    <pre className="code source-preview">{variant.source}</pre>
                  </details>
                  <details>
                    <summary>Inspect compiled data</summary>
                    <pre className="code json">{JSON.stringify(variant.compiled, null, 2)}</pre>
                  </details>
                </div>
                <StuckExample key={generation} run={run} restart={() => choose(selected)} />
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer className="statusbar">
        <span>Prototype</span>
        <span className="end">offline</span>
      </footer>
    </div>
  );
}
