# Security Policy

OpenBGP configures routing on real servers, so security reports are taken seriously.

## 🔐 Reporting a vulnerability

**Please do not open a public issue.**

Use GitHub's private reporting: go to the repository's **Security** tab and click **Report a vulnerability**.

Please include:
- A description of the issue and its impact
- Steps to reproduce (or a proof of concept)
- Affected component (`server/` agent, `web/` panel/API) and version/commit

You can expect an acknowledgement within a few days. We will keep you informed and credit you in the release notes if you wish.

## 🎯 Scope

In scope: the agent, the panel/API, the installer and `cloud-init` examples, and the default BGP filters (e.g. a way to announce prefixes the user does not own, or to bypass bogon/RPKI filtering).

Out of scope: vulnerabilities in third-party software (BIRD, Next.js, etc.) that should be reported upstream, and social-engineering attacks.

## 🛡️ Security model (summary)

- The agent makes outbound HTTPS connections only and never listens on a port.
- Enroll tokens are single-use and expire; node credentials are stored hashed server-side.
- The agent validates configuration locally and does not blindly trust the panel.
- Every change is validated, applied with a rollback timer and health-checked.
