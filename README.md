# Catan
Repo containing code for catan board game

## GitHub workflow

Use `dev` for ongoing integration, `staging` for release candidates, and `main` for production.
The CI workflow runs type-checks, tests, and builds on pushes and pull requests targeting these
branches.

The GitHub `development` environment is scoped to the `dev` branch, and `staging` is scoped to the
`staging` branch. They are ready to hold deployment variables and secrets when hosting is selected.
Deployment jobs are not configured yet; the game server requires a persistent Socket.IO host and
shared durable storage.
