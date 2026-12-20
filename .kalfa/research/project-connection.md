---
summary: How two laptops can find and verify the project on a Mac mini on a private network, how little the people at the terminals need to do, and which failures need their help.
---

# Connecting two laptops to a project on a Mac mini

**Give the ordinary start command a file once. Omit it on every return.** In the
[three-Mac rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657), Ada and Noor can use
the same public file. Their own keys tell the mini who signed in.
[Syncthing](https://github.com/syncthing/docs/blob/main/users/security.rst) separates two jobs. Local discovery finds
an address. A certificate check identifies a trusted peer. Here each laptop learns whom to trust from
[the mini itself](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880788301).

## What each person does

1. **During member setup**, each laptop uses its human key to sign a grant for its own computer key.
   [Secrets](../../kalfa/secrets/src/SigningKey.ts) signs without handing out private keys. Setup returns the
   [signed change](../../kalfa/identity/src/Signed.ts) to the mini, which submits it to
   [Membership](../../kalfa/identity/src/Membership.ts) before first contact. Resending the same signed bytes returns the original revision. Check current membership too.
2. **On first start**, take the file directly from the mini and drop it after the ordinary terminal command.
   [Setup](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880819811) writes the secure WebSocket
   address with the mini's local name and port, the project id, display name and public root certificate in a versioned file. Save those
   values locally. The developer edits nothing and runs no certificate commands.
3. **On every start**, verify the server on the same encrypted connection that will carry the
   [challenge and hello](../../kalfa/transport/src/Hello.ts). Only then does the computer key
   [sign for that project and challenge](../../kalfa/identity/src/SignIn.ts). The gateway derives the sender.
   Show the connected project and person. No routine confirmation.

Test the first start in a new terminal outside a checkout. [Today's CLI](../../kalfa/cli/src/internal/folders.ts)
looks for a package manifest. The [installed OS](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118)
has to own this start so the folder cannot pick a plugin to handle the trusted file.

Treat the file as data only. [K3s](https://github.com/k3s-io/docs/blob/main/docs/cluster-access.md) shows the cost of
copying its admin configuration. It grants full access, requires editing the server address and leaves certificate
updates to whoever made the copy. [Kubernetes](https://github.com/kubernetes/website/blob/main/content/en/docs/concepts/configuration/organize-cluster-access-kubeconfig.md)
also warns that a kubeconfig can run code or expose files. Accept only the fields above. Reject commands, paths to
other files, embedded credentials and switches that weaken verification. Even a public file must come from the trusted
mini because whoever supplies the root chooses whom the laptop trusts.

## What the runner has to do

- **Find the mini.** [Apple's system resolver](https://github.com/apple-oss-distributions/mDNSResponder/blob/main/README.md#mdns-responder-daemon)
  uses multicast DNS for `.local`. [Node's `dns.lookup`](https://github.com/nodejs/node/blob/v26.13.0/doc/api/dns.md#L12-L16)
  uses the operating system. Resolve the saved name on each new connection. An IP change needs no edit. A renamed
  host or a network that blocks multicast can still leave the saved name unreachable.
- **Renew certificates on the mini.** [Caddy](https://github.com/caddyserver/website/blob/master/src/docs/markdown/automatic-https.md#local-https)
  demonstrates local issuance and automatic renewal of server and intermediate certificates. Its
  [internal issuer](https://github.com/caddyserver/website/blob/master/src/docs/markdown/caddyfile/directives/tls.md#internal)
  defaults to one authority called `local`. Caddy tries to install trust system-wide. Skip that step. Keep a separate
  private authority for each project on the mini. Losing it means giving each laptop a new file.
  [Caddy 2.10.2](https://github.com/caddyserver/caddy/blob/v2.10.2/modules/caddypki/maintain.go#L65-L94) warns about
  expiring roots without renewing them. Changing the root requires a new trusted file. Use Caddy as prior art.
  The [daily use rule](../guidelines/practice/changing-the-product.md) rules out a second server for people to run.
- **Use that root for this connection only.** [Node TLS](https://github.com/nodejs/node/blob/v26.13.0/doc/api/tls.md#L2034-L2044)
  replaces the default roots when given `ca`. Keep the [hostname check](https://github.com/nodejs/node/blob/v26.13.0/doc/api/tls.md#L1686-L1707).
  Effect 4.2.1's [Node helper](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/platform/node/src/NodeSocket.ts#L45-L85)
  has no `ca` option. Supply its [WebSocket constructor](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/socket/Socket.ts#L1277-L1285)
  using [ws](https://github.com/websockets/ws/blob/8.23.1/doc/ws.md#L363-L365), which accepts
  [HTTPS options](https://github.com/nodejs/node/blob/v26.13.0/doc/api/https.md#L470-L473). Preserve the
  [underlying error](https://github.com/websockets/ws/blob/8.23.1/lib/event-target.js#L222-L228).
  [Effect](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/socket/Socket.ts#L1094-L1101)
  labels errors from an opening socket `Unknown`. Retrying all of them would hide failed verification.

## Check recovery on the three Macs

[Leave internet access on](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880934510) for hosted
model turns. Count setup steps on all three machines. Start again without the file.
[Keep the mini awake](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880944019) during the rehearsal.
Apple’s [`caffeinate -i`](https://github.com/apple-oss-distributions/PowerManagement/blob/main/caffeinate/caffeinate.8)
prevents idle system sleep while allowing the display to sleep. Its lifetime should cover the whole rehearsal,
including the period when the project process is down. The setting cannot recover a crash.
Kill only that process while a build finishes, then recover its result once. Separately test a full host interruption
and restore the same saved project. [An uncertain turn waits](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020).

Change the mini's IP, then separately renew its server certificate. Each time both people should return without a prompt.
Then check [three distinct outcomes](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880842662).

- Stop the mini. Show “Waiting for tea-fabrika” once. The personal runner retries with a fresh connection each time.
  Restart the mini and check both identities.
- Put another project at the old address with the same name and [id](../../kalfa/identity/src/Ids.ts). A different
  root, wrong hostname or expired certificate must stop the attempt before any proof. Offer no bypass.
  Ask for a fresh file from the mini. Confirm changed trust once. Canceling leaves the old settings intact.
  Accepting new trust alone cannot establish that the
  [old work belongs there](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7880770751). Keep it separate
  unless the same project is established.
- Revoke one grant and try both laptops again. Only one fails. On any sign-in refusal by the verified project,
  give the same [hint](../../kalfa/diagnostics/GLOSSARY.md), “Check this laptop’s access on the mini.”
  Only the grant history can establish revocation.

## What this cannot tell us

The sources give high confidence in the individual checks. I did not run the setup or measure its ease. The existing
[WebSocket test](../../kalfa/transport/src/NodeWebSocket.integration.test.ts) uses plain loopback, and
[Ledger sign-in](../../kalfa/identity/src/MembershipLedger.ts) still refuses the old `hands` key.
[Computer sign-in and file storage](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955)
and the [physical rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863874034) remain build work.
