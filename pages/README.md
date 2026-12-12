# Free short address (Cloudflare Pages)

This folder is a tiny Cloudflare Pages project that gives the site a second address
without a username in it, for example `semaforolaredo.pages.dev`. It has no copy of the app:
`_worker.js` forwards every request to the `citysignal` Worker through a service binding.

Set up once in the Cloudflare dashboard: create a Pages project from this repository,
with **Root directory** `pages` and no build command. `wrangler.toml` here sets the binding.
