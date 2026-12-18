// 利益ランキングの計算。円とドルで別々に計算する。
//
// 円の利益   = (今の円 + 今の日本株の価値) − (期間のはじめの円 + そのときの日本株の価値) − 期間中に外から入った円
// ドルの利益 = 同じことをドルと米国株で
//
// 「外から入った円(ドル)」は、両替で入れたぶんと、フレンドからもらったぶん(出したぶんはマイナス)。
// これを引かないと、「両替しただけ」「お金をもらっただけ」で利益が増えてしまう。
//
// 借金(v1.8.0):
//   ・借りている人: 借金(利子こみの返す額)を資産から引く。借りても資産は増えず、利子がつくほど資産が減る
//   ・貸している人: 貸したお金は「外に出たお金」として数える。返してもらったお金のうち、
//     元のお金(元金)のぶんは「外から入ったお金」、それより多いぶん(利子)だけが利益になる
//
// 期間のはじめのお金と株の数は、「取引の記録(log)」を新しい方から逆にたどって「巻きもどして」求める。
// 株の値段は、そのときの株価を使う。円とドルを混ぜないので、為替レートは使わない。
//
// log の1つ分の形:
//   { t: 時刻(ミリ秒), k: 種類, c: { JPY: 円の増減, USD: ドルの増減 }, s: 株の記号, n: 株数の増減, j: 送金の円での価値 }
//   種類 k: "buy" 買う / "sell" 売る / "fx" 両替 / "send" 送金した / "recv" 送金を受け取った
//          "borrow" 借りた / "repay" 返した / "lend" 貸した / "refund" 貸したお金が戻った / "collect" 返してもらった
//          "land" 土地を買った / "build" 工場を建てた・レベルを上げた / "factory" 工場のお金が入った / "move" 転居した
//          "gift" 管理者からお金をもらった(v2.1.0)
//   f: { 通貨: 額 } … 「外から入ったお金」として数える額(collect のときの元金のぶん)
//
// ワールド(v1.10.0):
//   土地や工場に払ったお金は「外に出たお金」として数える(買っただけで損にならないように)。
//   工場から入ったお金は「利益」、転居に払ったお金は「損」になる。

import { owedAt } from "./loans.js";

const DAY = 24 * 60 * 60 * 1000;
export const PERIODS = { week: 7 * DAY, month: 30 * DAY };
export const CURRENCIES = ["JPY", "USD"];

// 外からお金が出入りする種類(株の売り買いは「中での入れかえ」なので入らない)
// 借りる・返すは「お金が増えて、同じだけ借金も増える(減る)」ので入れない
// gift(v2.1.0)= 管理者からもらったお金。もらっただけで「利益」にならないように、ここに入れる
const FLOW_KINDS = new Set(["fx", "send", "recv", "lend", "refund", "land", "build", "gift"]);

// since(ミリ秒)の時点の、お金と株の数。あわせて、期間中に外から入ったお金(通貨ごと)も数える
export function stateAt(member, since) {
  const cash = { JPY: member.cash?.JPY || 0, USD: member.cash?.USD || 0 };
  const shares = {};
  const currencyOf = {};
  for (const [symbol, h] of Object.entries(member.holdings || {})) {
    shares[symbol] = h.shares;
    currencyOf[symbol] = h.currency;
  }
  const flow = { JPY: 0, USD: 0 };   // 外から入ったお金の合計(出たぶんはマイナス)
  const inflow = { JPY: 0, USD: 0 }; // 入ったぶんだけの合計(利益率の「元手」に使う)
  for (const e of member.log || []) {
    if (e.t < since) continue; // 期間より前の記録は巻きもどさない
    for (const [cur, d] of Object.entries(e.c || {})) {
      cash[cur] = (cash[cur] || 0) - d;
    }
    // 外から入った(出た)お金。f があればそれを、なければ種類で決める
    const f = e.f || (FLOW_KINDS.has(e.k) ? e.c : null);
    for (const [cur, d] of Object.entries(f || {})) {
      flow[cur] = (flow[cur] || 0) + d;
      if (d > 0) inflow[cur] = (inflow[cur] || 0) + d;
    }
    if (e.s) {
      shares[e.s] = (shares[e.s] || 0) - e.n;
      currencyOf[e.s] ??= Object.keys(e.c || {})[0];
    }
  }
  return { cash, shares, currencyOf, flow, inflow };
}

// 時刻 t の借金の合計(その通貨のもの)
export function debtIn(currency, debts, t) {
  let sum = 0;
  for (const d of debts || []) if (d.currency === currency) sum += owedAt(d, t);
  return sum;
}

// その通貨のお金 + その通貨の株の価値 − その通貨の借金。priceOf(記号) はその時点の値段
export function valueIn(currency, cash, shares, currencyOf, priceOf, debt = 0) {
  let total = (cash[currency] || 0) - debt;
  for (const [symbol, n] of Object.entries(shares)) {
    if (!n || currencyOf[symbol] !== currency) continue;
    const price = priceOf(symbol);
    if (price == null) return NaN; // 値段がわからない株があるときは計算できない
    total += n * price;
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

// 同じとみなす細かさ(円は1円、ドルは1セント)
const roundIn = (currency, v) => (currency === "USD" ? Math.round(v * 100) : Math.round(v));

// ランキングを作る。currency は "JPY" か "USD"
//   nowPriceOf(記号)        … 今の株価
//   pastPriceOf(記号, 時刻) … その時刻の株価
export function buildRanking(members, periodMs, currency, { nowPriceOf, pastPriceOf }, now = Date.now()) {
  const rows = members.map((m) => {
    const since = startOf(m, periodMs, now);
    const nowShares = Object.fromEntries(Object.entries(m.holdings || {}).map(([s, h]) => [s, h.shares]));
    const nowCurrency = Object.fromEntries(Object.entries(m.holdings || {}).map(([s, h]) => [s, h.currency]));
    const nowValue = valueIn(currency, { JPY: m.cash?.JPY || 0, USD: m.cash?.USD || 0 }, nowShares, nowCurrency, nowPriceOf,
      debtIn(currency, m.debts, now));
    const start = stateAt(m, since);
    const startValue = valueIn(currency, start.cash, start.shares, start.currencyOf, (s) => pastPriceOf(s, since),
      debtIn(currency, m.debts, since));
    const profit = nowValue - startValue - start.flow[currency];
    // 利益率の元手 = はじめの価値 + 期間中に入れたお金
    const base = startValue + start.inflow[currency];
    return {
      uid: m.uid,
      name: m.name,
      since,
      clipped: since > now - periodMs + 60_000, // 記録が期間の途中から始まっている
      nowValue,
      profit,
      rate: base > 0 ? profit / base : NaN,
    };
  });
  // 利益が大きい順。計算できなかった人はいちばん下
  const key = (r) => (Number.isFinite(r.profit) ? r.profit : -Infinity);
  rows.sort((a, b) => key(b) - key(a));
  rows.forEach((r, i) => {
    // 同じ利益なら同じ順位
    r.rank = i > 0 && roundIn(currency, rows[i - 1].profit) === roundIn(currency, r.profit) ? rows[i - 1].rank : i + 1;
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
