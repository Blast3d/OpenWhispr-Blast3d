import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DesktopFeed } from './desktop-feed.mjs';
import { createGateway } from './server.mjs';
import { DeviceStore } from './storage.mjs';

const args = process.argv.slice(2);
const command = args.shift() || 'serve';
const options = {};
while (args.length) {
  const key = args.shift();
  if (!['--port', '--public-origin', '--data-dir', '--id'].includes(key) || !args.length) {
    console.error('Usage: node gateway/cli.mjs serve|pair|devices|revoke [--port 5188] [--public-origin https://machine.tailnet.ts.net] [--data-dir PATH] [--id DEVICE_ID]');
    process.exit(1);
  }
  options[key.slice(2)] = args.shift();
}
const directory = options['data-dir'] ? resolve(options['data-dir'])
  : fileURLToPath(new URL('../.companion-runtime/', import.meta.url));

function displayPairing(pairing) {
  console.log(`Pairing code: ${pairing.code}`);
  console.log(`Single use; expires ${new Date(pairing.expiresAt).toLocaleTimeString()}. Five failed attempts invalidate it.`);
}

try {
  const store = new DeviceStore(directory);
  if (command === 'pair') {
    displayPairing(store.issuePairing());
  } else if (command === 'devices') {
    console.log(JSON.stringify(store.list(), null, 2));
  } else if (command === 'revoke') {
    if (!options.id) throw new Error('Pass --id from the devices command');
    console.log(store.revoke(options.id) ? 'Device revoked.' : 'Device ID not found.');
  } else if (command === 'serve') {
    const gateway = createGateway({ directory, port: Number(options.port || 5188),
      publicOrigin: options['public-origin'] || null,
      upstream: new DesktopFeed({ linkFile: join(homedir(), '.openwhispr', 'visualizer-link.json') }) });
    const address = await gateway.listen();
    console.log(`Companion gateway listening only at ${address.url}`);
    console.log('Desktop readbacks are retained in memory for 15 minutes. No assistant commands are accepted.');
    displayPairing(gateway.issuePairing());
    if (options['public-origin']) console.log(`Configured private origin: ${options['public-origin']} (Tailscale Serve must be configured separately).`);
    let stopping = false;
    const stop = async () => { if (stopping) return; stopping = true; await gateway.close(); };
    process.once('SIGINT', () => void stop());
    process.once('SIGTERM', () => void stop());
  } else throw new Error('Unknown command: use serve, pair, devices or revoke');
} catch (error) {
  console.error(`Companion gateway: ${error.message}`);
  process.exitCode = 1;
}
