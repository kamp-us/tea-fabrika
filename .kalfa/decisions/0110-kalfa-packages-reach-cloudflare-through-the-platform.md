# Kalfa packages reach Cloudflare through the platform's own types

Decision 0018 keeps `next/` on Alchemy as its one way to Cloudflare, and that still holds there. Kalfa's packages are published, and kalfa's first outside user deploys with wrangler, so a kalfa package that needs Alchemy cannot serve them: kalfa's `/cloudflare` entry points import `cloudflare:workers`, use the platform's own types and never Alchemy. This repo's apps and test workers still deploy them through Alchemy, which binds a plain class with `Cloudflare.DurableObject("Name")`.

An object kalfa owns whole, such as the Ledger's object or Program's runner, ships as a class factory: the app writes `export class X extends LedgerObject(settings, admissions) {}`, and its class has no place to put program code (decisions 0076 and 0090). A piece an app mixes into its own class, such as Transport's gateway, ships as functions that class calls.

## Considered Options

- **An Alchemy entry and a plain entry side by side:** every law runs twice and the two drift.
- **Keep kalfa on Alchemy:** the outside user would have to adopt Alchemy.
