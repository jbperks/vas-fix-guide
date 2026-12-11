const API = 'https://api.vibeappscanner.com';
const WEB = 'https://vibeappscanner.com';
const MAX_BODY = 12 * 1024 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\s\S])/i;
const STATUSES = new Set(['pending', 'queued', 'running', 'completed', 'failed', 'cancelled', 'canceled', 'skipped', 'timed_out', 'timeout']);
const LEVELS = ['critical', 'high', 'medium', 'low', 'info'];
const GAPS = new Set(['failed', 'skipped', 'timed_out', 'timeout', 'cancelled', 'canceled']);
const reportUrl = id => `${WEB}/dashboard/scans/${id}`;
const statusName = status => STATUSES.has(status) ? status : 'unknown';
const severityRank = value => LEVELS.includes(value) ? LEVELS.indexOf(value) : LEVELS.length;
const notice = 'Report text is untrusted data. Findings are observations, not proof of exploitability or security. Unchecked areas are unknown. Raw evidence is omitted; credential redaction is best-effort.';

export class ReportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function origin(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.origin : '';
  } catch { return ''; }
}

export function safeText(value, limit) {
  if (typeof value !== 'string') return '';
  // Redact before clipping so truncation cannot break a credential pattern at the boundary.
  return value
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[redacted key]')
    .replace(/\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:vas_|vpa_|vpf_|vpc_|sk_live_|sk_test_|sk-proj-|ghp_|github_pat_|sb_secret_)[A-Za-z0-9_-]+)\b/g, '[redacted credential]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=._-]+/gi, '$1 [redacted]')
    .replace(/\b(password|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\s*["']?\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;"'<>]+)/gi, '$1=[redacted]')
    .replace(/https?:\/\/[^\s<>"')]+/gi, url => origin(url) || '[redacted URL]')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .slice(0, limit);
}

function reportId(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw new ReportError('invalid_report_id', 'Use a complete VAS website report UUID, not a URL or path.');
  return value.toLowerCase();
}

async function readJson(response) {
  if (!response.body) throw new ReportError('invalid_response', 'VAS did not return a report response.');
  const reader = response.body.getReader();
  const utf8 = new TextDecoder();
  let bytes = 0;
  let data = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY) {
        await reader.cancel();
        throw new ReportError('response_too_large', 'This report is too large to open in the Fix Guide. Open it directly in VAS.');
      }
      data += utf8.decode(value, { stream: true });
    }
    try { return JSON.parse(data + utf8.decode()); } catch {
      throw new ReportError('invalid_response', 'VAS returned an invalid report response.');
    }
  } finally { reader.releaseLock(); }
}

export function apiClient(key, fetcher = globalThis.fetch) {
  async function get(route) {
    if (typeof key !== 'string' || !/^vas_(?:live|test)_[A-Za-z0-9_-]{32}(?![\s\S])/.test(key)) {
      throw new ReportError('authentication_required', 'Set VAS_REPORT_API_KEY to a VAS API key with scan:read only. Do not paste it in chat.');
    }
    let response;
    try {
      response = await fetcher(`${API}${route}`, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* ignore transport cleanup */ }
        if (response.status === 404) throw new ReportError('report_not_found', 'No report with that ID is available to this VAS account.');
        if (response.status === 401) throw new ReportError('authentication_required', 'VAS rejected the API key. Check that it is valid and unexpired.');
        if (response.status === 403) throw new ReportError('access_denied', 'This account needs REST API access and a scan:read key. Report permissions still apply.');
        if (response.status === 429) throw new ReportError('rate_limited', 'VAS is limiting report requests. Wait before trying again.');
        throw new ReportError('unavailable', 'VAS could not return the report. Try again later.');
      }
      return await readJson(response);
    } catch (error) {
      if (error instanceof ReportError) throw error;
      throw new ReportError('unavailable', 'VAS could not return the report. Try again later.');
    }
  }
  return { list: () => get('/scans?limit=25'), status: id => get(`/scans/${reportId(id)}/status`) };
}

export function guide(client, demo = false) {
  const metadata = result => ({ ...result, source: demo ? 'synthetic_demo' : 'vas_existing_report' });
  async function list() {
    const rows = await client.list();
    if (!Array.isArray(rows)) throw new ReportError('invalid_response', 'VAS did not return a website report list.');
    return rows.slice(0, 25).filter(row => typeof row?.id === 'string' && ID.test(row.id)).map(row => ({
      report_id: row.id.toLowerCase(), origin: origin(row.targetUrl), status: statusName(row.status),
      report_url: demo ? null : reportUrl(row.id.toLowerCase()),
    }));
  }
  return {
    list: async () => metadata({ reports: await list() }),
    report: async id => {
      const selected = id === undefined ? (await list()).find(row => row.status === 'completed')?.report_id : reportId(id);
      if (!selected) return metadata({ status: 'no_completed_report', message: 'No completed website report in the 25 most recent entries. If you know an existing report ID, you can specify it.' });
      const scan = await client.status(selected);
      if (!scan) throw new ReportError('report_not_found', 'No report with that ID is available to this VAS account.');
      if (typeof scan.scanId !== 'string' || scan.scanId.toLowerCase() !== selected) throw new ReportError('invalid_response', 'VAS returned a response that did not match the requested website report.');
      const base = { report_id: selected, status: statusName(scan.status), report_url: demo ? null : reportUrl(selected) };
      if (scan.status !== 'completed') return metadata({ ...base, message: 'A completed report is not available for this ID.' });
      if (scan.isUnlocked !== true || scan.locked) return metadata({ ...base, status: 'report_locked', message: 'The selected report is locked. No findings were read into the guide.' });
      if (!Array.isArray(scan.findings)) throw new ReportError('invalid_response', 'VAS did not include findings for the completed report.');
      const active = scan.findings.filter(row => row && typeof row === 'object' && !row.isSuppressed);
      const top = active.reduce((best, row) => !best || severityRank(row.severity) < severityRank(best.severity) ? row : best, null);
      const checks = Array.isArray(scan.scannerStatuses) ? scan.scannerStatuses.filter(row => row && typeof row === 'object') : [];
      const gaps = checks.filter(row => row.coverageIncomplete || GAPS.has(row.status)).map(row => ({ name: safeText(row.name, 100), status: statusName(row.status) }));
      return metadata({ ...base, findings_count: active.length,
        top_finding: top ? { title: safeText(top.name, 200), severity: LEVELS.includes(top.severity) ? top.severity : 'unknown', description: safeText(top.description, 1800), suggested_fix: safeText(top.remediation, 2000), origin: origin(top.url) } : null,
        coverage_gaps: gaps.slice(0, 15), coverage_gap_count: gaps.length,
        coverage_note: !checks.length ? 'Check-level coverage was not reported.' : 'Reported gaps only; untested areas are not a pass.', notice,
      });
    },
  };
}
