import { parse, isLosslessNumber } from 'lossless-json';
import { RestClient as Gate } from 'gateio-api';
import { SpotClient as KuSpot, FuturesClient as KuFutures } from 'kucoin-api';
import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api';
import { RestClient as Hyperliquid } from '@siebly/hyperliquid-api';
import { SpotClient as KrakenSpot, DerivativesClient } from '@siebly/kraken-api';
import { SpotClient as HtxSpot, FuturesClient as HtxFutures } from '@siebly/htx-api';
import { MainClient, USDMClient } from 'binance';
import { RestClientV5 } from 'bybit-api';
import { RestClient as Okx } from 'okx-api';
import { RestClientV3 } from 'bitget-api';

// Preserve the original JSON numeric lexemes before Axios or the SDK can round them.
// Numeric envelope status codes retain their type for SDK success/error checks.
export function parseWire(body: string) {
  if (typeof body !== 'string' || !/^\s*[\[{]/.test(body)) return body;
  return parse(body, (key, value) =>
    isLosslessNumber(value)
      ? key === 'code' || key === 'retCode'
        ? Number(value.value)
        : value.value
      : value,
  );
}
const options = { parseExceptions: false };
class HistoricalHtxSpot extends HtxSpot {
  getHistoricalCandles(params: {
    symbol: string;
    period: string;
    from: number;
    to: number;
    size: number;
  }) {
    return this.get('/market/history/candles', params) as ReturnType<HtxSpot['getKlines']>;
  }
}
// All symbols supplied to the server are native coin IDs. Avoid metadata
// lookups (and preserve the one-request page budget) for those IDs.
class NativeHyperliquid extends Hyperliquid {
  override async nameToCoin(name: string) {
    return name;
  }
}
function factories(signal: AbortSignal) {
  const network = { timeout: 15_000, maxRedirects: 0, signal, transformResponse: [parseWire] };
  return {
    gateio: () => new Gate(options, network),
    kucoinSpot: () => new KuSpot(options, network),
    kucoinPerp: () => new KuFutures(options, network),
    coinbaseSpot: () => new CBAdvancedTradeClient(options, network),
    coinbasePerp: () => new CBAdvancedTradeGlobalClient(options, network),
    hyperliquid: () => new NativeHyperliquid({}, network),
    krakenSpot: () => new KrakenSpot(options, network),
    krakenPerp: () => new DerivativesClient(options, network),
    htxSpot: () => new HistoricalHtxSpot(options, network),
    htxPerp: () => new HtxFutures(options, network),
    binanceSpot: () => new MainClient(options, network),
    binancePerp: () => new USDMClient(options, network),
    bybit: () => new RestClientV5({ parse_exceptions: false }, network),
    okx: () => new Okx({ parse_exceptions: false }, network),
    bitget: () => new RestClientV3(options, network),
  };
}
export interface Clients {
  gateio: Pick<Gate, 'getSpotCandles' | 'getFuturesCandles' | 'getFundingRates'>;
  kucoinSpot: Pick<KuSpot, 'getKlines'>;
  kucoinPerp: Pick<KuFutures, 'getKlines' | 'get'>;
  coinbaseSpot: Pick<CBAdvancedTradeClient, 'getPublicProductCandles'>;
  coinbasePerp: Pick<CBAdvancedTradeGlobalClient, 'get'>;
  hyperliquid: Pick<Hyperliquid, 'getCandles' | 'getFundingHistory'>;
  krakenSpot: Pick<KrakenSpot, 'getCandles'>;
  krakenPerp: Pick<DerivativesClient, 'getCandles' | 'getHistoricalFundingRates'>;
  htxSpot: Pick<HistoricalHtxSpot, 'getHistoricalCandles'>;
  htxPerp: Pick<HtxFutures, 'getLinearSwapKlines' | 'getMultiAssetFundingRateHistory'>;
  binanceSpot: Pick<MainClient, 'getKlines'>;
  binancePerp: Pick<USDMClient, 'getKlines' | 'getFundingRateHistory'>;
  bybit: Pick<RestClientV5, 'getKline' | 'getFundingRateHistory'>;
  okx: Pick<Okx, 'getHistoricCandles' | 'getFundingRateHistory'>;
  bitget: Pick<RestClientV3, 'getHistoryCandles' | 'getHistoryFundingRate'>;
}
export function clientPool(signal: AbortSignal) {
  const clients: Partial<Clients> = {};
  const build: { [K in keyof Clients]: () => Clients[K] } = factories(signal);
  return <K extends keyof Clients>(key: K): Clients[K] => {
    const existing = clients[key];
    if (existing) return existing;
    const instance = build[key]();
    clients[key] = instance;
    return instance;
  };
}
export type ClientPool = ReturnType<typeof clientPool>;
