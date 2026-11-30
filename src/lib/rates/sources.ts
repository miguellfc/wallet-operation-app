import { ApiError } from '@/lib/api';
import { localCurrencies } from '@/lib/local-db/currencies';

/**
 * Automatic exchange rates for the local mode, the same sources and rules as
 * the API (`wallet-operations/src/modules/exchange/providers`). Each provider
 * prices its currencies against a pivot of its own (USD or CUP), so the rate
 * of `code` against `base` (units of `code` per one `base`) is
 * `quotes[code] / quotes[base]`.
 */

export type RateSource = 'CURRENCY_API' | 'COINGECKO' | 'ELTOQUE';

export type RateCredentials = { eltoqueToken: string | null; coingeckoKey: string | null };

export const RATE_SOURCE_LABEL: Record<RateSource, string> = {
  CURRENCY_API: 'Currency API',
  COINGECKO: 'CoinGecko',
  ELTOQUE: 'elTOQUE',
};

/** Preference order when a pair has several sources: the first one is the default. */
const SOURCE_ORDER: RateSource[] = ['COINGECKO', 'CURRENCY_API', 'ELTOQUE'];

const QUOTES_TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;

const CURRENCY_API_URLS = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
  'https://latest.currency-api.pages.dev/v1/currencies/usd.json',
];
const OPEN_ER_API_URL = 'https://open.er-api.com/v6/latest/USD';
const COINGECKO_URL = 'https://api.coingecko.com/api/v3/simple/price';
const ELTOQUE_URL = 'https://tasas.eltoque.com/v1/trmi';

/** Codes the currency API doesn't publish: ISO funds, MLC and the manual-only crypto. */
const CURRENCY_API_UNSUPPORTED = new Set([
  'BOV',
  'CHE',
  'CHW',
  'CLF',
  'COU',
  'USN',
  'UYI',
  'UYW',
  'XBA',
  'XBB',
  'XBC',
  'XBD',
  'XSU',
  'XTS',
  'XUA',
  'XXX',
  'MLC',
  'EURT',
  'TPY',
]);

const COINGECKO_IDS: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  USDT: 'tether',
  USDC: 'usd-coin',
  EURC: 'euro-coin',
  BNB: 'binancecoin',
  SOL: 'solana',
  XRP: 'ripple',
  DOGE: 'dogecoin',
  TRX: 'tron',
};
const CODE_BY_COINGECKO_ID = new Map(Object.entries(COINGECKO_IDS).map(([code, id]) => [id, code]));

/** elTOQUE keys (price in CUP of one unit) mapped to the app codes. */
const ELTOQUE_KEYS: Record<string, string> = {
  USD: 'USD',
  ECU: 'EUR',
  EUR: 'EUR',
  MLC: 'MLC',
  USDT_TRC20: 'USDT',
  BTC: 'BTC',
  TRX: 'TRX',
};
const ELTOQUE_CURRENCIES = new Set(['CUP', ...Object.values(ELTOQUE_KEYS)]);

const APP_CODES = new Set(localCurrencies.map(currency => currency.code));
const CRYPTO_CODES = new Set(localCurrencies.filter(currency => currency.type === 'CRYPTO').map(currency => currency.code));

type Quotes = Map<string, number>;

const toQuote = (value: unknown) => {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : null;
};

async function getJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: controller.signal });
    if (!response.ok) throw new ApiError(response.status, 'RATE_SOURCE_FAILED');
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const coversCurrencyApi = (code: string) => APP_CODES.has(code) && !CURRENCY_API_UNSUPPORTED.has(code);
const pricedByCoinGecko = (code: string) => code in COINGECKO_IDS;

function supports(source: RateSource, code: string, base: string) {
  if (code === base) return false;
  if (source === 'CURRENCY_API') return coversCurrencyApi(code) && coversCurrencyApi(base);
  if (source === 'COINGECKO') {
    return (
      (pricedByCoinGecko(code) || pricedByCoinGecko(base)) &&
      [code, base].every(side => pricedByCoinGecko(side) || coversCurrencyApi(side))
    );
  }
  return (
    ELTOQUE_CURRENCIES.has(code) && ELTOQUE_CURRENCIES.has(base) && [code, base].some(side => side === 'CUP' || side === 'MLC')
  );
}

const enabled = (source: RateSource, credentials: RateCredentials) =>
  source === 'CURRENCY_API' || (source === 'COINGECKO' ? !!credentials.coingeckoKey : !!credentials.eltoqueToken);

export const enabledSources = (credentials: RateCredentials) => SOURCE_ORDER.filter(source => enabled(source, credentials));

export const isSourceAvailable = (source: RateSource | null, code: string, base: string, credentials: RateCredentials) =>
  !!source && enabled(source, credentials) && supports(source, code, base);

export const sourcesFor = (code: string, base: string, credentials: RateCredentials) =>
  SOURCE_ORDER.filter(source => isSourceAvailable(source, code, base, credentials));

