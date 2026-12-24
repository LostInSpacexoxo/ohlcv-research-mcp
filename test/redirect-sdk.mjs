// Test-process preload. Keep real SDK URL/parameter construction, HTTP, Axios
// timeouts and response parsers. Only the destination changes.
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import axios from 'axios';

const fixture = new URL(process.env.OHLCV_FIXTURE);
if (fixture.hostname !== '127.0.0.1') throw new Error('Expected loopback fixture');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== '127.0.0.1') throw new Error('Fixture blocked an external connection');
  return connect.apply(this, args);
};
for (const client of [axios, createRequire(import.meta.url)('axios')]) {
  const http = client.getAdapter('http');
  client.defaults.adapter = config => {
    const target = new URL(client.getUri(config));
    return http({ ...config, url: fixture.origin + target.pathname + target.search,
      baseURL: undefined, params: undefined, proxy: false, maxRedirects: 0 });
  };
}
