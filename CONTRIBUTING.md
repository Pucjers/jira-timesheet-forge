# Contributing

Thanks for your interest in Time Report for Jira. Bug reports, ideas and pull
requests are welcome.

## Reporting a bug or asking for a feature

Open an issue and pick the matching template. For a bug, say what you did, what
you expected and what happened, and add the browser and the error text shown in
the app, if any.

Do not report security problems in public issues. See [SECURITY.md](SECURITY.md).

## Working on the code

1. Fork the repository and create a branch from `main`.
2. Install dependencies:

   ```sh
   npm install
   npm --prefix static/timetracker install
   ```

3. Develop the UI against the mock backend (no Jira needed):

   ```sh
   npm --prefix static/timetracker run dev
   ```

4. Before you open a pull request, run the checks. Everything must pass:

   ```sh
   npm run check
   ```

[docs/development.md](docs/development.md) describes the repository layout, the
coding conventions and recipes for common changes (a new dimension, filter or
resolver). [docs/architecture.md](docs/architecture.md) explains how the app
works; read its "Do not remove" section before changing limits or the loading
path.

## Pull requests

- Keep a pull request to one topic.
- Add or update tests for the behaviour you change.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for commit
  messages, for example `fix(ui): keep totals after a worklog is deleted`.
- If the change is visible to users, add a line to `CHANGELOG.md`.
- Changes to scopes or the content security policy in `manifest.yml` force
  every site admin to approve the update. Explain why they are needed.

By contributing you agree that your work is released under the
[MIT License](LICENSE).
