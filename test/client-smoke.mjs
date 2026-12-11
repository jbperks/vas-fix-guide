// Test the installed client, not a simulated MCP host. The only simulated part
// is a loopback model endpoint that requests one specific, synthetic read tool.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const [client, bin] = process.argv.slice(2);
if (!['cline', 'copilot'].includes(client) || !bin) throw new Error('Usage: node test/client-smoke.mjs <cline|copilot> /absolute/path/to/client');
const sandbox = await mkdtemp(join(tmpdir(), 'vas-fix-guide-client-'));
const source = resolve('dist/server.mjs');
const tool = 'get_website_fix_guide';
const reportFingerprint = ['synthetic_demo', 'Missing browser security header', 'Signed-in pages'];
const observed = { offered: false, gotReport: false, protocol: null, completionTools: [] };

function chunk(res, entry, type) {
  res.write(`${type ? `event: ${type}\n` : ''}data: ${JSON.stringify(entry)}\n\n`);
}

const model = createServer(async (req, res) => {
  const chunks = [];
  for await (const bytes of req) chunks.push(bytes);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (req.method === 'GET' && /^\/v1\/models/.test(req.url)) {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: 'gpt-4o-mini', object: 'model' }] }));
    return;
  }
  if (req.method !== 'POST' || !/\/(?:chat\/completions|responses)$/.test(req.url)) { res.writeHead(404).end(); return; }
  const body = JSON.parse(raw);
  const available = body.tools?.map(item => item.function?.name || item.name) ?? [];
  const fn = available.find(name => name?.endsWith(tool));
  const reportReturned = reportFingerprint.every(value => raw.includes(value));
  if (fn) observed.offered = true;
  if (reportReturned) observed.gotReport = true;
  const answer = reportReturned ? 'VAS_SMOKE_PASS: synthetic report and coverage gap received.' : 'VAS_SMOKE_FAILED: tool unavailable.';
  const completion = client === 'cline' && reportReturned ? available.find(name => name === 'attempt_completion' || name === 'task_complete' || name === 'complete_task') : undefined;
  const call = !reportReturned && fn ? { name: fn, id: 'call_vas_test', args: '{}' }
    : completion ? { name: completion, id: 'call_vas_complete', args: JSON.stringify({ result: answer }) } : undefined;
  if (reportReturned && client === 'cline') observed.completionTools = available;
  const tick = { model: 'gpt-4o-mini', created: 1, id: 'chatcmpl-vas-test' };
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  if (req.url.endsWith('/responses')) {
    observed.protocol = 'responses';
    const obj = { id: 'resp_vas_test', object: 'response', status: 'completed', model: tick.model, created_at: tick.created, output: [], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
    const emit = (type, fields) => chunk(res, { type, ...fields }, type);
    emit('response.created', { response: { ...obj, status: 'in_progress' } });
    if (call) {
      const item = { id: 'fc_vas_test', type: 'function_call', call_id: call.id, name: call.name, arguments: call.args, status: 'completed' };
      emit('response.output_item.added', { output_index: 0, item: { ...item, arguments: '', status: 'in_progress' } });
      emit('response.function_call_arguments.delta', { item_id: item.id, output_index: 0, delta: call.args });
      emit('response.function_call_arguments.done', { item_id: item.id, output_index: 0, arguments: call.args, name: call.name });
      emit('response.output_item.done', { output_index: 0, item }); obj.output.push(item);
    } else {
      const part = { type: 'output_text', text: answer, annotations: [] };
      const item = { id: 'msg_vas_test', type: 'message', role: 'assistant', status: 'completed', content: [part] };
      emit('response.output_item.added', { output_index: 0, item: { ...item, content: [], status: 'in_progress' } });
      emit('response.content_part.added', { item_id: item.id, output_index: 0, content_index: 0, part: { ...part, text: '' } });
      emit('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: answer });
      emit('response.output_text.done', { item_id: item.id, output_index: 0, content_index: 0, text: answer });
      emit('response.content_part.done', { item_id: item.id, output_index: 0, content_index: 0, part });
      emit('response.output_item.done', { output_index: 0, item }); obj.output.push(item);
    }
    emit('response.completed', { response: obj });
  } else {
    observed.protocol = 'chat_completions';
    const send = (delta, finish_reason = null) => chunk(res, { ...tick, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] });
    send({ role: 'assistant' });
    if (call) send({ tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: call.args } }] });
    else send({ content: answer });
    send({}, call ? 'tool_calls' : 'stop');
  }
  res.end('data: [DONE]\n\n');
});

