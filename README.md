# ohlcv-research-mcp

Research historical spot and linear perpetual OHLCV candles and perpetual funding across ten crypto exchanges. Fetch observations through MCP, save selected series to a local SQLite file, and query that file from the same client. The server uses public market data without API keys, order placement or telemetry.

## Install and run

Use Node.js 20 or later and Git. For v0.1.0, install from GitHub while npm publication is pending. The repository includes the compiled executable.

```sh
npx -y github:LostInSpacexoxo/ohlcv-research-mcp --stdio
```

Stdio is the default. An MCP client starts the process and exchanges JSON-RPC messages over its input and output. For stateless Streamable HTTP, start a local server and point your client at `http://127.0.0.1:3000/mcp`.

```sh
npx -y github:LostInSpacexoxo/ohlcv-research-mcp --http --host 127.0.0.1 --port 3000 --db-dir ./research
curl http://127.0.0.1:3000/healthz
```

HTTP validates the Host and any supplied Origin against the listening authority. Use the same hostname and port in your client. The loopback default limits access to local clients. Anyone who can reach the HTTP server with an accepted Host can use its tools. SIGINT and SIGTERM close the transport.

`--db-dir` sets the directory for all database tools and defaults to the process working directory. Relative file names resolve there. The server creates this directory on startup. For a nested file name, create the parent directory first. Use a directory controlled by the local server operator.

### Client configuration

Merge the matching snippet into the client's MCP configuration. Each starts the GitHub version through `npx`. Append `--db-dir` and your desired directory to its argument list to share a stable location across sessions.

| Client | Configuration |
| --- | --- |
| Claude Code | [Project .mcp.json](mcp-configs/claude-code.json) |
| Claude Desktop | [claude_desktop_config.json](mcp-configs/claude-desktop.json) |
| Cursor | [Project .cursor/mcp.json](mcp-configs/cursor.json) |
| Codex | [config.toml](mcp-configs/codex.toml) |
| OpenCode | [opencode.json](mcp-configs/opencode.json) |

