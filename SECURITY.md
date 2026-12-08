# Security Policy

## Supported versions

Security fixes are made on the latest release only.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: open the **Security** tab of this
repository and choose **Report a vulnerability**. Include the steps to
reproduce the problem and what an attacker could do with it.

You can expect a first reply within a week. Once a fix is released, the report
is credited in the changelog unless you prefer otherwise.

## How the app handles data

- Every Jira request runs as the current user, so Jira permissions apply.
- The app stores nothing on a server and has no external network access.
- Preferences and saved views are kept in the browser's localStorage.

See the "Permissions (scopes) and CSP" section of the [README](README.md).
