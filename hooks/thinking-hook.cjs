#!/usr/bin/env node
/**
 * Universal hook script - works with BOTH Claude Code AND Cursor
 * Captures thinking state and sends to visualization server
 * Node.js version for cross-platform compatibility (Windows/Mac/Linux)
 */

const http = require('http');
const path = require('path');
const fs = require('fs');

const EVENT_TYPE = process.argv[2]; // "thinking-start" or "thinking-end"
const SERVER_URL = 'http://localhost:5174';
const LOG_FILE = process.platform === 'win32'
  ? path.join(process.env.TEMP || 'C:\\Temp', 'codemap-hook.log')
  : '/tmp/codemap-hook.log';

// Read JSON from stdin
let inputData = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { inputData += chunk; });
process.stdin.on('end', () => {
  try {
    processInput(inputData);
  } catch (e) {
    log(`ERROR: ${e.message}`);
  }
  // Wait for pending requests to complete before exiting
  const checkAndExit = () => {
    if (pendingRequests <= 0) {
      process.exit(0);
    } else {
      setTimeout(checkAndExit, 50);
    }
  };
  checkAndExit();
});

// Handle stdin timeout (if no data comes)
setTimeout(() => process.exit(0), 5000);

function log(message) {
  const timestamp = new Date().toISOString();
  try {
    fs.appendFileSync(LOG_FILE, `${timestamp}: ${message}\n`);
  } catch (e) {
    // Ignore log errors
  }
}

// Track pending requests to prevent early exit
let pendingRequests = 0;

function postJSON(endpoint, data) {
  const url = new URL(endpoint, SERVER_URL);
  const postData = JSON.stringify(data);

  pendingRequests++;

  const req = http.request({
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postData)
    },
    timeout: 2000
  });

  req.on('error', (e) => {
    log(`POST error: ${e.message}`);
    pendingRequests--;
  });
  req.on('response', (res) => {
    res.resume(); // Consume response
    pendingRequests--;
  });
  req.write(postData);
  req.end();
}

function processInput(input) {
  if (!input.trim()) {
    log('SKIP - empty input');
    return;
  }

  let data;
  try {
    data = JSON.parse(input);
  } catch (e) {
    log(`SKIP - invalid JSON: ${e.message}`);
    return;
  }

  // UNIVERSAL: Extract session ID - works for Claude Code OR Cursor
  const agentId = data.session_id || data.conversation_id;
  if (!agentId) {
    log('SKIP - no session_id/conversation_id');
    return;
  }

  // UNIVERSAL: Extract tool name - works for both tools
  const toolName = data.tool_name || data.command || '';

  // Extract tool input for visualization (file path, command, pattern)
  let toolInput = '';
  switch (toolName) {
    case 'Read':
    case 'Write':
    case 'Edit':
      const filePath = data.tool_input?.file_path || '';
      if (filePath) {
        toolInput = path.basename(filePath);
      }
      break;
    case 'Bash':
      // Get first 30 chars of command
      toolInput = (data.tool_input?.command || '').substring(0, 30);
      break;
    case 'Grep':
    case 'Glob':
      toolInput = (data.tool_input?.pattern || '').substring(0, 30);
      break;
    case 'Task':
      // Show subagent type for Task tool
      toolInput = (data.tool_input?.subagent_type || data.tool_input?.description || '').substring(0, 30);
      break;
  }

  // Extract agent type if available
  const agentType = data.agent_type || data.agent || '';

  // Extract model name (Cursor provides this)
  const model = data.model || '';

  // Extract duration if available
  const duration = data.duration || data.duration_ms || null;

  // Detect source
  let source = 'unknown';
  if (data.session_id) source = 'claude';
  if (data.conversation_id) source = 'cursor';

  // Log for debugging
  log(`[${source}] THINKING ${EVENT_TYPE} agent=${agentId.substring(0, 8)} tool=${toolName} model=${model} duration=${duration}`);

  // Build payload
  const payload = {
    type: EVENT_TYPE,
    agentId: agentId,
    source: source,
    timestamp: Date.now()
  };

  if (toolName) payload.toolName = toolName;
  if (toolInput) payload.toolInput = toolInput;
  if (agentType) payload.agentType = agentType;
  if (model) payload.model = model;
  if (duration !== null && duration !== undefined) payload.duration = duration;

  // Send event to server
  postJSON('/api/thinking', payload);

  // For Grep/Glob tools, also send a search activity event
  if (toolName === 'Grep' || toolName === 'Glob') {
    const searchPattern = data.tool_input?.pattern || '';
    const searchPath = data.tool_input?.path || '.';

    if (searchPattern) {
      const searchEventType = EVENT_TYPE === 'thinking-start' ? 'search-end' : 'search-start';
      const filePath = `${searchPath}:${searchPattern}`;

      log(`[${source}] FILE ${searchEventType} agent=${agentId.substring(0, 8)} file=${path.basename(filePath)}`);

      postJSON('/api/activity', {
        type: searchEventType,
        filePath: filePath,
        agentId: agentId,
        source: source,
        timestamp: Date.now()
      });
    }
  }
}
