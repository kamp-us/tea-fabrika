# Can a Kalfa session survive an Apple container restart?

Throwaway experiment, outside the first run. Use a disposable Apple silicon Mac environment with Apple container 1.8.0
started, the repository's locked dependencies installed, and no other container named `kalfa-private-login`.
Run from the repository root. Only the compiled scripted probe goes into the container. No host folder is mounted.

```sh
sh kalfa/agents/apple-recovery.prototype.sh prepare
sh kalfa/agents/apple-recovery.prototype.sh restart
```

The first command creates the container, installs Claude Code and writes one scripted session to private SQLite.
The second restarts that container. A different caller or job must get no session and cause zero agent calls.
The original job must recover its saved turn with one resume, zero fresh opens and zero additional prompts.
The owner and job in this check are synthetic. The peer is scripted and cannot start a real agent.

## Optional sign-in

Only the account owner runs the login command in their own terminal. It uses the
[official Claude Code sign-in](https://code.claude.com/docs/en/cli-reference) inside the same VM.
Keep the browser link, code and login inside the private flow. Do not use another sandbox with this login.

```sh
sh kalfa/agents/apple-recovery.prototype.sh login
sh kalfa/agents/apple-recovery.prototype.sh restart-signed-in
```

The second command reports the login flag before and after restart, without displaying the account.
This checks the CLI's local sign-in state. It makes no inference request and cannot prove a live conversation resumed.
Stopping keeps the private home. Removing the container destroys it, so sign out and finish the experiment first.

## Result

On the mini the initial signed-out run passed. The other caller and other job were refused before and after
restart, and the original job recovered its scripted session once. The VM used Node 26.13.0 and Claude Code 2.1.354.
This does not measure a new VM, host reboot, live provider permissions, subscription billing or shared Mac account isolation.
