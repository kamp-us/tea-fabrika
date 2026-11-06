import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {type ReactNode, type RefObject, useRef} from "react";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";
import type {Act, reads, Row} from "./reads.ts";

// The reads window: what one program may read, one row per source, and "Add a source" as the last
// row, as Notion lists a page's connections with "Add connections" under them. Each row says who
// sees what it reads, in the source's own words (K5). Adding signs in with a stand-in, then picks:
// the pick is the grant, for this program only (K2). Shown every program, it is the one place to
// see and undo everything (K7). Each view is a listbox: focus stays on the list, the cursor row
// is aria-activedescendant, drawn as a full-row fill.

type View = WindowProps<typeof reads>["view"];
type Send = WindowProps<typeof reads>["send"];
type Of<T extends View["_tag"]> = Extract<View, {_tag: T}>;
type Via = "key" | "click";

const domId = (row: string) => `rd-${row.replace(/[^a-z0-9]/gi, "-")}`;

/** A row's action, in words: the button on the row and the word on the keys line. */
const ACT = {
	remove: {button: "Remove", key: "remove"},
	signOut: {button: "Sign out", key: "sign out"},
} as const satisfies Record<Act, {button: string; key: string}>;

/** The window's frame: a header, the body, the status line, the keys line. */
function Page(props: {
	readonly crumb?: {readonly name: string; readonly back: () => void};
	readonly title: string;
	readonly sub: ReactNode;
	readonly children: ReactNode;
	readonly said?: string | null;
	readonly note?: string;
	readonly commands: Commands;
}) {
	return (
		<section className="cx" aria-label="reads">
			<div className="cx-page">
				<header className="cx-head">
					{props.crumb === undefined ? null : (
						<button type="button" className="pk-up" onClick={props.crumb.back}>
							{props.crumb.name}
						</button>
					)}
					<h1 className="cx-title">{props.title}</h1>
					<p className="cx-sub">{props.sub}</p>
				</header>
				{props.children}
				{props.said === undefined ? null : (
					<p className="cx-said" role="status">
						{props.said ?? ""}
					</p>
				)}
				{props.note === undefined ? null : <p className="cx-note">{props.note}</p>}
			</div>
			<KeysLine commands={props.commands} />
		</section>
	);
}

/** One row of a list: its name and line, and its one action on the right. */
function Item(props: {
	readonly row: Row;
	readonly on: boolean;
	readonly press: (via: Via) => void;
	readonly act: (via: Via) => void;
	readonly home: () => void;
	readonly lead?: ReactNode;
}) {
	const {row} = props;
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
		<div
			id={domId(row.id)}
			role="option"
			aria-selected={props.on}
			className={`cx-row${row.id === "add" ? " rd-add" : ""}`}
			onClick={() => props.press("click")}
		>
			<span className="cx-text">
				<span className="cx-name">
					{props.lead}
					{row.name}
				</span>
				<span className="cx-line">{row.line}</span>
			</span>
			{row.act === null ? null : (
				<Button
					variant="tertiary"
					size="sm"
					className="cx-act"
					tabIndex={-1}
					onClick={(e) => {
						e.stopPropagation();
						props.act("click");
						// The button goes with its row: focus stays on the list, not on the page.
						props.home();
					}}
				>
					{ACT[row.act].button}
				</Button>
			)}
		</div>
	);
}

/** The cursor's row, and the moves every list shares. */
const moves = (send: Send) =>
	({
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
	}) satisfies Commands;

const quit = (send: Send) =>
	({
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	}) satisfies Commands;

function ListBox(props: {
	readonly home: RefObject<HTMLDivElement | null>;
	readonly label: string;
	readonly cursor: string;
	readonly commands: Commands;
	readonly children: ReactNode;
}) {
	return (
		<div
			ref={props.home}
			className="cx-list"
			role="listbox"
			aria-label={props.label}
			aria-activedescendant={props.cursor === "" ? undefined : domId(props.cursor)}
			tabIndex={0}
			onKeyDown={onKeys(props.commands)}
		>
			{props.children}
		</div>
	);
}

