import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiClient, guide, ReportError, safeText } from '../src/reports.mjs';

const id = '463e96a1-c219-41d5-bfb1-3af2d20000ae';
const other = '463e96a1-c219-41d5-bfb1-3af2d20000af';
const key = 'vas_test_' + 'x'.repeat(32);

test('only reads two fixed VAS endpoints, refuses redirects and normalizes report ID', async () => {
  const requests = [];
  const client = apiClient(key, async (url, options) => {
    requests.push({ url, options });
    return Response.json(url.includes('?') ? [{ id, status: 'completed' }] : { scanId: id, status: 'running' });
  });
  const service = guide(client);
  await service.list();
  assert.equal((await service.report(id.toUpperCase())).status, 'running');
  await assert.rejects(service.report('https://demo.example'), { code: 'invalid_report_id' });
  await assert.rejects(service.report(`${id}/../admin`), { code: 'invalid_report_id' });
  await assert.rejects(service.report(`${id}\n`), { code: 'invalid_report_id' });
  assert.deepEqual(requests.map(x => x.url), [
    'https://api.vibeappscanner.com/scans?limit=25', `https://api.vibeappscanner.com/scans/${id}/status`,
  ]);
  for (const { options } of requests) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    assert.equal(options.headers.Authorization, `Bearer ${key}`);
  }
});

test('reads latest completed report, ranks findings, preserves gaps and redacts raw or sensitive fields', async () => {
  const service = guide({ list: async () => [
    { id: other, status: 'running', authPassword: 'LIST_PASSWORD' },
    { id, status: 'completed', targetUrl: 'https://name:pass@demo.example/path?id=hidden' },
  ], status: async requested => {
    assert.equal(requested, id);
    return { scanId: id, status: 'completed', isUnlocked: true, authPassword: 'REPORT_PASSWORD', findings: [
      { name: 'Low', severity: 'low' }, { name: 'Suppressed', severity: 'critical', isSuppressed: true },
      { name: 'Highest available', severity: 'high', description: 'secret="DO NOT SHARE" https://demo.example/private?token=hidden',
        remediation: 'Change the defensive check. Bearer not-a-real-example-token', url: 'https://demo.example/private#sensitive', evidence: 'RAW_EVIDENCE' },
    ], scannerStatuses: [{ name: 'Signed-in routes', status: 'skipped' }, { name: 'Headers', status: 'completed' }] };
  } });
  const result = await service.report();
  assert.equal(result.top_finding.title, 'Highest available');
  assert.equal(result.top_finding.origin, 'https://demo.example');
  assert.equal(result.findings_count, 2);
  assert.deepEqual(result.coverage_gaps, [{ name: 'Signed-in routes', status: 'skipped' }]);
  assert.doesNotMatch(JSON.stringify([result, await service.list()]), /RAW_EVIDENCE|PASSWORD|DO NOT SHARE|hidden|sensitive|not-a-real-example-token|name:pass/);
});

test('does not turn missing data into a pass and rejects mismatched or locked reports', async () => {
  const report = data => guide({ status: async () => ({ scanId: id, status: 'completed', ...data }) }).report(id);
  await assert.rejects(report({ scanId: other, isUnlocked: true, findings: [] }), { code: 'invalid_response' });
  await assert.rejects(report({ isUnlocked: true }), { code: 'invalid_response' });
  assert.equal((await report({ isUnlocked: false, findings: [{ name: 'No access' }] })).top_finding, undefined);
  assert.equal((await report({ locked: true, isUnlocked: true })).status, 'report_locked');
  const result = await report({ isUnlocked: true, findings: [] });
  assert.equal(result.top_finding, null);
  assert.match(result.coverage_note, /not reported/);
  assert.equal((await guide({ list: async () => [] }).report()).status, 'no_completed_report');
});

test('malformed or rejected credentials do not leak into errors; failures do not retry', async () => {
  await assert.rejects(apiClient('invalid', async () => { throw new Error('not called'); }).list(), { code: 'authentication_required' });
  for (const [status, code] of [[401, 'authentication_required'], [403, 'access_denied'], [404, 'report_not_found'], [429, 'rate_limited'], [500, 'unavailable']]) {
    let calls = 0;
    const client = apiClient(key, async () => { calls++; return new Response(`leak ${key}`, { status }); });
    await assert.rejects(client.status(id), error => error instanceof ReportError && error.code === code && !error.message.includes(key));
    assert.equal(calls, 1);
  }
});

test('credentials are stripped before clipping', () => {
  assert.equal(safeText('token: Bla\npassword="name with spaces"', 25), 'token: Bla\npassword=[reda');
});
