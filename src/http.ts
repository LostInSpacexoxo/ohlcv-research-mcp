import { createServer as createHttpServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';

function authority(host: string, port: number) {
  const name = host.includes(':') ? '[' + host + ']' : host.toLowerCase();
  return port === 80 ? name : name + ':' + port;
}

async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new RangeError('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function listen(host: string, port: number, dir: string, timeoutMs: number) {
  const http = createHttpServer(async (req, res) => {
    const address = http.address() as AddressInfo;
    const name = ['::', '0.0.0.0'].includes(host) ? req.socket.localAddress! : host;
    const allowed = authority(name, address.port);
    if (req.headers.host?.toLowerCase() !== allowed ||
        (req.headers.origin !== undefined && req.headers.origin !== 'http://' + allowed)) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === '/healthz' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"status":"ok"}');
      return;
    }
    if (req.url !== '/mcp') {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    let payload: unknown;
    try {
      payload = await body(req);
    } catch (error) {
      res.writeHead(error instanceof RangeError ? 413 : 400).end();
      return;
    }
    const server = createServer(dir, timeoutMs);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => { void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, payload);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, host, resolve);
  });
  const bound = http.address() as AddressInfo;
  console.error('Listening at http://' + authority(host, bound.port) + '/mcp');
  return async () => {
    const closed = new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    http.closeAllConnections();
    await closed;
  };
}
