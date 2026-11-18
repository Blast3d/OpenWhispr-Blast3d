import { mkdirSync, readdirSync, lstatSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'output', 'OpenWhispr-iPhone-source.tar.gz');
const entries = ['src', 'native', 'scripts', 'public', 'gateway', 'test', 'package.json',
  'package-lock.json', 'capacitor.config.json', 'tsconfig.json', 'index.html', 'README.md',
  'OpenWhispr iPhone.code-workspace', '.gitignore'];
// An explicit source allowlist excludes runtime credentials, local configuration and review logs.
function check(relative) {
  const absolute = path.join(root, relative);
  const stat = lstatSync(absolute);
  if (stat.isSymbolicLink()) throw new Error(`Source bundle refuses linked path: ${relative}`);
  if (stat.isDirectory()) for (const entry of readdirSync(absolute)) check(path.join(relative, entry));
  else if (/(^|[\\/])\.env(?:\.|$)|\.(?:p12|mobileprovision|key)$/i.test(relative)) throw new Error(`Private file excluded: ${relative}`);
}
entries.forEach(check);
mkdirSync(path.dirname(output), {recursive: true});
const result = spawnSync('tar', ['-czf', output, ...entries], {cwd: root, stdio: 'inherit', windowsHide: true});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error('Source archive could not be created.');
console.log(`Mac source bundle: ${output}`);
console.log('Source only; no native iOS binary or signing credentials.');
