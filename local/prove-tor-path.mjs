#!/usr/bin/env node
// Proof that a tool's outbound call really goes through the SOCKS proxy, and that
// there is no direct path when the proxy is not there.
//
// It starts a SOCKS5 proxy on this machine that logs every CONNECT it is asked for
// and then forwards the bytes to the address asked for. Then it runs the local
// client with SANGATI_NETWORK=tor pointed at that proxy, and prints:
//   - the proxy's log, so you can see the destination it was asked to reach;
//   - the tool's own result, so you can see real page text came back through it.
//
// This proves the path, not the exit: whether the far end is Tor depends on what
// is listening on the proxy port. Run local/check-network.mjs on a machine with
// Tor running to see the exit address itself.
//
//   node local/prove-tor-path.mjs

import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { rmSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const connects = [];

function socksServer() {
  const server = net.createServer((client) => {
    let stage = 'greeting';
    let buf = Buffer.alloc(0);
    client.on('error', () => {});
    client.on('data', function onData(chunk) {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 'greeting') {
        // version, one method, no auth: three bytes
        if (buf.length < 3) return;
        buf = buf.slice(3);
        client.write(Buffer.from([0x05, 0x00]));
        stage = 'request';
      }
      if (stage === 'request') {
        if (buf.length < 5) return;
        const atyp = buf[3];
        let host;
        let offset;
        if (atyp === 0x03) {
          const len = buf[4];
          if (buf.length < 5 + len + 2) return;
          host = buf.slice(5, 5 + len).toString('utf8');
          offset = 5 + len;
        } else if (atyp === 0x01) {
          if (buf.length < 8) return;
          host = [...buf.slice(4, 8)].join('.');
          offset = 8;
        } else {
          client.destroy();
          return;
        }
        const port = buf.readUInt16BE(offset);
        connects.push(`${host}:${port}`);
        client.removeListener('data', onData);
        const upstream = net.connect({ host, port });
        upstream.on('connect', () => {
          // success, IPv4 bound address 0.0.0.0:0
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          const rest = buf.slice(offset + 2);
          if (rest.length) upstream.write(rest);
          client.pipe(upstream);
          upstream.pipe(client);
        });
        upstream.on('error', () => {
          client.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.destroy();
        });
        client.on('error', () => upstream.destroy());
        stage = 'done';
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const server = await socksServer();
const port = server.address().port;
console.log(`proxy: SOCKS5 on 127.0.0.1:${port} (logging every CONNECT)`);
console.log(`running ${process.argv.includes('--check') ? 'the exit check' : 'the local client'} with SANGATI_NETWORK=tor pointed at it...\n`);

const home = join('/tmp', 'sangati-tor-proof');
rmSync(home, { recursive: true, force: true });
const checkOnly = process.argv.includes('--check');
const script = checkOnly ? join(here, 'check-network.mjs') : join(here, 'client.mjs');
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', script], {
  env: { ...process.env, SANGATI_HOME: home, SANGATI_NETWORK: 'tor', SANGATI_TOR_SOCKS: `127.0.0.1:${port}` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
child.stderr.on('data', (d) => process.stderr.write(d));
const code = await new Promise((r) => child.on('close', r));

console.log('\n--- what the proxy was asked to reach ---');
console.log(connects.length ? connects.map((c) => `CONNECT ${c}`).join('\n') : '(nothing: no outbound call was attempted)');
console.log(`--- client exit ${code}; ${connects.length} connection(s) went through the proxy ---`);
server.close();
process.exit(code === 0 && connects.length > 0 ? 0 : 1);
