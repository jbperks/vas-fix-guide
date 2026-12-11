import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));

async function withClient(args, callback) {
  const client = new Client({ name: 'fix-guide-tests', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [script, ...args], env: { VAS_REPORT_API_KEY: '' } });
  try { await client.connect(transport); await callback(client); } finally { await client.close(); }
}

test('bundled MCP discovers only two read tools and reads a synthetic report over stdio', async () => {
  await withClient(['--demo'], async client => {
    const discovered = (await client.listTools()).tools;
    assert.deepEqual(discovered.map(x => x.name), ['list_website_reports', 'get_website_fix_guide']);
    assert.ok(discovered.every(x => x.annotations.readOnlyHint && !x.annotations.destructiveHint && !x.annotations.openWorldHint));
    const listing = await client.callTool({ name: 'list_website_reports', arguments: {} });
    const result = await client.callTool({ name: 'get_website_fix_guide', arguments: {} });
    assert.equal(listing.structuredContent.reports.length, 3);
    assert.equal(result.structuredContent.source, 'synthetic_demo');
    assert.equal(result.structuredContent.top_finding.title, 'Missing browser security header');
    assert.equal(result.structuredContent.coverage_gap_count, 1);
    assert.equal(result.structuredContent.report_url, null);
    const [, , locked] = listing.structuredContent.reports;
    assert.equal((await client.callTool({ name: 'get_website_fix_guide', arguments: { report_id: locked.report_id } })).structuredContent.status, 'report_locked');
    await assert.rejects(client.callTool({ name: 'scan_app', arguments: {} }), /Unknown tool/i);
    await assert.rejects(client.callTool({ name: 'get_website_fix_guide', arguments: { url: 'https://demo.example' } }), /Unexpected argument/i);
  });
});

test('default mode never falls back to demo when a live key is missing', async () => {
  await withClient([], async client => {
    const result = await client.callTool({ name: 'get_website_fix_guide', arguments: {} });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, 'authentication_required');
  });
});
