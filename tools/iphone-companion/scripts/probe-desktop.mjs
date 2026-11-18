import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DesktopFeed } from '../gateway/desktop-feed.mjs';

// Read-only diagnostic: never prints credentials, transcripts, session IDs or workspace paths.
const linkFile = join(homedir(), '.openwhispr', 'visualizer-link.json');
try {
  const link = JSON.parse(await readFile(linkFile, 'utf8'));
  const feed = new DesktopFeed({linkFile});
  const health = await feed.fetch({port:link.port, token:link.token}, '/v1/health');
  const changes = await feed.fetch({port:link.port, token:link.token}, '/v1/changes?wait=0');
  console.log(JSON.stringify({reachable:true, healthOk:health.ok, version:health.version,
    instanceMatchesDiscovery:health.instance === link.instance,
    channels:Object.fromEntries(Object.entries(changes.channels ?? {}).map(([name,value])=>[name, {
      sequence:value.sequence, state:value.state, audioBytes:value.audioBytes,
      entries:Array.isArray(value.entries)?value.entries.length:undefined,
      sessions:Array.isArray(value.sessions)?value.sessions.length:undefined,
    }]))},null,2));
} catch {
  console.log(JSON.stringify({reachable:false, reason:'Desktop visualizer link unavailable; open OpenWhispr and retry.'}));
  process.exitCode=1;
}
