import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {ask} from "./ask.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// The ask window: the question, the answer from what it may read, and, where a source is missing,
// a line in the answer's own place that says what would be there, with one Connect.

export function AskWindow({view, send}: WindowProps<typeof ask>) {
	const home = useRef<HTMLElement>(null);
	useFocusHome(home);
	const missing = view.sources.find((s) => !s.read);
	const connect = (via: "key" | "click") =>
		missing && send({type: "connect", value: {tool: missing.tool, via}});
	const commands = {
		connect: {
			keys: ["c"],
			word: `connect ${missing?.tool === "github" ? "GitHub" : "Linear"}`,
			can: missing !== undefined,
			run: () => connect("key"),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="ask">
			<article
				ref={home}
				className="cx-page"
				aria-label="answer"
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the answer takes the window's keys: c and q.
				tabIndex={0}
				onKeyDown={onKeys(commands)}
			>
				<header className="cx-head">
					<h1 className="cx-title">{view.question}</h1>
				</header>
				<div className="ak-answer">
					{view.answer.map((a) => (
						<p key={a.cites}>
							{a.says}{" "}
							{a.cites.split(", ").map((c) => (
								<span key={c} className="ak-cite">
									{c}
								</span>
							))}
						</p>
					))}
					{view.sources
						.filter((s) => !s.read)
						.map((s) => (
							<div key={s.tool} className="ak-missing">
								<p>
									{s.name} would show here. {s.line}.
								</p>
								<Button
									variant="tertiary"
									size="sm"
									className="cx-act"
									tabIndex={-1}
									trailingIcon={<span aria-hidden="true">›</span>}
									onClick={() => send({type: "connect", value: {tool: s.tool, via: "click"}})}
								>
									Connect {s.tool === "linear" ? "Linear" : "GitHub"}
								</Button>
							</div>
						))}
				</div>
				<h2 className="cx-group">Read from</h2>
				<ul className="ak-sources">
					{view.sources.map((s) => (
						<li key={s.tool}>
							<span className="cx-name">{s.name}</span>
							<span className="cx-line">{s.line}</span>
						</li>
					))}
				</ul>
			</article>
			<KeysLine commands={commands} />
		</section>
	);
}
