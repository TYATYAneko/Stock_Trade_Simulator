// 株価の折れ線グラフを、SVG(線や文字で絵をかく HTML のしくみ)で自分でかく。
// 使い方:  const chart = createChart(箱, { format: お金を文字にする関数 });
//           chart.update({ points: [[時刻(秒), 値段], ...], range: "1d", ... });

const SVG_NS = "http://www.w3.org/2000/svg";
const HEIGHT = 280;                                   // グラフ全体の高さ(px)
const PAD = { top: 16, right: 76, bottom: 28, left: 8 }; // 右は目もりの数字を書くので広め
const LINE = "#10acd0";                               // 線の色(暗い背景で見やすいか、計算して確かめた色)
const SURFACE = "#0f1424";                            // カードの色(点のまわりのふち取りに使う)

// 時刻を「日本時間」の文字にする道具
const JST = "Asia/Tokyo";
const fmt = (opts) => new Intl.DateTimeFormat("ja-JP", { timeZone: JST, ...opts });
const F = {
  hm: fmt({ hour: "2-digit", minute: "2-digit" }),
  md: fmt({ month: "numeric", day: "numeric" }),
  mdhm: fmt({ month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }),
  ymd: fmt({ year: "numeric", month: "numeric", day: "numeric" }),
  ym: fmt({ year: "numeric", month: "numeric" }),
  y: fmt({ year: "numeric" }),
};

// 期間ごとに、目もり(下の軸)と吹き出しで使う時刻の書き方を決める
function timeLabel(t, range, forTip) {
  const d = new Date(t * 1000);
  if (range === "1d") return F.hm.format(d);
  if (range === "5d") return forTip ? F.mdhm.format(d) : F.md.format(d);
  if (forTip) return F.ymd.format(d) + (range === "5y" ? " の週" : "");
  if (range === "1y") return F.ym.format(d);
  if (range === "5y") return F.y.format(d);
  return F.md.format(d);
}

