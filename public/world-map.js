// ワールドの地図。canvas に描く(グラフと同じやり方)。
//   ・ドラッグ(指でもマウスでも)で動かす
//   ・マウスのホイール、2本指のピンチ、「+」「−」ボタンで拡大・縮小
//   ・動かさずに押したマスを「選んだ」として onPick に知らせる
// 見た目は、サイト全体と同じ暗いネオン風。

import { START_SIZE as FIRST_SIZE, cellId, inWorld } from "./world.js";

const MIN_SIZE = 6;     // 1マスのいちばん小さい大きさ(px)
const MAX_SIZE = 72;    // いちばん大きい大きさ(px)
const START_SIZE = 34;  // はじめの大きさ(px)
const TAP_MOVE = 6;     // これより動いたら「押した」ではなく「ドラッグ」とみなす(px)

const C = {
  outside: "#03050b",                 // 世界の外
  ground: "#0a1022",                  // 世界の地面
  grid: "rgba(34, 228, 255, 0.09)",   // マスの線
  border: "#22e4ff",                  // 世界のふち
  mineFill: "rgba(34, 228, 255, 0.22)",
  homeFill: "rgba(34, 228, 255, 0.45)",
  mine: "#22e4ff",
  otherFill: "rgba(255, 63, 216, 0.2)",
  other: "#ff3fd8",
  buy: "#22e4ff",
  free: "#39ff95",
  pick: "#ffffff",
};

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export function createWorldMap(canvas, { onPick, onView }) {
  const ctx = canvas.getContext("2d");
  let cam = { x: FIRST_SIZE / 2, y: FIRST_SIZE / 2 }; // 画面のまん中にある位置(マスの単位。小数もある)
  let size = START_SIZE;                              // 1マスの大きさ(px)
  let data = null; // { size: 世界の広さ, cells, uid, marks: マスの名前 → "buy" か "free", pick: 選んでいるマス }
  const worldSize = () => data?.size || FIRST_SIZE;
  let w = 0;
  let h = 0;
  let dpr = 1;
  let frame = 0;

  // 画面の位置(px) ↔ 世界の位置(マス)
  const toWorld = (px, py) => [cam.x + (px - w / 2) / size, cam.y + (py - h / 2) / size];
  const toScreen = (x, y) => [w / 2 + (x - cam.x) * size, h / 2 + (y - cam.y) * size];

  function keepInside() {
    cam.x = clamp(cam.x, 0, worldSize());
    cam.y = clamp(cam.y, 0, worldSize());
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    w = rect.width;
    h = rect.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    draw();
  }
  new ResizeObserver(resize).observe(canvas);

  // 描くのは次の画面の書きかえのときに1回だけ(ドラッグ中に何回も呼ばれても重くならない)
  function draw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(paint);
    onView?.();
  }

  function box(x, y, inset, radius) {
    const [sx, sy] = toScreen(x, y);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(sx + inset, sy + inset, size - inset * 2, size - inset * 2, radius);
    else ctx.rect(sx + inset, sy + inset, size - inset * 2, size - inset * 2);
  }

  function glowStroke(color, width, blur) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (blur) {
      ctx.shadowColor = color;
      ctx.shadowBlur = blur;
    }
    ctx.stroke();
    ctx.restore();
  }

  function text(str, x, y, px, color, align = "center", base = "middle") {
    ctx.font = `700 ${px}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = base;
    ctx.fillText(str, x, y);
  }

  function paint() {
    if (!w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.outside;
    ctx.fillRect(0, 0, w, h);

    // 世界の地面
    const [ox, oy] = toScreen(0, 0);
    const full = worldSize() * size;
    ctx.fillStyle = C.ground;
    ctx.fillRect(ox, oy, full, full);

    // 画面に見えているマスの範囲
    const [wx0, wy0] = toWorld(0, 0);
    const [wx1, wy1] = toWorld(w, h);
    const x0 = Math.max(0, Math.floor(wx0));
    const y0 = Math.max(0, Math.floor(wy0));
    const x1 = Math.min(worldSize() - 1, Math.floor(wx1));
    const y1 = Math.min(worldSize() - 1, Math.floor(wy1));
    const seen = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

    // マスの線(小さくしすぎたときは描かない)
    if (size >= 10) {
      ctx.beginPath();
      for (let x = x0; x <= x1 + 1; x++) {
        const [sx] = toScreen(x, 0);
        ctx.moveTo(Math.round(sx) + 0.5, Math.max(oy, 0));
        ctx.lineTo(Math.round(sx) + 0.5, Math.min(oy + full, h));
      }
      for (let y = y0; y <= y1 + 1; y++) {
        const [, sy] = toScreen(0, y);
        ctx.moveTo(Math.max(ox, 0), Math.round(sy) + 0.5);
        ctx.lineTo(Math.min(ox + full, w), Math.round(sy) + 0.5);
      }
      glowStroke(C.grid, 1, 0);
    }

    // 世界のふち(光る線)
    ctx.beginPath();
    ctx.rect(ox, oy, full, full);
    glowStroke(C.border, 2, 14);

    if (!data) return;
    const glow = size >= 14 ? 8 : 0;
    const radius = Math.max(2, size * 0.18);
    const inset = Math.max(1, size * 0.07);

    // 買える・無料でもらえるマス(点線と「+」)
    for (const [id, kind] of data.marks) {
      const [x, y] = id.split("_").map(Number);
      if (!seen(x, y)) continue;
      const color = kind === "free" ? C.free : C.buy;
      box(x, y, inset + 1, radius);
      ctx.save();
      ctx.setLineDash([Math.max(2, size / 8), Math.max(2, size / 10)]);
      glowStroke(color, size >= 20 ? 1.5 : 1, glow / 2);
      ctx.restore();
      if (size >= 16) {
        const [sx, sy] = toScreen(x + 0.5, y + 0.5);
        text("+", sx, sy, size * 0.45, color);
      }
    }

    // だれかのマス
    for (const c of data.cells.values()) {
      if (!seen(c.x, c.y)) continue;
      const mine = c.owner === data.uid;
      box(c.x, c.y, inset, radius);
      ctx.fillStyle = mine ? (c.home ? C.homeFill : C.mineFill) : C.otherFill;
      ctx.fill();
      glowStroke(mine ? C.mine : C.other, size >= 20 ? 1.5 : 1, glow);
      const [sx, sy] = toScreen(c.x + 0.5, c.y + 0.5);
      if (size >= 18 && (c.home || c.lv)) {
        text(c.home ? "🏠" : "🏭", sx, sy, size * 0.5, "#fff");
      } else if (size >= 24 && !mine && data.initialOf) {
        text(data.initialOf(c), sx, sy, size * 0.42, C.other);
      }
      // 工場のレベル(右下の小さな数字)
      if (c.lv && size >= 26) {
        const [ex, ey] = toScreen(c.x + 1, c.y + 1);
        text(String(c.lv), ex - inset - 3, ey - inset - 2, size * 0.28, mine ? C.mine : C.other, "right", "bottom");
      }
    }

    // 選んでいるマス(白く光る枠)
    if (data.pick) {
      const [x, y] = data.pick.split("_").map(Number);
      box(x, y, 0.5, radius);
      glowStroke(C.pick, size >= 20 ? 2.5 : 2, 10);
    }
  }

  // ===== さわったときの動き =====
  const pointers = new Map(); // 押している指(マウス) → 位置
  let moved = 0;              // 押してから動いた量(px)

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  // (px, py) の場所を動かさずに、大きさを f 倍する
  function zoomAt(px, py, f) {
    const [wx, wy] = toWorld(px, py);
    size = clamp(size * f, MIN_SIZE, MAX_SIZE);
    cam.x = wx - (px - w / 2) / size;
    cam.y = wy - (py - h / 2) / size;
    keepInside();
    draw();
  }

  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
    if (pointers.size === 1) moved = 0;
    else moved = Infinity; // 2本指はピンチなので「押した」にはしない
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", (e) => {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    const now = pos(e);
    if (pointers.size === 1) {
      cam.x -= (now.x - before.x) / size;
      cam.y -= (now.y - before.y) / size;
      moved += Math.abs(now.x - before.x) + Math.abs(now.y - before.y);
      pointers.set(e.pointerId, now);
      keepInside();
      draw();
      return;
    }
    // ピンチ: 2本の指の間の長さの変わり方で拡大・縮小、まん中の動きで移動
    const [a, b] = [...pointers.values()];
    const other = a === before ? b : a;
    const d0 = Math.hypot(before.x - other.x, before.y - other.y);
    const d1 = Math.hypot(now.x - other.x, now.y - other.y);
    const m0 = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
    const m1 = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    const [wx, wy] = toWorld(m0.x, m0.y);
    if (d0 > 0) size = clamp(size * (d1 / d0), MIN_SIZE, MAX_SIZE);
    cam.x = wx - (m1.x - w / 2) / size;
    cam.y = wy - (m1.y - h / 2) / size;
    pointers.set(e.pointerId, now);
    keepInside();
    draw();
  });

  const release = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (!pointers.size) canvas.classList.remove("dragging");
    // ほとんど動かさずに離した → そのマスを選ぶ
    if (e.type === "pointerup" && !pointers.size && moved < TAP_MOVE) {
      const [x, y] = toWorld(p.x, p.y).map(Math.floor);
      if (inWorld(x, y, worldSize())) onPick?.(cellId(x, y));
    }
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);

  // マウスのホイールで拡大・縮小(ページはスクロールさせない)
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = pos(e);
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  return {
    setData(d) {
      data = d;
      draw();
    },
    // マス (x, y) を画面のまん中に出す
    center(x, y) {
      cam = { x: x + 0.5, y: y + 0.5 };
      keepInside();
      draw();
    },
    zoom(f) {
      zoomAt(w / 2, h / 2, f);
    },
    // 今見えている範囲(マスの単位)
    view() {
      const [x0, y0] = toWorld(0, 0);
      const [x1, y1] = toWorld(w, h);
      return { x0, y0, x1, y1, cx: cam.x, cy: cam.y, size };
    },
  };
}
