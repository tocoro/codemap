#!/usr/bin/env node
/**
 * Universal hook script - works with BOTH Claude Code AND Cursor
 * Captures file activity and sends to visualization server
 * Node.js version for cross-platform compatibility (Windows/Mac/Linux)
 */

const http = require('http');
const path = require('path');
const fs = require('fs');

const EVENT_TYPE = process.argv[2]; // "read-start", "read-end", "write-start", "write-end"
const SERVER_URL = 'http://localhost:5174';
const LOG_FILE = process.platform === 'win32'
  ? path.join(process.env.TEMP || 'C:\\Temp', 'codemap-hook.log')
  : '/tmp/codemap-hook.log';

// Track pending requests to prevent early exit
let pendingRequests = 0;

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

  req.on('error', () => { pendingRequests--; });
  req.on('response', (res) => { res.resume(); pendingRequests--; });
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

  // UNIVERSAL: Extract file path - works for both tools
  let filePath = data.tool_input?.file_path || data.file_path || '';

  // For search events (Grep/Glob), extract the pattern instead
  if (EVENT_TYPE && EVENT_TYPE.startsWith('search-')) {
    const searchPattern = data.tool_input?.pattern || '';
    const searchPath = data.tool_input?.path || '.';
    filePath = `${searchPath}:${searchPattern}`;
  }

  // UNIVERSAL: Extract tool name
  const toolName = data.tool_name || data.hook_event_name || '';

  // Detect source for logging
  let source = 'unknown';
  if (data.session_id) source = 'claude';
  if (data.conversation_id) source = 'cursor';

  // Log for debugging
  const fileName = filePath ? path.basename(filePath) : '';
  log(`[${source}] FILE ${EVENT_TYPE} agent=${agentId.substring(0, 8)} file=${fileName}`);

  if (filePath) {
    // Send file activity event to server
    postJSON('/api/activity', {
      type: EVENT_TYPE,
      filePath: filePath,
      agentId: agentId,
      source: source,
      timestamp: Date.now()
    });
  }

  // Also send thinking event so server knows the current tool
  if (toolName) {
    const thinkingType = EVENT_TYPE && EVENT_TYPE.endsWith('-end') ? 'thinking-start' : 'thinking-end';
    postJSON('/api/thinking', {
      type: thinkingType,
      agentId: agentId,
      source: source,
      timestamp: Date.now(),
      toolName: toolName
    });
  }
}
