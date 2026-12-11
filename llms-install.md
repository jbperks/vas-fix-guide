# Installing VAS Fix Guide in Cline

Ask the user before installing a tool. Use the published repository or the user's existing checkout. Node.js 22 or newer is required. No package installation is required to use the included `dist/server.mjs`.

Add a local stdio MCP server named `vas-fix-guide`. The command is `node` and its arguments are the absolute path to the bundled `dist/server.mjs` followed by `--demo`. Preserve the user's other MCP servers and approval settings. The supply of `--demo` matters: it is an offline, synthetic fixture, not the user's data.

Verify discovery of `list_website_reports` and `get_website_fix_guide`, then ask to review the synthetic report. Allow only the read if the user authorizes it. The report should say that a browser security header was missing and that signed-in pages were skipped. The server never starts a scan or contacts the scanned target.

Only configure live reads if the user explicitly wants them. Have the user set `VAS_REPORT_API_KEY` privately using a VAS key scoped only to `scan:read`, then remove `--demo`. Live reads require an existing VAS account with REST API access. Do not ask the user to paste the key into chat, write the key into a shared file, or try another connector to work around access restrictions.
