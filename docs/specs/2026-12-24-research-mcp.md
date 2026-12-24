# Historical market research MCP v0.1.0

## Goal

Expose keyless spot and linear perpetual candles, perpetual funding, and local SQLite research over stdio and stateless Streamable HTTP.

## Decisions

- Adapt the MIT exporter’s ten typed SDK adapters, native symbols, half-open time ranges, lossless decimal parsing and series keys. Funding applies to perpetuals only.
- Bound history calls by row, page and time budgets. Audit observation order before sorting. Describe funding annualization and missing cadence explicitly.
- Fit both series into the exporter-compatible candles and funding_rates tables. Lock and atomically replace exports within the configured directory. Execute one read-only query on an in-memory copy, with a bounded result.
- Validate HTTP Host and optional Origin on every route. Ship compiled ESM and an executable bin to support GitHub installs without lifecycle scripts.

## Acceptance and test plan

- Exercise six strict, annotated tools through real MCP client sessions on both transports. Route actual SDK requests to a loopback fixture for all ten venues and both markets.
- Verify decimals, stats, paging, repeat exports, query and path restrictions, timeouts, upstream errors, HTTP validation and process shutdown.
- Typecheck, build, run offline tests and fixture probe, and install and execute a packed tarball in a temporary project. Include an opt-in real public probe. Production APIs are outside this build’s verification scope.
- Exercise the minimum Node 20 runtime and both termination signals on both transports.
- Validate GitHub-first client configurations, registry metadata, package contents, and executable permissions.
