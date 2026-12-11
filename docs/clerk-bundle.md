# The Clerk browser bundle

`public/vendor/clerk.bundle.js` is built from the npm packages, not loaded from a
CDN, so the SDK and its UI components are always the same version.

    cd /downloads/site-build && ./node_modules/.bin/esbuild entry.js \
      --bundle --format=iife --minify --target=es2020 \
      --outfile=/downloads/sangati-mcp/public/vendor/clerk.bundle.js

`entry.js` imports `Clerk` from `@clerk/clerk-js` and `ui` from `@clerk/ui`, and
exposes `window.SangatiClerk(publishableKey)`, which builds the instance and
loads it with that UI. The site's pages call it once and keep the result.

Version 6 of `@clerk/clerk-js` refuses `openSignIn()` without the UI:
"Clerk was not loaded with Ui components". The UI lives in `@clerk/ui`, and its
`ui` export is what `clerk.load({ ui })` wants.

The build inputs live outside this repo (`/downloads/site-build`) so the npm
package keeps only the MCP server's dependencies. Only the built file is
committed here.
