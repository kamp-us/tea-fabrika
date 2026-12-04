# A saved SSHSIG from a sheet's key

One signature made once by real `ssh-keygen -Y sign` (OpenSSH 9.6), for law Z2 in `src/Sheet.test.ts`. Z2 checks it on every
pull request, so the claim that a sheet's key is a plain `ssh-ed25519` key holds without a process. Z1
(`src/Sheet.integration.test.ts`) runs `ssh-keygen` itself on the schedule.

The words are throwaway test words, made for this and for nothing else. They are the 16 bytes 1 to 16:

```text
absurd avoid scissors anxiety gather lottery category door army half long camera
```

The label is `kalfa-sheet-test` and the namespace `kalfa-identity-test`. The key is
`ed25519:xwN5X9AJnGetN7e3al3gDaxM7QBu6jhuDxsSNwLSIQ4`.

| File | What it is |
|---|---|
| `text.txt` | The signed text, 2 lines, LF endings |
| `good.sig` | The sheet's key over `text.txt`, namespace `kalfa-identity-test` |
| `sheet.pub` | The sheet's public key line |
| `allowed_signers` | The same key, for `ssh-keygen -Y verify` |

How it was made, with the key file in a temp folder that was removed after:

1. HKDF-SHA256 over the 16 bytes, an empty salt and the label as info, 32 bytes: the seed (Node's `hkdfSync`).
2. The seed and its public key written as an unencrypted `openssh-key-v1` file, mode 600 (`opensshPrivate` in
   `src/Sheet.test-support.ts`).
3. `ssh-keygen -q -Y sign -f "$KEYS/sheet" -n kalfa-identity-test msg`, with `msg` a copy of `text.txt`.

How to check it again:

```sh
ssh-keygen -Y verify -f allowed_signers -I sheet@kalfa.test -n kalfa-identity-test -s good.sig < text.txt
# Good "kalfa-identity-test" signature for sheet@kalfa.test with ED25519 key SHA256:6kYhqSU9xeq/xvaWCBSDxKR8mNeP+cQ7nzfS1J8pUmE
```

Byte for byte matters here: `text.txt` keeps LF endings.
