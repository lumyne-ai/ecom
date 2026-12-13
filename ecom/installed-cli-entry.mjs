import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export function installedCliEntry(target) {
  const globalRoot = execFileSync('npm', ['root', '--global'], {
    cwd: os.tmpdir(), encoding: 'utf8', shell: process.platform === 'win32',
  }).trim();
  const entry = path.join(globalRoot, '@lumyne/ecom-cli/bin/ecom-cli.mjs');
  const status = JSON.parse(execFileSync(process.execPath, [entry, 'skill', 'status',
    '--agent', 'codex', '--target', target, '--json'], {encoding: 'utf8'}));
  if (!status.current || status.recovery.required || status.package !== '@lumyne/ecom-cli')
    throw new Error('Refresh the selected Codex Skill from the shared CLI before testing');
  return status.entry;
}
