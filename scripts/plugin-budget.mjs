#!/usr/bin/env node
// Counts the versioned local-plugin template; ratchet owns the gate.
//
// Usage: node scripts/plugin-budget.mjs <plugin-files|plugin-file-max-lines>
// Prints one count; 2 means usage or a missing/unreadable template directory.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = join(ROOT, '.agents', 'skills', 'update-models', 'templates', 'openai-allowlist');

const fail = (msg) => {
  console.error(`plugin-budget: ${msg}`);
  process.exit(2);
};

function regularFiles(dir) {
  let out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    fail(`cannot read ${dir}`);
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(regularFiles(path));
    else if (statSync(path).isFile()) out.push(path);
  }
  return out;
}

// wc -l semantics: a trailing newline is the end of the last line, not a new one.
function lineCount(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    fail(`cannot read ${path}`);
  }
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

const args = process.argv.slice(2);
const counters = ['plugin-files', 'plugin-file-max-lines'];
if (args.length !== 1 || !counters.includes(args[0])) {
  fail(`usage: node scripts/plugin-budget.mjs <${counters.join('|')}>`);
}

const files = regularFiles(PLUGIN_DIR);
if (files.length === 0) fail(`no files in ${PLUGIN_DIR}`);
const count = args[0] === 'plugin-files'
  ? files.length
  : files.reduce((max, path) => Math.max(max, lineCount(path)), 0);
process.stdout.write(`${count}\n`);
