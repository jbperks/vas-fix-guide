# Vibe App Scanner Fix Guide

Review a website report you already have in Vibe App Scanner (VAS). Get the highest-severity unsuppressed finding, suggested remediation, and any reported coverage gaps. The local MCP server cannot start or schedule scans, contact scanned sites, or apply fixes. This is separate from the published Claude connector and the ChatGPT app.

## Try it without an account

Install Node.js 22 or newer and clone this repository (or download the source archive). The bundled server in `dist/` needs no `npm install` and runs locally. Use this configuration with the **absolute** path to `dist/server.mjs` on your machine:

```json
{
  "mcpServers": {
    "vas-fix-guide": {
      "command": "node",
      "args": ["/absolute/path/to/vas-fix-guide/dist/server.mjs", "--demo"]
    }
  }
}
```

`--demo` is an offline, synthetic report. It does not read VAS, use a key, or contact the example website. Ask: **“Review the synthetic completed VAS report. What should I fix first, and what wasn’t checked?”** The tool should return “Missing browser security header”, flag signed-in pages as skipped, and identify the data as `synthetic_demo`. An explicitly requested locked demo report should not return findings.

### Cursor

Add the server to a project’s `.cursor/mcp.json` or Cursor’s user MCP configuration. Open MCP settings and approve this local server for the intended project. With Cursor Agent CLI, use `agent mcp enable vas-fix-guide` and `agent mcp list-tools vas-fix-guide`. Two tools should appear: `list_website_reports` and `get_website_fix_guide`.

### Cline

With the Cline CLI, add the demo server using the same path:

```sh
cline mcp add vas-fix-guide --yes -- node /absolute/path/to/vas-fix-guide/dist/server.mjs --demo
```

In the Cline editor extension, use **MCP Servers → Configure MCP Servers** and add the JSON above. Keep tool approval enabled or approve only the named read tool. In a conversation, ask the demo question and approve the read if prompted.

### GitHub Copilot CLI

For demo mode add the server to the CLI’s user `mcp-config.json`, using the JSON above with `"type": "local"` and `"tools": ["*"]` in the server object. Verify it with `copilot mcp list`, then ask the demo question. To try the native plugin with your VAS account, use `copilot --plugin-dir /absolute/path/to/vas-fix-guide` after configuring your key below. The native plugin defaults to live report reads, not synthetic results.

## Read your own reports

1. Use an expiring VAS API key with **`scan:read` only**. If you don't already have a scoped key, request one from [VAS support](https://vibeappscanner.com/contact); don't use a general-purpose key. Your VAS account must have **REST API access**, not just Claude or ChatGPT connector access. An MCP-only AppSumo Tier 2 entitlement is not enough for this package.
2. Set `VAS_REPORT_API_KEY` privately in the environment that launches the client. Do not paste it into chat, save it in shared config, put it on a command line, or commit it. Restart the client after setting the variable. If your host doesn't inherit your shell environment, use its private secret input or environment configuration.
3. Remove `--demo` from the configuration. Ask for the latest completed website report or supply its VAS report ID. The latest selection looks at the 25 most recent website reports; it doesn't silently switch to older results if the selected report is locked.

The server sends only `GET /scans?limit=25` and `GET /scans/{uuid}/status` to `https://api.vibeappscanner.com`. It forwards the top finding and coverage summary to your client, not raw evidence or source code. Report URLs are normally reduced to origins except for the authenticated VAS report link. Credential-pattern redaction is best-effort; only connect a VAS account whose reports you may share with your AI provider. The model’s own data retention and billing settings still apply. There are no background tasks, telemetry, or file changes made by the server.

## Directory listing

[View this package on Glama](https://glama.ai/mcp/servers/jbperks/vas-fix-guide) for its indexed source, setup notes and evaluation status. This is the local Fix Guide package; the hosted Claude connector is a separate listing. Glama's hosted deployment and tool inspection are not configured for this package yet. You can try the synthetic report locally with `--demo` as described above, without an account or API key.

## Development

Run `npm ci --ignore-scripts && npm test` in this package. The tests call the bundled server over stdio, check the exact outbound method and routes with a local mock, and exercise report coverage, redaction, locked reports and rejected scan calls. `test/client-smoke.mjs` exercises real client binaries for Cline and Copilot with a model stub bound to loopback and synthetic report data. It does not test the model’s own reasoning or contact VAS.

[VAS support](https://vibeappscanner.com/contact) · [Privacy](https://vibeappscanner.com/privacy) · [Terms](https://vibeappscanner.com/terms)
