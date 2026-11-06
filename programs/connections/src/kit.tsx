import {Kbd} from "@manti-ui/react";
import {type KeyboardEvent, type RefObject, useEffect} from "react";

// What the windows share: one `commands` table per window that gives both its keys and the
// keys line under it (G7: a key and its word cannot drift), and the focus home. Today's app has
// no kit for either, so this is the study's own, kept to two helpers.
//
//   const commands = {
//     down: {keys: ["j", "ArrowDown"], word: "move", run: () => move(1)},
//     choose: {keys: ["Enter"], word: "choose", run: choose},
//   } satisfies Commands;
//   <div onKeyDown={onKeys(commands)}> ... <KeysLine commands={commands} />

export interface Command {
	readonly keys: readonly string[];
	/** The word on the keys line. A command with no word is on no line: its key is the pair's. */
	readonly word?: string;
	readonly run: () => void;
	/** `false`: it does nothing here, so its key is not taken and its word is not shown. */
	readonly can?: boolean;
}
export type Commands = Readonly<Record<string, Command>>;

/** The key handler: the first command whose keys hold the pressed key, unless a modifier is down. */
export const onKeys = (commands: Commands) => (e: KeyboardEvent) => {
	if (e.metaKey || e.ctrlKey || e.altKey) return;
	const hit = Object.values(commands).find((c) => c.can !== false && c.keys.includes(e.key));
	if (hit === undefined) return;
	e.preventDefault();
	hit.run();
};

const CAP: Readonly<Record<string, string>> = {
	Enter: "↵",
	Escape: "Esc",
	ArrowDown: "↓",
	ArrowUp: "↑",
	" ": "Space",
};

/** The keys line: each command's first key, and the next one's when it has no word of its own. */
export function KeysLine({commands}: {readonly commands: Commands}) {
	const shown = Object.entries(commands).filter(([, c]) => c.can !== false);
	return (
		<footer className="cx-keys" aria-label="keys">
			{shown.map(([name, c], i) => {
				const next = shown[i + 1]?.[1];
				if (c.word === undefined) return null;
				const pair = next !== undefined && next.word === undefined ? next : undefined;
				return (
					<span key={name} className="cx-key">
						<Kbd>{CAP[c.keys[0] ?? ""] ?? c.keys[0]}</Kbd>
						{pair === undefined ? null : <Kbd>{CAP[pair.keys[0] ?? ""] ?? pair.keys[0]}</Kbd>}
						{c.word}
					</span>
				);
			})}
		</footer>
	);
}

/**
 * A line a person could type in tsh, drawn as typed: mono, the one place mono is used. Design 3's
 * point: each thing a window does is also a line, so the window shows it and `y` copies it.
 */
export function TypedLine({line}: {readonly line: string}) {
	return <code className="cx-typed">{line}</code>;
}

/**
 * Put a line on the clipboard, for the person to paste at a tsh prompt with Cmd-V. Today's app
 * has no way for a program to type into another tile's prompt, or for the palette to run a line
 * (the palette runs only the desk's commands: `frame.tsx` CommandPalette, `keys.ts` Does).
 *
 * The page's async clipboard is refused: the app answers no to every permission
 * (`apps/fabrika/src/main.ts`, `setPermissionCheckHandler(() => false)`). So this copies the old
 * way, from a hidden text box, inside the key press, and puts focus back. A real build would give
 * the page one `copy` on the preload bridge, on Electron's own clipboard. False: nothing copied,
 * and the line stays on screen to select.
 */
export const copyLine = (line: string): boolean => {
	const was = document.activeElement;
	const box = document.createElement("textarea");
	box.value = line;
	box.readOnly = true;
	box.setAttribute("aria-hidden", "true");
	box.style.position = "fixed";
	box.style.opacity = "0";
	document.body.append(box);
	box.select();
	// execCommand is deprecated: it is the one copy the app's refused permissions leave a page.
	const copied = document.execCommand("copy");
	box.remove();
	if (was instanceof HTMLElement) was.focus();
	return copied;
};

/**
 * The tile's focus lands on the app's `main[data-view]`, not inside the window. When it does,
 * hand it to `home`, the window's own place for keys, so a key works after `C-b h` with no click.
 */
export const useFocusHome = (home: RefObject<HTMLElement | null>) => {
	useEffect(() => {
		const view = home.current?.closest<HTMLElement>("[data-view]");
		if (view === null || view === undefined) return;
		const take = (e: FocusEvent) => {
			if (e.target === view) home.current?.focus();
		};
		view.addEventListener("focus", take);
		// On coming in, or after the window's own content changed under the focus (a sign-in gone,
		// a folder list opened), take it back: only in the tile the desk has focused.
		// The desk leaves focus in the tile's terminal when a run covers it, so that counts as lost too.
		const active = document.activeElement;
		const tile = view.closest("[data-tile]");
		const lost =
			active === view ||
			active === document.body ||
			(active !== null && tile?.contains(active) === true && !view.contains(active));
		if (lost && tile?.getAttribute("aria-current") === "true") home.current?.focus();
		return () => view.removeEventListener("focus", take);
	}, [home]);
};
