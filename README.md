# Romp

"Your company, together in one place." Romp is a prototype workspace for small teams. A company workspace shares inquiries, people, follow-up tasks, notes and an activity feed.

There's no public deployment. It runs locally.

## What's here

- **`index.html`, `app.js`, `workspace.js`:** the original browser prototype. It uses clearly labeled fictional sample records, kept in the browser's local storage.
- **`product/`:** the real application, built with React and TypeScript on Supabase. It includes:
  - Google and company SSO sign-in
  - Workspaces, invitations, membership roles and revocation
  - Inquiry capture with identity review
  - Follow-ups, notes with revision history, search and export
  - Authorization enforced in the database, with every write going through a validated Postgres RPC
  - A connector server for Google Calendar and Gmail, with encrypted credential storage
  - Backup and restore tooling
  - More than 140 automated tests
- **`phase-1/` to `phase-7/`:** the product spec, decisions and verification record for each build phase.

`PROTOTYPE-NOTES.md` and `product/README.md` have the full detail. Live Google and SSO testing with real accounts is still open.

## Tech stack

React, TypeScript, Vite, Supabase (Auth and Postgres), Node (`tsx`), Vitest, and PGlite (in-memory Postgres for tests). The prototype is plain HTML, CSS and JavaScript.

## Run it

Prototype:

```bash
python3 -m http.server 4173 --bind 127.0.0.1   # then open http://127.0.0.1:4173
```

Product:

```bash
cd product
npm ci
npm run dev        # http://127.0.0.1:5173
npm run check      # tests + build
```

To connect a backend, copy `product/.env.example` to `product/.env.local` and add a Supabase URL and publishable key. `product/README.md` has the steps.

## How AI was used

AI coding agents (Claude Code) planned and built it. Jacob set the product direction, the free-only build budget and the gate for each phase, and reviewed each phase's verification evidence.
