#!/bin/sh
# Throwaway Mac prototype. Use only a disposable VM, never a production job.
# Run on a Mac with Apple container already started, from the repository root.
set -eu
umask 077
name=kalfa-private-login
cli=/home/node/cli/node_modules/.bin/claude
inside() {
  container exec --user node -w /home/node/work "$name" "$@"
}
status() {
  inside node -e '
    const p = require("node:child_process").spawnSync(process.argv[1], ["auth","status","--json"],{encoding:"utf8"});
    try {
      const state=JSON.parse(p.stdout);
      if(typeof state.loggedIn !== "boolean") throw Error();
      console.log({loggedIn:state.loggedIn});
      if(!state.loggedIn || p.status!==0) process.exitCode=1;
    } catch { console.error("Login status unavailable");process.exitCode=2 }
  ' "$cli"
}
case "${1:-}" in
  prepare)
    tmp=$(mktemp -d)
    pnpm --dir kalfa/os exec esbuild ../agents/src/apple-recovery.prototype.mjs --platform=node --format=esm --bundle --target=node26 --outfile="$tmp/probe.mjs" --banner:js='import {createRequire as cr} from "node:module";const require=cr(import.meta.url);'
    container run -d --name "$name" --init -m 2G -c 2 --user node -e HOME=/home/node -e DISABLE_AUTOUPDATER=1 -e CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 -w /home/node docker.io/library/node:26.13.0-bookworm-slim sleep infinity
    container exec --user node "$name" sh -c 'set -eu; umask 077; mkdir -m 700 /home/node/work; npm install --prefix /home/node/cli --no-audit --no-fund @anthropic-ai/claude-code@2.1.354'
    container exec -i --user node -w /home/node/work "$name" sh -c 'umask 077; cat >probe.mjs' <"$tmp/probe.mjs"
    inside "$cli" --version
    inside node probe.mjs open
    ;;
  login)
    exec container exec -it --user node -w /home/node/work "$name" "$cli" auth login --claudeai
    ;;
  status) status ;;
  restart|restart-signed-in)
    if [ "$1" = restart-signed-in ]; then status; fi
    inside node probe.mjs caller
    inside node probe.mjs job
    container stop "$name"
    container start "$name"
    if [ "$1" = restart-signed-in ]; then status; fi
    inside node probe.mjs caller
    inside node probe.mjs job
    inside node probe.mjs resume
    ;;
  *) echo 'Use prepare, login, status, restart or restart-signed-in.' >&2; exit 2 ;;
esac
