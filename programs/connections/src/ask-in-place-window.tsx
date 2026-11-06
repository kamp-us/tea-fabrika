import type {WindowProps} from "@kampus/fabrika-old";
import {Button, Input} from "@manti-ui/react";
import {type FormEvent, type ReactNode, type RefObject, useRef} from "react";
import type {ask} from "./ask-in-place.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// Design 2's ask window. The question, a field to ask another, the answer from what ask may read,
// and, only when the question links a tool ask cannot read yet, that tool's one offer: Connect or
// Not for me (K8). Connect opens a sheet in this tile only: it replaces the answer and "Reads
// from", the question stays above it, inert (layers L4). Under the answer, "Reads from" lists each
// source with who sees it and a Disconnect (K7, for this program).

type View = WindowProps<typeof ask>["view"];
type Send = WindowProps<typeof ask>["send"];
type Sheet = NonNullable<View["sheet"]>;
type Places = Extract<Sheet, {_tag: "places"}>;
type Tools = Extract<Sheet, {_tag: "tools"}>;
type Offer = Extract<View["parts"][number], {_tag: "offer"}>;
type Via = "key" | "click";

const domId = (prefix: string, row: string) => `${prefix}-${row.replace(/[^a-z0-9]/gi, "-")}`;

/** The tile's frame: the question, then the body, then the keys line. Keys bubble to one handler. */
function Frame(props: {
	readonly question: string;
	readonly under: boolean;
	readonly commands: Commands;
	readonly field?: ReactNode;
	readonly children: ReactNode;
}) {
	return (
		// The window's keys bubble here from whatever inside has focus.
		<section className="cx ai" aria-label="ask" onKeyDown={onKeys(props.commands)}>
			<div className="cx-page">
				<header className="cx-head ai-head" inert={props.under}>
					<h1 className="cx-title">{props.question}</h1>
					{props.field}
				</header>
				{props.children}
			</div>
			<KeysLine commands={props.commands} />
		</section>
	);
}

/**
 * The field to ask another question. Its draft is the field's own until ↵ or Ask sends it, so a
 * key typed is never a round trip. Keys typed here stay here; `Esc` leaves for the list.
 */
function AskField(props: {
	readonly field: RefObject<HTMLInputElement | null>;
	readonly home: RefObject<HTMLElement | null>;
	readonly send: Send;
}) {
	const submit = (e: FormEvent) => {
		e.preventDefault();
		const text = props.field.current?.value.trim() ?? "";
		if (text === "") return;
		props.send({type: "ask", value: {text}});
		if (props.field.current !== null) props.field.current.value = "";
	};
	return (
		<form className="ai-ask" aria-label="ask a question" onSubmit={submit}>
			<Input
				ref={props.field}
				size="sm"
				fullWidth
				aria-label="question"
				placeholder="Ask another question, or paste a link"
				maxLength={500}
				spellCheck={false}
				autoComplete="off"
				data-back="question"
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === "Escape") props.home.current?.focus();
				}}
			/>
			<Button type="submit" variant="secondary" size="sm">
				Ask
			</Button>
		</form>
	);
}

/** One offer (K8): the tool by name and what connecting gives, in words, then its two acts. */
function OfferRow(props: {
	readonly offer: Offer;
	readonly connect: () => void;
	readonly decline: () => void;
}) {
	const {offer} = props;
	const line = `ai-offer-${offer.tool}`;
	return (
		<div className="ak-missing ai-offer" role="group" aria-labelledby={line}>
			<p id={line}>{offer.line}</p>
			<span className="ai-offer-acts">
				<Button
					variant="tertiary"
					size="sm"
					className="cx-act"
					data-back={`connect:${offer.tool}`}
					trailingIcon={<span aria-hidden="true">›</span>}
					onClick={props.connect}
				>
					{offer.act}
				</Button>
				<Button
					variant="tertiary"
					size="sm"
					className="cx-act"
					aria-label={`Not for me: ${offer.name}`}
					onClick={props.decline}
				>
					Not for me
				</Button>
			</span>
		</div>
	);
}