[server.json](server.json) contains the MCP registry identity and planned npm package coordinates for v0.1.0.

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_supported_exchanges` | `{}` | Venue IDs, SDK packages, supported markets, intervals, funding capabilities and example symbols |
| `fetch_candles` | `exchange, market, symbol, interval, start, end[, limit]` | Sorted unique `candles`, count, duplicates, outOfOrder, interior gap ranges and completion status |
| `fetch_funding_history` | `exchange, symbol, start, end[, limit]` | Sorted unique `funding` records, audit, mean/min/max fractional rates and annualized APR percent |
| `export_to_sqlite` | `path` and one or both of `candles`, `funding`. Each nested object uses the corresponding fetch arguments. | Absolute path, number of unique rows upserted per data type and the input integrity summaries |
| `query_sqlite` | `path, sql[, limit]` | Column names, row arrays and `truncated`. One read-only SELECT or WITH query, 200 rows by default, maximum 1,000 |
| `summarize_dataset` | `path` | Table names, candle and funding series with counts, minimum/maximum epoch milliseconds and interior candle gaps |

Use native symbols from the venue table below. Supply `spot` or `perp` for candle markets. Funding always uses the perpetual instrument. Time windows include `start` and exclude `end`. Bounds accept integer epoch milliseconds, ISO dates in UTC, or ISO timestamps with a timezone. Candle bounds apply to open time. Prices, volumes and funding rates are decimal strings, including values supplied as JSON numbers by the venue. Volume units follow the market.

Each fetch returns up to 500 unique observations by default, with a maximum of 5,000. The adapters page within venue limits. A row-limited result sets `complete: false` when more data may exist. For forward scans, continue with a start one millisecond after the last returned timestamp. Bitget funding scans newest first, so continue with the earliest returned funding timestamp as the exclusive end. Requests have a 100-page budget, a 15-second network timeout per page and a 45-second overall market-data deadline, configurable with `--timeout-ms`.

Audit counts cover observations at the returned timestamps. Duplicates count repeated timestamps, and outOfOrder counts adjacent decreases in the venue's delivery order. The latest delivered value wins for a duplicate timestamp. Gap ranges count missing interior slots between observations. A completed scan can have gaps or zero rows, including for unavailable history. Sparse funding series can make cadence estimates ambiguous.

Funding statistics use unique observations. Simple annualized APR in percent is the sum of rates divided by their total represented hours, multiplied by 8,760 and by 100. Hours come from supplied settlement intervals where available, otherwise from the most frequent positive observed spacing rounded to minutes. An unknown cadence gives a null APR. An empty series has null rate statistics.

### Example research session

Call `export_to_sqlite` with these arguments to save both series in one transaction.

```json
{
  "path": "btc.sqlite",
  "candles": {
    "exchange": "binance", "market": "perp", "symbol": "BTCUSDT", "interval": "1h",
    "start": "2025-01-01", "end": "2025-01-02"
  },
  "funding": {
    "exchange": "binance", "symbol": "BTCUSDT",
    "start": "2025-01-01", "end": "2025-01-02"
  }
}
```

Then call `summarize_dataset` with `{"path":"btc.sqlite"}`, or pass the following to `query_sqlite`.

```json
{
  "path": "btc.sqlite",
  "sql": "SELECT fundingTimeIso, fundingRate FROM funding_rates WHERE exchange = 'binance' AND symbol = 'BTCUSDT' ORDER BY fundingTimeMs"
}
```

## SQLite schema

sql.js uses WebAssembly and produces ordinary SQLite files. Exports lock the destination, merge observations by primary key, and atomically replace the file. Replaying a range refreshes matching values. Counts report the observations processed in that call. Dataset summaries report the persisted counts. SQLite loads a file into memory, so partition large archives by symbol or date.

| Table | Composite primary key | Other columns |
| --- | --- | --- |
| `candles` | `exchange, market, symbol, interval, openTimeMs` | `openTimeIso, open, high, low, close, volume, quoteVolume` |
| `funding_rates` | `exchange, symbol, fundingTimeMs` | `fundingTimeIso, fundingRate, fundingIntervalHours, markPrice` |

Millisecond timestamps are INTEGER, fundingIntervalHours is REAL, and all other columns are TEXT. The optional columns are quoteVolume, fundingIntervalHours and markPrice. Cast decimal text explicitly for SQLite numeric operations. The two tables use the [ohlcv-funding-exporter](https://github.com/LostInSpacexoxo/ohlcv-funding-exporter) layout. Queries run in a separate worker on a read-only in-memory copy with a five-second execution budget.

## Exchanges and SDKs

The server uses the Siebly SDKs because they provide typed REST clients, consistent error handling, and exchange-specific public market methods out of the box. All ten adapters expose `1m`, `5m`, `15m`, `1h`, `4h` and `1d`.

| Exchange ID | Spot example | Linear perpetual example | npm | GitHub |
| --- | --- | --- | --- | --- |
| gateio | BTC_USDT | BTC_USDT | [gateio-api 1.8.0](https://www.npmjs.com/package/gateio-api/v/1.8.0) | [GitHub](https://github.com/sieblyio/gateio-api) |
| kucoin | BTC-USDT | XBTUSDTM | [kucoin-api 2.8.0](https://www.npmjs.com/package/kucoin-api/v/2.8.0) | [GitHub](https://github.com/sieblyio/kucoin-api) |
| coinbase | BTC-USD | BTC_USDC-PERPETUAL | [coinbase-api 1.5.0](https://www.npmjs.com/package/coinbase-api/v/1.5.0) | [GitHub](https://github.com/sieblyio/coinbase-api) |
| hyperliquid | @107 | BTC | [@siebly/hyperliquid-api 1.1.0](https://www.npmjs.com/package/@siebly/hyperliquid-api/v/1.1.0) | [GitHub](https://github.com/sieblyio/hyperliquid-api) |
| kraken | XBTUSD | PF_XBTUSD | [@siebly/kraken-api 1.3.0](https://www.npmjs.com/package/@siebly/kraken-api/v/1.3.0) | [GitHub](https://github.com/sieblyio/kraken-api) |
| htx | btcusdt | BTC-USDT | [@siebly/htx-api 1.2.0](https://www.npmjs.com/package/@siebly/htx-api/v/1.2.0) | [GitHub](https://github.com/sieblyio/htx-api) |
| binance | BTCUSDT | BTCUSDT | [binance 3.8.0](https://www.npmjs.com/package/binance/v/3.8.0) | [GitHub](https://github.com/sieblyio/binance) |
| bybit | BTCUSDT | BTCUSDT | [bybit-api 4.10.1](https://www.npmjs.com/package/bybit-api/v/4.10.1) | [GitHub](https://github.com/sieblyio/bybit-api) |
| okx | BTC-USDT | BTC-USDT-SWAP | [okx-api 3.3.1](https://www.npmjs.com/package/okx-api/v/3.3.1) | [GitHub](https://github.com/sieblyio/okx-api) |
| bitget | BTCUSDT | BTCUSDT | [bitget-api 3.4.0](https://www.npmjs.com/package/bitget-api/v/3.4.0) | [GitHub](https://github.com/sieblyio/bitget-api) |

Coinbase uses Advanced Trade for spot and the Global derivatives gateway for perpetual candles and funding. Four-hour Coinbase candles combine complete, UTC-aligned groups of four hourly observations. Hyperliquid spot accepts native coin IDs. Retained history depends on the venue, including the recent spot OHLC window at Kraken, the latest 5,000 candles per interval at Hyperliquid, and the 100-page funding history limit at Bitget. [Kraken OHLC history](https://docs.kraken.com/exchange/guides/general/historical-data) · [Hyperliquid candle snapshots](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [Bitget funding history](https://www.bitget.com/legacy-docs/uta/public/Get-History-Funding-Rate)

## Development

```sh
git clone https://github.com/LostInSpacexoxo/ohlcv-research-mcp.git
cd ohlcv-research-mcp
npm ci
npm run typecheck
npm run build
npm test
npm run test:live -- --fixture
npm run verify:package
```

The test suite and fixture probe run real MCP clients and real SDK HTTP requests against a loopback server. Package verification installs a tarball in a temporary project and opens an installed CLI session. To opt in to a probe against real public market endpoints over both transports, run `npm run test:live`. Each venue, market and funding result is reported individually.

## Verified live output

Captured 2026-12-24 with no API keys against public exchange endpoints:

- `npm run test:live` — `60 passed, 0 failed (public markets)` across all 10 exchanges (`gateio`, `kucoin`, `coinbase`, `hyperliquid`, `kraken`, `htx`, `binance`, `bybit`, `okx`, `bitget`) × spot candles, perpetual candles, and funding history over both stdio and Streamable HTTP.
- Live stdio MCP session (`export_to_sqlite` → `summarize_dataset` → `query_sqlite`):

```json
{
  "export": {
    "counts": { "candles": 24, "funding": 4 },
    "funding": { "meanRate": "0.00024575", "annualizedAprPercent": "26.909625" }
  },
  "query": {
    "columns": ["exchange", "market", "symbol", "rows", "min_close", "max_close"],
    "rows": [["gateio", "spot", "BTC_USDT", 24, "46596.2", "48756.4"]],
    "truncated": false
  }
}
```

[MIT license](LICENSE)
