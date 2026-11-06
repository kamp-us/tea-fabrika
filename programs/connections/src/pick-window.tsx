import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";
import type {pick} from "./pick.ts";

// The pick window: the stand-in sign-in, then the places to pick, each row a check. Picking a row
// is the grant: no second yes or no (K2). Under the list, in words, who sees what is read (K5).

type Send = WindowProps<typeof pick>["send"];
type Places = Extract<WindowProps<typeof pick>["view"], {_tag: "places"}>;

const domId = (row: string) => `pk-${row.replace(/[^a-z0-9]/gi, "-")}`;

function SignIn(props: {
	readonly tool: Places["tool"];
	readonly name: string;
	readonly only: string;
	readonly send: Send;
}) {
	const home = useRef<HTMLButtonElement>(null);
	useFocusHome(home);
	const go = (via: "key" | "click") => props.send({type: "signIn", value: {tool: props.tool, via}});
	return (
		<section className="cx" aria-label="pick">
			<div className="cx-page">
				<header className="cx-head">
					<h1 className="cx-title">Connect {props.name}</h1>
					<p className="cx-sub">
						Sign in with your own {props.name} account. Then pick what ask may read. {props.only}
					</p>
				</header>
				<div className="pk-go">
					<Button ref={home} variant="primary" size="md" onClick={() => go("click")}>
						Continue as owner
					</Button>
				</div>
				<p className="cx-note">
					A stand-in: nothing leaves this computer. A real build opens {props.name}'s own sign-in
					page in your browser.
				</p>
			</div>
			<KeysLine
				commands={{
					go: {keys: ["Enter"], word: "continue", run: () => go("key")},
				}}
			/>
		</section>
	);
}

function PlaceList({view, send}: {readonly view: Places; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const row = view.rows.find((r) => r.id === view.cursor);
	const press = (id: string, via: "key" | "click") => send({type: "press", value: {row: id, via}});
	const commands = {
		pick: {
			keys: [" ", "Enter"],
			word: row?.opens === true ? "open" : row?.granted === true ? "unpick" : "pick",
			run: () => row && press(row.id, "key"),
		},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
		back: {
			keys: ["Escape", "h"],
			word: "back",
			can: view.repo !== null,
			run: () => send({type: "back", value: {via: "key"}}),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	const where = view.repo ?? view.name;
	return (
		<section className="cx" aria-label="pick">
			<div className="cx-page">
				<header className="cx-head">
					{view.repo === null ? null : (
						<button
							type="button"
							className="pk-up"
							onClick={() => send({type: "back", value: {via: "click"}})}
						>
							{view.name}
						</button>
					)}
					<h1 className="cx-title">{where}</h1>
					<p className="cx-sub">Pick what ask may read. Signed in as {view.as}.</p>
				</header>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label={`places in ${where}`}
					aria-multiselectable="true"
					aria-activedescendant={row === undefined ? undefined : domId(row.id)}
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					<div role="group" aria-label={where}>
						{view.rows.map((r) => (
							// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
							<div
								key={r.id}
								id={domId(r.id)}
								role="option"
								aria-selected={r.granted}
								data-cursor={r.id === view.cursor}
								className="cx-row pk-row"
								onClick={() => press(r.id, "click")}
							>
								<span className="pk-mark" aria-hidden="true">
									{r.opens ? "" : r.granted ? "✓" : ""}
								</span>
								<span className="cx-text">
									<span className="cx-name">{r.name}</span>
									<span className="cx-line">
										{r.opens
											? r.granted
												? `${r.detail}. Some picked`
												: r.detail
											: r.granted
												? `${r.detail}. Picked`
												: r.detail}
									</span>
								</span>
								{r.opens ? (
									<span className="pk-opens" aria-hidden="true">
										›
									</span>
								) : null}
							</div>
						))}
					</div>
				</div>
				<p className="cx-said" role="status">
					{view.said ?? ""}
				</p>
				<p className="cx-note">
					Only you see what ask reads with your login, until you share it. {view.only}
				</p>
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}

export function PickWindow({view, send}: WindowProps<typeof pick>) {
	switch (view._tag) {
		case "empty":
			return (
				<section className="cx" aria-label="pick">
					<div className="cx-page">
						<p className="cx-empty">Choose a tool in connections. It opens here.</p>
					</div>
				</section>
			);
		case "none":
			return (
				<section className="cx" aria-label="pick">
					<div className="cx-page">
						<header className="cx-head">
							<h1 className="cx-title">{view.name}</h1>
						</header>
						<p className="cx-empty">
							This study has no fake {view.name}, so there is nothing to pick yet.
						</p>
					</div>
				</section>
			);
		case "signIn":
			return (
				<SignIn key={view.tool} tool={view.tool} name={view.name} only={view.only} send={send} />
			);
		case "places":
			return <PlaceList key={`${view.tool}/${view.repo ?? ""}`} view={view} send={send} />;
	}
}
