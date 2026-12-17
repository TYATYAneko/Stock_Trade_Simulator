// ワールド(土地と工場)の決まりと計算。画面やデータの読み書きは app.js でする。
//
// v2.0.0 で作り直した。世界のマスは全部、1つのデータ(world/main)にまとめて入れる。
//   world/main: {
//     size: 世界の広さ(たて・よこのマスの数。最初は100。混んできたら広げる),
//     cells:   { "x_y": { o: 持ち主の uid, x, y, h: 家か, l: 工場のレベル(0 = なし) } },
//     players: { uid: { k: 名前のキー, c: [その人のマスの名前], t: 最後にさわったマス } },
//   }
//   1マス1データにすると、地図を開くたびにマスの数だけ「読み取り」が数えられてしまう。
//   1つにまとめれば、地図を開いても「1回」で済む。
//
// 自分のデータ(users/{uid})の world には、自分の土地のまとめを入れる。
//   world: { home: 家のマス, land: [家以外の自分のマス], factories: { マス: { lv, at } }, carry: [転居で持ってきた工場のレベル] }

export const START_SIZE = 100;                 // 世界のはじめの広さ
export const GROW = 20;                        // 広げるときに、たて・よこを何マスふやすか
export const GROW_AT = 0.4;                    // マスがこの割合まで埋まったら広げる
export const LAND_BASE = 600_000;              // 1マス目の土地の値段
export const LAND_STEP = 100_000;              // 土地を1マス持つごとに、次のマスがこれだけ高くなる
export const MOVE_COST = 30_000;               // 転居の値段
export const PERIOD = 12 * 60 * 60 * 1000;     // 工場のお金が入る間隔(12時間)
export const MAX_LEVEL = 5;

// 工場のレベルごとの「そのレベルにする値段」と「12時間ごとの収入」
// 払ったお金に対して、1か月でだいたい 3〜5% ぐらい入るようにしてある(元が取れるまで2年前後)。
// 株でうまくもうける人よりは少なく、何もしないよりは多い、ぐらい。レベルが上がるほど少しずつ効率が悪くなる
export const FACTORY = [
  null,
  { cost: 1_200_000, income: 1_500 }, // Lv1(建てる)
  { cost: 1_600_000, income: 2_700 }, // Lv2
  { cost: 2_000_000, income: 4_000 }, // Lv3
  { cost: 2_500_000, income: 5_500 }, // Lv4
  { cost: 3_000_000, income: 7_000 }, // Lv5
];

export const cellId = (x, y) => `${x}_${y}`;
export function parseId(id) {
  const [x, y] = id.split("_").map(Number);
  return { x, y };
}
export const inWorld = (x, y, size) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < size && y < size;

// 上下左右のとなり(世界の外は入れない)
export function neighbors(x, y, size) {
  return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([a, b]) => inWorld(a, b, size));
}

// 次の1マスの値段(家以外の土地を count マス持っているとき)
export const landPrice = (count) => LAND_BASE + LAND_STEP * count;

export const incomeOf = (lv) => FACTORY[lv]?.income || 0;

// 家を建てられるマス: だれのものでもなく、となりに少なくとも1つ空いているマスがある
//   cells … マスの名前 → マスのデータ の Map
export function canBeHome(cells, x, y, size) {
  return inWorld(x, y, size) && !cells.has(cellId(x, y)) && neighbors(x, y, size).some(([a, b]) => !cells.has(cellId(a, b)));
}

// 空いているマスを、自分が手に入れられるか(自分のマスの上下左右のとなりか)
//   返す値: null(手に入れられない) か { free: 転居で持ってきた分を無料で使えるか }
export function claimInfo(cells, uid, world, x, y, size) {
  if (!world || !inWorld(x, y, size) || cells.has(cellId(x, y))) return null;
  const next = neighbors(x, y, size).some(([a, b]) => cells.get(cellId(a, b))?.owner === uid);
  if (!next) return null;
  return { free: (world.carry?.length || 0) > 0 };
}

// 工場のお金を計算する。12時間たつごとに、そのレベルの収入が1回分たまる
//   返す値: { sum: 入るお金, factories: 受け取ったあとの工場(at を進めたもの) }
export function payout(factories, now) {
  let sum = 0;
  const next = {};
  for (const [id, f] of Object.entries(factories || {})) {
    const at = Number.isFinite(f.at) ? f.at : now; // 万一こわれていても、お金がおかしくならないように
    const n = Math.max(0, Math.floor((now - at) / PERIOD));
    sum += n * incomeOf(f.lv);
    next[id] = { lv: f.lv, at: at + n * PERIOD };
  }
  return { sum, factories: next };
}

// 12時間ごとの収入の合計
export function totalIncome(factories) {
  return Object.values(factories || {}).reduce((s, f) => s + incomeOf(f.lv), 0);
}

// 次にお金が入る時刻(工場がなければ null)
export function nextPayAt(factories) {
  const times = Object.values(factories || {}).map((f) => f.at + PERIOD);
  return times.length ? Math.min(...times) : null;
}

// 世界を広げたほうがいいか(マスが GROW_AT の割合まで埋まった)
export const shouldGrow = (count, size) => count >= size * size * GROW_AT;

// 総資産を 500万円 にそろえる(v2.0.0 のリセット)。株は減らさない。
//   cashJPY, cashUSD … 今の現金 / stockJPY … 株の価値(円に換算) / rate … 1ドルが何円か
//   返す値: { JPY: 新しい円, USD: 新しいドル }
export const RESET_TOTAL = 5_000_000;
export function resetCash(cashJPY, cashUSD, stockJPY, rate) {
  const total = cashJPY + cashUSD * rate + stockJPY;
  if (total <= RESET_TOTAL) {
    return { JPY: Math.round(cashJPY + (RESET_TOTAL - total)), USD: cashUSD };
  }
  // 多すぎるぶんは、ドルから減らす。ドルで減らしきれないときは、そのまま
  const cut = Math.min(cashUSD, (total - RESET_TOTAL) / rate);
  return { JPY: cashJPY, USD: Math.round((cashUSD - cut) * 100) / 100 };
}
