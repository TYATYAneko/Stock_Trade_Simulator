// ワールド(土地と工場)の決まりと計算。画面やデータの読み書きは app.js でする。
//
// 世界は 100 × 100 マスの平面。マスは「x_y」という名前で、cells に1マス1つずつ保存する。
//   cells/{x_y}: { owner: 持ち主の uid, key: 持ち主の名前のキー, x, y, region: 地区の番号, home: 家か, lv: 工場のレベル(0 = なし) }
// 自分のデータ(users/{uid})の world には、自分の土地のまとめを入れる。
//   world: { home: 家のマス, moves: 転居した回数, bought: お金を払って買ったマスの数,
//            freeLeft: 無料でもらえる残り, land: [家以外の自分のマス], factories: { マス: { lv, at } } }
//
// 「地区(region)」: 家を建てるたびに新しい番号になる(最初は 0、転居するたびに +1)。
//   マスを広げるときは、となりのマスの地区を受けつぐ。無料でもらうマスは「今の家の地区」のとなりだけ。

export const WORLD_SIZE = 100;                 // 世界の広さ(たて・よこのマスの数)
export const LAND_BASE = 20_000;               // 1マス目の値段
export const LAND_STEP = 5_000;                // 土地を1マス持つごとに、次のマスがこれだけ高くなる
export const MOVE_COST = 30_000;               // 転居の値段
export const PERIOD = 12 * 60 * 60 * 1000;     // 工場のお金が入る間隔(12時間)
export const MAX_LEVEL = 5;

// 工場のレベルごとの「そのレベルにする値段」と「12時間ごとの収入」
// 1つ上のレベルにするたびに、だいたい30日で元が取れるように決めてある
export const FACTORY = [
  null,
  { cost: 100_000, income: 2_000 },  // Lv1(建てる)
  { cost: 150_000, income: 4_500 },  // Lv2
  { cost: 200_000, income: 7_500 },  // Lv3
  { cost: 250_000, income: 11_000 }, // Lv4
  { cost: 300_000, income: 15_000 }, // Lv5
];

export const cellId = (x, y) => `${x}_${y}`;
export function parseId(id) {
  const [x, y] = id.split("_").map(Number);
  return { x, y };
}
export const inWorld = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < WORLD_SIZE && y < WORLD_SIZE;

// 上下左右のとなり(世界の外は入れない)
export function neighbors(x, y) {
  return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([a, b]) => inWorld(a, b));
}

// 次の1マスの値段(家以外の土地を count マス持っているとき)
export const landPrice = (count) => LAND_BASE + LAND_STEP * count;

export const incomeOf = (lv) => FACTORY[lv]?.income || 0;

// 家を建てられるマス: だれのものでもなく、となりに少なくとも1つ空いているマスがある
//   cells … マスの名前 → マスのデータ の Map
export function canBeHome(cells, x, y) {
  return inWorld(x, y) && !cells.has(cellId(x, y)) && neighbors(x, y).some(([a, b]) => !cells.has(cellId(a, b)));
}

// 空いているマスを、自分が手に入れられるか
//   free: 無料でもらえるか(今の家の地区のとなりで、無料の残りがある)
//   buy:  お金を払って買えるか(どこかの自分のマスのとなり)
//   region: そのマスがなる地区の番号
export function claimInfo(cells, uid, world, x, y) {
  if (!inWorld(x, y) || cells.has(cellId(x, y)) || !world) return null;
  const regions = neighbors(x, y)
    .map(([a, b]) => cells.get(cellId(a, b)))
    .filter((c) => c && c.owner === uid)
    .map((c) => c.region);
  if (!regions.length) return null;
  const free = world.freeLeft > 0 && regions.includes(world.moves);
  return { free, buy: true, region: regions.includes(world.moves) ? world.moves : regions[0] };
}

// 工場のお金を計算する。12時間たつごとに、そのレベルの収入が1回分たまる
//   返す値: { sum: 入るお金, factories: 受け取ったあとの工場(at を進めたもの) }
export function payout(factories, now) {
  let sum = 0;
  const next = {};
  for (const [id, f] of Object.entries(factories || {})) {
    const n = Math.max(0, Math.floor((now - f.at) / PERIOD));
    sum += n * incomeOf(f.lv);
    next[id] = { lv: f.lv, at: f.at + n * PERIOD };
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
