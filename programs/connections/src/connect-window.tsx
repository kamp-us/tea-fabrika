import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {connect} from "./connect.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// The connect window: the stand-in sign-in, and only that. It goes once the account is on its
// way, so the tile shows the line that was typed again, and pick, beside it, the places.

export function ConnectWindow({view, send}: WindowProps<typeof connect>) {
	const home = useRef<HTMLButtonElement>(null);
	useFocusHome(home);
	const go = (via: "key" | "click") => send({type: "signIn", value: {via}});
	const commands = {
		go: {keys: ["Enter"], word: "continue", run: () => go("key")},
		quit: {keys: ["q", "Escape"], word: "cancel", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="connect">
			<div className="cx-page">
				<header className="cx-head">
					<h1 className="cx-title">Connect {view.name}</h1>
					<p className="cx-sub">
						Sign in with your own {view.name} account. The account goes down the pipe, and you pick
						what ask may read next. {view.only}
					</p>
				</header>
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
				<p className="cx-note">
					A stand-in: nothing leaves this computer. A real build opens {view.name}'s own sign-in
					page in your browser.
				</p>
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}
