// お金の貸し借り(銀行・フレンド)の計算。画面の表示とランキングの両方で使う。
//
// 利子のつき方は、銀行もフレンドも全員同じ:
//   ・借りた瞬間から「1日ごと」に利子がつく(借りたその日の分もつく)
//   ・利子にも利子がつく(複利)。n日目の返す額 = 借りた額 × (1 + 1日の金利)^n
//   ・とちゅうで一部を返すと、その時点の返す額から引いて、残りにまた利子がつく
//   ・返す期限は、借りてから30日
//
// 借金1つ分の形(loan):
//   { principal: 借りた額, rate: 1日の金利(0.001 = 0.1%), currency: "JPY" か "USD",
//     start: 借りた時刻(ミリ秒), due: 期限(ミリ秒), payments: [{ t: 返した時刻, a: 返した額 }] }

export const DAY = 24 * 60 * 60 * 1000;
export const LOAN_DAYS = 30;                 // 返す期限(借りてから何日か)
export const LOAN_TERM = LOAN_DAYS * DAY;
export const BANK = {
  rate: 0.001,          // 1日 0.1%(30日で約3%)
  limit: 10_000_000,    // 銀行から借りられるのは、返す額の合計で1000万円まで
  min: 10_000,          // 1回に借りられるのは1万円から
  currency: "JPY",
};
export const MAX_FRIEND_RATE = 0.05;  // フレンドが決められる金利は1日 0%〜5%

// 円は1円、ドルは1セント単位に丸める
export function roundIn(currency, v) {
  return currency === "USD" ? Math.round(v * 100) / 100 : Math.round(v);
}

// start から t までに、利子が何回ついたか(借りた瞬間に1回目がつく)
export function periodsAt(start, t) {
  return t < start ? 0 : Math.floor((t - start) / DAY) + 1;
}

// 時刻 t に返さないといけない額(返し終わっていれば 0)
export function owedAt(loan, t) {
  if (!loan || loan.start == null || t < loan.start) return 0;
  const grow = 1 + (loan.rate || 0);
  let balance = loan.principal;
  let applied = 0; // ここまでに計算した利子の回数
  const payments = [...(loan.payments || [])].sort((a, b) => a.t - b.t);
  for (const p of payments) {
    if (p.t > t) break;
    const n = periodsAt(loan.start, p.t);
    balance = roundIn(loan.currency, balance * grow ** (n - applied)) - p.a;
    balance = roundIn(loan.currency, balance);
    applied = n;
  }
  if (balance <= 0) return 0;
  return roundIn(loan.currency, balance * grow ** (periodsAt(loan.start, t) - applied));
}

// 期限までに(ぎりぎりで)返すときの額。借りる前の「見積もり」に使う
export function owedAtDue(principal, rate, currency) {
  return roundIn(currency, principal * (1 + rate) ** LOAN_DAYS);
}

// 返し終わっていない借金か
export const isOpen = (loan, now = Date.now()) => owedAt(loan, now) > 0;

// 期限を過ぎても返し終わっていない借金か
export const isOverdue = (loan, now = Date.now()) => loan.due != null && now > loan.due && isOpen(loan, now);

// 借金のリストの、その通貨での「返す額」の合計
export function totalOwed(debts, currency, t = Date.now()) {
  let sum = 0;
  for (const d of debts || []) if (d.currency === currency) sum += owedAt(d, t);
  return roundIn(currency, sum);
}
