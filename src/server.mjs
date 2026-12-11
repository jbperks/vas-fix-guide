import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { apiClient, guide, ReportError } from './reports.mjs';
import { demoClient } from './demo.mjs';

const args = process.argv.slice(2);
const demo = args.length === 1 && args[0] === '--demo';
if (args.length && !demo) {
  process.stderr.write('Usage: node src/server.mjs [--demo]\n');
  process.exit(2);
}
const { list, report } = guide(demo ? demoClient() : apiClient(process.env.VAS_REPORT_API_KEY), demo);
const server = new Server({ name: 'vas-fix-guide', version: '0.1.0' }, { capabilities: { tools: {} } });
// Live reads use the configured VAS account, not arbitrary destinations.
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: !demo };
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: 'list_website_reports', description: 'List recent website reports in the connected VAS account. Does not start or request scans.', annotations,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_website_fix_guide', description: 'Read the top finding, suggested fix and coverage gaps from an existing completed VAS website report. Omit the ID to review the latest completed report in the recent list. Does not start scans or apply fixes.', annotations,
    inputSchema: { type: 'object', properties: { report_id: { type: 'string', format: 'uuid', description: 'An existing VAS website report UUID.' } }, additionalProperties: false } },
] }));

server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const values = params.arguments ?? {};
  if (params.name !== 'list_website_reports' && params.name !== 'get_website_fix_guide') {
    throw new McpError(ErrorCode.InvalidParams, 'Unknown tool. The Fix Guide only reads existing reports.');
  }
  if (Object.keys(values).some(name => name !== 'report_id' || params.name !== 'get_website_fix_guide')) {
    throw new McpError(ErrorCode.InvalidParams, 'Unexpected argument. The Fix Guide only accepts an existing report UUID.');
  }
  try {
    const result = params.name === 'list_website_reports' ? await list() : await report(values.report_id);
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    const result = error instanceof ReportError ? { error: error.code, message: error.message }
      : { error: 'unavailable', message: 'Unable to read the report.' };
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: true };
  }
});

await server.connect(new StdioServerTransport());
