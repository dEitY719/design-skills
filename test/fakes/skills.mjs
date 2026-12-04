#!/usr/bin/env node
// Offline stand-in for "npx skills@1.10.0 add <path> --skill <name> -a <agents...> -g -y --copy"
// and "npx skills@1.10.0 remove <name> -g -a <agents...> -y".
import { appendFileSync, cpSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const a = process.argv.slice(2);
if (process.env.FAKE_SKILLS_LOG) appendFileSync(process.env.FAKE_SKILLS_LOG, JSON.stringify({ args: a, cwd: process.cwd() }) + '\n');
if (!['add', 'remove'].includes(a[0])) process.exit(2);
if (a[0] === 'remove' && process.env.FAKE_SKILLS_REMOVE_FAIL === '1') process.exit(3);
const skill = a[0] === 'add' ? a[a.indexOf('--skill') + 1] : a[1];
const i = a.indexOf('-a') + 1;
const end = a.findIndex((x, j) => j >= i && x.startsWith('-'));
const agents = a.slice(i, end < 0 ? undefined : end);
const g = a.includes('-g');
const base = g ? homedir() : process.cwd();
for (const agent of agents) {
  const dir = { 'claude-code': '.claude', 'hermes-agent': '.hermes' }[agent] ?? '.agents';
  const root = (g && agent === 'claude-code' && process.env.CLAUDE_CONFIG_DIR) || (g && agent === 'hermes-agent' && process.env.HERMES_HOME) || join(base, dir);
  const target = join(root, 'skills', skill);
  if (a[0] === 'remove') {
    rmSync(target, { recursive: true, force: true });
    continue;
  }
  cpSync(a[1], target, { recursive: true });
  // FAKE_SKILLS_CORRUPT=1: write content that differs from the pinned source
  if (process.env.FAKE_SKILLS_CORRUPT === '1') appendFileSync(join(target, 'SKILL.md'), 'tampered\n');
}
