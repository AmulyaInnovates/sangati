// Wrapping someone else's MCP server.
//
// The time vertical does not rebuild Calendar or Tasks. Google already runs both
// as remote MCP servers over Streamable HTTP with OAuth 2.0, so this file is a
// thin client: it connects, calls the upstream tool, and hands the answer back
// inside our envelope with our source and our timestamp.
//
//   Calendar  https://calendarmcp.googleapis.com/mcp/v1
//   Tasks     https://tasksmcp.googleapis.com/mcp/v1
//
// Both need an OAuth 2.0 access token with the right scopes. Set
// SANGATI_GOOGLE_ACCESS_TOKEN. For a local or self-hosted server, set
// SANGATI_CALENDAR_CMD / SANGATI_TASKS_CMD instead and it will be spawned over
// stdio.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ToolError } from './registry.mjs';

export const UPSTREAMS = {
  calendar: {
    label: 'Google Calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    docs: 'https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server',
    tokenEnv: 'SANGATI_GOOGLE_ACCESS_TOKEN',
    cmdEnv: 'SANGATI_CALENDAR_CMD',
  },
  tasks: {
    label: 'Google Tasks',
    url: 'https://tasksmcp.googleapis.com/mcp/v1',
    docs: 'https://developers.google.com/workspace/tasks/guides/configure-mcp-server',
    tokenEnv: 'SANGATI_GOOGLE_ACCESS_TOKEN',
    cmdEnv: 'SANGATI_TASKS_CMD',
  },
};

const clients = new Map();

export function upstreamStatus(key) {
  const u = UPSTREAMS[key];
  if (!u) return { configured: false, reason: `unknown upstream ${key}` };
  if (process.env[u.cmdEnv]) return { configured: true, mode: 'stdio', command: process.env[u.cmdEnv] };
  if (process.env[u.tokenEnv]) return { configured: true, mode: 'streamable-http', url: u.url, token_env: u.tokenEnv };
  return {
    configured: false,
    mode: 'streamable-http',
    url: u.url,
    token_env: u.tokenEnv,
    docs: u.docs,
    reason: `${u.tokenEnv} is not set, so there is no OAuth token to call ${u.label}.`,
  };
}

async function connect(key) {
  if (clients.has(key)) return clients.get(key);
  const u = UPSTREAMS[key];
  const status = upstreamStatus(key);
  if (!status.configured) {
    throw new ToolError('UPSTREAM_NOT_CONFIGURED', `${status.reason} Set ${u.tokenEnv} to an OAuth 2.0 access token with ${u.label} scopes, or set ${u.cmdEnv} to a local server command. Nothing was called.`, { upstream: key, docs: u.docs });
  }
  const client = new Client({ name: 'sangati-time-proxy', version: '0.1.0' }, { capabilities: {} });
  if (status.mode === 'stdio') {
    const [command, ...args] = status.command.split(' ');
    await client.connect(new StdioClientTransport({ command, args }));
  } else {
    const transport = new StreamableHTTPClientTransport(new URL(status.url), {
      requestInit: { headers: { Authorization: `Bearer ${process.env[u.tokenEnv]}` } },
    });
    await client.connect(transport);
  }
  clients.set(key, client);
  return client;
}

export async function callUpstream(key, toolName, args = {}) {
  const u = UPSTREAMS[key];
  const client = await connect(key);
  const res = await client.callTool({ name: toolName, arguments: args });
  const parts = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text);
  const text = parts.join('\n');
  let data = null;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return {
    data,
    source: `${u.label} MCP server (${u.url}) via tool ${toolName}`,
    upstream_tool: toolName,
  };
}

export async function listUpstreamTools(key) {
  const client = await connect(key);
  const res = await client.listTools();
  return res.tools.map((t) => ({ name: t.name, description: t.description }));
}

export async function closeUpstreams() {
  for (const [, client] of clients) { try { await client.close(); } catch { /* already gone */ } }
  clients.clear();
}
