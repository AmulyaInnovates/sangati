# Hosted and local: the same core, and where they differ

The rule: a buyer gets the same core capabilities whether Sangati runs on the
hosted endpoint or on their own machine. A local run may do more only where the
device itself is the reason, and only with something the owner chose: a file they
picked, a lookup they asked for, a service they connected.

This is the state of the staged account-bound work, checked against the code and
the suite, not a claim about a live client.

## What is the same in both

- Every tool that reads or writes the owner's own book: invoices, stock, bills,
  documents, calendar and tasks on the local record, health records, education
  papers, lists. Same code, same refusals, same approval gate.
- Every tool that needs a credential refuses the same way in both modes, naming
  what is missing: `zapier_action` (ZAPIER_MCP_URL/TOKEN), `google_read` and
  `google_write` (GOOGLE_ACCESS_TOKEN), `payment_link` (Razorpay keys),
  `list_store_read` and `list_store_append` (Notion or Airtable). A missing
  credential is not a hosted/local difference, and it is not a parity gap.
- The approval boundary: an action that leaves the account, reaches a person or
  moves money stops and names the yes it needs. No mode gets a shortcut.

## Where they differ, and why

| Capability | Hosted | Local | Cause |
|---|---|---|---|
| Read an arbitrary web address (`fetch_page`) | refused (`ARBITRARY_FETCH_DISABLED`) | allowed | Safety. A hosted build cannot hold the connection to the address it checked; the live patch turned it off. A local run is the operator's own network. |
| Read a link from an approved public source (`link_read`, staged separately) | refused (`LINK_READ_LOCAL_ONLY`) | allowed for Wikipedia, GitHub, npm, arXiv, RFC Editor | Safety, pending review. The destination is built from configuration, but the path has not been reviewed for a hosted build. |
| Public lookups over Tor (`SANGATI_TOR`, staged) | not applicable | optional, needs a daemon | Hosting. There is no Tor daemon in a serverless function. |
| Files a tool makes | kept in the hosted file store, sealed per buyer | written to the machine's own outbox and documents folder | Hosting. Same tools, different place the bytes live. |
| The owner's own tap for an outbound action (`gate_owner`) | the signed-in account page | not available on a stdio run: `gate_decide` answers `PAGE_REQUIRED` | Consent. Locally there is no page to tap, so an outbound action waits rather than being approved by the client. |
| Tool names when more than one area is on one connection | `<area>_<tool>`, e.g. `business_documents` | the same, on an account-bound connection | Client support. Two areas can each have a `documents`; a merged connection needs names that do not collide. |
| Connecting from an AI client | one connection, OAuth through Clerk, tools for the areas that account has paid for | stdio server started by the client, scopes from the local config | Client support. ChatGPT needs a Business/Enterprise/Edu workspace and an admin to add the connector; Claude accepts a custom connector on paid plans. |

## Parity gaps that are decisions, not bugs

- **Arbitrary page reading.** Hosted stays off until a network control enforces
  the destination. The local-only link reader is the substitute for approved
  sources, not a way around it.
- **Local outbound approvals.** If a local run should be able to complete an
  outbound action, it needs a way for the owner to say yes on their own machine -
  a local approval page or a signed confirmation. Until that exists, the tool
  stops, which is the safe default.
- **ChatGPT reach.** Custom MCP connectors are a Business/Enterprise/Edu feature
  on the web, added by an admin. Claude takes a custom connector on paid plans.
  Neither is something this build can decide for the buyer.

## What is verified, and what is not

- Verified in the suite: the account-bound endpoint resolves entitlements from
  the account's own rows on every request; an upgrade adds tools and a lapse
  removes them without reconnecting; two accounts never read each other's book;
  an account with nothing in force is refused by name; Google stays unconnected
  after sign-in; the hosted page reader is refused; the local calendar still
  answers from the local book.
- Not verified: any real client. No ChatGPT or Claude connection has been made,
  no Clerk MCP registration exists, and the account endpoint has only been driven
  with a synthetic verifier and a throwaway book. A fixture passing is not the
  same as a client working end to end, and this file does not claim it.
