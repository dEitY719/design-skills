#!/usr/bin/env node
// Fake gh driven by a JSON state file (FAKE_GH_STATE). Records every call in state.calls.
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const a = process.argv.slice(2);
(state.calls ??= []).push(a.join(' '));
(state.hosts ??= []).push(process.env.GH_HOST ?? null);
const save = () => writeFileSync(file, JSON.stringify(state, null, 2));
const out = (v) => { save(); process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)); process.exit(0); };
const die = (msg, code = 1) => { save(); process.stderr.write(msg + '\n'); process.exit(code); };

if (state.network) die('error connecting to api.github.com');
if (!state.login) die('To get started with GitHub CLI, please run:  gh auth login', 4);
if (a[0] === 'api') {
  if (a[1] === 'user') out({ login: state.login });
  // compare base...head: state.compare (default 'identical') is the status GitHub would report.
  const cmp = a[1].match(/^repos\/([^/]+\/[^/]+)\/compare\/[0-9a-f]{40}\.\.\..+$/);
  if (cmp) state.repos[cmp[1]] ? out({ status: state.compare ?? 'identical' }) : die('gh: Not Found (HTTP 404)');
  const [, name, ref] = a[1].match(/^repos\/([^/]+\/[^/]+)(?:\/commits\/(.+))?$/) ?? [];
  const repo = state.repos[name];
  if (!repo) die('gh: Not Found (HTTP 404)');
  out(ref ? { sha: repo.head } : repo);
}
if (a[0] === 'repo' && a[1] === 'list') {
  out(Object.values(state.repos)
    .filter((r) => r.fork && r.full_name.startsWith(`${a[2]}/`))
    .map((r) => {
      const [owner, name] = r.parent.full_name.split('/');
      return { nameWithOwner: r.full_name, url: r.html_url, parent: { name, owner: { login: owner } } };
    }));
}
if (a[0] === 'repo' && a[1] === 'fork') {
  if (state.forkError) die(state.forkError);
  state.repos[state.forkResult.full_name] = state.forkResult;
  state.forked = true;
  out('');
}
die(`fake gh: unsupported ${a.join(' ')}`, 2);
