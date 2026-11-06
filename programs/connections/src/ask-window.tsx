import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {ask} from "./ask.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// The ask window: the question, the answer from what it may read, and, where a source is missing,
// a line in the answer's own place that says what would be there, with one way to add it: r, or
// the button, opens ask's own reads in the tile `ask | reads` set beside it.

const TOOL = {linear: "Linear", github: "GitHub"} as const;

export function AskWindow({view, send}: WindowProps<typeof ask>) {
	const home = useRef<HTMLElement>(null);
	useFocusHome(home);
	const missing = view.sources.find((s) => !s.read);
	const open = (tool: "linear" | "github", via: "key" | "click") =>
		send({type: "open", value: {tool, via}});
	const commands = {
		open: {
			keys: ["r"],
			word: `add ${missing === undefined ? "" : TOOL[missing.tool]} in reads`,
			can: missing !== undefined,
			run: () => missing && open(missing.tool, "key"),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="ask">
			<article
				ref={home}
				className="cx-page"
				aria-label="answer"
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the answer takes the window's keys: r and q.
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
							{a.mine ? <span className="ak-mine">Only you see this line</span> : null}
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
									onClick={() => open(s.tool, "click")}
								>
									Add {TOOL[s.tool]} to ask's reads
								</Button>
							</div>
						))}
				</div>
				<h2 className="cx-group">Read from</h2>
				<ul className="ak-sources">
					{view.sources.map((s) => (
						<li key={s.tool}>
							<span className="cx-name">{s.name}</span>
							<span className="cx-line">{s.read ? s.line : "Nothing yet"}</span>
						</li>
					))}
				</ul>
			</article>
			<KeysLine commands={commands} />
		</section>
	);
}