/** The answer and "Reads from": what shows while no sheet is open. */
function Page({view, send}: {readonly view: View; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	useFocusHome(home, view.back);
	const offer = view.parts.find((p): p is Offer => p._tag === "offer");
	const at = view.sources.find((x) => x.id === view.selected);
	const connect = (tool: Offer["tool"] | null, opener: "keys" | "answer" | "add", via: Via) =>
		send({type: "connect", value: {tool, opener, via}});
	const decline = (tool: Offer["tool"], via: Via) => send({type: "decline", value: {tool, via}});
	const disconnect = (id: string, via: Via) => send({type: "disconnect", value: {source: id, via}});
	const commands = {
		ask: {keys: ["/"], word: "ask", run: () => field.current?.focus()},
		connect: {
			keys: ["c"],
			word: offer === undefined ? "connect" : offer.act.toLowerCase(),
			can: offer !== undefined,
			run: () => offer && connect(offer.tool, "keys", "key"),
		},
		decline: {
			keys: ["n"],
			word: "not for me",
			can: offer !== undefined,
			// By key, focus stays where it is: the list keeps it.
			run: () => offer && decline(offer.tool, "key"),
		},
		add: {keys: ["a"], word: "add source", run: () => connect(null, "keys", "key")},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			can: view.sources.length > 1,
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {
			keys: ["k", "ArrowUp"],
			can: view.sources.length > 1,
			run: () => send({type: "move", value: {delta: -1}}),
		},
		disconnect: {
			keys: ["d"],
			word: "disconnect",
			can: at !== undefined,
			run: () => at && disconnect(at.id, "key"),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	// The first read of a tool is where focus goes back to after a grant made from its Connect.
	const firstOf = new Set<string>();
	return (
		<Frame
			question={view.question}
			under={false}
			commands={commands}
			field={<AskField field={field} home={home} send={send} />}
		>
			<div className="ak-answer" aria-label="answer">
				{view.parts.map((p) => {
					if (p._tag === "offer")
						return (
							<OfferRow
								key={`offer:${p.tool}`}
								offer={p}
								connect={() => connect(p.tool, "answer", "click")}
								decline={() => {
									decline(p.tool, "click");
									// The button goes with its offer: focus goes back to the question asked.
									field.current?.focus();
								}}
							/>
						);
					const first = !firstOf.has(p.tool);
					firstOf.add(p.tool);
					return (
						<p
							key={p.id}
							data-back={first ? `answer:${p.tool}` : undefined}
							tabIndex={first ? -1 : undefined}
							className="ai-read"
						>
							{p.says}{" "}
							<span>
								{p.cites.map((c) => (
									<span key={c} className="ak-cite">
										{c}
									</span>
								))}
							</span>
							{p.sees === "me" ? <span className="ai-mine">· Only you see this</span> : null}
						</p>
					);
				})}
			</div>
			<div className="ai-from-head">
				<h2 id="ai-from" className="cx-group">
					Reads from
				</h2>
				<Button
					variant="tertiary"
					size="sm"
					className="cx-act"
					data-back="add"
					onClick={() => connect(null, "add", "click")}
				>
					Add source
				</Button>
			</div>
			<div
				ref={home}
				className="cx-list"
				role="listbox"
				aria-labelledby="ai-from"
				aria-activedescendant={at === undefined ? undefined : domId("ai", at.id)}
				tabIndex={0}
			>
				{view.sources.length === 0 ? (
					<p className="cx-empty">Nothing yet. ask answers from what you connect here.</p>
				) : (
					view.sources.map((x) => (
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
						<div
							key={x.id}
							id={domId("ai", x.id)}
							role="option"
							aria-selected={x.id === view.selected}
							className="cx-row"
							onClick={() => send({type: "select", value: {source: x.id}})}
						>
							<span className="cx-text">
								<span className="cx-name">{x.name}</span>
								<span className="cx-line">{x.line}</span>
							</span>
							<Button
								variant="tertiary"
								size="sm"
								className="cx-act"
								tabIndex={-1}
								onClick={(e) => {
									e.stopPropagation();
									disconnect(x.id, "click");
									// The button goes with its row: focus stays on the list, not on the page.
									home.current?.focus();
								}}
							>
								Disconnect
							</Button>
						</div>
					))
				)}
			</div>
			<p className="cx-said" role="status">
				{view.said ?? ""}
			</p>
		</Frame>
	);
}

/** The sheet's head: its title, a way back or out, and one line under it. */
function SheetHead(props: {
	readonly title: string;
	readonly sub: string;
	readonly crumb: string | null;
	readonly escape: View["escape"];
	readonly send: Send;
}) {
	const esc = () => props.send({type: "escape", value: {via: "click"}});
	return (
		<header className="ai-sheet-head">
			<div className="ai-sheet-top">
				{props.crumb === null ? null : (
					<button type="button" className="pk-up" onClick={esc}>
						{props.crumb}
					</button>
				)}
				<h2 id="ai-sheet-title" className="ai-sheet-title">
					{props.title}
				</h2>
				<p className="cx-sub">{props.sub}</p>
			</div>
			<Button variant="tertiary" size="sm" className="cx-act" tabIndex={-1} onClick={esc}>
				{props.escape === "back" ? "Back" : "Cancel"}
			</Button>
		</header>
	);
}

function SignIn(props: {
	readonly view: View;
	readonly sheet: Extract<Sheet, {_tag: "signIn"}>;
	readonly send: Send;
}) {
	const {view, sheet, send} = props;
	const home = useRef<HTMLButtonElement>(null);
	useFocusHome(home);
	const go = (via: "key" | "click") => send({type: "signIn", value: {tool: sheet.tool, via}});
	const commands = {
		go: {keys: ["Enter"], word: "continue", run: () => go("key")},
		escape: {
			keys: ["Escape"],
			word: view.escape,
			run: () => send({type: "escape", value: {via: "key"}}),
		},
	} satisfies Commands;
	return (
		<Frame question={view.question} under commands={commands}>
			<div className="ai-sheet" role="dialog" aria-labelledby="ai-sheet-title">
				<SheetHead
					title={`Connect ${sheet.name}`}
					sub={`Sign in with your own ${sheet.name} account, then pick what ask reads. ${sheet.only}`}
					crumb={null}
					escape={view.escape}
					send={send}
				/>
				<div className="pk-go">
					<Button ref={home} variant="primary" size="md" onClick={() => go("click")}>
						Continue as owner
					</Button>
				</div>
				<p className="cx-note">
					A stand-in: nothing leaves this computer. A real build opens {sheet.name}'s own sign-in
					page in your browser.
				</p>
			</div>
		</Frame>
	);
}

function PickList(props: {
	readonly view: View;
	readonly sheet: Places | Tools;
	readonly send: Send;
}) {
	const {view, sheet, send} = props;
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const row = sheet.rows.find((r) => r.id === sheet.cursor);
	const press = (id: string, via: "key" | "click") => send({type: "press", value: {row: id, via}});
	const commands = {
		pick: {
			keys: ["Enter", " "],
			word: row?.opens === true ? "open" : row?.granted === true ? "read already" : "pick",
			can: row !== undefined && !(row.granted && !row.opens),
			run: () => row && press(row.id, "key"),
		},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
		escape: {
			keys: ["Escape"],
			word: view.escape,
			run: () => send({type: "escape", value: {via: "key"}}),
		},
	} satisfies Commands;
	const head =
		sheet._tag === "tools"
			? {title: "Add a source", sub: "Which tool should ask read from?", crumb: null}
			: sheet.repo === null
				? {
						title: sheet.title,
						sub: `Signed in as ${sheet.as}. Picking it lets ask read it. ${sheet.only}`,
						crumb: null,
					}
				: {
						title: sheet.repo,
						sub: `Pick a folder. Picking it lets ask read it. ${sheet.only}`,
						crumb: sheet.name,
					};
	return (
		<Frame question={view.question} under commands={commands}>
			<div className="ai-sheet" role="dialog" aria-labelledby="ai-sheet-title">
				<SheetHead
					title={head.title}
					sub={head.sub}
					crumb={head.crumb}
					escape={view.escape}
					send={send}
				/>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label={head.title}
					aria-activedescendant={row === undefined ? undefined : domId("ais", row.id)}
					tabIndex={0}
				>
					{sheet.rows.map((r) => (
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
						<div
							key={r.id}
							id={domId("ais", r.id)}
							role="option"
							aria-selected={r.id === sheet.cursor}
							aria-disabled={r.granted && !r.opens ? true : undefined}
							className="cx-row ai-pick"
							onClick={() => (r.granted && !r.opens ? undefined : press(r.id, "click"))}
						>
							<span className="cx-text">
								<span className="cx-name">{r.name}</span>
								<span className="cx-line">
									{r.granted
										? r.opens
											? `${r.line}. ask reads some of it`
											: "ask reads it already"
										: r.line}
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
		</Frame>
	);
}

export function AskInPlaceWindow({view, send}: WindowProps<typeof ask>) {
	const sheet = view.sheet;
	if (sheet === null) return <Page view={view} send={send} />;
	switch (sheet._tag) {
		case "signIn":
			return <SignIn key={`sign:${sheet.tool}`} view={view} sheet={sheet} send={send} />;
		case "tools":
			return <PickList key="tools" view={view} sheet={sheet} send={send} />;
		case "places":
			return (
				<PickList key={`${sheet.tool}/${sheet.repo ?? ""}`} view={view} sheet={sheet} send={send} />
			);
	}
}
