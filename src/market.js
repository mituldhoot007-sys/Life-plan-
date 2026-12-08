// Generated from app/api/market/[kind]/route.ts — live prices, exchange rates and the UK rates overview.
let marketEnv = {};
export function setMarketEnv(env) { marketEnv = env || {}; }
const endpointByKind = {
    price: "price",
    quote: "quote",
    history: "time_series",
    search: "symbol_search",
    "fund-composition": "mutual_funds/world/composition",
    "etf-composition": "etfs/world/composition",
};
const allowedQueryKeys = new Set([
    "symbol",
    "exchange",
    "country",
    "outputsize",
    "interval",
    "start_date",
    "end_date",
    "order",
    "timezone",
    "format",
]);
const cacheSecondsByKind = {
    price: 300,
    quote: 300,
    history: 43_200,
    search: 86_400,
    "fund-composition": 86_400,
    "etf-composition": 86_400,
};
// Simple per-isolate limiter. It stops casual scripts from draining the
// Twelve Data quota; the same-origin check below stops other websites.
const RATE_LIMIT_PER_MINUTE = 60;
const requestLog = new Map();
function rateLimited(request) {
    const ip = request.headers.get("cf-connecting-ip") ||
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "unknown";
    const now = Date.now();
    const recent = (requestLog.get(ip) || []).filter((time) => now - time < 60_000);
    recent.push(now);
    requestLog.set(ip, recent);
    if (requestLog.size > 5_000)
        requestLog.clear();
    return recent.length > RATE_LIMIT_PER_MINUTE;
}
function isSameOriginRequest(request) {
    const site = request.headers.get("sec-fetch-site");
    if (site)
        return site === "same-origin";
    const source = request.headers.get("origin") || request.headers.get("referer");
    if (!source)
        return false;
    try {
        return new URL(source).origin === new URL(request.url).origin;
    }
    catch {
        return false;
    }
}
function edgeCache() {
    const store = globalThis.caches;
    return store?.default ?? null;
}
function json(body, status = 200, cacheSeconds = 0) {
    return Response.json(body, {
        status,
        headers: {
            "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    });
}
const FX_SOURCES = [
    "https://api.frankfurter.dev/v1/latest?base=GBP&symbols=USD,EUR",
    "https://api.frankfurter.app/latest?from=GBP&to=USD,EUR",
];
function saneRate(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0.5 && n < 3 ? n : null;
}
// Free, keyless European Central Bank reference rates (published once each
// working day). Used to convert USD and EUR holdings into pounds.
async function liveExchangeRates(request) {
    if (!isSameOriginRequest(request)) {
        return json({ error: "Exchange rates are only available from the LifePlan website." }, 403);
    }
    if (rateLimited(request)) {
        return json({ error: "Too many requests. Wait a minute and try again." }, 429);
    }
    const cacheKey = new Request("https://market-cache.lifeplan.internal/fx/gbp");
    const cache = edgeCache();
    if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit)
            return hit;
    }
    for (const source of FX_SOURCES) {
        try {
            const response = await fetch(source, {
                headers: { Accept: "application/json" },
                cache: "no-store",
                signal: AbortSignal.timeout(8_000),
            });
            if (!response.ok)
                continue;
            const data = (await response.json().catch(() => null));
            const usd = saneRate(data?.rates?.USD);
            const eur = saneRate(data?.rates?.EUR);
            if (!usd || !eur)
                continue;
            const body = {
                base: "GBP",
                date: typeof data?.date === "string" ? data.date.slice(0, 10) : "",
                rates: { USD: usd, EUR: eur },
                source: "European Central Bank reference rates",
            };
            const result = json(body, 200, 21_600);
            if (cache)
                await cache.put(cacheKey, result.clone());
            return result;
        }
        catch {
            // try the next source
        }
    }
    return json({ error: "Live exchange rates are temporarily unavailable." }, 502);
}
// ---------------------------------------------------------------- Alpha Vantage (free key) fallback
// Used when TWELVE_DATA_API_KEY is not set but ALPHA_VANTAGE_API_KEY is. The free
// Alpha Vantage plan allows about 25 requests a day and covers London (.LON) listings,
// so responses are cached for longer. Responses are reshaped to the Twelve Data
// format the page already understands.
// The free plan allows 25 requests a day and its prices are end-of-day, so cache generously.
const AV_CACHE_SECONDS = { price: 21_600, quote: 43_200, history: 86_400, search: 604_800 };
function avSymbol(symbol, exchange) {
    const s = symbol.trim().toUpperCase();
    if (!s)
        return "";
    if (s.includes("."))
        return s.replace(/\.L$/, ".LON");
    if (/^(LSE|XLON|LON|AIM)$/i.test(exchange))
        return `${s}.LON`;
    return s;
}
async function alphaVantage(kind, params, apiKey) {
    const upstream = new URL("https://www.alphavantage.co/query");
    const symbol = avSymbol(params.get("symbol") || "", params.get("exchange") || "");
    if (kind === "price" || kind === "quote") {
        upstream.searchParams.set("function", "GLOBAL_QUOTE");
        upstream.searchParams.set("symbol", symbol);
    }
    else if (kind === "history") {
        upstream.searchParams.set("function", "TIME_SERIES_WEEKLY");
        upstream.searchParams.set("symbol", symbol);
    }
    else if (kind === "search") {
        upstream.searchParams.set("function", "SYMBOL_SEARCH");
        upstream.searchParams.set("keywords", (params.get("symbol") || "").trim());
    }
    else {
        return json({
            error: "Fund and ETF look-through needs Twelve Data.",
            message: "Look-through isn't available with Alpha Vantage. Enter the fund's split yourself.",
        }, 503);
    }
    if (!symbol && kind !== "search")
        return json({ error: "A ticker is required." }, 400);
    const cacheSeconds = AV_CACHE_SECONDS[kind] ?? 900;
    const cacheKey = new Request(`https://market-cache.lifeplan.internal/av/${upstream.searchParams}`);
    const cache = edgeCache();
    if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit)
            return hit;
    }
    upstream.searchParams.set("apikey", apiKey);
    let data = null;
    try {
        const response = await fetch(upstream, {
            headers: { Accept: "application/json" },
            cache: "no-store",
            signal: AbortSignal.timeout(12_000),
        });
        data = (await response.json().catch(() => null));
        if (!response.ok || !data)
            return json({ error: "Alpha Vantage is temporarily unavailable." }, 502);
    }
    catch {
        return json({ error: "Alpha Vantage could not be reached.", message: "Live pricing is temporarily unavailable." }, 502);
    }
    const limit = data["Note"] || data["Information"];
    if (limit) {
        return json({ error: "Daily limit reached.", message: "The free Alpha Vantage limit (about 25 requests a day) has been reached. Try again tomorrow." }, 429);
    }
    if (data["Error Message"])
        return json({ error: "Ticker not found.", message: `Alpha Vantage doesn't recognise ${symbol}.` }, 404);
    let body;
    if (kind === "price" || kind === "quote") {
        const q = (data["Global Quote"] || {});
        const price = Number(q["05. price"]);
        if (!(price > 0))
            return json({ error: "No price returned.", message: `No current price for ${symbol}.` }, 404);
        body = {
            symbol,
            price: String(price),
            close: String(price),
            change_percent: q["10. change percent"] || "",
            percent_change: String(q["10. change percent"] || "").replace("%", ""),
            latest_trading_day: q["07. latest trading day"] || "",
            // London listings trade in pounds or pence; the page takes the unit from symbol search.
            currency: "",
            provider: "Alpha Vantage",
        };
    }
    else if (kind === "history") {
        const series = (data["Weekly Time Series"] || {});
        const size = Math.min(1000, Math.max(1, Number(params.get("outputsize")) || 300));
        const values = Object.entries(series)
            .map(([datetime, row]) => ({ datetime, close: row["4. close"] }))
            .sort((a, b) => a.datetime.localeCompare(b.datetime))
            .slice(-size);
        if (!values.length)
            return json({ error: "No history returned.", message: `No price history for ${symbol}.` }, 404);
        body = { meta: { symbol, provider: "Alpha Vantage" }, values };
    }
    else {
        const matches = (data["bestMatches"] || []);
        body = {
            data: matches.map((m) => {
                const region = m["4. region"] || "";
                const uk = /United Kingdom/i.test(region);
                return {
                    symbol: m["1. symbol"],
                    instrument_name: m["2. name"],
                    instrument_type: m["3. type"],
                    country: region,
                    exchange: uk ? "LSE" : region,
                    currency: m["8. currency"] || (uk ? "GBX" : ""),
                };
            }),
        };
    }
    const result = json(body, 200, cacheSeconds);
    if (cache)
        await cache.put(cacheKey, result.clone());
    return result;
}
async function bankRate() {
    const url = "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom=01/Jan/2024&Dateto=now&SeriesCodes=IUDBEDR&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N";
    const response = await fetch(url, {
        headers: { Accept: "text/csv", "User-Agent": "Mozilla/5.0 (LifePlan Studio)" },
        signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok)
        return undefined;
    const rows = (await response.text())
        .trim()
        .split(/\r?\n/)
        .map((line) => line.split(","))
        .filter((cells) => cells.length >= 2 && Number.isFinite(Number(cells[1])));
    const last = rows.at(-1);
    if (!last)
        return undefined;
    const value = Number(last[1]);
    if (!(value >= 0 && value < 20))
        return undefined;
    return { value, date: last[0].trim(), source: "Bank of England" };
}
async function cpiRate() {
    const response = await fetch("https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/d7g7/mm23/data", {
        headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (LifePlan Studio)" },
        signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok)
        return undefined;
    const data = (await response.json().catch(() => null));
    const last = data?.months?.filter((m) => Number.isFinite(Number(m.value)) && m.value !== "").at(-1);
    if (!last)
        return undefined;
    return { value: Number(last.value), period: String(last.date || ""), source: "Office for National Statistics" };
}
async function marketOverview(request) {
    if (!isSameOriginRequest(request))
        return json({ error: "Only available from the LifePlan website." }, 403);
    if (rateLimited(request))
        return json({ error: "Too many requests. Wait a minute and try again." }, 429);
    const cacheKey = new Request("https://market-cache.lifeplan.internal/overview/v1");
    const cache = edgeCache();
    if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit)
            return hit;
    }
    const body = { updated: new Date().toISOString() };
    const [rate, cpi, fx] = await Promise.allSettled([
        bankRate(),
        cpiRate(),
        liveExchangeRates(request).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (rate.status === "fulfilled" && rate.value)
        body.bankRate = rate.value;
    if (cpi.status === "fulfilled" && cpi.value)
        body.cpi = cpi.value;
    if (fx.status === "fulfilled" && fx.value?.rates) {
        body.fx = { USD: fx.value.rates.USD, EUR: fx.value.rates.EUR, date: fx.value.date, source: fx.value.source };
    }
    const result = json(body, 200, 3_600);
    if (cache && (body.bankRate || body.cpi || body.fx))
        await cache.put(cacheKey, result.clone());
    return result;
}
export async function GET(request) {
    const requestUrl = new URL(request.url);
    const kind = decodeURIComponent(requestUrl.pathname.split("/").filter(Boolean).at(-1) || "");
    const apiKey = marketEnv.TWELVE_DATA_API_KEY?.trim();
    const avKey = marketEnv.ALPHA_VANTAGE_API_KEY?.trim();
    if (kind === "status") {
        return json({
            configured: Boolean(apiKey || avKey),
            provider: apiKey ? "Twelve Data" : avKey ? "Alpha Vantage" : "",
            lookThrough: Boolean(apiKey),
        });
    }
    if (kind === "fx") {
        return liveExchangeRates(request);
    }
    if (kind === "overview") {
        return marketOverview(request);
    }
    const endpoint = endpointByKind[kind];
    if (!endpoint) {
        return json({ error: "Unsupported market-data request." }, 404);
    }
    if (!isSameOriginRequest(request)) {
        return json({ error: "Market data is only available from the LifePlan website." }, 403);
    }
    if (rateLimited(request)) {
        return json({ error: "Too many market-data requests. Wait a minute and try again." }, 429);
    }
    if (!apiKey && avKey) {
        return alphaVantage(kind, requestUrl.searchParams, avKey);
    }
    if (!apiKey) {
        return json({
            error: "Market pricing is not configured on this website.",
            message: "Market pricing is not configured yet. CSV and manually entered values still work.",
        }, 503);
    }
    const upstream = new URL(`https://api.twelvedata.com/${endpoint}`);
    for (const [key, value] of requestUrl.searchParams) {
        if (allowedQueryKeys.has(key) && value)
            upstream.searchParams.set(key, value);
    }
    upstream.searchParams.sort();
    const cacheSeconds = cacheSecondsByKind[kind] ?? 0;
    const cacheKey = new Request(`https://market-cache.lifeplan.internal/${endpoint}?${upstream.searchParams}`);
    const cache = edgeCache();
    if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit)
            return hit;
    }
    upstream.searchParams.set("apikey", apiKey);
    try {
        const response = await fetch(upstream, {
            headers: { Accept: "application/json" },
            cache: "no-store",
            signal: AbortSignal.timeout(12_000),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) {
            return json({ error: "The market-data provider is temporarily unavailable." }, response.status >= 400 && response.status < 600 ? response.status : 502);
        }
        if (data && typeof data === "object" && "status" in data && data.status === "error") {
            return json(data);
        }
        const result = json(data, 200, cacheSeconds);
        if (cache && cacheSeconds > 0)
            await cache.put(cacheKey, result.clone());
        return result;
    }
    catch {
        return json({
            error: "The market-data provider could not be reached.",
            message: "Live pricing is temporarily unavailable. CSV and manually entered values are unchanged.",
        }, 502);
    }
}
