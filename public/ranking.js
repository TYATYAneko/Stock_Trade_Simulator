// 利益ランキングの計算。
//
// 「期間の利益」= 今の総資産 − 期間のはじめの総資産 − 期間中にフレンドからもらった(あげた)お金
//
// 期間のはじめの総資産は、「取引の記録(log)」を新しい方から逆にたどって、
// そのときのお金と株の数を「巻きもどして」求める。値段は、そのときの株価と為替レートを使う。
//
// log の1つ分の形:
//   { t: 時刻(ミリ秒), k: 種類, c: { JPY: 円の増減, USD: ドルの増減 }, s: 株の記号, n: 株数の増減, j: 送金の円での価値 }
//   種類 k: "buy" 買う / "sell" 売る / "fx" 両替 / "send" 送金した / "recv" 送金を受け取った

const DAY = 24 * 60 * 60 * 1000;
export const PERIODS = { week: 7 * DAY, month: 30 * DAY };

// since(ミリ秒)の時点の、お金と株の数を求める
export function stateAt(member, since) {
  const cash = { JPY: member.cash?.JPY || 0, USD: member.cash?.USD || 0 };
  const shares = {};
  const currencyOf = {};
  for (const [symbol, h] of Object.entries(member.holdings || {})) {
    shares[symbol] = h.shares;
    currencyOf[symbol] = h.currency;
  }
  let gift = 0; // 期間中にもらったお金(あげたお金はマイナス)。円で数える
  for (const e of member.log || []) {
    if (e.t < since) continue; // 期間より前の記録は巻きもどさない
    for (const [cur, d] of Object.entries(e.c || {})) cash[cur] = (cash[cur] || 0) - d;
    if (e.s) {
      shares[e.s] = (shares[e.s] || 0) - e.n;
      currencyOf[e.s] ??= Object.keys(e.c || {})[0];
    }
    if (e.j) gift += e.j;
  }
  return { cash, shares, currencyOf, gift };
}

// 円にそろえた総資産。priceOf(記号) と fx(1ドルが何円か)はその時点のもの
export function valueInYen(cash, shares, currencyOf, priceOf, fx) {
  let total = cash.JPY + cash.USD * fx;
  for (const [symbol, n] of Object.entries(shares)) {
    if (!n) continue;
    const price = priceOf(symbol);
    if (price == null) return NaN; // 値段がわからない株があるときは計算できない
    total += n * price * (currencyOf[symbol] === "USD" ? fx : 1);
  }
  return total;
}

// 期間のはじめに持っていた株(値段を調べる必要がある株)の一覧
export function symbolsAtStart(members, periodMs, now = Date.now()) {
  const set = new Set();
  for (const m of members) {
    const { shares } = stateAt(m, startOf(m, periodMs, now));
    for (const [s, n] of Object.entries(shares)) if (n) set.add(s);
  }
  return [...set];
}

// その人の期間のはじめ。記録を始めた時刻(logSince)より前にはさかのぼれない
export function startOf(member, periodMs, now = Date.now()) {
  return Math.max(now - periodMs, member.logSince || 0);
}

// ランキングを作る。
//   nowPriceOf(記号)        … 今の株価
//   fxNow                   … 今の為替レート
//   pastPriceOf(記号, 時刻) … その時刻の株価
//   pastFx(時刻)            … その時刻の為替レート
export function buildRanking(members, periodMs, { nowPriceOf, fxNow, pastPriceOf, pastFx }, now = Date.now()) {
  const rows = members.map((m) => {
    const since = startOf(m, periodMs, now);
    const nowShares = Object.fromEntries(Object.entries(m.holdings || {}).map(([s, h]) => [s, h.shares]));
    const nowCurrency = Object.fromEntries(Object.entries(m.holdings || {}).map(([s, h]) => [s, h.currency]));
    const nowValue = valueInYen({ JPY: m.cash?.JPY || 0, USD: m.cash?.USD || 0 }, nowShares, nowCurrency, nowPriceOf, fxNow);
    const start = stateAt(m, since);
    const startValue = valueInYen(start.cash, start.shares, start.currencyOf, (s) => pastPriceOf(s, since), pastFx(since));
    const profit = nowValue - startValue - start.gift;
    return {
      uid: m.uid,
      name: m.name,
      since,
      clipped: since > now - periodMs + 60_000, // 記録が期間の途中から始まっている
      nowValue,
      profit,
      rate: startValue > 0 ? profit / startValue : NaN,
    };
  });
  // 利益が大きい順。計算できなかった人はいちばん下
  rows.sort((a, b) => (Number.isFinite(b.profit) ? b.profit : -Infinity) - (Number.isFinite(a.profit) ? a.profit : -Infinity));
  rows.forEach((r, i) => {
    // 同じ利益なら同じ順位
    r.rank = i > 0 && Math.round(rows[i - 1].profit) === Math.round(r.profit) ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

// 値段の流れ [[時刻(秒), 値段], ...] から、その時刻(ミリ秒)の値段をさがす(その時刻より前で、いちばん新しい値段)
export function priceAtTime(points, ms) {
  if (!points?.length) return null;
  const sec = ms / 1000;
  let found = points[0][1];
  for (const [t, v] of points) {
    if (t > sec) break;
    found = v;
  }
  return found;
}
