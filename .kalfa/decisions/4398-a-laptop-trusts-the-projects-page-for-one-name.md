# A laptop trusts the project's authority once, for the project computer's name only

A browser refuses passkeys on a page whose certificate the computer does not trust, and the project computer's local address has no public certificate. We decided that each person's laptop trusts the project's own certificate authority once, and that this authority is limited to the project computer's name. This keeps the approval page on the project computer, with no domain to buy or renew. [A Mac was shown to keep the limit](https://github.com/kamp-us/tea-fabrika/issues/4199#issuecomment-7946133493) in Safari and Chrome before this was built. The ruling is [the owner's answer](https://github.com/kamp-us/tea-fabrika/issues/4199#issuecomment-7945572548). It changes two sentences of [the answer on trusting the project computer](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880905222): that nobody changes system trust, and that the authority serves only the laptop's connection. The person's browser now uses it too, for the approval page. The rest of that answer stands.

The authority also excludes every IP address. That is the chief's reading of the ruling, and it is stricter. The same Mac test showed the need: an authority limited only to a name could still vouch for `127.0.0.1` and `[::1]`.

## Considered Options

- The person's own command serves the page on `localhost`: rejected by [the decision on passkey proofs](./1857-presence-is-a-passkey-approval-of-one-message.md).
- A public certificate under a real domain: the way to take if a Mac did not keep the limit.
- Approve only on a hosted address: not chosen, because approvals must work on the project computer.

## Consequences

- Each person gives their Mac password once for each laptop, and `kalfa trust stop` undoes it.
- The authority lasts 104 weeks, [approved by the owner](https://github.com/kamp-us/tea-fabrika/issues/4199#issuecomment-7946398525). A setting changes that for a new project.
- A limit on a name also covers the names under it. An approval made on such a name is refused, because the check compares the whole address.
- A phone can approve only once its browser trusts the page too, and `kalfa trust` does that only on a Mac. [The decision on passkey proofs](./1857-presence-is-a-passkey-approval-of-one-message.md) says the same now.
- Passkeys belong to the project computer's name. After a new host name everyone's passkey here stops working, and nobody can add another until [later passkeys](https://github.com/kamp-us/tea-fabrika/issues/2123) are built, because [a new one needs the old one or the recovery sheet](./1911-a-passkey-only-approves-and-its-approval-covers-the-body.md). A new network address under the same name changes nothing.
- A project made before this has an authority with no limit. It keeps connecting its laptops and has no page.
