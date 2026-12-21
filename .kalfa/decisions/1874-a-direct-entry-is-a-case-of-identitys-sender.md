# A direct entry is a case of Identity's sender

Decision 1853 says a `--direct` entry is marked as direct, and decision 1857 says an act whose rule asks for a passkey proof cannot be done direct. Neither said where the mark lives, where the entry is written, or who refuses. We decided that the mark is the case of Identity's slot. A gateway or computer stamps every sender behind a send. A direct entry names only the command and carries its client key's signature. A direct entry goes straight into the app's own Ledger, and the app's Ledger admission refuses one whose act asks for a passkey proof. We chose this because one rule then covers every package with write commands, and because a direct entry has no place to hold a gateway stamp or a passkey proof by mistake. The design ticket is https://github.com/kamp-us/tea-fabrika/issues/1863.

Each sender keeps its own `actsFor`. Even a single stamped sender is stored in a list, so a connection can add its author without changing the saved shape. See https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969.

```ts
type Sent =
  | { _tag: "stamped"; senders: readonly [Sender, ...Sender[]] }
  | { _tag: "direct"; sender: Extract<Sender, { _tag: "command" }>; signature: Signature };
```

How a direct write runs:

1. The package turns the stream's state and its message into entries with a plain function, the same one its program uses (decision 1885). No guarded service is called, so no permission proof is made or faked.
2. Program's command-line entry point signs the entries with the command's client key and appends them to the app's Ledger. The sending and the direct write are both written there, once.
3. Identity's admission checks that the signature fits the entry and that the key is still in. This asks "is this really that key", which sign-in asks on the normal path. It is not the guard that 1853 skips.
4. The app's admission refuses a direct entry for an act whose rule asks for a passkey proof. Every other direct entry skips the program's guard only: the Ledger's admissions still run on it (decision 1881).

## Considered Options

- A field on each package's own entries: rejected, because four packages would each keep a copy, and a write-up would have to know each one.
- A slot of Program's: rejected, because who vouches for an entry is Identity's to say.
- A Ledger on the device, carried over when the app is back: rejected, because two logs would need a merge, and an incident declared on a laptop pages nobody.
- The readers refuse, or nothing does: rejected, because 1857 says the act cannot be done, and a reader can only hide an entry that is already kept.
- The command makes a permission proof with no check behind it: rejected, because a value that looks like proof and is not is worse than none.

## Consequences

- "The app is down" means the process that guards is not answering. If the store is down too, `--direct` cannot write either.
- Each app writes the passkey proof line in its own admission. An app that forgets it lets the entry in; readers still never count a direct entry as carrying a passkey proof, and show it apart.
- Identity gains an admission, one more for the Ledger to join on one append. Decision 1881 says how they join.
- A write that needs more than the Ledger to build its entries, the code host for one, cannot be done direct (decision 1885).
- Not checked yet: whether the store can answer on Cloudflare while the app's process cannot, and whether every write command's entries can be built on the device. Each has a research ticket under https://github.com/kamp-us/tea-fabrika/issues/1859.

The word: this decision first said "presence" for a passkey proof. Identity renamed it in https://github.com/kamp-us/tea-fabrika/pull/3156, and presence now means who is online, read at Transport's gateway (https://github.com/kamp-us/tea-fabrika/issues/3162).
