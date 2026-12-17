---
summary: Make a new Cloudflare API token for cloud sessions, save it as the environment's network secret, delete the old one, and check it.
---

# Rotate the Cloudflare API token

Cloud sessions deploy Workers with one Cloudflare API token. The token is saved as a network secret for
`api.cloudflare.com` on the cloud environment. The proxy adds it to each request to that host, so no session ever sees
it. Rotate it when it may have leaked, when someone who had it leaves, or on a schedule. This records the setup first
used for real on 2026-11-30 ([issue 2643](https://github.com/kamp-us/tea-fabrika/issues/2643)).

Only the owner does steps 1 to 3. A session cannot make, see or save the token.

- [ ] **1. Make the new token.** In the Cloudflare dashboard, open My Profile, then API Tokens, then Create Token, then
      Create Custom Token. Give it a name with the date, such as `cloud-sessions-2026-11`. Add exactly these four
      permissions, all on the one account, and nothing else:

  | Scope   | Permission         | Level |
  | ------- | ------------------ | ----- |
  | Account | Workers Scripts    | Edit  |
  | Account | Account Settings   | Read  |
  | Account | Workers R2 Storage | Edit  |
  | Account | Secrets Store      | Edit  |

  The deploy reads Alchemy's state store token from Secrets Store, so a deploy needs the fourth line.

  Under Account Resources, pick only the one account. Leave client IP filtering off: cloud sessions have no fixed IP.
  Copy the token value once; Cloudflare will not show it again.

- [ ] **2. Save it on the environment.** In Claude, open the cloud environment's settings, then its network secrets.
      Edit the secret for host `api.cloudflare.com` and paste the new value (header `Authorization`, prefix `Bearer`). If
      there is no such secret yet, add one with that host, header and prefix. Never paste the token into a chat, a file or
      a commit.

- [ ] **3. Delete the old token.** Back in Cloudflare's API Tokens list, delete the old token. Do this only after step
      2, so no session is left without a working token.

- [ ] **4. Check it, read-only.** In a new cloud session on that environment, run the call below. Any 40-character
      dummy works as the token: the proxy replaces the header. `CLOUDFLARE_ACCOUNT_ID` is an environment variable on the
      environment.

  ```sh
  curl -sS -H "Authorization: Bearer dummy_dummy_dummy_dummy_dummy_dummy_0000" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/tokens/verify"
  ```

  A good answer has `"success": true` and `"status": "active"`. The new token is account-owned, so the user-level
  `/user/tokens/verify` path would answer that the token is invalid. A 403 from the proxy itself means the secret is not
  saved for this host. A Cloudflare error about authentication means the value is wrong or the old token was saved.

The token only reaches the API. To `curl` a deployed Worker from a cloud session, its exact host
(`<name>.<account-subdomain>.workers.dev`) must also be allowed in the environment's network settings. The allowlist
takes no wildcards, so each Worker needs its own entry. Rotating the token does not change these entries.

Do not print the account ID or the account subdomain in a public place, such as an issue or a pull request: replace it with `<account-id>`.