function All({view, send}: {readonly view: Of<"all">; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const rows = view.sections.flatMap((s) => s.rows);
	const row = rows.find((r) => r.id === view.cursor);
	const press = (id: string, via: Via) => send({type: "press", value: {row: id, via}});
	const remove = (id: string, via: Via) => send({type: "remove", value: {row: id, via}});
	const commands = {
		open: {
			keys: ["Enter"],
			word: "open its program",
			can: row?.act === "remove",
			run: () => row && press(row.id, "key"),
		},
		...moves(send),
		act: {
			keys: ["d"],
			word: row?.act === null || row?.act === undefined ? "" : ACT[row.act].key,
			can: row !== undefined && row.act !== null,
			run: () => row && remove(row.id, "key"),
		},
		...quit(send),
	} satisfies Commands;
	return (
		<Page
			title="What every program can see"
			sub="Each source a program may read, then each sign-in it reads with. Remove one source, or sign out to end every source made with it."
			said={view.said}
			commands={commands}
		>
			<ListBox home={home} label="every source" cursor={view.cursor} commands={commands}>
				{view.sections.map((s, i) => (
					<div key={s.title} role="group" aria-labelledby={`rd-g${i}`}>
						<p id={`rd-g${i}`} className={`cx-group${i === 0 ? " rd-first" : ""}`}>
							{s.title}
						</p>
						{s.rows.map((r) => (
							<Item
								key={r.id}
								row={r}
								on={r.id === view.cursor}
								press={(via) => press(r.id, via)}
								act={(via) => remove(r.id, via)}
								home={() => home.current?.focus()}
							/>
						))}
					</div>
				))}
			</ListBox>
			{view.quiet === null ? null : <p className="cx-note">{view.quiet}</p>}
		</Page>
	);
}

function Program({view, send}: {readonly view: Of<"program">; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	// A program that reads nothing has no list: its one line takes the keys.
	const still = useRef<HTMLElement>(null);
	useFocusHome(still);
	const row = view.rows.find((r) => r.id === view.cursor);
	const press = (id: string, via: Via) => send({type: "press", value: {row: id, via}});
	const remove = (id: string, via: Via) => send({type: "remove", value: {row: id, via}});
	const back = (via: Via) => send({type: "back", value: {via}});
	const commands = {
		add: {
			keys: ["a"],
			word: "add a source",
			can: view.canAdd,
			run: () => send({type: "add", value: {via: "key"}}),
		},
		enter: {keys: ["Enter"], can: row?.id === "add", run: () => press("add", "key")},
		...moves(send),
		remove: {
			keys: ["d"],
			word: "remove",
			can: row?.act === "remove",
			run: () => row && remove(row.id, "key"),
		},
		back: {keys: ["Escape"], word: "all programs", can: view.back, run: () => back("key")},
		...quit(send),
	} satisfies Commands;
	return (
		<Page
			{...(view.back ? {crumb: {name: "All programs", back: () => back("click")}} : {})}
			title={`What ${view.program} can see`}
			sub={view.does}
			said={view.said}
			{...(view.canAdd ? {note: "Read only. Nothing is written to Linear or GitHub."} : {})}
			commands={commands}
		>
			{view.none === null ? (
				<ListBox
					home={home}
					label={`what ${view.program} may read`}
					cursor={view.cursor}
					commands={commands}
				>
					{view.rows.map((r) => (
						<Item
							key={r.id}
							row={r}
							on={r.id === view.cursor}
							press={(via) => press(r.id, via)}
							act={(via) => remove(r.id, via)}
							home={() => home.current?.focus()}
							lead={
								r.id === "add" ? (
									<span className="rd-plus" aria-hidden="true">
										+
									</span>
								) : null
							}
						/>
					))}
				</ListBox>
			) : (
				<section
					ref={still}
					className="cx-list"
					aria-label={`what ${view.program} may read`}
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the window's keys: q.
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					<p className="cx-empty">{view.none}</p>
				</section>
			)}
		</Page>
	);
}

function Tools({view, send}: {readonly view: Of<"tools">; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const press = (id: string, via: Via) => send({type: "press", value: {row: id, via}});
	const back = (via: Via) => send({type: "back", value: {via}});
	const commands = {
		choose: {keys: ["Enter"], word: "choose", run: () => press(view.cursor, "key")},
		...moves(send),
		back: {keys: ["Escape", "h"], word: "back", run: () => back("key")},
		...quit(send),
	} satisfies Commands;
	return (
		<Page
			crumb={{name: view.crumb, back: () => back("click")}}
			title={`Add a source to ${view.program}`}
			sub={`The tools ${view.program} asks to read. You pick what, next.`}
			commands={commands}
		>
			<ListBox home={home} label="tools" cursor={view.cursor} commands={commands}>
				{view.rows.map((r) => (
					<Item
						key={r.id}
						row={r}
						on={r.id === view.cursor}
						press={(via) => press(r.id, via)}
						act={() => {}}
						home={() => home.current?.focus()}
					/>
				))}
			</ListBox>
		</Page>
	);
}

function SignIn({view, send}: {readonly view: Of<"signIn">; readonly send: Send}) {
	const home = useRef<HTMLButtonElement>(null);
	useFocusHome(home);
	const go = (via: Via) => send({type: "signIn", value: {tool: view.tool, via}});
	const back = (via: Via) => send({type: "back", value: {via}});
	const commands = {
		go: {keys: ["Enter"], word: "continue", run: () => go("key")},
		back: {keys: ["Escape"], word: "back", run: () => back("key")},
	} satisfies Commands;
	return (
		<Page
			crumb={{name: view.crumb, back: () => back("click")}}
			title={`Connect ${view.name}`}
			sub={`Sign in with your own ${view.name} account. Then pick ${view.reads} for ${view.program}. ${view.only}`}
			note={`A stand-in: nothing leaves this computer. A real build opens ${view.name}'s own sign-in page in your browser.`}
			commands={commands}
		>
			<div className="pk-go">
				<Button
					ref={home}
					variant="primary"
					size="md"
					onClick={() => go("click")}
					onKeyDown={onKeys(commands)}
				>
					Continue as owner
				</Button>
			</div>
		</Page>
	);
}

function Places({view, send}: {readonly view: Of<"places">; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const row = view.rows.find((r) => r.id === view.cursor);
	const press = (id: string, via: Via) => send({type: "press", value: {row: id, via}});
	const back = (via: Via) => send({type: "back", value: {via}});
	const commands = {
		pick: {
			keys: [" ", "Enter"],
			word: row?.opens === true ? "open" : "pick",
			run: () => row && press(row.id, "key"),
		},
		...moves(send),
		back: {keys: ["Escape", "h"], word: "back", run: () => back("key")},
		...quit(send),
	} satisfies Commands;
	return (
		<Page
			crumb={{name: view.crumb, back: () => back("click")}}
			title={view.title}
			sub={`${view.pick} Signed in as ${view.as}.`}
			commands={commands}
		>
			<ListBox
				home={home}
				label={`places in ${view.title}`}
				cursor={view.cursor}
				commands={commands}
			>
				{view.rows.map((r) => (
					// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
					<div
						key={r.id}
						id={domId(r.id)}
						role="option"
						aria-selected={r.id === view.cursor}
						data-cursor={r.id === view.cursor}
						className="cx-row pk-row"
						onClick={() => press(r.id, "click")}
					>
						<span className="pk-mark" aria-hidden="true">
							{!r.opens && r.granted ? "✓" : ""}
						</span>
						<span className="cx-text">
							<span className="cx-name">{r.name}</span>
							<span className="cx-line">{r.line}</span>
						</span>
						{r.opens ? (
							<span className="pk-opens" aria-hidden="true">
								›
							</span>
						) : null}
					</div>
				))}
			</ListBox>
		</Page>
	);
}

export function ReadsWindow({view, send}: WindowProps<typeof reads>) {
	switch (view._tag) {
		case "empty":
			return (
				<section className="cx" aria-label="reads">
					<div className="cx-page">
						<p className="cx-empty">Choose a program in installed. What it may read shows here.</p>
					</div>
				</section>
			);
		case "all":
			return <All view={view} send={send} />;
		case "program":
			return <Program key={view.program} view={view} send={send} />;
		case "tools":
			return <Tools key={view.program} view={view} send={send} />;
		case "signIn":
			return <SignIn key={view.tool} view={view} send={send} />;
		case "places":
			return <Places key={`${view.tool}/${view.repo ?? ""}`} view={view} send={send} />;
	}
}