// 目もりの間かくを、1・2・5・10… のような区切りのいい数にする
function niceStep(rough) {
  const pow = 10 ** Math.floor(Math.log10(rough));
  const n = rough / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

export function createChart(box, { format }) {
  const svg = box.querySelector("svg");
  const tip = box.querySelector(".chart-tip");
  let data = null;      // 今かいているデータ
  let xs = [];          // それぞれの点の横の位置(px)
  let ys = [];          // それぞれの点の縦の位置(px)
  let focusIndex = -1;  // キーボードで選んでいる点
  let cross = null;     // マウスを合わせたときの縦線と点

  function draw() {
    svg.replaceChildren();
    const width = box.clientWidth;
    if (!data || !width) return;
    const { points, range, previousClose, sessionStart, sessionEnd } = data;
    svg.setAttribute("viewBox", `0 0 ${width} ${HEIGHT}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", HEIGHT);
    if (points.length < 2) {
      el("text", { x: width / 2, y: HEIGHT / 2, "text-anchor": "middle", class: "axis-text" }, svg)
        .textContent = "この期間のデータがありません";
      xs = ys = [];
      return;
    }

    const plotW = width - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;

    // --- 横(時刻)の位置 ---
    // 1日のグラフは「取引時間のはじめ〜終わり」を横はばにする(時間がたつと線が右へのびていく)。
    // それ以外は、点を等間かくに並べる(夜や休みの日のすきまを作らないため)。
    const useTime = range === "1d" && sessionStart && sessionEnd;
    const t0 = useTime ? Math.min(sessionStart, points[0][0]) : 0;
    const t1 = useTime ? Math.max(sessionEnd, points.at(-1)[0]) : points.length - 1;
    xs = points.map(([t], i) => PAD.left + (((useTime ? t : i) - t0) / (t1 - t0 || 1)) * plotW);

    // --- 縦(値段)の位置 ---
    const values = points.map((p) => p[1]);
    if (previousClose != null) values.push(previousClose);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (lo === hi) { lo -= Math.abs(lo) * 0.01 || 1; hi += Math.abs(hi) * 0.01 || 1; }
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const yOf = (v) => PAD.top + (1 - (v - lo) / (hi - lo)) * plotH;
    ys = points.map((p) => yOf(p[1]));
    const last = points.at(-1);
    const lastY = yOf(last[1]);

    // --- 横の目もり線と、右の数字 ---
    const grid = el("g", { class: "grid" }, svg);
    for (let v = lo; v <= hi + step / 2; v += step) {
      const y = Math.round(yOf(v)) + 0.5;
      el("line", { x1: PAD.left, x2: PAD.left + plotW, y1: y, y2: y }, grid);
      if (Math.abs(y - lastY) < 14) continue; // 今の値段のラベルと重なるときは書かない
      el("text", { x: width - 6, y: y + 4, "text-anchor": "end", class: "axis-text" }, grid).textContent = format(v);
    }

    // --- 下の時刻の目もり(5つくらい) ---
    const count = Math.min(5, points.length);
    for (let k = 0; k < count; k++) {
      const i = Math.round((k / (count - 1)) * (points.length - 1));
      const anchor = k === 0 ? "start" : k === count - 1 ? "end" : "middle";
      el("text", { x: xs[i], y: HEIGHT - 8, "text-anchor": anchor, class: "axis-text" }, svg)
        .textContent = timeLabel(points[i][0], range, false);
    }

    // --- 前日終値の点線(1日のグラフだけ) ---
    let refLabel = null; // 線の名前は、折れ線の上に重ねて書く(下のほうでかく)
    if (previousClose != null) {
      const y = yOf(previousClose);
      el("line", { x1: PAD.left, x2: PAD.left + plotW, y1: y, y2: y, class: "ref-line" }, svg);
      refLabel = { y, text: "前日終値 " + format(previousClose) };
    }

    // --- 線の下のうすい塗り(上が少しこく、下にいくほど消える) ---
    const defs = el("defs", {}, svg);
    const grad = el("linearGradient", { id: "chart-fill", x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el("stop", { offset: "0%", "stop-color": LINE, "stop-opacity": 0.16 }, grad);
    el("stop", { offset: "100%", "stop-color": LINE, "stop-opacity": 0 }, grad);
    // ネオンのように光らせるための「ぼかし」
    const glow = el("filter", { id: "chart-glow", x: "-5%", y: "-20%", width: "110%", height: "140%" }, defs);
    el("feGaussianBlur", { stdDeviation: 3, result: "blur" }, glow);
    const merge = el("feMerge", {}, glow);
    el("feMergeNode", { in: "blur" }, merge);
    el("feMergeNode", { in: "SourceGraphic" }, merge);

    // 線をかく。1日のグラフで30分より長く取引が止まっていたら(東京の昼休みなど)、線をつなげずに切る。
    // つなげると、その間も値段が動いていたように見えてしまうため。
    const bottom = PAD.top + plotH;
    const pieces = [[0]];
    for (let i = 1; i < points.length; i++) {
      if (useTime && points[i][0] - points[i - 1][0] > 30 * 60) pieces.push([]);
      pieces.at(-1).push(i);
    }
    for (const idx of pieces) {
      const d = idx.map((i, k) => `${k ? "L" : "M"}${xs[i].toFixed(1)},${ys[i].toFixed(1)}`).join("");
      const [a, b] = [xs[idx[0]].toFixed(1), xs[idx.at(-1)].toFixed(1)];
      el("path", { d: `${d}L${b},${bottom}L${a},${bottom}Z`, fill: "url(#chart-fill)" }, svg);
      el("path", { d, fill: "none", stroke: LINE, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round", filter: "url(#chart-glow)" }, svg);
    }

    // 前日終値の名前(折れ線と重なっても読めるように、文字のまわりをカードの色でふち取る)
    if (refLabel) {
      el("text", { x: PAD.left + 4, y: refLabel.y - 6, class: "axis-text ref-text" }, svg).textContent = refLabel.text;
    }

    // --- いちばん新しい点と、その値段 ---
    el("circle", { cx: xs.at(-1), cy: lastY, r: 4, fill: LINE, stroke: SURFACE, "stroke-width": 2 }, svg);
    const label = el("g", { class: "end-label" }, svg);
    el("rect", { x: PAD.left + plotW + 4, y: lastY - 10, width: PAD.right - 6, height: 20, rx: 4 }, label);
    el("text", { x: width - 6, y: lastY + 4, "text-anchor": "end" }, label).textContent = format(last[1]);

    // --- マウスを合わせたときの縦線と点(ふだんはかくしておく) ---
    cross = el("g", { class: "cross", visibility: "hidden" }, svg);
    el("line", { y1: PAD.top, y2: bottom }, cross);
    el("circle", { r: 4, fill: LINE, stroke: SURFACE, "stroke-width": 2 }, cross);
  }

  // i 番目の点に縦線と吹き出しを出す
  function show(i) {
    if (!cross || !xs.length) return;
    i = Math.max(0, Math.min(xs.length - 1, i));
    focusIndex = i;
    const [t, v] = data.points[i];
    cross.setAttribute("visibility", "visible");
    cross.querySelector("line").setAttribute("x1", xs[i]);
    cross.querySelector("line").setAttribute("x2", xs[i]);
    cross.querySelector("circle").setAttribute("cx", xs[i]);
    cross.querySelector("circle").setAttribute("cy", ys[i]);
    tip.querySelector("b").textContent = format(v);              // 値段を大きく
    tip.querySelector("small").textContent = timeLabel(t, data.range, true); // 日時は小さく
    tip.hidden = false;
    // 吹き出しが右からはみ出すときは、線の左側に出す
    const left = xs[i] + 12 + tip.offsetWidth > box.clientWidth ? xs[i] - 12 - tip.offsetWidth : xs[i] + 12;
    tip.style.left = Math.max(0, left) + "px";
  }

  function hide() {
    cross?.setAttribute("visibility", "hidden");
    tip.hidden = true;
    focusIndex = -1;
  }

  // マウス(や指)のいちばん近くの点をさがす
  box.addEventListener("pointermove", (e) => {
    if (!xs.length) return;
    const x = e.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
    show(best);
  });
  box.addEventListener("pointerleave", hide);
  box.addEventListener("blur", hide);
  // キーボードでも見られるように: ← → で1つずつ、Home / End で端へ
  box.addEventListener("focus", () => show(xs.length - 1));
  box.addEventListener("keydown", (e) => {
    const moves = { ArrowLeft: -1, ArrowRight: 1 };
    if (e.key in moves) show((focusIndex < 0 ? xs.length - 1 : focusIndex) + moves[e.key]);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(xs.length - 1);
    else if (e.key === "Escape") hide();
    else return;
    e.preventDefault();
  });

  // 画面の大きさが変わったら、はばに合わせてかき直す
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === lastWidth) return;
    lastWidth = box.clientWidth;
    draw();
    if (focusIndex >= 0) show(focusIndex);
  }).observe(box);

  return {
    update(next) {
      const keep = focusIndex >= 0 && data && next.range === data.range ? focusIndex : -1;
      data = next;
      draw();
      if (keep >= 0) show(Math.min(keep, data.points.length - 1)); // 自動更新しても吹き出しを出したままにする
      else hide();
    },
  };
}
