// 株価の中継サーバー(Cloudflare Worker)
// ブラウザからは Yahoo Finance に直接アクセスできないので、ここが代わりに取ってきて返す。
//
//   GET /search?q=apple             → 銘柄を検索
//   GET /quote?symbols=AAPL,7203.T  → 株価を取得(為替レートは "JPY=X" = 1ドルが何円か)
//   GET /chart?symbol=AAPL&range=1d → 1つの銘柄のくわしい情報と、グラフ用の値段の流れ
//                                     (range は 1d / 5d / 1mo / 6mo / 1y / 5y)
//   POST /admin/password            → 管理者が、ユーザーのパスワードを変える(v2.2.0)
//                                     ヘッダー Authorization: Bearer <管理者の ID トークン>
//                                     中身 { uid, password }

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// Yahoo はブラウザっぽくないアクセスを断ることがあるので、ブラウザのふりをする
const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0" };

const MAX_SYMBOLS = 20;
const SYMBOL_PATTERN = /^[A-Za-z0-9.\-=^]{1,15}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=15",
    },
  });
}

// 日本株(末尾が .T)か米国株(記号に . や = が無い)だけを残す
function isSupportedSymbol(symbol) {
  return symbol.endsWith(".T") || /^[A-Z][A-Z\-]*$/.test(symbol);
}

async function search(q) {
  q = q.trim();
  if (!q || q.length > 50) return [];

  const url = "https://query2.finance.yahoo.com/v1/finance/search?" +
    new URLSearchParams({ q, quotesCount: "15", newsCount: "0", listsCount: "0" });
  const res = await fetch(url, { headers: YAHOO_HEADERS });
  if (res.status === 400) return []; // 日本語などで検索すると Yahoo は 400 を返す
  if (!res.ok) throw new Error("yahoo search " + res.status);
  const data = await res.json();

  const results = (data.quotes || [])
    .filter((x) => (x.quoteType === "EQUITY" || x.quoteType === "ETF") && isSupportedSymbol(x.symbol))
    .map((x) => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol }));

  // 「7203」のような日本株のコードで検索されたら、7203.T も候補に入れる
  if (/^[0-9][0-9A-Z]{3}$/i.test(q)) {
    const code = q.toUpperCase() + ".T";
    if (!results.some((r) => r.symbol === code)) results.unshift({ symbol: code, name: code });
  }
  return results.slice(0, 15);
}

async function quoteOne(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`;
  const res = await fetch(url, { headers: YAHOO_HEADERS });
  if (!res.ok) return { symbol, error: "not_found" };
  const meta = (await res.json()).chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number") return { symbol, error: "not_found" };
  return {
    symbol,
    name: meta.longName || meta.shortName || symbol,
    price: meta.regularMarketPrice,
    previousClose: meta.chartPreviousClose ?? meta.previousClose ?? null,
    currency: meta.currency,
    exchange: meta.fullExchangeName || meta.exchangeName || "",
    time: meta.regularMarketTime, // 最後に取引された時刻(秒)
  };
}

// グラフの期間ごとに、どのくらいの間隔で値段を取るか
const CHART_RANGES = {
  "1d": "5m",    // 1日   → 5分ごと
  "5d": "15m",   // 5日   → 15分ごと
  "1mo": "1d",   // 1か月 → 1日ごと
  "6mo": "1d",   // 6か月 → 1日ごと
  "1y": "1d",    // 1年   → 1日ごと
  "5y": "1wk",   // 5年   → 1週間ごと
};

async function yahooChart(symbol, range, interval) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?` +
    new URLSearchParams({ range, interval });
  const res = await fetch(url, { headers: YAHOO_HEADERS });
  if (!res.ok) return null;
  return (await res.json()).chart?.result?.[0] || null;
}

// 1つの銘柄の、くわしい情報とグラフ用の値段の流れ
async function chart(symbol, range) {
  if (!SYMBOL_PATTERN.test(symbol) || !CHART_RANGES[range]) return json({ error: "bad_request" }, 400);

  // くわしい情報(始値・前日終値など)は「今日1日」のデータから取るので、期間が1日でなければ両方取る
  const [main, today] = await Promise.all([
    yahooChart(symbol, range, CHART_RANGES[range]),
    range === "1d" ? null : yahooChart(symbol, "1d", "5m"),
  ]);
  const day = today || main;
  const meta = main?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number") return json({ symbol, error: "not_found" }, 404);

  const t = main.timestamp || [];
  const close = main.indicators?.quote?.[0]?.close || [];
  const points = [];
  for (let i = 0; i < t.length; i++) {
    if (typeof close[i] === "number") points.push([t[i], close[i]]); // 値段が無い時間はとばす
  }
  const dayOpen = (day?.indicators?.quote?.[0]?.open || []).find((x) => typeof x === "number") ?? null;

  return json({
    symbol,
    name: meta.longName || meta.shortName || symbol,
    currency: meta.currency,
    exchange: meta.fullExchangeName || meta.exchangeName || "",
    timezone: meta.exchangeTimezoneName || "",
    price: meta.regularMarketPrice,
    previousClose: day?.meta?.previousClose ?? day?.meta?.chartPreviousClose ?? null,
    open: dayOpen,
    dayHigh: meta.regularMarketDayHigh ?? null,
    dayLow: meta.regularMarketDayLow ?? null,
    volume: meta.regularMarketVolume ?? null,
    yearHigh: meta.fiftyTwoWeekHigh ?? null,
    yearLow: meta.fiftyTwoWeekLow ?? null,
    time: meta.regularMarketTime,
    marketStart: meta.currentTradingPeriod?.regular?.start ?? null,
    marketEnd: meta.currentTradingPeriod?.regular?.end ?? null,
    range,
    points,
  });
}

