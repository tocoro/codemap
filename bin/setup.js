#!/usr/bin/env node
/**
 * CodeMap Hotel Setup Script
 *
 * Universal setup for BOTH Claude Code AND Cursor.
 * Configures hooks for whichever tool(s) are present.
 * Run this in your project root: npx codemap-hotel setup
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn, exec, execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODEMAP_ROOT = path.resolve(__dirname, '..');
const TARGET_DIR = process.cwd();
const SERVER_PORT = 5174;
const CLIENT_PORT = 5173;

// Hook paths (absolute - works for both tools)
// Use Node.js scripts for cross-platform compatibility (Windows/Mac/Linux)
// .cjs extension ensures CommonJS mode regardless of package.json "type": "module"
// Use forward slashes for cross-platform JSON compatibility (Windows accepts both / and \)
const FILE_HOOK = path.join(CODEMAP_ROOT, 'hooks', 'file-activity-hook.cjs').replace(/\\/g, '/');
const THINKING_HOOK = path.join(CODEMAP_ROOT, 'hooks', 'thinking-hook.cjs').replace(/\\/g, '/');
const GIT_POST_COMMIT_HOOK = path.join(CODEMAP_ROOT, 'hooks', 'git-post-commit.sh').replace(/\\/g, '/');

// Claude settings to merge
const hooksConfig = {
  hooks: {
    PreToolUse: [
      {
        matcher: "Read",
        hooks: [{ type: "command", command: `node "${FILE_HOOK}" read-start` }]
      },
      {
        matcher: "Edit|Write|MultiEdit",
        hooks: [{ type: "command", command: `node "${FILE_HOOK}" write-start` }]
      },
      {
        matcher: ".*",
        hooks: [{ type: "command", command: `node "${THINKING_HOOK}" thinking-end` }]
      }
    ],
    PostToolUse: [
      {
        matcher: "Read",
        hooks: [{ type: "command", command: `node "${FILE_HOOK}" read-end` }]
      },
      {
        matcher: "Edit|Write|MultiEdit",
        hooks: [{ type: "command", command: `node "${FILE_HOOK}" write-end` }]
      },
      {
        matcher: ".*",
        hooks: [{ type: "command", command: `node "${THINKING_HOOK}" thinking-start` }]
      }
    ],
    Notification: [
      {
        matcher: ".*",
        hooks: [{ type: "command", command: `node "${THINKING_HOOK}" thinking-end` }]
      }
    ]
  }
};

// Permissions to add (allows hooks to run without prompting)
const permissionsConfig = {
  permissions: {
    allow: [
      `Bash(node "${FILE_HOOK}" read:*)`,
      `Bash(node "${FILE_HOOK}" write:*)`,
      `Bash(node "${THINKING_HOOK}" thinking-start:*)`,
      `Bash(node "${THINKING_HOOK}" thinking-end:*)`
    ]
  }
};

// Cursor hooks configuration (.cursor/hooks.json)
const cursorHooksConfig = {
  version: 1,
  hooks: {
    // File operations
    beforeReadFile: [{ command: `node "${FILE_HOOK}" read-start` }],
    afterFileEdit: [{ command: `node "${FILE_HOOK}" write-end` }],
    // Shell/command operations
    beforeShellExecution: [{ command: `node "${THINKING_HOOK}" thinking-end` }],
    afterShellExecution: [{ command: `node "${THINKING_HOOK}" thinking-start` }],
    // MCP tool operations
    beforeMCPExecution: [{ command: `node "${THINKING_HOOK}" thinking-end` }],
    afterMCPExecution: [{ command: `node "${THINKING_HOOK}" thinking-start` }],
    // Agent thinking
    afterAgentThought: [{ command: `node "${THINKING_HOOK}" thinking-start` }],
    // Prompt submission
    beforeSubmitPrompt: [{ command: `node "${THINKING_HOOK}" thinking-end` }]
  }
};

// Check if a port is in use
function isPortInUse(port) {
  return new Promise((resolve) => {
    exec(`lsof -i :${port} -t`, (err, stdout) => {
      resolve(stdout.trim().length > 0);
    });
  });
}

// Open URL in default browser
function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' :
              process.platform === 'win32' ? 'start' : 'xdg-open';
  exec(`${cmd} ${url}`);
}

// Check if dependencies are installed
function needsInstall() {
  const nodeModulesPath = path.join(CODEMAP_ROOT, 'node_modules');
  const serverModulesPath = path.join(CODEMAP_ROOT, 'server', 'node_modules');
  const clientModulesPath = path.join(CODEMAP_ROOT, 'client', 'node_modules');

  // Check if key dependencies exist
  if (!fs.existsSync(nodeModulesPath)) return true;
  if (!fs.existsSync(path.join(nodeModulesPath, 'concurrently'))) return true;
  if (!fs.existsSync(serverModulesPath) || !fs.existsSync(path.join(serverModulesPath, 'express'))) return true;
  if (!fs.existsSync(clientModulesPath) || !fs.existsSync(path.join(clientModulesPath, 'vite'))) return true;

  return false;
}

// Install dependencies if needed
function installDependencies() {
  if (!needsInstall()) {
    console.log('✓ Dependencies already installed\n');
    return;
  }

  console.log('📦 Installing dependencies (first run only)...\n');
  try {
    execSync('npm install', {
      cwd: CODEMAP_ROOT,
      stdio: 'inherit'
    });
    console.log('');
  } catch (e) {
    console.error('Failed to install dependencies:', e.message);
    process.exit(1);
  }
}

// Start the dev server
function startServer() {
  return new Promise((resolve, reject) => {
    console.log('🚀 Starting CodeMap server...\n');

    const child = spawn('npm', ['run', 'dev'], {
      cwd: CODEMAP_ROOT,
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, PROJECT_ROOT: TARGET_DIR }
    });

    // Wait a bit for server to start, then resolve
    setTimeout(() => resolve(child), 3000);

    child.on('error', reject);
  });
}

// Main "run" command - does everything automatically
async function run() {
  console.log('🏨 CodeMap Hotel\n');
  console.log(`Project: ${TARGET_DIR}\n`);

  // Step 1: Setup hooks if not already configured
  const settingsPath = path.join(TARGET_DIR, '.claude', 'settings.local.json');
  const needsSetup = !fs.existsSync(settingsPath) ||
    !fs.readFileSync(settingsPath, 'utf8').includes('file-activity-hook');

  if (needsSetup) {
    console.log('📝 Setting up hooks...');
    setupHooks();
    console.log('');
  } else {
    console.log('✓ Hooks already configured\n');
  }

  // Step 2: Check if server is already running
  const serverRunning = await isPortInUse(SERVER_PORT);
  const clientRunning = await isPortInUse(CLIENT_PORT);

  if (serverRunning && clientRunning) {
    console.log('✓ Server already running\n');
    console.log('🌐 Opening http://localhost:5173/hotel\n');
    openBrowser('http://localhost:5173/hotel');
    console.log('Start Claude Code or Cursor in your project to see agents! 🎮');
    return;
  }

  // Step 3: Install dependencies if needed
  installDependencies();

  // Step 4: Start server
  console.log('Starting visualization server...\n');
  await startServer();

  // Step 4: Open browser
  console.log('\n🌐 Opening http://localhost:5173/hotel\n');
  setTimeout(() => openBrowser('http://localhost:5173/hotel'), 2000);

  console.log('Start Claude Code or Cursor in your project to see agents! 🎮\n');
}

// Setup Claude Code hooks
function setupClaudeHooks() {
  const claudeDir = path.join(TARGET_DIR, '.claude');
  if (!fs.existsSync(claudeDir)) {
    fs.mkdirSync(claudeDir, { recursive: true });
  }

  const settingsPath = path.join(claudeDir, 'settings.local.json');
  let settings = {};

  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    } catch (e) {
      // Ignore parse errors, start fresh
    }
  }

  // Merge hooks
  settings.hooks = hooksConfig.hooks;

  // Merge permissions
  if (!settings.permissions) settings.permissions = {};
  if (!settings.permissions.allow) settings.permissions.allow = [];

  settings.permissions.allow = settings.permissions.allow.filter(
    p => !p.includes('file-activity-hook') && !p.includes('thinking-hook')
  );
  settings.permissions.allow.push(...permissionsConfig.permissions.allow);

  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  console.log('✓ Configured .claude/settings.local.json (Claude Code)');
}

// Setup Cursor hooks
function setupCursorHooks() {
  const cursorDir = path.join(TARGET_DIR, '.cursor');
  if (!fs.existsSync(cursorDir)) {
    fs.mkdirSync(cursorDir, { recursive: true });
  }

  const hooksPath = path.join(cursorDir, 'hooks.json');
  fs.writeFileSync(hooksPath, JSON.stringify(cursorHooksConfig, null, 2));
  console.log('✓ Configured .cursor/hooks.json (Cursor)');
}

// Setup git post-commit hook for layout refresh
function setupGitHook() {
  const gitDir = path.join(TARGET_DIR, '.git');
  if (!fs.existsSync(gitDir)) {
    console.log('⚠ No .git directory found - skipping git hook');
    return;
  }

  const hooksDir = path.join(gitDir, 'hooks');
  if (!fs.existsSync(hooksDir)) {
    fs.mkdirSync(hooksDir, { recursive: true });
  }

  const postCommitPath = path.join(hooksDir, 'post-commit');

  // Check if post-commit hook already exists
  if (fs.existsSync(postCommitPath)) {
    const existing = fs.readFileSync(postCommitPath, 'utf8');
    // Check if our hook is already integrated
    if (existing.includes('codemap') || existing.includes('git-post-commit.sh')) {
      console.log('✓ Git post-commit hook already configured');
      return;
    }
    // Append to existing hook
    const updated = existing + `\n\n# CodeMap Hotel - refresh layout on commit\n${GIT_POST_COMMIT_HOOK}\n`;
    fs.writeFileSync(postCommitPath, updated);
    console.log('✓ Added CodeMap to existing git post-commit hook');
  } else {
    // Create new hook
    const hookContent = `#!/bin/bash
# Git post-commit hook
# Auto-generated by CodeMap Hotel setup

# CodeMap Hotel - refresh layout on commit
${GIT_POST_COMMIT_HOOK}
`;
    fs.writeFileSync(postCommitPath, hookContent);
    fs.chmodSync(postCommitPath, '755');
    console.log('✓ Created git post-commit hook (layout refreshes on commit)');
  }
}

// Setup hooks for ALL detected tools
function setupHooks() {
  // Always setup Claude Code (it's our primary target)
  setupClaudeHooks();

  // Also setup Cursor (universal support)
  setupCursorHooks();

  // Setup git hook for layout refresh on commits
  setupGitHook();

  // Make hooks executable
  try {
    fs.chmodSync(FILE_HOOK, '755');
    fs.chmodSync(THINKING_HOOK, '755');
    fs.chmodSync(GIT_POST_COMMIT_HOOK, '755');
  } catch (e) {
    // Ignore chmod errors
  }
}

function setup() {
  console.log('🏨 CodeMap Hotel Setup\n');
  console.log(`CodeMap installed at: ${CODEMAP_ROOT}`);
  console.log(`Target project: ${TARGET_DIR}\n`);

  setupHooks();

  console.log('\nSetup complete! To start visualization:\n');
  console.log(`  cd ${TARGET_DIR}`);
  console.log('  codemap-hotel\n');
}

// Uninstall Claude Code hooks
function uninstallClaudeHooks() {
  const settingsPath = path.join(TARGET_DIR, '.claude', 'settings.local.json');

  if (!fs.existsSync(settingsPath)) {
    console.log('✓ No Claude Code hooks to remove');
    return;
  }

  try {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

    // Remove hooks
    if (settings.hooks) {
      delete settings.hooks;
    }

    // Remove CodeMap permissions
    if (settings.permissions?.allow) {
      settings.permissions.allow = settings.permissions.allow.filter(
        p => !p.includes('file-activity-hook') && !p.includes('thinking-hook')
      );
      if (settings.permissions.allow.length === 0) {
        delete settings.permissions.allow;
      }
      if (Object.keys(settings.permissions).length === 0) {
        delete settings.permissions;
      }
    }

    // Write back or delete if empty
    if (Object.keys(settings).length === 0) {
      fs.unlinkSync(settingsPath);
      console.log('✓ Removed .claude/settings.local.json (was empty)');
    } else {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
      console.log('✓ Removed CodeMap hooks from .claude/settings.local.json');
    }
  } catch (e) {
    console.log('⚠ Could not parse .claude/settings.local.json');
  }
}

// Uninstall Cursor hooks
function uninstallCursorHooks() {
  const hooksPath = path.join(TARGET_DIR, '.cursor', 'hooks.json');

  if (!fs.existsSync(hooksPath)) {
    console.log('✓ No Cursor hooks to remove');
    return;
  }

  try {
    const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));

    // Check if it's our hooks file
    const content = fs.readFileSync(hooksPath, 'utf8');
    if (content.includes('file-activity-hook') || content.includes('thinking-hook')) {
      fs.unlinkSync(hooksPath);
      console.log('✓ Removed .cursor/hooks.json');
    } else {
      console.log('✓ .cursor/hooks.json is not from CodeMap, skipping');
    }
  } catch (e) {
    console.log('⚠ Could not parse .cursor/hooks.json');
  }
}

// Uninstall git post-commit hook
function uninstallGitHook() {
  const postCommitPath = path.join(TARGET_DIR, '.git', 'hooks', 'post-commit');

  if (!fs.existsSync(postCommitPath)) {
    console.log('✓ No git hook to remove');
    return;
  }

  const content = fs.readFileSync(postCommitPath, 'utf8');

  if (!content.includes('codemap') && !content.includes('git-post-commit.sh')) {
    console.log('✓ Git hook is not from CodeMap, skipping');
    return;
  }

  // Check if hook only contains CodeMap content
  const lines = content.split('\n').filter(line =>
    line.trim() &&
    !line.startsWith('#') &&
    !line.includes('codemap') &&
    !line.includes('git-post-commit.sh') &&
    !line.startsWith('#!/')
  );

  if (lines.length === 0) {
    // Only CodeMap content, remove the file
    fs.unlinkSync(postCommitPath);
    console.log('✓ Removed git post-commit hook');
  } else {
    // Other content exists, just remove CodeMap lines
    const updated = content
      .split('\n')
      .filter(line => !line.includes('codemap') && !line.includes('git-post-commit.sh') && !line.includes('CodeMap'))
      .join('\n');
    fs.writeFileSync(postCommitPath, updated);
    console.log('✓ Removed CodeMap from git post-commit hook');
  }
}

// Uninstall all hooks
function uninstall() {
  console.log('🏨 CodeMap Hotel Uninstall\n');
  console.log(`Target project: ${TARGET_DIR}\n`);

  uninstallClaudeHooks();
  uninstallCursorHooks();
  uninstallGitHook();

  console.log('\nUninstall complete! CodeMap hooks have been removed.\n');
}

// CLI
const command = process.argv[2];

if (command === 'setup') {
  setup();
} else if (command === 'start') {
  // Legacy start command
  run();
} else if (command === 'uninstall') {
  uninstall();
} else if (!command) {
  // Default: run everything
  run();
} else {
  console.log('CodeMap Hotel - Visualize Claude Code agents\n');
  console.log('Usage:');
  console.log('  codemap-hotel            - Setup hooks, start server, open browser');
  console.log('  codemap-hotel setup      - Only configure hooks for current project');
  console.log('  codemap-hotel uninstall  - Remove hooks from current project');
  console.log('');
}
