# 0001. Server-rendered Hono JSX instead of Astro for public pages

- Status: accepted
- Date: 2026-12-21
- Replaces: blueprint section 12, which named Astro for the public site

## Context

The blueprint planned two front ends: Astro for the public pages (home, categories, product reviews, compare) and a React dashboard for businesses later. The API was planned on Hono, running on Cloudflare Workers.

NaiView is built by one person. Every extra build tool, deploy target and framework upgrade costs time that the product needs more. The public pages are mostly read-only, they must be fast on Indian mobile networks, and they must give Google complete HTML.

## Decision

The public pages and the signed-in pages that are mostly forms (sign in, write a review, claim a listing, website links) are rendered on the server with Hono's built-in JSX (`hono/jsx`). They run in the same Worker as the API.

- One codebase, one Worker, one deploy.
- Pages are plain HTML forms that work with JavaScript turned off. `public/assets/app.js` only adds comfort: the step-by-step review form, the compare bar, auto-submitting filters, character counters.
- No inline scripts or styles, so the Content Security Policy stays strict.
- Pages can be tested without a browser (`app.request()` in vitest) and in a browser (Playwright in `e2e/`).

## Consequences

- Less JavaScript ships to buyers than with Astro islands, and search engines get full HTML.
- There is no static build step: pages are rendered per request and cached at the edge with `Cache-Control`. Public pages never read the session, so they stay cacheable.
- Rich interactive screens (the business analytics dashboard, the moderation desk) can still use React later, as their own entry point. That decision is made when such a screen is built.
- Doc section 12 must say Hono JSX, not Astro.
