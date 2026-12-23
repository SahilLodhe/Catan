# Catan

Repo containing code for catan board game

## Tutorial

The client navigation includes a hands-on tutorial. Lessons use the shared rules engine in a
deterministic, client-only sandbox; they do not create Socket.IO rooms, save match results, or
change ratings. Lesson progress and resumable sandbox state are stored in the browser's
`localStorage`.

## Environments and hosting

Use `dev` for ongoing integration, `staging` for release candidates, and `main` for production.
The CI workflow runs type-checks, tests, and builds on pushes and pull requests targeting these
branches.

The frontend is configured for Vercel in `vercel.json`; the backend services are configured in
`render.yaml`. Vercel builds a frontend deployment for each branch. Render's Blueprint defines
separate `main`, `staging`, and `dev` backend URLs.

### Initial setup

1. Create a separate Turso database for each environment (`production`, `staging`, and
   `development`). Save each database's URL and auth token securely; do not commit them.
2. Import this repository into Vercel. Keep the project root at the repository root; `vercel.json`
   configures the workspace install, build, and output. Deploy once to obtain the production URL.
3. In Render, create a Blueprint from this repository using `render.yaml`. All three backend
   services use the free plan and follow the `main`, `staging`, and `dev` branches.
4. For each Render service, set its matching `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, plus
   `CLIENT_URL`, `CORS_ORIGIN`, and `PUBLIC_URL`. The first two frontend values are the
   corresponding Vercel origin; `PUBLIC_URL` is that service's `https://…onrender.com` URL.
   `CORS_ORIGIN` accepts comma-separated exact origins. The Blueprint also reserves
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; set these to enable Google sign-in.
5. In Vercel, set `VITE_SERVER_URL` to the production backend URL for **Production** and the
   staging backend URL for **Preview**. Add a branch-specific Preview value for `dev` to use the
   development backend. Use the exact Vercel origins in each backend's `CORS_ORIGIN`, then
   redeploy the frontend after changing environment variables.
6. For Google sign-in, register `https://<backend-host>/auth/google/callback` as an authorized
   redirect URI with Google for each backend.

Turso keeps account profiles, ratings, and completed-game archives outside Render's ephemeral
filesystem. Keep the databases separate so test games and users do not mix with production. Render
Free services can sleep after a period without inbound traffic; an active Socket.IO connection
usually keeps its backend active, but if the backend restarts, current rooms are lost because games
are held in memory. Saved profiles and archives remain in Turso. Free-tier limits and availability
can change, so check the providers' current terms before relying on them.
