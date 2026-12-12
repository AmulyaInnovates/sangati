# Deploying

Deploy with the script, never with the Vercel CLI directly:

    npm run deploy

`scripts/deploy.sh` runs the whole suite first and refuses to deploy a red tree.
That is the gate, and it is the only one that holds in this environment: git hooks
are disabled here (`core.hooksPath` is set to `/dev/null` globally, and setting it
back in the repo does not make them fire), so `.githooks/pre-commit` is kept for
machines where hooks do work and must not be relied on here.

To make a direct deploy impossible rather than merely discouraged, `scripts/vercel`
is a wrapper that refuses to run unless `scripts/deploy.sh` has just run the suite
and left a token. Put `scripts` first on your PATH for the session, or call the
wrapper by its path. The real CLI lives at /tmp/vc/node_modules/.bin/vercel and is
named in one place only: inside the wrapper.