async function currencyApiQuotes(): Promise<Quotes> {
  const fromValues = (values: Record<string, unknown>, toCode: (key: string) => string) => {
    const quotes: Quotes = new Map([['USD', 1]]);
    for (const [key, value] of Object.entries(values)) {
      const code = toCode(key);
      const quote = toQuote(value);
      if (quote && coversCurrencyApi(code)) quotes.set(code, quote);
    }
    return quotes;
  };
  for (const url of CURRENCY_API_URLS) {
    try {
      const body = await getJson<{ usd?: Record<string, unknown> }>(url);
      if (body.usd) return fromValues(body.usd, key => key.toUpperCase());
    } catch {
      // Next mirror.
    }
  }
  const body = await getJson<{ rates?: Record<string, unknown> }>(OPEN_ER_API_URL);
  if (!body.rates) throw new ApiError(502, 'RATE_SOURCE_FAILED');
  // The fallback has no crypto prices.
  return fromValues(body.rates, key => (CRYPTO_CODES.has(key) ? '' : key));
}

async function coinGeckoQuotes(key: string): Promise<Quotes> {
  const ids = Object.values(COINGECKO_IDS).join(',');
  const body = await getJson<Record<string, { usd?: unknown }>>(`${COINGECKO_URL}?ids=${ids}&vs_currencies=usd`, {
    'x-cg-demo-api-key': key,
  });
  const quotes: Quotes = new Map();
  try {
    for (const [code, quote] of await cachedQuotes('CURRENCY_API', null)) {
      if (!pricedByCoinGecko(code)) quotes.set(code, quote);
    }
  } catch {
    // Crypto against crypto or USD still works without the fiat quotes.
  }
  quotes.set('USD', 1);
  let priced = 0;
  for (const [id, price] of Object.entries(body)) {
    const code = CODE_BY_COINGECKO_ID.get(id);
    const usd = toQuote(price?.usd);
    if (code && usd) {
      quotes.set(code, 1 / usd);
      priced++;
    }
  }
  if (!priced) throw new ApiError(502, 'RATE_SOURCE_FAILED');
  return quotes;
}

async function elToqueQuotes(token: string): Promise<Quotes> {
  const body = await getJson<{ tasas?: Record<string, unknown> }>(ELTOQUE_URL, { Authorization: `Bearer ${token}` });
  if (!body.tasas) throw new ApiError(502, 'RATE_SOURCE_FAILED');
  const quotes: Quotes = new Map([['CUP', 1]]);
  for (const [key, value] of Object.entries(body.tasas)) {
    const code = ELTOQUE_KEYS[key];
    const cup = toQuote(value);
    if (code && cup && !quotes.has(code)) quotes.set(code, 1 / cup);
  }
  return quotes;
}

const cache = new Map<string, { at: number; quotes: Promise<Quotes> }>();

/** Quotes are reused for a few minutes; the cache key includes the credential. */
function cachedQuotes(source: RateSource, credential: string | null): Promise<Quotes> {
  const key = `${source}:${credential ?? ''}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < QUOTES_TTL_MS) return hit.quotes;
  const quotes =
    source === 'CURRENCY_API'
      ? currencyApiQuotes()
      : source === 'COINGECKO'
        ? coinGeckoQuotes(credential ?? '')
        : elToqueQuotes(credential ?? '');
  cache.set(key, { at: now, quotes });
  quotes.catch(() => {
    if (cache.get(key)?.quotes === quotes) cache.delete(key);
  });
  return quotes;
}

const credentialOf = (source: RateSource, credentials: RateCredentials) =>
  source === 'COINGECKO' ? credentials.coingeckoKey : source === 'ELTOQUE' ? credentials.eltoqueToken : null;

/** The rate, or `null` when the source stopped publishing one side. Throws when it can't be reached. */
export async function readRate(source: RateSource, code: string, base: string, credentials: RateCredentials) {
  if (code === base) return 1;
  const quotes = await cachedQuotes(source, credentialOf(source, credentials));
  const value = quotes.get(code);
  const pivot = quotes.get(base);
  if (!value || !pivot) return null;
  // Ten significant digits, as the API stores them.
  return Number((value / pivot).toPrecision(10));
}

/** The rate for a write, with the API error references. */
export async function requireRate(source: RateSource, code: string, base: string, credentials: RateCredentials) {
  if (!isSourceAvailable(source, code, base, credentials)) throw new ApiError(400, 'RATE_SOURCE_UNAVAILABLE');
  let rate: number | null;
  try {
    rate = await readRate(source, code, base, credentials);
  } catch {
    throw new ApiError(502, 'RATE_SOURCE_FAILED');
  }
  if (rate === null) throw new ApiError(400, 'RATE_SOURCE_UNAVAILABLE');
  return rate;
}

/** Checks a credential with a real request before it is saved. */
export async function testCredential(source: 'ELTOQUE' | 'COINGECKO', credential: string) {
  cache.delete(`${source}:${credential}`);
  await cachedQuotes(source, credential);
}
