# Adding a tool, and the traps that cost a deploy each

Written after the rules lane went in (commit cf76529), because every one of these
bit during a single night and none of them fails loudly at the point of the
mistake.

## The order that works

1. Declare the tool in the area's `tools.mjs` (or a shared factory it spreads in),
   as a plain object: `{ name, title, scope, status, built, description, source,
   input, handler, summary }`. `scope: 'A'` needs an `approvalSpec`, or the call
   refuses with `NO_APPROVAL_SPEC`.
2. Add it to `GROUPS` in `src/shared/merge.mjs`, in the area's list, as
   `['op_name', 'tool_name']`. A tool that is not in a group is never advertised
   in the merged schema; `test/schema-coverage.mjs` exists to catch exactly that.
3. `node tools/gen-catalogue.mjs` and `node tools/gen-browse.mjs`.
4. Update the counts. They are hardcoded in more places than one, and the suite
   reports them one file at a time:
   - `public/index.html`: the proof strip, each area row (`c1` tools, `c2`
     actions), the `TOOLS` picker map, the "browse all N tools" button and the
     browse sub-heading.
   - `CHANGELOG.md`: the per-area table and the All-seven row.
   - `test/smoke.mjs` (`totalTools()` and the per-area `want` map),
     `test/http.mjs`, `test/documents-in-areas.mjs`, `test/education.mjs`,
     `test/counts.mjs` (derived, no edit), and the per-area deep suites
     (`health-deep`, `people-deep`, `everyday-deep`, `finance-deep`,
     `time-deep`): each carries `V.tools.length === N` and a list of names.
5. `npm test`, then `bash scripts/deploy.sh` and `bash scripts/deploy-wait.sh`.

## Traps

- **The approval spec's `action` name is load-bearing.** The tier table and the
  preview gate read `spec.action`, not the op you were called with. A spec whose
  action name does not match its op silently becomes a page-only action: it looks
  identical to a working one and nothing in the suite objects. When a tool has
  several ops, return `action: a.op`.
- **A tool that throws on missing arguments must not interpolate them.** A message
  that reads "No rule undefined belongs to the shop" fails `test/no-undefined.mjs`
  and reads as a bug to a person. Check for the missing argument first and give it
  its own code (`RULE_ID_REQUIRED`, not `RULE_NOT_IN_THIS_AREA`).
- **`requiresApproval` is the gate, not `scope`.** An `A` tool whose
  `requiresApproval` returns false for an op runs that op with no yes. That is
  correct for a write inside the owner's own book, and wrong for anything that
  leaves it. Say which, in the handler's own reply.
- **An in-book write never asks, so its approval spec is the only thing between a
  person and a bad row.** A rate tool passed the schema test and still threw a
  plain error until it was given named codes.
- **`test/health-deep.mjs` and friends enumerate every tool by name.** A new tool
  is invisible to them until it is added to that list, so "every new tool is real"
  passes without ever looking at it.
- **The shared preview key refuses acts that leave its book** (`PREVIEW_LOCAL_ONLY`).
  A live proof of an acting tool needs a real key or a real session; a dry run and
  an in-book switch do go through on the preview key.