async function quotes(symbolsParam) {
  const symbols = [...new Set(symbolsParam.split(",").map((s) => s.trim()).filter(Boolean))];
  if (symbols.length > MAX_SYMBOLS || !symbols.every((s) => SYMBOL_PATTERN.test(s))) {
    return json({ error: "bad_symbols" }, 400);
  }
  return json(await Promise.all(symbols.map(quoteOne)));
}

// ===== 管理者: パスワードを変える(v2.2.0) =====
//
// ログインのしくみ(Firebase Authentication)のパスワードは、ふつうは本人しか変えられない。
// 「サービスアカウント」という特別な鍵があれば、サーバーからだれのパスワードでも変えられる。
// その鍵は秘密なので、ブラウザには置かず、ここ(中継サーバー)の秘密の場所(env.FIREBASE_SA)にだけ置く。
//
// 流れ:
//   1. たのんできた人の ID トークン(Firebase が出した「この人は○○です」という証明書)を Firebase に見せて、
//      本当に管理者かどうか確かめる
//   2. サービスアカウントの鍵で署名した「入場券」(JWT)を Google に出して、作業用のトークンをもらう
//   3. そのトークンで、ユーザーのパスワードを変える

const UID_PATTERN = /^[A-Za-z0-9]{1,128}$/;

function adminJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// バイト列を、URL に使える Base64 にする(JWT で使う形)
function base64url(bytes) {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// 1. たのんできた人が管理者か(ID トークンを Firebase に見せて、メールアドレスを教えてもらう)
async function isAdminToken(idToken, env) {
  if (!idToken) return false;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) return false; // にせもの・期限切れのトークン
  const user = (await res.json()).users?.[0];
  return !!user && user.email === env.ADMIN_EMAIL && !user.disabled;
}

// 2. サービスアカウントの鍵で、Google の作業用トークンをもらう
async function googleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const text = (obj) => base64url(new TextEncoder().encode(JSON.stringify(obj)));
  const unsigned = text({ alg: "RS256", typ: "JWT" }) + "." + text({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + base64url(signature) }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error("google token " + res.status);
  return data.access_token;
}

async function adminSetPassword(request, env) {
  if (!env.FIREBASE_SA || !env.FIREBASE_API_KEY || !env.ADMIN_EMAIL) return adminJson({ error: "not_configured" }, 501);
  const idToken = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!(await isAdminToken(idToken, env))) return adminJson({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const uid = body?.uid, password = body?.password;
  if (typeof uid !== "string" || !UID_PATTERN.test(uid) || typeof password !== "string" || password.length < 6 || password.length > 128) {
    return adminJson({ error: "bad_request" }, 400);
  }

  const token = await googleAccessToken(JSON.parse(env.FIREBASE_SA));
  // 3. パスワードを変える
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT}/accounts:update`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ localId: uid, password }),
  });
  if (!res.ok) {
    const detail = await res.text();
    if (detail.includes("USER_NOT_FOUND")) return adminJson({ error: "user_not_found" }, 404);
    return adminJson({ error: "upstream_error", detail: detail.slice(0, 200) }, 502);
  }
  return adminJson({ ok: true });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });

    const url = new URL(request.url);
    if (url.pathname === "/admin/password") {
      if (request.method !== "POST") return adminJson({ error: "method_not_allowed" }, 405);
      try {
        return await adminSetPassword(request, env);
      } catch (err) {
        return adminJson({ error: "upstream_error", detail: String(err.message || err) }, 502);
      }
    }
    try {
      if (url.pathname === "/search") return json(await search(url.searchParams.get("q") || ""));
      if (url.pathname === "/quote") return await quotes(url.searchParams.get("symbols") || "");
      if (url.pathname === "/chart") {
        return await chart(url.searchParams.get("symbol") || "", url.searchParams.get("range") || "1d");
      }
      return json({ error: "not_found" }, 404);
    } catch (err) {
      return json({ error: "upstream_error", detail: String(err.message || err) }, 502);
    }
  },
};