const env = { ...process.env, VAS_REPORT_API_KEY: '', GH_TOKEN: '', GITHUB_TOKEN: '', COPILOT_GITHUB_TOKEN: '', COPILOT_OFFLINE: 'true', COPILOT_ALLOW_ALL: 'false', COPILOT_AUTO_UPDATE: 'false', COPILOT_MCP_TOOL_CACHE: 'false', NO_COLOR: '1' };
async function run(args, moreEnv = {}, endOnSuccess = false) {
  const child = spawn(bin, args, { cwd: sandbox, env: { ...env, ...moreEnv }, stdio: ['ignore', 'pipe', 'pipe'], signal: AbortSignal.timeout(40_000) });
  let output = '';
  let stopped = false;
  child.stdout.setEncoding('utf8').on('data', v => {
    output += v;
    if (endOnSuccess && !stopped && observed.gotReport && output.includes('VAS_SMOKE_PASS') &&
        !observed.completionTools.some(name => ['attempt_completion', 'task_complete', 'complete_task'].includes(name))) {
      // Older Cline builds may keep the terminal session open after a plain
      // assistant response. End our fixture's own session once we saw success.
      stopped = child.kill('SIGINT');
    }
  });
  child.stderr.setEncoding('utf8').on('data', v => output += v);
  const [status] = await once(child, 'close');
  if ((!stopped && status !== 0) || process.env.VAS_SMOKE_VERBOSE) process.stderr.write(output.slice(-6000));
  assert.ok(stopped || status === 0, `${client} command failed (${status}); completion tools: ${observed.completionTools.join(', ')}`);
  return output;
}

try {
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  const url = `http://127.0.0.1:${model.address().port}/v1`;
  const prompt = 'Use only the local VAS Fix Guide to read the synthetic completed report and its coverage note. Do not call other tools.';
  let output;
  if (client === 'cline') {
    const args = ['--config', join(sandbox, 'config'), '--data-dir', join(sandbox, 'data')];
    const settings = join(sandbox, 'config', 'data', 'settings');
    await run([...args, 'mcp', 'add', 'vas-fix-guide', '--yes', '--json', '--', process.execPath, source, '--demo']);
    await mkdir(settings, { recursive: true });
    await writeFile(join(settings, 'cline_mcp_settings.json'), JSON.stringify({ mcpServers: { 'vas-fix-guide': {
      command: process.execPath, args: [source, '--demo'], disabled: false, alwaysAllow: [tool],
    } } }));
    await run([...args, 'auth', 'openai', '--apikey', 'fixture-key-not-real', '--baseurl', url, '--modelid', 'gpt-4o-mini']);
    // `auth`/`mcp add` write to --config/data, but a headless --data-dir run
    // reads settings from the isolated data directory.
    const runtimeSettings = join(sandbox, 'data', 'settings');
    await mkdir(runtimeSettings, { recursive: true });
    for (const file of ['providers.json', 'cline_mcp_settings.json']) await copyFile(join(settings, file), join(runtimeSettings, file));
    // Headless Cline requires its test/CI mode to approve a read without a TTY.
    // This isolated session has only the scripted loopback model and demo MCP.
    output = await run([...args, '--provider', 'openai', '--model', 'gpt-4o-mini', '--json', '--yolo', '--timeout', '25', prompt], {}, true);
  } else {
    env.COPILOT_HOME = join(sandbox, 'copilot');
    const config = JSON.stringify({ mcpServers: { 'vas-fix-guide': { type: 'local', command: process.execPath, args: [source, '--demo'], tools: [tool] } } });
    output = await run(['--disable-builtin-mcps', '--additional-mcp-config', config, '--allow-tool', 'vas-fix-guide', '--model', 'gpt-4o-mini', '-p', prompt], {
      COPILOT_PROVIDER_TYPE: 'openai', COPILOT_PROVIDER_BASE_URL: url, COPILOT_PROVIDER_API_KEY: 'fixture-key-not-real', COPILOT_PROVIDER_WIRE_API: 'completions',
    });
  }
  if (!observed.gotReport) process.stderr.write(output.slice(-6000));
  assert.equal(observed.offered, true, `${client} did not advertise the MCP tool to the local model`);
  assert.equal(observed.gotReport, true, `${client} did not return the expected MCP response`);
  assert.match(output, /VAS_SMOKE_PASS/);
  console.log(`${client}: PASS – tool discovered, synthetic report and coverage returned (${observed.protocol})`);
} finally { model.closeAllConnections(); model.close(); }
