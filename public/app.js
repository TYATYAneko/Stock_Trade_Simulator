import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  deleteUser,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  FieldPath,
  deleteField,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig, PRICE_API_URL } from "./config.js";
import { UPDATES, VERSION } from "./updates.js";
import { JP_STOCKS, JP_NAMES } from "./jp-stocks.js";
import { US_STOCKS, US_NAMES } from "./us-stocks.js";
import { HELP } from "./help.js";
import { createChart } from "./chart.js";
import { createWorldMap } from "./world-map.js";
import { START_SIZE, GROW, MOVE_COST, PERIOD, MAX_LEVEL, FACTORY, cellId, parseId, inWorld, neighbors, landPrice, incomeOf, canBeHome, claimInfo, payout, totalIncome, nextPayAt, shouldGrow, resetCash } from "./world.js";
import { PERIODS, buildRanking, symbolsAtStart, priceAtTime } from "./ranking.js";
import { DAY, LOAN_DAYS, LOAN_TERM, BANK, MAX_FRIEND_RATE, roundIn, periodsAt, owedAt, owedAtDue, isOpen, isOverdue, totalOwed } from "./loans.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// v2.0.1: 読んだデータをブラウザの中(IndexedDB)にもとっておく。ページを開き直したとき、
// 変わっていないデータは前のものを使えるので、読み取りの回数が減る(使えないブラウザでは、ふつうの方法にもどる)
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

const START_YEN = 5_000_000;   // 新しいアカウントが最初にもらえる円(v2.0.0 で、全員の総資産を500万円にそろえたのに合わせた)
// v2.0.0 のリセットで終わりにする貸し借り: この時刻(2026-12-17 16:00 日本時間)より前に作られたもの。firestore.rules と同じ値にする
const RESET_CUTOFF = Date.UTC(2026, 11, 17, 7, 0);
// 管理者(v2.1.0): 名前が「tya」のアカウント。ここでは管理者のボタンを出すかどうかに使うだけで、
// 本当に止めているのは firestore.rules(管理者のログイン用アドレスかどうかを、サーバーで確かめる)
const ADMIN_NAME = "tya";
const INVITE_PATTERN = /^[A-Z0-9]{6}$/; // 招待パスワード: 英数字6文字(大文字にそろえる)
const FX_SYMBOL = "JPY=X";     // Yahoo Finance で「1ドルが何円か」を表す記号
const REFRESH_MS = 30_000;     // 株価を取り直す間隔(30秒)
const STOCK_REFRESH_MS = 15_000; // 銘柄のページを開いているときに、グラフと株価を取り直す間隔(15秒)
const SYMBOL_PATTERN = /^[A-Za-z0-9.\-=^]{1,15}$/; // 株の記号として正しい形か
const BASE_TITLE = document.title;
const CURRENCIES = ["JPY", "USD"];

const $ = (id) => document.getElementById(id);

let mode = "login";        // "login" か "signup"
let account = null;        // Firestoreから読んだ自分のデータ
let stopWatching = null;   // データの見張りを止める関数
const quotes = new Map();  // 銘柄の記号 → 最新の株価情報
let searchResults = [];    // 検索結果 [{ symbol, name }]
let selected = null;       // 銘柄のページで開いている銘柄の記号(ホームにいるときは null)
let stockRange = "1d";     // グラフの期間
let stockData = null;      // 中継サーバーの /chart から来た、くわしい情報とグラフのデータ
let stockRequest = 0;      // 頼みごとの番号(古い返事を捨てるのに使う)
let stockUpdatedAt = null; // 最後にデータを取れた時刻
let openedFromHome = false; // ホームから開いたか(「もどる」でブラウザの「戻る」を使えるか)

// ===== 便利な関数 =====

function money(amount, currency) {
  if (!Number.isFinite(amount)) return "-";
  if (currency === "USD") {
    const text = "$" + Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return amount < 0 ? "-" + text : text;
  }
  return amount.toLocaleString("ja-JP", { maximumFractionDigits: 1 }) + "円";
}

// 円は1円単位、ドルは1セント(0.01ドル)単位にそろえる
function roundMoney(amount, currency) {
  return currency === "USD" ? Math.round(amount * 100) / 100 : Math.round(amount);
}

function fxRate() {
  return quotes.get(FX_SYMBOL)?.price;
}

// 外から来た文字(会社名など)をHTMLに入れるときは、記号を無害な形に変える
function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// 日本株・米国株の一覧にあれば日本語の会社名を、なければ Yahoo の(英語の)会社名を使う
function displayName(symbol, fallback) {
  return JP_NAMES.get(symbol) ?? US_NAMES.get(symbol) ?? fallback ?? symbol;
}

// "7203.T" → "7203" のように、画面ではコードだけを見せる
function displayCode(symbol) {
  return symbol.replace(/\.T$/, "");
}

function marketTag(symbol) {
  return symbol.endsWith(".T") ? '<span class="tag jp">日本</span>' : '<span class="tag us">米国</span>';
}

function changeHtml(q) {
  if (!q || q.previousClose == null) return "";
  const diff = q.price - q.previousClose;
  const pct = (diff / q.previousClose) * 100;
  const cls = diff > 0 ? "up" : diff < 0 ? "down" : "";
  const sign = diff > 0 ? "+" : "";
  return `<span class="${cls}">${sign}${pct.toFixed(2)}%</span>`;
}

// 「+12円(+0.36%)」のように、値段の差と割合を両方書く
function diffHtml(now, before, currency) {
  if (now == null || !before) return "";
  const diff = roundMoney(now - before, currency);
  const pct = ((now - before) / before) * 100;
  const cls = diff > 0 ? "up" : diff < 0 ? "down" : "";
  const sign = diff > 0 ? "+" : "";
  return `<span class="${cls}">${sign}${esc(money(diff, currency))}(${sign}${pct.toFixed(2)}%)</span>`;
}

function showMessage(id, text, isError) {
  $(id).textContent = text;
  $(id).classList.toggle("error", !!isError);
}

// 自分で投げたエラー(お金が足りない等)はそのまま、Firebaseのエラーは分かりやすい文に
function errorText(err) {
  return err.code ? "保存に失敗しました。通信を確認してください" : err.message;
}

// ===== 株価サーバーとのやりとり =====

async function callPriceApi(path) {
  let res;
  try {
    res = await fetch(PRICE_API_URL + path);
  } catch {
    throw new Error("株価サーバーにつながりませんでした");
  }
  if (!res.ok) throw new Error("株価を取得できませんでした");
  return res.json();
}

// 指定した銘柄の株価をまとめて取ってきて quotes に入れる(1回20銘柄まで)
async function loadQuotes(symbols) {
  const list = [...new Set(symbols)];
  for (let i = 0; i < list.length; i += 20) {
    const part = list.slice(i, i + 20);
    const data = await callPriceApi("/quote?symbols=" + encodeURIComponent(part.join(",")));
    for (const q of data) {
      if (!q.error) quotes.set(q.symbol, q);
    }
  }
}

async function refreshQuotes() {
  if (!auth.currentUser) return;
  const symbols = [FX_SYMBOL, ...searchResults.map((r) => r.symbol)];
  if (account) symbols.push(...Object.keys(account.holdings));
  if (selected) symbols.push(selected);
  try {
    await loadQuotes(symbols);
    showMessage("price-error", "");
  } catch (err) {
    showMessage("price-error", err.message, true);
  }
  renderAll();
}

// ===== ログイン・新規登録 =====

// Firebaseはメールアドレスでしかログインできないので、名前をメールアドレス風の文字に変換する。
// 例: "たろう" → "ue3819fe3828de38186@stock-sim.example.com"
function nameToEmail(name) {
  const bytes = new TextEncoder().encode(name);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `u${hex}@stock-sim.example.com`;
}

// ログイン用アドレスの「@」より前("u" + 名前の16進数)。名前の電話帳(names)の見出しに使う
function emailKey(email) {
  return email.split("@")[0];
}

// 見出し("u" + 16進数)から名前にもどす。nameToEmail の逆
function keyToName(key) {
  const hex = String(key).slice(1);
  const bytes = new Uint8Array(hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);
  return new TextDecoder().decode(bytes);
}

function authErrorText(err) {
  switch (err.code) {
    case "auth/email-already-in-use": return "その名前はもう使われています";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found": return "名前かパスワードがちがいます";
    case "auth/weak-password": return "パスワードは6文字以上にしてください";
    case "auth/network-request-failed": return "インターネットにつながっていません";
    case "auth/too-many-requests": return "失敗が多すぎます。少し待ってからやり直してください";
    case "auth/operation-not-allowed": return "Firebaseでメール/パスワード認証が有効になっていません";
    case "auth/configuration-not-found": return "FirebaseのAuthenticationがまだ始められていません";
    default: return "エラー: " + err.message;
  }
}

function setMode(newMode) {
  mode = newMode;
  $("tab-login").classList.toggle("active", mode === "login");
  $("tab-signup").classList.toggle("active", mode === "signup");
  $("invite-label").hidden = mode !== "signup"; // 招待パスワードの欄は、新規登録のときだけ
  $("invite-input").required = mode === "signup";
  $("auth-submit").textContent = mode === "login" ? "ログイン" : "アカウントを作る";
  $("password-input").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("auth-message").textContent = "";
}

// パスワード欄の type を "password"(●●●で隠す)と "text"(そのまま見せる)で切り替える。
// ボタンの data-toggle-for に、切り替える入力欄の id を書いておく。
function setPasswordVisible(button, show) {
  $(button.dataset.toggleFor).type = show ? "text" : "password";
  button.textContent = show ? "隠す" : "表示";
  button.setAttribute("aria-pressed", String(show));
  button.setAttribute("aria-label", show ? "パスワードを隠す" : "パスワードを表示");
}

function hideAllPasswords() {
  document.querySelectorAll("[data-toggle-for]").forEach((b) => setPasswordVisible(b, false));
}

document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-toggle-for]");
  if (!button) return;
  const input = $(button.dataset.toggleFor);
  setPasswordVisible(button, input.type === "password");
  input.focus();
});

// ブラウザに「パスワードを保存しますか?」と聞いてもらう(対応しているブラウザだけ)
function savePasswordToBrowser(name, password) {
  if (!window.PasswordCredential) return;
  navigator.credentials.store(new PasswordCredential({ id: name, password, name })).catch(() => {});
}

// パスワードを、管理者だけが読める場所(secrets/{uid})に書いておく(v2.1.0)。
// 忘れた人に管理者が教えられるようにするため。本人も、ほかの人も読めない(ルールで止めている)
function rememberPassword(name, password) {
  const user = auth.currentUser;
  if (!user) return;
  setDoc(doc(db, "secrets", user.uid), { pw: password, name, at: serverTimestamp() })
    .catch((err) => console.warn("secret:", err.code || err.message));
}

$("tab-login").addEventListener("click", () => setMode("login"));
$("tab-signup").addEventListener("click", () => setMode("signup"));

$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault(); // ページの再読み込みを止める
  const name = $("name-input").value.trim();
  const password = $("password-input").value;
  if (!name) {
    $("auth-message").textContent = "名前を入れてください";
    return;
  }

  const invite = $("invite-input").value.trim().toUpperCase();
  if (mode === "signup" && !INVITE_PATTERN.test(invite)) {
    $("auth-message").textContent = "招待パスワード(英数字6文字)を入れてください";
    return;
  }

  $("auth-submit").disabled = true;
  $("auth-message").textContent = "";
  try {
    const email = nameToEmail(name);
    if (mode === "signup") {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      // 新しいアカウントのデータをFirestoreに作る。
      // 招待パスワードの記録(joins)と一緒に書く。招待パスワードがちがうと、ルールで両方とも止められる
      const batch = writeBatch(db);
      batch.set(doc(db, "joins", cred.user.uid), { code: invite, at: serverTimestamp() });
      batch.set(doc(db, "users", cred.user.uid), {
        name,
        key: emailKey(email),
        cash: { JPY: START_YEN, USD: 0 },
        holdings: {},
        log: [],              // 取引の記録(ランキングの計算に使う)
        logSince: Date.now(), // 記録を始めた時刻
        resetV: 1,            // v2.0.0 のリセットは、新しいアカウントには要らない
        createdAt: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (err) {
        // 作りかけのログイン用アカウントを消す(消さないと、その名前がもう使えなくなる)
        await deleteUser(cred.user).catch(() => signOut(auth));
        throw err.code === "permission-denied" ? new Error("招待パスワードがちがいます") : err;
      }
      await registerName(cred.user).catch(() => {}); // 名前の電話帳に登録(失敗してもログインはできる)
      $("invite-input").value = "";
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
    rememberPassword(name, password);
    savePasswordToBrowser(name, password);
  } catch (err) {
    $("auth-message").textContent = err.code ? authErrorText(err) : err.message;
  } finally {
    $("auth-submit").disabled = false;
  }
});

// ===== 設定 =====

$("settings-btn").addEventListener("click", () => {
  $("settings-name").textContent = account?.name ?? "";
  $("pw-username").value = account?.name ?? "";
  showMessage("pw-message", "");
  $("settings").showModal();
});
$("settings-close").addEventListener("click", () => $("settings").close());
// 設定を閉じたら、入れかけたパスワードは消して隠しておく
$("settings").addEventListener("close", () => {
  $("password-form").reset();
  hideAllPasswords();
});

$("logout-btn").addEventListener("click", () => signOut(auth));

$("password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const current = $("pw-current").value;
  const next = $("pw-new").value;
  if (next.length < 6) return showMessage("pw-message", "新しいパスワードは6文字以上にしてください", true);
  if (next !== $("pw-confirm").value) return showMessage("pw-message", "確認のために入れたパスワードが一致しません", true);
  if (next === current) return showMessage("pw-message", "今と同じパスワードです", true);

  $("pw-submit").disabled = true;
  showMessage("pw-message", "変更中…");
  try {
    const user = auth.currentUser;
    // 本人確認: 大事な変更なので、今のパスワードでもう一度ログインし直してもらう
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
    await updatePassword(user, next);
    $("password-form").reset();
    hideAllPasswords();
    showMessage("pw-message", "パスワードを変更しました。次からは新しいパスワードでログインしてください");
    rememberPassword(account.name, next);
    savePasswordToBrowser(account.name, next);
  } catch (err) {
    const wrong = err.code === "auth/invalid-credential" || err.code === "auth/wrong-password";
    showMessage("pw-message", wrong ? "今のパスワードがちがいます" : authErrorText(err), true);
  } finally {
    $("pw-submit").disabled = false;
  }
});

// ログイン状態が変わるたびに呼ばれる(ページを開いたときにも1回呼ばれる)
onAuthStateChanged(auth, (user) => {
  if (stopWatching) {
    stopWatching();
    stopWatching = null;
  }
  stopFriends(); // フレンドまわりの見張りも止める
  stopWorld();   // ワールドの見張りも止める
  account = null;
  searchResults = [];
  selected = null;
  stockData = null;
  openedFromHome = false;
  $("loading").hidden = true;
  $("auth-view").hidden = !!user;
  $("app-view").hidden = !user;
  $("user-box").hidden = !user;
  $("admin-btn").hidden = true; // 管理者かどうかは、自分のデータを読んでから決める
  showBanned(false);            // 一時ストップかどうかも、自分のデータを読んでから決める
  stopAdmin();
  lastGiftAt = null;

  hideAllPasswords(); // ログイン・ログアウトしたら、パスワードはまた隠しておく
  if (!user) {
    $("password-input").value = "";
    if ($("settings").open) $("settings").close();
    return;
  }

  $("search-input").value = "";
  showMessage("search-message", "");
  showMessage("trade-message", "");
  showMessage("fx-message", "");
  renderAll();
  route(); // URL が銘柄のページ(#/stock/...)なら、そのページを開く

  // 自分のデータを見張る。データが変わるたびにこの中が実行される。
  let first = true;
  stopWatching = onSnapshot(doc(db, "users", user.uid), (snap) => {
    if (!snap.exists()) return; // 新規登録の直後でまだデータが無いとき
    // 新規登録の書きこみがまだサーバーで認められていないとき(招待パスワードがちがうと取り消される)は待つ
    if (!account && snap.metadata.hasPendingWrites) return;
    account = snap.data();
    $("user-name").textContent = account.name;
    // 一時ストップ中(v2.2.0)なら、アプリの画面を出さず、自動の処理(工場のお金を受け取るなど)もしない
    showBanned(!!account.banned);
    if (account.banned) {
      $("admin-btn").hidden = true;
      return;
    }
    $("admin-btn").hidden = !isAdmin();
    noticeGifts();
    if (first && location.hash === "#/admin") route(); // 管理者のページを直接開いたとき、管理者かどうか分かってから表示する
    renderAll();
    renderFriends();
    renderBank();
    renderWorld();
    scheduleRanking();
    // 家がまだなければ用意する。あれば、たまった工場のお金を受け取る
    // 1. v2.0.0 のリセットがまだなら、先にする 2. 家がまだなければ用意する 3. たまった工場のお金を受け取る
    if (!account.resetV) resetForV2(user);
    else if (!account.world?.home) ensureHome(user);
    else collectFactories();
    if (first) {
      first = false;
      refreshQuotes(); // 持っている株の株価を取りに行く
      prepareFriends(user); // 名前の電話帳への登録と、フレンドまわりの見張りを始める
    }
  });
});

// ===== 検索 =====

// くらべやすい形にそろえる: 全角→半角、大文字→小文字、ひらがな→カタカナ
function normalize(text) {
  return text.normalize("NFKC").toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

// 日本株の一覧から、会社名・分野・コードが合うものを探す
function searchJpList(q) {
  const key = normalize(q);
  return JP_STOCKS.filter((s) =>
    s.code.startsWith(key.toUpperCase()) || normalize(s.name).includes(key) || normalize(s.group).includes(key));
}

// 米国株の一覧から、日本語の名前・英語の名前・分野・記号が合うものを探す
// (記号は1文字の会社もあるので、1文字のときはぴったり同じものだけ)
function searchUsList(q) {
  const key = normalize(q);
  const up = key.toUpperCase();
  return US_STOCKS.filter((s) =>
    (key.length >= 2 ? s.code.startsWith(up) : s.code === up)
    || normalize(s.name).includes(key) || normalize(s.en).includes(key) || normalize(s.group).includes(key));
}

$("search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("search-input").value.trim();
  if (!q) return;
  $("search-btn").disabled = true;
  showMessage("search-message", "検索中…");
  try {
    // ① 日本株・米国株の一覧から探す(日本語の会社名はここでしか見つからない)
    const local = [
      ...searchJpList(q).map((s) => ({ symbol: s.code + ".T", name: s.name })),
      ...searchUsList(q).map((s) => ({ symbol: s.code, name: s.name })),
    ];
    // ② Yahoo で探す(Yahoo は日本語を受け付けないので、英数字のときだけ)
    const remote = /^[\x00-\x7F]+$/.test(q) ? await callPriceApi("/search?q=" + encodeURIComponent(q)) : [];
    // 同じ銘柄が2回出ないようにして、多すぎるときは20件までにする
    const seen = new Set();
    searchResults = [...local, ...remote].filter((r) => !seen.has(r.symbol) && seen.add(r.symbol)).slice(0, 20);
    await loadQuotes(searchResults.map((r) => r.symbol));
    // 株価が取れなかったもの(存在しないコードなど)と、円・ドル以外の銘柄は外す
    searchResults = searchResults.filter((r) => CURRENCIES.includes(quotes.get(r.symbol)?.currency));
    showMessage("search-message", searchResults.length ? "" : "見つかりませんでした。「コード一覧」も見てみてください");
  } catch (err) {
    showMessage("search-message", err.message, true);
  } finally {
    $("search-btn").disabled = false;
  }
  renderSearch();
});

// ===== 「?」ボタンの説明 =====
// 画面をすっきりさせるため、しくみの説明は「?」を押したときだけ出す(中身は help.js)

document.addEventListener("click", (e) => {
  const button = e.target.closest("button[data-help]");
  const help = button && HELP[button.dataset.help];
  if (!help) return;
  $("help-title").textContent = help.title;
  $("help-body").innerHTML = help.html; // help.js に書いた文だけなので、そのまま入れてよい
  $("help-dialog").showModal();
});
$("help-close").addEventListener("click", () => $("help-dialog").close());

// ===== コード一覧(日本株・米国株) =====

let codeMarket = "JP"; // 一覧で見ている方(JP = 日本株、US = 米国株)

function renderCodeList() {
  const q = $("code-filter").value.trim();
  const items = codeMarket === "JP"
    ? searchJpList(q).map((s) => ({ ...s, symbol: s.code + ".T" }))
    : (q ? searchUsList(q) : US_STOCKS).map((s) => ({ ...s, symbol: s.code }));
  for (const tab of document.querySelectorAll("button[data-code-market]")) {
    tab.classList.toggle("active", tab.dataset.codeMarket === codeMarket);
  }
  $("code-filter").placeholder = codeMarket === "JP" ? "しぼりこむ(例: トヨタ、ゲーム、72)" : "しぼりこむ(例: アップル、ゲーム、AA)";
  const groups = [...new Set(items.map((s) => s.group))];
  $("code-list-body").innerHTML = groups.map((g) => `
    <section class="code-group">
      <h3>${esc(g)}</h3>
      <div class="code-items">
        ${items.filter((s) => s.group === g).map((s) => `
          <button type="button" class="code-item" data-select="${esc(s.symbol)}">
            <span class="code">${esc(s.code)}</span><span>${esc(s.name)}</span>
          </button>`).join("")}
      </div>
    </section>`).join("");
  $("code-list-empty").hidden = items.length > 0;
}

$("code-list-btn").addEventListener("click", () => {
  $("code-filter").value = "";
  renderCodeList();
  $("code-list").showModal();
});
for (const tab of document.querySelectorAll("button[data-code-market]")) {
  tab.addEventListener("click", () => {
    codeMarket = tab.dataset.codeMarket;
    renderCodeList();
  });
}
$("code-filter").addEventListener("input", renderCodeList);
$("code-list-close").addEventListener("click", () => $("code-list").close());

// ===== ページの切りかえ(ホーム ⇔ 銘柄のページ) =====
// URL の「#」から後ろで、どのページを見せるか決める。
//   #/stock/7203.T → トヨタのページ    それ以外 → ホーム
// こうしておくと、ブラウザの「戻る」ボタンや、URL をブックマークしたときも同じページが開く。

function routeSymbol() {
  const m = location.hash.match(/^#\/stock\/(.+)$/);
  const symbol = m ? decodeURIComponent(m[1]) : null;
  return symbol && SYMBOL_PATTERN.test(symbol) ? symbol : null;
}

function route() {
  if (!auth.currentUser) return;
  const symbol = routeSymbol();
  const friendsPage = location.hash === "#/friends";
  const bankPage = location.hash === "#/bank";
  const worldPage = location.hash === "#/world";
  const adminPage = location.hash === "#/admin" && isAdmin(); // 管理者でなければ、ホームを出す
  $("home-view").hidden = !!symbol || friendsPage || bankPage || worldPage || adminPage;
  $("admin-view").hidden = !adminPage;
  if (adminPage) {
    window.scrollTo(0, 0);
    openAdmin();
  }
  $("stock-view").hidden = !symbol;
  $("friends-view").hidden = !friendsPage;
  $("bank-view").hidden = !bankPage;
  $("world-view").hidden = !worldPage;
  if (!worldPage) pauseCells(); // ワールドを閉じたら、世界の見張りを止める
  syncFriendWatch();            // フレンドのデータは、フレンドのページを開いている間だけ見張る
  if (friendsPage) {
    window.scrollTo(0, 0);
    renderFriends();
    updateRanking();
  }
  if (bankPage) {
    window.scrollTo(0, 0);
    renderBank();
  }
  if (worldPage) {
    window.scrollTo(0, 0);
    startCells();
    renderWorld();
  }
  // 両替の枠を、今開いているページの方へ動かす
  (symbol ? $("stock-fx-slot") : $("home-fx-slot")).append($("fx-card"));

  if (!symbol) {
    selected = null;
    stockData = null;
    stockRequest++; // 読み込み中の返事が来ても使わない
    document.title = BASE_TITLE;
    return;
  }
  if (symbol !== selected) {
    selected = symbol;
    stockData = null;
    stockRange = "1d";
    $("trade-qty").value = 1;
    showMessage("trade-message", "");
    showMessage("chart-message", "");
    $("chart-table-box").open = false;
    window.scrollTo(0, 0);
    renderStock();
    renderTrade();
    loadStock();
  }
}

window.addEventListener("hashchange", route);

// 「見る」ボタン(検索結果・持っている株・コード一覧にある)で、銘柄のページへ進む
document.addEventListener("click", (e) => {
  const button = e.target.closest("button[data-select]");
  if (!button) return;
  button.closest("dialog")?.close(); // コード一覧から選んだときは、一覧を閉じる
  openedFromHome = !routeSymbol();
  location.hash = "#/stock/" + encodeURIComponent(button.dataset.select);
});

$("back-btn").addEventListener("click", () => {
  // ホームから来たときは、ブラウザの「戻る」と同じ動き(検索結果やスクロール位置がそのまま)
  if (openedFromHome) history.back();
  else location.hash = "#/";
  openedFromHome = false;
});

// ===== 銘柄のページ: データを取ってくる =====

async function loadStock() {
  const symbol = selected;
  const range = stockRange;
  if (!symbol) return;
  const id = ++stockRequest;
  $("chart").classList.add("loading"); // 読み込み中は、前のグラフを少しうすくして残す
  try {
    const data = await callPriceApi(`/chart?symbol=${encodeURIComponent(symbol)}&range=${range}`);
    if (id !== stockRequest) return; // もっと新しい頼みごとをしたあとなら、この古い返事は捨てる
    const before = quotes.get(symbol)?.price;
    // 売り買いや「持っている株」の表でも最新の値段を使えるように、quotes にも入れておく
    quotes.set(symbol, {
      symbol, name: data.name, price: data.price, previousClose: data.previousClose,
      currency: data.currency, exchange: data.exchange, time: data.time,
    });
    stockData = data;
    stockUpdatedAt = new Date();
    showMessage("chart-message", "");
    renderStock(before);
    renderTrade();
    renderHoldings();
  } catch {
    if (id !== stockRequest) return;
    // 失敗しても、前に取れたグラフはそのまま見せておく
    showMessage("chart-message", stockData
      ? "株価を新しくできませんでした。少ししたらもう一度ためします"
      : "この銘柄のデータを取得できませんでした", true);
    renderStock();
  } finally {
    if (id === stockRequest) $("chart").classList.remove("loading");
  }
}

// 期間のボタン(1日・5日…)
for (const button of document.querySelectorAll("button[data-range]")) {
  button.addEventListener("click", () => {
    if (stockRange === button.dataset.range) return;
    stockRange = button.dataset.range;
    renderRangeButtons();
    loadStock();
  });
}

// 15秒ごとに、銘柄のページを開いているときだけ取り直す(ほかのタブを見ている間はお休み)
setInterval(() => {
  if (selected && document.visibilityState === "visible") loadStock();
}, STOCK_REFRESH_MS);
document.addEventListener("visibilitychange", () => {
  if (selected && document.visibilityState === "visible") loadStock(); // タブに戻ってきたらすぐ新しくする
  // 画面が見えていない(ほかのタブやアプリを見ている)間は、フレンドと世界の見張りをお休みする
  if (!auth.currentUser) return;
  syncFriendWatch();
  if (document.visibilityState !== "visible") pauseCells();
  else if (location.hash === "#/world") startCells();
});

$("chart-table-box").addEventListener("toggle", renderChartTable);

// ===== 売り買い =====

$("trade-qty").addEventListener("input", renderTrade);
$("buy-btn").addEventListener("click", () => trade(true));
$("sell-btn").addEventListener("click", () => trade(false));

async function trade(isBuy) {
  const symbol = selected;
  const qty = Number($("trade-qty").value);
  if (!Number.isInteger(qty) || qty < 1) {
    showMessage("trade-message", "株数は1以上の整数で入れてください", true);
    return;
  }

  $("buy-btn").disabled = $("sell-btn").disabled = true;
  showMessage("trade-message", "処理中…");
  try {
    await loadQuotes([symbol]); // 売り買いの直前に、最新の株価を取り直す
    const q = quotes.get(symbol);
    if (!q) throw new Error("株価を取得できませんでした");
    const currency = q.currency;
    if (!CURRENCIES.includes(currency)) throw new Error("この銘柄は円かドルで売り買いできないため、取引できません");
    const amount = roundMoney(q.price * qty, currency);
    const ref = doc(db, "users", auth.currentUser.uid);

    // トランザクション: 「読む → チェック → 書く」を途中で割り込まれないように一気に行う
    await runTransaction(db, async (tx) => {
      const data = (await tx.get(ref)).data();
      const cash = { ...data.cash };
      const holdings = { ...data.holdings };
      const have = holdings[symbol] || { shares: 0, avgPrice: 0 };

      if (isBuy) {
        if (hasOverdue(data)) throw new Error(OVERDUE_BUY_TEXT);
        if (cash[currency] < amount) {
          throw new Error(currency === "USD" ? "ドルが足りません。先に両替してください" : "円が足りません");
        }
        const shares = have.shares + qty;
        const avgPrice = (have.avgPrice * have.shares + amount) / shares;
        holdings[symbol] = { shares, avgPrice, currency, name: q.name };
        cash[currency] = roundMoney(cash[currency] - amount, currency);
      } else {
        if (have.shares < qty) throw new Error("持っている株が足りません");
        const shares = have.shares - qty;
        if (shares === 0) delete holdings[symbol];
        else holdings[symbol] = { ...have, shares };
        cash[currency] = roundMoney(cash[currency] + amount, currency);
      }
      const entry = { k: isBuy ? "buy" : "sell", s: symbol, n: isBuy ? qty : -qty, c: { [currency]: isBuy ? -amount : amount } };
      tx.update(ref, { cash, holdings, log: appendLog(data.log, entry) });
    });
    showMessage("trade-message",
      `${displayName(symbol, q.name)}を${qty}株${isBuy ? "買い" : "売り"}ました(1株 ${money(q.price, currency)}、合計 ${money(amount, currency)})`);
  } catch (err) {
    showMessage("trade-message", errorText(err), true);
  } finally {
    $("buy-btn").disabled = $("sell-btn").disabled = false;
  }
}

// ===== 両替 =====

$("fx-direction").addEventListener("change", renderExchange);
$("fx-amount").addEventListener("input", renderExchange);
$("fx-btn").addEventListener("click", exchange);

// from 通貨で amount 払ったときに受け取れる金額(端数は切り捨て)
function exchangeResult(amount, from, rate) {
  return from === "JPY" ? Math.floor((amount / rate) * 100) / 100 : Math.floor(amount * rate);
}

async function exchange() {
  const from = $("fx-direction").value;
  const to = from === "JPY" ? "USD" : "JPY";
  const amount = roundMoney(Number($("fx-amount").value), from);
  if (!(amount > 0)) {
    showMessage("fx-message", "金額を入れてください", true);
    return;
  }

  $("fx-btn").disabled = true;
  showMessage("fx-message", "処理中…");
  try {
    await loadQuotes([FX_SYMBOL]); // 両替の直前に、最新の為替レートを取り直す
    const rate = fxRate();
    if (!rate) throw new Error("為替レートを取得できませんでした");
    const received = exchangeResult(amount, from, rate);
    if (!(received > 0)) throw new Error("金額が少なすぎます");
    const ref = doc(db, "users", auth.currentUser.uid);

    await runTransaction(db, async (tx) => {
      const data = (await tx.get(ref)).data();
      const cash = { ...data.cash };
      if (cash[from] < amount) throw new Error(from === "JPY" ? "円が足りません" : "ドルが足りません");
      cash[from] = roundMoney(cash[from] - amount, from);
      cash[to] = roundMoney(cash[to] + received, to);
      tx.update(ref, { cash, log: appendLog(data.log, { k: "fx", c: { [from]: -amount, [to]: received } }) });
    });
    showMessage("fx-message", `${money(amount, from)} を ${money(received, to)} に両替しました(1ドル = ${rate.toFixed(2)}円)`);
    $("fx-amount").value = "";
  } catch (err) {
    showMessage("fx-message", errorText(err), true);
  } finally {
    $("fx-btn").disabled = false;
    renderExchange();
  }
}

// ===== 画面の表示 =====

function renderAll() {
  renderSummary();
  renderSearch();
  renderTrade();
  renderExchange();
  renderHoldings();
}

function holdingValue(symbol, h) {
  const price = quotes.get(symbol)?.price;
  return price == null ? NaN : price * h.shares;
}

// 所持金: 上の小さな表示に、円とドルの現金だけを書く(株の評価額は下の「持っている株」の表で見る)
function renderSummary() {
  if (!account) return;
  for (const currency of CURRENCIES) {
    $("cash-" + currency.toLowerCase()).textContent = money(account.cash[currency], currency);
  }
  // 借金があるときだけ、赤い「借金」を出す
  const now = Date.now();
  const owed = CURRENCIES.map((c) => [c, totalOwed(account.debts, c, now)]).filter(([, v]) => v > 0);
  $("debt-chip").hidden = owed.length === 0;
  $("debt-amount").textContent = owed.map(([c, v]) => money(v, c)).join(" + ");
  $("overdue-banner").hidden = !hasOverdue(account, now);
}

function renderSearch() {
  $("search-body").innerHTML = searchResults.map((r) => {
    const q = quotes.get(r.symbol);
    return `
      <tr>
        <td>${marketTag(r.symbol)} <b>${esc(displayName(r.symbol, q?.name || r.name))}</b><br><small>${esc(displayCode(r.symbol))} ${esc(q?.exchange || "")}</small></td>
        <td class="num">${q ? money(q.price, q.currency) : "-"}<br>${changeHtml(q)}</td>
        <td><button class="small" data-select="${esc(r.symbol)}">見る ›</button></td>
      </tr>`;
  }).join("");
}

function renderTrade() {
  const q = selected && quotes.get(selected);
  $("trade-empty").hidden = !!q;
  $("trade-box").hidden = !q;
  if (!q) return;

  const h = account?.holdings[selected];
  const have = h?.shares || 0;
  const qty = Number($("trade-qty").value);
  $("trade-name").textContent = displayName(selected, q.name);
  $("trade-symbol").textContent = displayCode(selected);
  $("trade-price").textContent = money(q.price, q.currency);
  // 前日の終わりの値段から、今日どれだけ動いたか
  $("trade-change").innerHTML = diffHtml(q.price, q.previousClose, q.currency) || "-";
  $("trade-time").textContent = q.time ? new Date(q.time * 1000).toLocaleString("ja-JP") + " 時点の株価" : "";
  // 持っているときだけ、自分が買った値段(平均)と今の値段の差を、1株あたりで出す
  $("trade-mine").hidden = have === 0;
  $("trade-none").hidden = have > 0;
  if (have > 0) {
    const gain = roundMoney(q.price - h.avgPrice, q.currency);
    const pct = Math.round((gain / h.avgPrice) * 10000) / 100;
    const cls = gain > 0 ? "up" : gain < 0 ? "down" : "";
    const mark = gain > 0 ? "▲ +" : gain < 0 ? "▼ " : "±";
    $("trade-have").textContent = have.toLocaleString() + "株";
    $("trade-avg").textContent = money(h.avgPrice, q.currency);
    $("trade-gain").innerHTML = `<span class="${cls}">${mark}${esc(money(gain, q.currency))} <small>(${gain > 0 ? "+" : ""}${pct.toFixed(2)}%)</small></span>`;
  }
  $("trade-total").textContent = Number.isInteger(qty) && qty > 0 ? money(roundMoney(q.price * qty, q.currency), q.currency) : "-";
}

// ===== 銘柄のページの表示 =====

const chart = createChart($("chart"), { format: (v) => money(v, stockData?.currency) });
const RANGE_NAMES = { "1d": "今日", "5d": "この5日", "1mo": "この1か月", "6mo": "この6か月", "1y": "この1年", "5y": "この5年" };
const timeJst = (sec) => new Date(sec * 1000).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });

function renderRangeButtons() {
  for (const button of document.querySelectorAll("button[data-range]")) {
    button.setAttribute("aria-pressed", String(button.dataset.range === stockRange));
  }
}

// グラフの点の最後を、いちばん新しい株価にそろえる(大きな数字とグラフの右はしが同じになるように)
function chartPoints(d) {
  const points = d.points.slice();
  if (!points.length) return points;
  const last = points.at(-1);
  if (d.range === "1d" && d.time > last[0]) points.push([d.time, d.price]);
  else points[points.length - 1] = [last[0], d.price];
  return points;
}

// before: 取り直す前の値段。変わっていたら、大きな数字を一瞬光らせる
function renderStock(before) {
  if (!selected) return;
  const d = stockData;
  const q = quotes.get(selected);
  const currency = d?.currency || q?.currency;
  const name = displayName(selected, d?.name || q?.name);

  $("stock-tag").innerHTML = marketTag(selected);
  $("stock-name").textContent = name;
  $("stock-code").textContent = displayCode(selected) + (d?.exchange ? " · " + d.exchange : "");
  $("stock-price").textContent = d ? money(d.price, currency) : "-";
  $("stock-change").innerHTML = d ? diffHtml(d.price, d.previousClose, currency) + " <small>前日比</small>" : "";
  renderRangeButtons();

  if (d && before != null && before !== d.price) {
    const price = $("stock-price");
    price.classList.remove("flash-up", "flash-down");
    void price.offsetWidth; // アニメーションを最初からやり直すためのおまじない
    price.classList.add(d.price > before ? "flash-up" : "flash-down");
  }

  // 取引中かどうか(今が、今日の取引時間の中にあるか)
  const now = Date.now() / 1000;
  const open = d?.marketStart && d?.marketEnd && now >= d.marketStart && now <= d.marketEnd;
  document.querySelector("#stock-view .live").classList.toggle("on", !!open);
  $("stock-status").textContent = !d ? "読み込み中…"
    : `${open ? "取引中" : "取引時間外(最後の値段)"} · ${stockUpdatedAt.toLocaleTimeString("ja-JP")} に更新`;

  // くわしい情報
  const m = (v) => (v == null ? "-" : money(v, currency));
  $("info-prev").textContent = m(d?.previousClose);
  $("info-open").textContent = m(d?.open);
  $("info-high").textContent = m(d?.dayHigh);
  $("info-low").textContent = m(d?.dayLow);
  $("info-volume").textContent = d?.volume == null ? "-" : d.volume.toLocaleString("ja-JP") + "株";
  $("info-year-high").textContent = m(d?.yearHigh);
  $("info-year-low").textContent = m(d?.yearLow);
  $("info-exchange").textContent = d?.exchange || "-";
  $("info-hours").textContent = d?.marketStart && d?.marketEnd ? `${timeJst(d.marketStart)}〜${timeJst(d.marketEnd)}` : "-";

  document.title = d ? `${name} ${money(d.price, currency)} | ${BASE_TITLE}` : BASE_TITLE;

  if (!d) {
    $("chart-summary").textContent = "";
    return;
  }
  // グラフ
  const points = chartPoints(d);
  chart.update({
    points,
    range: d.range,
    previousClose: d.range === "1d" ? d.previousClose : null,
    sessionStart: d.marketStart,
    sessionEnd: d.marketEnd,
  });
  // 期間のはじめ(1日のときは前日終値)から、今までにどれだけ変わったか
  const start = d.range === "1d" ? d.previousClose : points[0]?.[1];
  $("chart-summary").innerHTML = start ? `${RANGE_NAMES[d.range]}の動き: ${diffHtml(d.price, start, currency)}` : "";
  const values = points.map((p) => p[1]);
  $("chart").setAttribute("aria-label", values.length
    ? `${RANGE_NAMES[d.range]}の値段の動きのグラフ。最高 ${money(Math.max(...values), currency)}、最低 ${money(Math.min(...values), currency)}、今 ${money(d.price, currency)}。← → キーで1つずつ見られます`
    : "値段の動きのグラフ");
  renderChartTable();
}

// 「表で見る」を開いているときだけ、グラフの点を新しい順に表にする
function renderChartTable() {
  if (!$("chart-table-box").open || !stockData) return;
  const d = stockData;
  const withTime = d.range === "1d" || d.range === "5d";
  const f = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
  $("chart-table-body").innerHTML = chartPoints(d).reverse().map(([t, v]) =>
    `<tr><td>${esc(f.format(new Date(t * 1000)))}</td><td class="num">${esc(money(v, d.currency))}</td></tr>`).join("");
}

function renderExchange() {
  const rate = fxRate();
  $("fx-rate").textContent = rate ? `1ドル = ${rate.toFixed(2)}円` : "-";
  const from = $("fx-direction").value;
  $("fx-amount-label").textContent = from === "JPY" ? "両替する円" : "両替するドル";
  const amount = Number($("fx-amount").value);
  $("fx-preview").textContent = amount > 0 && rate
    ? money(exchangeResult(roundMoney(amount, from), from, rate), from === "JPY" ? "USD" : "JPY")
    : "-";
}

function renderHoldings() {
  if (!account) return;
  const rows = Object.entries(account.holdings).map(([symbol, h]) => {
    const value = holdingValue(symbol, h);       // 今の価値の総額
    const cost = roundMoney(h.avgPrice * h.shares, h.currency); // 買ったときに払った額
    // 小数の計算の小さなずれで「-$0.00」と出ないように、1円・1セント単位に丸める
    const gain = roundMoney(value - cost, h.currency);
    const pct = Math.round((gain / cost) * 10000) / 100; // 0.01% 単位に丸めてから符号を決める
    const known = Number.isFinite(gain);
    const cls = !known ? "" : gain > 0 ? "up" : gain < 0 ? "down" : "";
    const mark = !known ? "" : gain > 0 ? "▲ +" : gain < 0 ? "▼ " : "";
    return `
      <article class="holding">
        <div class="holding-head">
          <div>${marketTag(symbol)} <b>${esc(displayName(symbol, h.name))}</b> <small>${esc(displayCode(symbol))}</small></div>
          <button class="small" data-select="${esc(symbol)}">見る ›</button>
        </div>
        <div class="holding-stats">
          <div class="stat">
            <span class="stat-label">持っている数</span>
            <span class="stat-value">${h.shares.toLocaleString()}<small>株</small></span>
          </div>
          <div class="stat">
            <span class="stat-label">今の価値(合計)</span>
            <span class="stat-value">${known ? esc(money(value, h.currency)) : "-"}</span>
          </div>
          <div class="stat gain">
            <span class="stat-label">買ったときとくらべて</span>
            <span class="stat-value ${cls}">${known ? `${mark}${esc(money(gain, h.currency))}` : "-"}</span>
            <span class="stat-sub ${cls}">${known ? `${gain > 0 ? "+" : ""}${pct.toFixed(2)}%` : ""}</span>
            <span class="stat-note">買ったときは ${esc(money(cost, h.currency))}</span>
          </div>
        </div>
      </article>`;
  });
  $("holdings-body").innerHTML = rows.join("");
  $("no-holdings").hidden = rows.length > 0;
}

// ===== 取引の記録(ランキングの計算に使う) =====

const LOG_KEEP_MS = 40 * 24 * 60 * 60 * 1000; // 40日より古い記録は消す(ランキングは最大1か月なので)

// 記録の最後に1つ足す。ついでに古い記録を消す
function appendLog(log, entry) {
  const now = Date.now();
  return [...(log || []).filter((e) => e.t >= now - LOG_KEEP_MS), { t: now, ...entry }];
}

// ===== フレンド =====

let friendUnsubs = [];           // フレンドまわりの見張りを止める関数たち
const friends = new Map();       // フレンドの uid → { key, since }
const friendData = new Map();    // フレンドの uid → そのフレンドのデータ(お金・株・記録)
const friendWatch = new Map();   // フレンドの uid → そのフレンドのデータの見張りを止める関数
let incoming = [];               // 届いた申請
let outgoing = [];               // 送った申請
let transfersIn = [];            // 受け取った送金(前のバージョンで送られたもの)
const claiming = new Set();      // 受け取り中の送金(2回受け取らないように)
let rankPeriod = "week";         // ランキングの期間
let rankCurrency = "JPY";        // ランキングでくらべるお金(円かドル)
let loansIn = [];                // 自分あての「貸すよ」の話(フレンドとの貸し借り)
let loansOut = [];               // 自分が貸した(貸そうとしている)話
const loanBusy = new Set();      // 処理中の貸し借り(2回動かないように)
let bankFromApp = false;         // アプリの中から「銀行」を開いたか
let friendsFromApp = false;      // アプリの中から「フレンド」を開いたか

const myKey = () => emailKey(auth.currentUser.email);

// 名前の電話帳(names/{見出し})に自分を登録する。登録済みなら何もしない
async function registerName(user) {
  const ref = doc(db, "names", emailKey(user.email));
  if (!(await getDoc(ref)).exists()) await setDoc(ref, { uid: user.uid });
}

// ログインした直後に1回だけ呼ぶ
async function prepareFriends(user) {
  // 前からあるアカウントには「見出し」と「記録を始めた時刻」が無いので、ここで足す
  const patch = {};
  if (!account.key) patch.key = emailKey(user.email);
  if (!account.logSince) {
    patch.logSince = Date.now();
    patch.log = account.log || [];
  }
  if (Object.keys(patch).length) await updateDoc(doc(db, "users", user.uid), patch).catch(() => {});
  try {
    await registerName(user);
  } catch (err) {
    friendsError(err);
  }
  if (auth.currentUser?.uid === user.uid) startFriends(user.uid);
}

function friendsError(err) {
  console.warn("friends:", err.code || err.message);
  showMessage("friends-error", err.code === "permission-denied"
    ? "フレンド機能はまだ準備中です。少したってからもう一度開いてください"
    : "フレンドの情報を読み込めませんでした。通信を確認してください", true);
}

// フレンドまわりのデータを見張る(変わるたびに画面を書きかえる)
function startFriends(uid) {
  const watch = (q, onData) => friendUnsubs.push(onSnapshot(q, onData, friendsError));
  const list = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  // フレンド一覧。フレンドのデータ(お金・株)の見張りは syncFriendWatch が、必要なときだけする
  watch(collection(db, "users", uid, "friends"), (snap) => {
    const ids = new Set(snap.docs.map((d) => d.id));
    for (const d of snap.docs) friends.set(d.id, d.data());
    for (const id of [...friends.keys()]) {
      if (ids.has(id)) continue;
      friends.delete(id);
      friendData.delete(id);
    }
    syncFriendWatch();
    renderFriends();
    scheduleRanking();
  });
  watch(query(collection(db, "requests"), where("to", "==", uid)), (snap) => { incoming = list(snap); renderFriends(); });
  watch(query(collection(db, "requests"), where("from", "==", uid)), (snap) => { outgoing = list(snap); renderFriends(); });
  // まだ受け取っていない送金だけを見張る(受け取りずみのものまで毎回読まないように)
  watch(query(collection(db, "transfers"), where("to", "==", uid), where("claimed", "==", false)), (snap) => {
    transfersIn = list(snap);
    for (const t of transfersIn) if (!t.claimed) claimTransfer(t.id); // 届いたお金は自動で受け取る
  });

  // フレンドとの貸し借り
  const loanError = (err) => {
    console.warn("loans:", err.code || err.message);
    showMessage("bank-error", err.code === "permission-denied"
      ? "フレンドとの貸し借りはまだ準備中です。少したってからもう一度開いてください"
      : "貸し借りの情報を読み込めませんでした。通信を確認してください", true);
  };
  friendUnsubs.push(onSnapshot(query(collection(db, "loans"), where("to", "==", uid)), (snap) => {
    loansIn = list(snap);
    renderBank();
  }, loanError));
  friendUnsubs.push(onSnapshot(query(collection(db, "loans"), where("from", "==", uid)), (snap) => {
    loansOut = list(snap);
    for (const l of loansOut) {
      if (l.status === "declined") refundLoan(l.id);            // 断られたら、預けたお金を戻す
      else if (l.status !== "reset" && l.paid > l.collected) collectLoan(l.id); // 返ってきたお金を受け取る(リセットで終わったものは除く)
    }
    renderBank();
  }, loanError));
}

// フレンドのデータ(お金・株)を使うのは、ランキングだけ。
// そこで v2.0.1 から、フレンドのページを開いていて、画面が見えているときだけ見張る。
// (前は、ずっと全員のデータを見張っていたので、だれかが株を売り買いするたびに、
//   フレンド全員のところで読み取りが1回ずつ増えていた。人数が増えるほど、どんどん多くなる)
function syncFriendWatch() {
  const want = !!auth.currentUser && !$("friends-view").hidden && document.visibilityState === "visible";
  for (const id of [...friendWatch.keys()]) {
    if (want && friends.has(id)) continue;
    friendWatch.get(id)();
    friendWatch.delete(id);
  }
  if (!want) return;
  for (const id of friends.keys()) {
    if (friendWatch.has(id)) continue;
    friendWatch.set(id, onSnapshot(doc(db, "users", id), (s) => {
      if (s.exists()) friendData.set(id, s.data());
      renderFriends();
      scheduleRanking();
    }, () => {}));
  }
}

function stopFriends() {
  friendUnsubs.forEach((stop) => stop());
  friendUnsubs = [];
  friendWatch.forEach((stop) => stop());
  friendWatch.clear();
  friends.clear();
  friendData.clear();
  incoming = outgoing = transfersIn = loansIn = loansOut = [];
  showMessage("friends-error", "");
  showMessage("bank-error", "");
  $("ranking-body").innerHTML = "";
}

// --- フレンド申請 ---

$("friend-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("friend-name").value.trim();
  if (!name) return;
  $("friend-submit").disabled = true;
  try {
    showMessage("friend-message", await sendRequest(name));
    $("friend-name").value = "";
  } catch (err) {
    showMessage("friend-message", err.code ? "申請できませんでした。通信を確認してください" : err.message, true);
  } finally {
    $("friend-submit").disabled = false;
  }
});

async function sendRequest(name) {
  const me = auth.currentUser.uid;
  if (name === account.name) throw new Error("自分には申請できません");
  const key = emailKey(nameToEmail(name));
  const found = await getDoc(doc(db, "names", key));
  if (!found.exists()) throw new Error(`「${name}」という名前の人は見つかりませんでした`);
  const to = found.data().uid;
  if (friends.has(to)) throw new Error(`${name}さんとは、もうフレンドです`);
  if (outgoing.some((r) => r.to === to)) throw new Error(`${name}さんには、もう申請しています。返事を待ってね`);
  // 相手からも申請が来ていたら、それを承認する
  const theirs = incoming.find((r) => r.from === to);
  if (theirs) {
    await acceptRequest(theirs);
    return `${name}さんからも申請が来ていたので、フレンドになりました`;
  }
  await setDoc(doc(db, "requests", `${me}_${to}`), { from: me, to, fromKey: myKey(), toKey: key, at: Date.now() });
  return `${name}さんに申請しました`;
}

// 承認: 2人のフレンド一覧に、おたがいを入れて、申請を消す(全部まとめて一気に)
async function acceptRequest(req) {
  const me = auth.currentUser.uid;
  const batch = writeBatch(db);
  batch.set(doc(db, "users", me, "friends", req.from), { key: req.fromKey, since: Date.now() });
  batch.set(doc(db, "users", req.from, "friends", me), { key: myKey(), since: Date.now() });
  batch.delete(doc(db, "requests", req.id));
  const mine = outgoing.find((r) => r.to === req.from);
  if (mine) batch.delete(doc(db, "requests", mine.id));
  await batch.commit();
}

async function unfriend(uid) {
  const me = auth.currentUser.uid;
  const batch = writeBatch(db);
  batch.delete(doc(db, "users", me, "friends", uid));
  batch.delete(doc(db, "users", uid, "friends", me));
  await batch.commit();
}

// 「承認」「断る」「取り消す」「貸す」「やめる」ボタン
$("friends-view").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button) return;
  const { act, id } = button.dataset;
  button.disabled = true;
  try {
    if (act === "accept") {
      const req = incoming.find((r) => r.id === id);
      if (req) await acceptRequest(req);
      showMessage("friend-message", `${keyToName(req.fromKey)}さんとフレンドになりました`);
    } else if (act === "decline" || act === "cancel") {
      await deleteDoc(doc(db, "requests", id));
    } else if (act === "lend") {
      lendTo = id;
      bankFromApp = true;
      location.hash = "#/bank";
    } else if (act === "unfriend") {
      const name = keyToName(friends.get(id)?.key);
      if (confirm(`${name}さんとフレンドをやめますか?`)) await unfriend(id);
    }
  } catch (err) {
    showMessage("friend-message", "うまくいきませんでした。通信を確認してください", true);
    console.warn(err);
  } finally {
    button.disabled = false;
  }
});

// --- 送金 ---
// v1.9.0 で「送金」はなくした(いくつものアカウントから1つのアカウントにお金を集められてしまうため)。
// それより前に送られて、まだ受け取っていない送金だけは受け取れるように残している。

// 届いた送金を受け取る: 送金を「受け取り済み」にして、自分のお金を増やす(一気に)
async function claimTransfer(id) {
  if (claiming.has(id)) return;
  claiming.add(id);
  try {
    const me = auth.currentUser.uid;
    const meRef = doc(db, "users", me);
    const transferRef = doc(db, "transfers", id);
    const t = await runTransaction(db, async (tx) => {
      const snap = await tx.get(transferRef);
      if (!snap.exists() || snap.data().claimed) return null; // もう受け取っていた
      const t = snap.data();
      const data = (await tx.get(meRef)).data();
      const cash = { ...data.cash };
      cash[t.currency] = roundMoney((cash[t.currency] || 0) + t.amount, t.currency);
      tx.update(transferRef, { claimed: true });
      tx.update(meRef, { cash, log: appendLog(data.log, { k: "recv", c: { [t.currency]: t.amount }, j: t.jpy }) });
      return t;
    });
    if (t) toast(`💰 ${keyToName(t.fromKey)}さんから ${money(t.amount, t.currency)} が届きました${t.note ? `「${t.note}」` : ""}`);
  } catch (err) {
    console.warn("claim:", err.code || err.message);
  } finally {
    claiming.delete(id);
  }
}

let toastTimer = null;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 6000);
}

// --- フレンドのページの表示 ---

function renderFriends() {
  if (!account) return;
  $("my-name").textContent = account.name;
  $("friends-badge").textContent = incoming.length;
  $("friends-badge").hidden = incoming.length === 0;

  const nameOf = (key) => esc(keyToName(key));
  $("incoming-list").innerHTML = incoming.map((r) => `
    <li><b>${nameOf(r.fromKey)}</b> さん
      <span class="actions">
        <button type="button" class="small" data-act="accept" data-id="${esc(r.id)}">承認</button>
        <button type="button" class="small toggle" data-act="decline" data-id="${esc(r.id)}">断る</button>
      </span></li>`).join("");
  $("no-incoming").hidden = incoming.length > 0;

  $("outgoing-list").innerHTML = outgoing.map((r) => `
    <li><b>${nameOf(r.toKey)}</b> さん <small>返事待ち</small>
      <span class="actions"><button type="button" class="small toggle" data-act="cancel" data-id="${esc(r.id)}">取り消す</button></span></li>`).join("");
  $("no-outgoing").hidden = outgoing.length > 0;

  const list = [...friends].sort((a, b) => keyToName(a[1].key).localeCompare(keyToName(b[1].key), "ja"));
  $("friends-list").innerHTML = list.map(([uid, f]) => `
    <li><b>${nameOf(f.key)}</b> さん
      <span class="actions">
        <button type="button" class="small" data-act="lend" data-id="${esc(uid)}">貸す</button>
        <button type="button" class="small toggle" data-act="unfriend" data-id="${esc(uid)}">やめる</button>
      </span></li>`).join("");
  $("friend-count").textContent = list.length ? `(${list.length}人)` : "";
  $("no-friends").hidden = list.length > 0;

}

// --- 利益ランキング ---

const seriesCache = new Map(); // 記号 → { at: 取った時刻, points: 値段の流れ }
let rankTimer = null;
let rankBusy = false;
let rankAgain = false;

// 過去の値段の流れ(1日ごと、6か月分)。10分間は取り直さない
async function pastSeries(symbol) {
  const hit = seriesCache.get(symbol);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.points;
  const data = await callPriceApi(`/chart?symbol=${encodeURIComponent(symbol)}&range=6mo`);
  seriesCache.set(symbol, { at: Date.now(), points: data.points });
  return data.points;
}

// データが続けて変わったときに何回も計算しないように、少し待ってから1回だけ計算する
function scheduleRanking() {
  if ($("friends-view").hidden) return;
  clearTimeout(rankTimer);
  rankTimer = setTimeout(updateRanking, 300);
}

async function updateRanking() {
  if (!account || $("friends-view").hidden) return;
  if (rankBusy) {
    rankAgain = true;
    return;
  }
  rankBusy = true;
  try {
    const member = (uid, d) => ({ uid, ...d, logSince: d.logSince ?? Date.now() });
    const members = [member(auth.currentUser.uid, account), ...[...friendData].map(([uid, d]) => member(uid, d))];
    const period = PERIODS[rankPeriod];
    if (!$("ranking-body").children.length) showMessage("ranking-message", "計算中…");

    // 今の株価と、期間のはじめの株価・為替レートを集める
    await loadQuotes(members.flatMap((m) => Object.keys(m.holdings || {})));
    const series = new Map();
    await Promise.all(symbolsAtStart(members, period).map(async (s) => {
      try {
        series.set(s, await pastSeries(s));
      } catch {
        // 取れなかった株は「計算できない」になる
      }
    }));
    const rows = buildRanking(members, period, rankCurrency, {
      nowPriceOf: (s) => quotes.get(s)?.price,
      pastPriceOf: (s, t) => priceAtTime(series.get(s), t),
    });
    renderRanking(rows, rankCurrency);
    showMessage("ranking-message", friendData.size ? "" : "フレンドができると、ここで利益をくらべられます");
  } catch (err) {
    showMessage("ranking-message", err.message, true);
  } finally {
    rankBusy = false;
    if (rankAgain) {
      rankAgain = false;
      scheduleRanking();
    }
  }
}

function renderRanking(rows, currency) {
  const cents = currency === "USD" ? 100 : 1; // ドルはセントまで
  const round = (v) => Math.round(v * cents) / cents;
  $("ranking-value-head").textContent = currency === "USD" ? "今のドルの資産" : "今の円の資産";
  const me = auth.currentUser?.uid;
  const medal = (rank) => ["🥇", "🥈", "🥉"][rank - 1] || rank;
  const signed = (v, text) => `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${text}</span>`;
  const day = (ms) => new Date(ms).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
  $("ranking-body").innerHTML = rows.map((r) => `
    <tr class="${r.uid === me ? "me" : ""}">
      <td class="rank">${Number.isFinite(r.profit) ? medal(r.rank) : "-"}</td>
      <td><b>${esc(r.name)}</b>${r.uid === me ? " <small>(あなた)</small>" : ""}${r.clipped ? `<br><small>${day(r.since)}から</small>` : ""}</td>
      <td class="num">${Number.isFinite(r.profit) ? signed(round(r.profit), esc(money(round(r.profit), currency))) : "-"}</td>
      <td class="num">${Number.isFinite(r.rate) ? signed(Math.round(r.rate * 10000), (Math.round(r.rate * 10000) / 100).toFixed(2) + "%") : "-"}</td>
      <td class="num">${Number.isFinite(r.nowValue) ? esc(money(round(r.nowValue), currency)) : "-"}</td>
    </tr>`).join("");
}

for (const button of document.querySelectorAll("button[data-rank-currency]")) {
  button.addEventListener("click", () => {
    rankCurrency = button.dataset.rankCurrency;
    for (const b of document.querySelectorAll("button[data-rank-currency]")) {
      b.setAttribute("aria-pressed", String(b === button));
    }
    updateRanking();
  });
}

for (const button of document.querySelectorAll("button[data-period]")) {
  button.addEventListener("click", () => {
    rankPeriod = button.dataset.period;
    for (const b of document.querySelectorAll("button[data-period]")) {
      b.setAttribute("aria-pressed", String(b === button));
    }
    $("ranking-body").innerHTML = "";
    updateRanking();
  });
}

// 1分ごとに、フレンドのページを開いているときだけ計算し直す(株価が動くので)
setInterval(() => {
  if (!$("friends-view").hidden && document.visibilityState === "visible") updateRanking();
}, 60_000);

$("friends-btn").addEventListener("click", () => {
  if (location.hash === "#/friends") return;
  friendsFromApp = true;
  location.hash = "#/friends";
});
$("friends-back-btn").addEventListener("click", () => {
  if (friendsFromApp) history.back();
  else location.hash = "#/";
  friendsFromApp = false;
});

// ===== 銀行(お金を借りる・返す)と、フレンドとの貸し借り =====
//
// 借金は、自分のデータの debts に1つずつ入れておく(銀行から借りたものも、フレンドから借りたものも)。
//   { id, lender: "bank" か貸してくれた人の uid, lenderKey, currency, principal, rate, start, due, payments }
// 返す額の計算は loans.js にまとめてある(利子は1日ごと、全員同じ)。
// フレンドとの貸し借りは、2人で見る「loans」にも同じ内容を書く(送金の封筒と同じ考え方)。

// 期限を過ぎた借金があるときに止めるのは「株を買う」ことと「銀行から借りる」ことだけ。
// 株を売る・両替・フレンドから借りる・返すはできる(返すお金を用意できるように)
const OVERDUE_TEXT = "返す期限を過ぎた借金があるので、銀行からは借りられません。先に返してください";
const OVERDUE_BUY_TEXT = "返す期限を過ぎた借金があるので、株を買えません。先に銀行のページで返してください(売ることはできます)";
let lendTo = null; // 「貸す」の相手として選んでおく人

// 期限を過ぎた借金があるか
function hasOverdue(data, now = Date.now()) {
  return (data?.debts || []).some((d) => isOverdue(d, now));
}

// 返し終わってから40日たった借金は、リストから消す(ランキングの計算には40日分あれば足りる)
function pruneDebts(debts, now) {
  return debts.filter((d) => {
    if (isOpen(d, now)) return true;
    const last = Math.max(d.start, ...(d.payments || []).map((p) => p.t));
    return last >= now - LOG_KEEP_MS;
  });
}

const percent = (rate) => `${(Math.round(rate * 10000) / 100).toLocaleString("ja-JP", { maximumFractionDigits: 2 })}%`;
const dateText = (ms) => new Date(ms).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const lenderName = (d) => (d.lender === "bank" ? "🏦 銀行" : `${keyToName(d.lenderKey)} さん`);

// --- 銀行から借りる ---

$("borrow-amount").addEventListener("input", renderBorrowPreview);

function renderBorrowPreview() {
  const amount = Math.floor(Number($("borrow-amount").value));
  $("borrow-preview").textContent = amount > 0
    ? `${LOAN_DAYS}日後の期限ぎりぎりに返すと ${money(owedAtDue(amount, BANK.rate, "JPY"), "JPY")}(利子 ${money(owedAtDue(amount, BANK.rate, "JPY") - amount, "JPY")})`
    : "";
}

$("borrow-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const amount = Math.floor(Number($("borrow-amount").value));
  if (!(amount >= BANK.min)) return showMessage("borrow-message", `${money(BANK.min, "JPY")}以上で入れてください`, true);
  $("borrow-submit").disabled = true;
  showMessage("borrow-message", "処理中…");
  try {
    const meRef = doc(db, "users", auth.currentUser.uid);
    await runTransaction(db, async (tx) => {
      const data = (await tx.get(meRef)).data();
      const now = Date.now();
      if (hasOverdue(data, now)) throw new Error(OVERDUE_TEXT);
      const debts = [...(data.debts || [])];
      const room = BANK.limit - totalOwed(debts.filter((d) => d.lender === "bank"), "JPY", now);
      if (amount > room) throw new Error(`銀行から借りられるのは、あと ${money(Math.max(0, room), "JPY")} までです`);
      debts.push({ id: newId(), lender: "bank", currency: "JPY", principal: amount, rate: BANK.rate, start: now, due: now + LOAN_TERM, payments: [] });
      const cash = { ...data.cash, JPY: roundMoney(data.cash.JPY + amount, "JPY") };
      tx.update(meRef, { cash, debts: pruneDebts(debts, now), log: appendLog(data.log, { k: "borrow", c: { JPY: amount } }) });
    });
    showMessage("borrow-message", `銀行から ${money(amount, "JPY")} を借りました。期限は ${dateText(Date.now() + LOAN_TERM)} です`);
    $("borrow-amount").value = "";
    renderBorrowPreview();
  } catch (err) {
    showMessage("borrow-message", errorText(err), true);
  } finally {
    $("borrow-submit").disabled = false;
  }
});

// --- 返す(銀行にも、フレンドにも) ---

async function repay(debtId, wanted) {
  const meRef = doc(db, "users", auth.currentUser.uid);
  return runTransaction(db, async (tx) => {
    const data = (await tx.get(meRef)).data();
    const debts = [...(data.debts || [])];
    const i = debts.findIndex((d) => d.id === debtId);
    if (i < 0) throw new Error("その借金は見つかりませんでした");
    const d = debts[i];
    const cur = d.currency;

    // フレンドから借りたものは、2人で見る loans の方も読む(そちらが正しい記録)
    let loanRef = null;
    let loan = d;
    if (d.lender !== "bank") {
      loanRef = doc(db, "loans", d.id);
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error("その借金の記録が見つかりませんでした");
      loan = snap.data();
    }
    const now = Date.now();
    const owed = owedAt(loan, now);
    if (owed <= 0) throw new Error("もう返し終わっています");
    const pay = roundIn(cur, Math.min(wanted ?? owed, owed));
    if (!(pay > 0)) throw new Error("返す額を入れてください");
    if ((data.cash[cur] || 0) < pay) throw new Error(cur === "JPY" ? "円が足りません" : "ドルが足りません");

    const payments = [...(loan.payments || []), { t: now, a: pay }];
    const done = pay >= owed;
    debts[i] = { ...d, payments };
    if (loanRef) tx.update(loanRef, { payments, paid: roundIn(cur, (loan.paid || 0) + pay), status: done ? "repaid" : "active" });
    const cash = { ...data.cash, [cur]: roundMoney(data.cash[cur] - pay, cur) };
    tx.update(meRef, { cash, debts: pruneDebts(debts, now), log: appendLog(data.log, { k: "repay", c: { [cur]: -pay } }) });
    return { pay, done, cur, name: lenderName(d) };
  });
}

// --- フレンドに貸す ---

for (const id of ["lend-currency", "lend-amount", "lend-rate"]) $(id).addEventListener("input", renderLendPreview);
$("lend-to").addEventListener("change", () => (lendTo = $("lend-to").value));

function lendInputs() {
  const cur = $("lend-currency").value;
  return { cur, amount: roundIn(cur, Number($("lend-amount").value)), rate: Math.round(Number($("lend-rate").value) * 100) / 10000 };
}

function renderLendPreview() {
  const { cur, amount, rate } = lendInputs();
  const ok = amount > 0 && rate >= 0 && rate <= MAX_FRIEND_RATE;
  const due = ok ? owedAtDue(amount, rate, cur) : 0;
  $("lend-preview").textContent = ok
    ? `手持ち ${money(account?.cash[cur] ?? 0, cur)}。相手が${LOAN_DAYS}日後の期限ぎりぎりに返すと ${money(due, cur)}(利子 ${money(roundIn(cur, due - amount), cur)})`
    : `手持ち ${money(account?.cash[cur] ?? 0, cur)}`;
}

$("lend-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const to = $("lend-to").value;
  const friend = friends.get(to);
  const { cur, amount, rate } = lendInputs();
  const note = $("lend-note").value.trim().slice(0, 40);
  if (!friend) return showMessage("lend-message", "貸す相手を選んでください", true);
  if (!(amount > 0)) return showMessage("lend-message", "金額を入れてください", true);
  if (!(rate >= 0 && rate <= MAX_FRIEND_RATE)) return showMessage("lend-message", "金利は 0%〜5% の間で決めてください", true);

  $("lend-submit").disabled = true;
  showMessage("lend-message", "処理中…");
  try {
    const me = auth.currentUser.uid;
    const meRef = doc(db, "users", me);
    const loanRef = doc(collection(db, "loans"));
    // 自分のお金を減らして(預けて)、「貸すよ」の話を作るのを一気に行う
    await runTransaction(db, async (tx) => {
      const data = (await tx.get(meRef)).data();
      if ((data.cash[cur] || 0) < amount) throw new Error(cur === "JPY" ? "円が足りません" : "ドルが足りません");
      tx.set(loanRef, {
        from: me, to, fromKey: myKey(), toKey: friend.key, currency: cur, principal: amount, rate, note,
        status: "offered", createdAt: Date.now(), start: null, due: null, payments: [], paid: 0, collected: 0,
      });
      const cash = { ...data.cash, [cur]: roundMoney(data.cash[cur] - amount, cur) };
      tx.update(meRef, { cash, log: appendLog(data.log, { k: "lend", c: { [cur]: -amount } }) });
    });
    showMessage("lend-message", `${keyToName(friend.key)}さんに「${money(amount, cur)} を 1日 ${percent(rate)} で貸すよ」と送りました。返事を待ってね`);
    $("lend-amount").value = "";
    $("lend-note").value = "";
  } catch (err) {
    showMessage("lend-message", err.code === "permission-denied" ? "貸せませんでした(フレンドではなくなっているかもしれません)" : errorText(err), true);
  } finally {
    $("lend-submit").disabled = false;
    renderLendPreview();
  }
});

// --- 借りたい人: フレンドに「貸して」とお願いする ---
// お願いの時点ではお金は動かない。相手が金利を決めて返事をくれたら(offered)、
// いつもの「貸すよ」の話と同じように、自分が「この金利で借りる」を押したときにお金がわたる。

$("ask-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const from = $("ask-to").value;
  const friend = friends.get(from);
  const cur = $("ask-currency").value;
  const amount = roundIn(cur, Number($("ask-amount").value));
  const note = $("ask-note").value.trim().slice(0, 40);
  if (!friend) return showMessage("ask-message", "お願いする相手を選んでください", true);
  if (!(amount > 0)) return showMessage("ask-message", "金額を入れてください", true);

  $("ask-submit").disabled = true;
  showMessage("ask-message", "処理中…");
  try {
    await setDoc(doc(collection(db, "loans")), {
      from, to: auth.currentUser.uid, fromKey: friend.key, toKey: myKey(), currency: cur, principal: amount, rate: null, note,
      status: "requested", asked: true, createdAt: Date.now(), start: null, due: null, payments: [], paid: 0, collected: 0,
    });
    showMessage("ask-message", `${keyToName(friend.key)}さんに「${money(amount, cur)} 貸して」とお願いしました。金利を決めて返事をくれるのを待ってね`);
    $("ask-amount").value = "";
    $("ask-note").value = "";
  } catch (err) {
    showMessage("ask-message", err.code === "permission-denied" ? "お願いできませんでした(フレンドではなくなっているかもしれません)" : errorText(err), true);
  } finally {
    $("ask-submit").disabled = false;
  }
});

// --- 貸す人: 届いた「貸して」のお願いに、金利を決めて返事する ---
// 返事をするときにお金を預ける(「貸すよ」の話を自分から送るときと同じ)。

async function answerRequest(id, rate) {
  const meRef = doc(db, "users", auth.currentUser.uid);
  const loanRef = doc(db, "loans", id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(loanRef);
    if (!snap.exists() || snap.data().status !== "requested") throw new Error("このお願いはもう終わっています");
    const l = snap.data();
    const data = (await tx.get(meRef)).data();
    if ((data.cash[l.currency] || 0) < l.principal) throw new Error(l.currency === "JPY" ? "円が足りません" : "ドルが足りません");
    tx.update(loanRef, { status: "offered", rate });
    const cash = { ...data.cash, [l.currency]: roundMoney(data.cash[l.currency] - l.principal, l.currency) };
    tx.update(meRef, { cash, log: appendLog(data.log, { k: "lend", c: { [l.currency]: -l.principal } }) });
    return l;
  });
}

// お願いの欄に入れた金利(%)を、計算に使う形(0.001 など)にする
function requestRate(id) {
  const input = $("bank-view").querySelector(`input[data-rate-input="${CSS.escape(id)}"]`);
  return input && input.value !== "" ? Math.round(Number(input.value) * 100) / 10000 : NaN;
}

function requestPreviewText(l, rate) {
  if (!(rate >= 0 && rate <= MAX_FRIEND_RATE)) return "金利は 0%〜5% の間で決めてください";
  const due = owedAtDue(l.principal, rate, l.currency);
  return `相手が${LOAN_DAYS}日後の期限ぎりぎりに返すと ${money(due, l.currency)}(利子 ${money(roundIn(l.currency, due - l.principal), l.currency)})`;
}

$("requests-list").addEventListener("input", (e) => {
  const id = e.target.dataset?.rateInput;
  const l = id && loansOut.find((x) => x.id === id);
  const out = l && $("bank-view").querySelector(`[data-rate-preview="${CSS.escape(id)}"]`);
  if (out) out.textContent = requestPreviewText(l, requestRate(id));
});

// --- 借りる人: 「貸すよ」の話を受ける・断る ---

async function takeLoan(id) {
  const meRef = doc(db, "users", auth.currentUser.uid);
  const loanRef = doc(db, "loans", id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(loanRef);
    if (!snap.exists() || snap.data().status !== "offered") throw new Error("この話はもう終わっています");
    const l = snap.data();
    const data = (await tx.get(meRef)).data();
    const now = Date.now();
    const debt = { id, lender: l.from, lenderKey: l.fromKey, currency: l.currency, principal: l.principal, rate: l.rate, start: now, due: now + LOAN_TERM, payments: [] };
    tx.update(loanRef, { status: "active", start: now, due: now + LOAN_TERM });
    const cash = { ...data.cash, [l.currency]: roundMoney((data.cash[l.currency] || 0) + l.principal, l.currency) };
    tx.update(meRef, { cash, debts: pruneDebts([...(data.debts || []), debt], now), log: appendLog(data.log, { k: "borrow", c: { [l.currency]: l.principal } }) });
    return l;
  });
}

// --- 貸す人: 取り消す・断られたお金を戻す・返ってきたお金を受け取る ---

// status を from → to に変えて、預けたお金を自分に戻す
async function takeBack(id, from, to) {
  const meRef = doc(db, "users", auth.currentUser.uid);
  const loanRef = doc(db, "loans", id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(loanRef);
    if (!snap.exists() || snap.data().status !== from) return null;
    const l = snap.data();
    const data = (await tx.get(meRef)).data();
    tx.update(loanRef, { status: to });
    const cash = { ...data.cash, [l.currency]: roundMoney((data.cash[l.currency] || 0) + l.principal, l.currency) };
    tx.update(meRef, { cash, log: appendLog(data.log, { k: "refund", c: { [l.currency]: l.principal } }) });
    return l;
  });
}

async function once(id, job) {
  if (loanBusy.has(id)) return;
  loanBusy.add(id);
  try {
    await job();
  } catch (err) {
    console.warn("loan:", err.code || err.message);
  } finally {
    loanBusy.delete(id);
  }
}

function refundLoan(id) {
  return once(id, async () => {
    const l = await takeBack(id, "declined", "refunded");
    if (l) toast(`↩ ${keyToName(l.toKey)}さんが借りるのを断ったので、${money(l.principal, l.currency)} が戻りました`);
  });
}

function collectLoan(id) {
  return once(id, async () => {
    const meRef = doc(db, "users", auth.currentUser.uid);
    const loanRef = doc(db, "loans", id);
    const got = await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) return null;
      const l = snap.data();
      const amount = roundIn(l.currency, l.paid - l.collected);
      if (!(amount > 0)) return null;
      const data = (await tx.get(meRef)).data();
      // 返してもらったお金のうち、元金(貸したお金)のぶん。ランキングで「利益」に入れないために記録する
      const principalPart = roundIn(l.currency, Math.min(l.paid, l.principal) - Math.min(l.collected, l.principal));
      tx.update(loanRef, { collected: l.paid });
      const cash = { ...data.cash, [l.currency]: roundMoney((data.cash[l.currency] || 0) + amount, l.currency) };
      tx.update(meRef, {
        cash,
        log: appendLog(data.log, { k: "collect", c: { [l.currency]: amount }, f: { [l.currency]: principalPart } }),
      });
      return { l, amount };
    });
    if (got) toast(`💰 ${keyToName(got.l.toKey)}さんから ${money(got.amount, got.l.currency)} 返してもらいました${got.l.status === "repaid" ? "(全部返してもらいました)" : ""}`);
  });
}

// --- 銀行のページのボタン ---

$("bank-view").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-bank]");
  if (!button) return;
  const { bank: act, id } = button.dataset;
  button.disabled = true;
  try {
    if (act === "repay" || act === "repay-all") {
      let wanted = null;
      if (act === "repay") {
        const input = $("bank-view").querySelector(`input[data-repay-input="${CSS.escape(id)}"]`);
        wanted = Number(input?.value);
        if (!(wanted > 0)) throw new Error("返す額を入れてください");
      }
      showMessage("repay-message", "処理中…");
      const r = await repay(id, wanted);
      showMessage("repay-message", `${r.name}に ${money(r.pay, r.cur)} 返しました${r.done ? "。全部返し終わりました🎉" : ""}`);
    } else if (act === "take") {
      const l = await takeLoan(id);
      toast(`💰 ${keyToName(l.fromKey)}さんから ${money(l.principal, l.currency)} を借りました。期限は ${dateText(Date.now() + LOAN_TERM)} です`);
    } else if (act === "decline") {
      await updateDoc(doc(db, "loans", id), { status: "declined" });
    } else if (act === "answer") {
      const rate = requestRate(id);
      if (!(rate >= 0 && rate <= MAX_FRIEND_RATE)) throw new Error("金利は 0%〜5% の間で決めてください");
      showMessage("requests-message", "処理中…");
      const l = await answerRequest(id, rate);
      showMessage("requests-message", `${keyToName(l.toKey)}さんに「1日 ${percent(rate)} でいい?」と返事しました。OKが来たらお金がわたります`);
    } else if (act === "refuse") {
      await updateDoc(doc(db, "loans", id), { status: "refused" });
      showMessage("requests-message", "お願いを断りました");
    } else if (act === "withdraw") {
      await updateDoc(doc(db, "loans", id), { status: "withdrawn" });
    } else if (act === "cancel") {
      const l = await takeBack(id, "offered", "cancelled");
      if (l) showMessage("lent-message", `取り消しました。${money(l.principal, l.currency)} が戻りました`);
    }
  } catch (err) {
    const where = act.startsWith("repay") ? "repay-message" : act === "cancel" ? "lent-message"
      : act === "answer" || act === "refuse" ? "requests-message" : act === "withdraw" ? "ask-message" : "bank-error";
    showMessage(where, err.code ? "うまくいきませんでした。通信を確認してください" : err.message, true);
    if (err.code) console.warn(err);
  } finally {
    button.disabled = false;
  }
});

$("bank-btn").addEventListener("click", () => {
  if (location.hash === "#/bank") return;
  bankFromApp = true;
  location.hash = "#/bank";
});

$("bank-back-btn").addEventListener("click", () => {
  if (bankFromApp) history.back();
  else location.hash = "#/";
  bankFromApp = false;
});

// --- 銀行のページの表示 ---

function renderBank() {
  if (!account) return;
  const now = Date.now();
  const offers = loansIn.filter((l) => l.status === "offered");
  const requests = loansOut.filter((l) => l.status === "requested").sort((a, b) => a.createdAt - b.createdAt);
  // 返事が必要なもの(届いた「貸すよ」と「貸して」)の数をバッジに出す
  const todo = offers.length + requests.length;
  $("bank-badge").textContent = todo;
  $("bank-badge").hidden = todo === 0;
  renderSummary();
  if ($("bank-view").hidden) return;

  // まとめ
  const debts = (account.debts || []).filter((d) => isOpen(d, now)).sort((a, b) => a.due - b.due);
  $("debt-total").textContent = money(totalOwed(debts, "JPY", now), "JPY");
  const usd = totalOwed(debts, "USD", now);
  $("debt-total-usd").textContent = usd > 0 ? `ほかにドルで ${money(usd, "USD")}` : "";
  const room = BANK.limit - totalOwed(debts.filter((d) => d.lender === "bank"), "JPY", now);
  $("bank-room").textContent = money(Math.max(0, room), "JPY");

  // 借りているお金
  const keepInputs = new Map([...$("debts-list").querySelectorAll("input[data-repay-input]")].map((i) => [i.dataset.repayInput, i.value]));
  $("debts-list").innerHTML = debts.map((d) => {
    const owed = owedAt(d, now);
    const next = owedAt(d, d.start + periodsAt(d.start, now) * DAY); // 次に利子がついたときの額
    const late = now > d.due;
    const left = Math.ceil((d.due - now) / DAY);
    const paid = (d.payments || []).reduce((s, p) => s + p.a, 0);
    return `
      <article class="loan ${late ? "overdue" : ""}">
        <div class="loan-head">
          <span><b>${esc(lenderName(d))}</b> <small>から借りている</small></span>
          <span>${late ? `<span class="tag-overdue">⚠ 期限切れ(${dateText(d.due)})</span>` : `期限 <b>${dateText(d.due)}</b> <small>(あと${left}日)</small>`}</span>
        </div>
        <div class="loan-owed"><small>今返すなら</small>${esc(money(owed, d.currency))}</div>
        <div class="loan-facts">
          <span>借りた額 <b>${esc(money(d.principal, d.currency))}</b></span>
          <span>金利 <b>1日 ${percent(d.rate)}</b></span>
          <span>次に利子がつくと <b>${esc(money(next, d.currency))}</b></span>
          ${paid > 0 ? `<span>返した合計 <b>${esc(money(roundIn(d.currency, paid), d.currency))}</b></span>` : ""}
        </div>
        <div class="row">
          <input type="number" min="0" step="any" placeholder="返す額" aria-label="返す額" data-repay-input="${esc(d.id)}" value="${esc(keepInputs.get(d.id) ?? "")}">
          <button type="button" class="small" data-bank="repay" data-id="${esc(d.id)}">返す</button>
          <button type="button" class="small secondary" data-bank="repay-all" data-id="${esc(d.id)}">全部返す</button>
        </div>
      </article>`;
  }).join("");
  $("no-debts").hidden = debts.length > 0;

  // 貸す相手・お願いする相手の選択肢(フレンド)
  const list = [...friends].sort((a, b) => keyToName(a[1].key).localeCompare(keyToName(b[1].key), "ja"));
  const options = list.length
    ? list.map(([uid, f]) => `<option value="${esc(uid)}">${esc(keyToName(f.key))} さん</option>`).join("")
    : `<option value="">フレンドがいません</option>`;
  const pick = list.some(([uid]) => uid === lendTo) ? lendTo : $("lend-to").value;
  const askPick = $("ask-to").value;
  $("lend-to").innerHTML = options;
  $("ask-to").innerHTML = options;
  if (list.some(([uid]) => uid === pick)) $("lend-to").value = pick;
  if (list.some(([uid]) => uid === askPick)) $("ask-to").value = askPick;
  $("lend-submit").disabled = list.length === 0;
  $("ask-submit").disabled = list.length === 0;

  // 自分が送った「貸して」のお願い(返事待ちと、断られたもの。新しい順に5件まで)
  // 返事待ちは全部、断られたものは1日以内のものだけ(画面をすっきりさせるため)
  const asks = loansIn.filter((l) => l.asked && (l.status === "requested" || (l.status === "refused" && l.createdAt > now - DAY)))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  $("asks-list").innerHTML = asks.map((l) => `
      <article class="loan">
        <div class="loan-head">
          <span><b>${esc(keyToName(l.fromKey))} さん</b> <small>に</small> <b>${esc(money(l.principal, l.currency))}</b></span>
          <span class="tag-status">${l.status === "requested" ? "返事待ち" : "断られた"}</span>
        </div>
        ${l.status === "requested" ? `<div class="row"><button type="button" class="small toggle" data-bank="withdraw" data-id="${esc(l.id)}">取り下げる</button></div>` : ""}
      </article>`).join("");

  // 届いた「貸して」のお願い(金利を決めて返事する)
  const keepRates = new Map([...$("requests-list").querySelectorAll("input[data-rate-input]")].map((i) => [i.dataset.rateInput, i.value]));
  $("requests-list").innerHTML = requests.map((l) => {
    const value = keepRates.get(l.id) ?? "0.1";
    return `
      <article class="loan">
        <div class="loan-head"><span><b>${esc(keyToName(l.toKey))} さん</b> <small>が「貸して」</small></span></div>
        <div class="loan-owed">${esc(money(l.principal, l.currency))}</div>
        ${l.note ? `<p class="hint">「${esc(l.note)}」</p>` : ""}
        <p class="hint">手持ち ${esc(money(account.cash[l.currency] ?? 0, l.currency))}</p>
        <div class="row">
          <label>1日の金利(%)
            <input type="number" min="0" step="0.01" value="${esc(value)}" data-rate-input="${esc(l.id)}">
          </label>
        </div>
        <p class="hint" data-rate-preview="${esc(l.id)}">${esc(requestPreviewText(l, value === "" ? NaN : Math.round(Number(value) * 100) / 10000))}</p>
        <div class="row">
          <button type="button" class="small" data-bank="answer" data-id="${esc(l.id)}">この金利で返事する</button>
          <button type="button" class="small toggle" data-bank="refuse" data-id="${esc(l.id)}">断る</button>
        </div>
      </article>`;
  }).join("");
  $("no-requests").hidden = requests.length > 0;
  renderLendPreview();
  renderBorrowPreview();

  // 届いた「貸すよ」の話
  $("offers-list").innerHTML = offers.map((l) => {
    const due = owedAtDue(l.principal, l.rate, l.currency);
    return `
      <article class="loan">
        <div class="loan-head"><span><b>${esc(keyToName(l.fromKey))} さん</b> <small>${l.asked ? "から、あなたのお願いへの返事" : "から"}</small></span></div>
        <div class="loan-owed">${esc(money(l.principal, l.currency))}</div>
        <div class="loan-facts">
          <span>金利 <b>1日 ${percent(l.rate)}</b></span>
          <span>${LOAN_DAYS}日後に返すと <b>${esc(money(due, l.currency))}</b></span>
        </div>
        ${l.note ? `<p class="hint">「${esc(l.note)}」</p>` : ""}
        <div class="row">
          <button type="button" class="small" data-bank="take" data-id="${esc(l.id)}">${l.asked ? "この金利で借りる" : "借りる"}</button>
          <button type="button" class="small toggle" data-bank="decline" data-id="${esc(l.id)}">${l.asked ? "やめる" : "断る"}</button>
        </div>
      </article>`;
  }).join("");
  $("no-offers").hidden = offers.length > 0;

  // 貸しているお金(新しい順に20件まで)
  const STATUS = { offered: "返事待ち", active: "貸している", repaid: "全部返してもらった", declined: "断られた", refunded: "断られた(お金は戻りました)", cancelled: "取り消した", reset: "リセットで終わり" };
  // 返事待ち・貸している途中のものは全部、終わったもの(返してもらった・断られた・取り消した)は新しい3件だけ
  const byNew = (a, b) => b.createdAt - a.createdAt;
  const going = loansOut.filter((l) => l.status === "offered" || l.status === "active").sort(byNew);
  const done = loansOut.filter((l) => ["repaid", "declined", "refunded", "cancelled", "reset"].includes(l.status)).sort(byNew).slice(0, 3);
  const lent = [...going, ...done];
  $("lent-list").innerHTML = lent.map((l) => {
    const owed = l.status === "active" ? owedAt(l, now) : 0;
    const late = l.status === "active" && now > l.due;
    return `
      <article class="loan ${late ? "overdue" : ""}">
        <div class="loan-head">
          <span><b>${esc(keyToName(l.toKey))} さん</b> <small>に</small> <b>${esc(money(l.principal, l.currency))}</b></span>
          <span class="tag-status">${STATUS[l.status] || esc(l.status)}</span>
        </div>
        ${l.status === "active" ? `<div class="loan-owed"><small>今返してもらうなら</small>${esc(money(owed, l.currency))}</div>` : ""}
        <div class="loan-facts">
          <span>金利 <b>1日 ${percent(l.rate)}</b></span>
          ${l.due ? `<span>期限 <b>${dateText(l.due)}</b>${late ? ` <span class="tag-overdue">期限切れ</span>` : ""}</span>` : ""}
          ${l.paid > 0 ? `<span>返してもらった合計 <b>${esc(money(l.paid, l.currency))}</b></span>` : ""}
        </div>
        ${l.status === "offered" ? `<div class="row"><button type="button" class="small toggle" data-bank="cancel" data-id="${esc(l.id)}">取り消す</button></div>` : ""}
      </article>`;
  }).join("");
  $("no-lent").hidden = lent.length > 0;
}

// 利子は1日ごとにつくので、ページを開いたままでも1分ごとに表示を新しくする
setInterval(() => {
  if (account && document.visibilityState === "visible") renderBank();
}, 60_000);

// ===== ワールド(土地と工場) =====
//
// 決まりと計算は world.js、地図を描くのは world-map.js。ここでは画面の表示と、データの読み書きをする。
// v2.0.0: 世界のマスは全部、world/main という1つのデータに入れた。地図を開いても「読み取り」は1回で済む。
// 地図は、ワールドのページを開いている間だけ見張る(ページを閉じたら止める)。

// 期限切れの借金があるときは、お金を払って土地や工場を手に入れることもできない(株を買うのと同じ考え方)。
// 工場のお金を受け取ることと、転居で持ってきた分を無料でもらうことはできる
const OVERDUE_WORLD_TEXT = "返す期限を過ぎた借金があるので、土地や工場は買えません。先に銀行のページで返してください";
const RETRY_MS = 5 * 60 * 1000; // うまくいかなかったときに、もう一度ためすまでの時間(読み取りを使いすぎないように)
const worldRef = doc(db, "world", "main");
let worldDoc = null;      // world/main の中身
const cells = new Map();  // マスの名前(x_y) → { owner, x, y, home, lv, key }
let cellsReady = false;   // 世界のデータを一度でも読めたか
let stopCells = null;     // 世界の見張りを止める関数
let worldPick = null;     // 選んでいるマス
let worldFromApp = false; // アプリの中から「ワールド」を開いたか
let worldCentered = false; // 地図を自分の家に合わせたか
let homeBusy = false;     // 家を用意している最中か
let homeTriedAt = 0;      // 最後に家の用意をためした時刻
let collectBusy = false;  // 工場のお金を受け取っている最中か

const userRef = () => doc(db, "users", auth.currentUser.uid);
const worldSize = () => worldDoc?.size || START_SIZE;
const xyText = (id) => {
  const { x, y } = parseId(id);
  return `(${x}, ${y})`;
};
const dateTimeText = (ms) => new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

// world/main の中身から、マスの Map を作る(地図や計算で使いやすい形にする)
function readCells(data, into = new Map()) {
  into.clear();
  for (const [id, c] of Object.entries(data?.cells || {})) {
    into.set(id, { owner: c.o, x: c.x, y: c.y, home: !!c.h, lv: c.l || 0, key: data.players?.[c.o]?.k || "" });
  }
  return into;
}

function worldError(err) {
  console.warn("world:", err.code || err.message);
  showMessage("world-error", err.code === "permission-denied"
    ? "ワールドはまだ準備中です。少したってからもう一度開いてください"
    : err.code ? "ワールドの情報を読み込めませんでした。通信を確認してください" : err.message, true);
}

// 世界を見張る(ワールドのページを開いたときだけ)
function startCells() {
  if (stopCells) return;
  stopCells = onSnapshot(worldRef, (snap) => {
    worldDoc = snap.exists() ? snap.data() : { size: START_SIZE, cells: {}, players: {} };
    readCells(worldDoc, cells);
    cellsReady = true;
    showMessage("world-error", "");
    renderWorld();
  }, worldError);
}

// ワールドのページを閉じたら、見張りを止める(開いていない間に読み取りが数えられないように)
function pauseCells() {
  stopCells?.();
  stopCells = null;
  cellsReady = false;
}

function stopWorld() {
  pauseCells();
  cells.clear();
  worldDoc = null;
  worldCentered = false;
  worldPick = null;
  homeBusy = collectBusy = false;
  homeTriedAt = 0;
  showMessage("world-error", "");
  showMessage("world-message", "");
}

// 家を建てられるマスの中から、1つをランダムに選ぶ
function randomHomeSpot(map, size) {
  const spots = [];
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) if (canBeHome(map, x, y, size)) spots.push(cellId(x, y));
  }
  return spots.length ? spots[Math.floor(Math.random() * spots.length)] : null;
}

// 自分の分の players を書く(c: 自分のマスの一覧、t: 今さわったマス)
const playerPath = () => new FieldPath("players", auth.currentUser.uid);
const cellPath = (id) => new FieldPath("cells", id);

// 家がまだない人に、ランダムな場所の家を用意する。混んできたら、先に世界を広げる
async function ensureHome(user) {
  if (homeBusy || account?.world?.home || Date.now() - homeTriedAt < RETRY_MS) return;
  homeBusy = true;
  homeTriedAt = Date.now();
  try {
    await registerName(user).catch(() => {}); // 名前のキーを書くので、電話帳への登録を先にすませる
    if (!(await getDoc(worldRef)).exists()) {
      await setDoc(worldRef, { size: START_SIZE, cells: {}, players: {} }).catch(() => {}); // だれかが先に作っていれば失敗してよい
    }
    for (let tries = 0; tries < 5; tries++) {
      const result = await runTransaction(db, async (tx) => {
        const me = (await tx.get(userRef())).data();
        const wd = (await tx.get(worldRef)).data();
        if (me.world?.home) return "done";
        const mine = wd.players?.[user.uid]?.c || [];
        // 世界にはもう自分のマスがある(自分のデータのほうだけ消えていた)ときは、世界の方から作り直す
        if (mine.length) {
          const home = mine.find((id) => wd.cells[id]?.h) || mine[0];
          const land = mine.filter((id) => id !== home);
          const factories = {};
          for (const id of land) if (wd.cells[id]?.l) factories[id] = { lv: wd.cells[id].l, at: Date.now() };
          tx.update(userRef(), { world: { home, land, factories, carry: [] } });
          return "done";
        }
        const map = readCells(wd);
        if (shouldGrow(map.size, wd.size)) return "grow";
        const id = randomHomeSpot(map, wd.size);
        if (!id) throw new Error("空いている場所が見つかりませんでした");
        const { x, y } = parseId(id);
        tx.update(worldRef, cellPath(id), { o: user.uid, x, y, h: true, l: 0 }, playerPath(), { k: myKey(), c: [id], t: id });
        tx.update(userRef(), { world: { home: id, land: [], factories: {}, carry: [] } });
        return "done";
      });
      if (result === "done") return;
      // 混んできたので、世界を広げる(たて・よこ GROW マスずつ)
      await runTransaction(db, async (tx) => {
        const wd = (await tx.get(worldRef)).data();
        if (shouldGrow(Object.keys(wd.cells).length, wd.size)) tx.update(worldRef, { size: wd.size + GROW });
      });
    }
  } catch (err) {
    worldError(err);
  } finally {
    homeBusy = false;
  }
}

// 自分のデータと世界のデータを読んでから job を実行するトランザクション
function worldTx(job) {
  return runTransaction(db, async (tx) => {
    const data = (await tx.get(userRef())).data();
    if (!data.world?.home) throw new Error("まだ家の準備ができていません。少し待ってください");
    const wd = (await tx.get(worldRef)).data();
    return job(tx, data, wd, Date.now());
  });
}

// 工場のお金を受け取る(たまっているときだけ。自分のデータしか読まない)
async function collectFactories() {
  if (collectBusy || !account?.world || payout(account.world.factories, Date.now()).sum <= 0) return;
  collectBusy = true;
  try {
    const got = await runTransaction(db, async (tx) => {
      const data = (await tx.get(userRef())).data();
      const paid = payout(data.world?.factories, Date.now());
      if (paid.sum <= 0) return 0;
      tx.update(userRef(), {
        cash: { ...data.cash, JPY: data.cash.JPY + paid.sum },
        world: { ...data.world, factories: paid.factories },
        log: appendLog(data.log, { k: "factory", c: { JPY: paid.sum } }),
      });
      return paid.sum;
    });
    if (got) toast(`🏭 工場から ${money(got, "JPY")} 入りました`);
  } catch (err) {
    console.warn("collect:", err.code || err.message);
  } finally {
    collectBusy = false;
  }
}

// 空いているマスを手に入れる(free = 転居で持ってきた分を無料で使う。工場があったものは、工場ごと置かれる)
function claimLand(id, free) {
  const uid = auth.currentUser.uid;
  return worldTx(async (tx, data, wd, now) => {
    const w = data.world;
    const map = readCells(wd);
    const { x, y } = parseId(id);
    if (map.has(id)) throw new Error("このマスは、もうだれかのものです");
    const info = claimInfo(map, uid, w, x, y, wd.size);
    if (!info) throw new Error("自分のマスのとなりしか手に入れられません");
    if (free && !info.free) throw new Error("無料でもらえる分は残っていません");
    const carry = [...(w.carry || [])];
    const lv = free ? carry.shift() || 0 : 0;
    const price = free ? 0 : landPrice(w.land.length);
    if (price && hasOverdue(data, now)) throw new Error(OVERDUE_WORLD_TEXT);
    if (data.cash.JPY < price) throw new Error(`円が足りません(${money(price, "JPY")} 必要です)`);
    const list = wd.players?.[uid]?.c || [];
    tx.update(worldRef, cellPath(id), { o: uid, x, y, h: false, l: lv }, playerPath(), { k: myKey(), c: [...list, id], t: id });
    const factories = { ...(w.factories || {}) };
    if (lv) factories[id] = { lv, at: now };
    const patch = { world: { ...w, land: [...w.land, id], factories, carry } };
    if (price) {
      patch.cash = { ...data.cash, JPY: data.cash.JPY - price };
      patch.log = appendLog(data.log, { k: "land", c: { JPY: -price } });
    }
    tx.update(userRef(), patch);
    if (!free) return `${xyText(id)} を ${money(price, "JPY")} で買いました`;
    return lv ? `${xyText(id)} に、前の土地と工場(レベル${lv})をうつしました` : `${xyText(id)} に、前の土地をうつしました`;
  });
}

// 工場を建てる(レベル0 → 1)か、レベルを1つ上げる
function upgradeFactory(id) {
  const uid = auth.currentUser.uid;
  return worldTx(async (tx, data, wd, now) => {
    const w = data.world;
    if (!w.land.includes(id) || wd.cells[id]?.o !== uid) throw new Error("自分の土地にしか工場は建てられません");
    if (hasOverdue(data, now)) throw new Error(OVERDUE_WORLD_TEXT);
    const lv = wd.cells[id].l || 0;
    if (lv >= MAX_LEVEL) throw new Error("もういちばん上のレベルです");
    const cost = FACTORY[lv + 1].cost;
    // 先に、今のレベルでたまったぶんを受け取っておく(レベルが上がるのはここから先のぶん)
    const paid = payout(w.factories, now);
    const yen = data.cash.JPY + paid.sum;
    if (yen < cost) throw new Error(`円が足りません(${money(cost, "JPY")} 必要です)`);
    let log = data.log;
    if (paid.sum) log = appendLog(log, { k: "factory", c: { JPY: paid.sum } });
    log = appendLog(log, { k: "build", c: { JPY: -cost } });
    const factories = { ...paid.factories, [id]: { lv: lv + 1, at: paid.factories[id]?.at ?? now } };
    tx.update(worldRef, new FieldPath("cells", id, "l"), lv + 1, new FieldPath("players", uid, "t"), id);
    tx.update(userRef(), { cash: { ...data.cash, JPY: yen - cost }, world: { ...w, factories }, log });
    return lv ? `工場をレベル${lv + 1}にしました` : "工場を建てました。12時間ごとにお金が入ります";
  });
}

// 転居する。今の家と土地は全部手放す。手放した土地の数だけ、新しい家のとなりに無料でうつせる(工場もそのまま)
function moveHome(id) {
  const uid = auth.currentUser.uid;
  return worldTx(async (tx, data, wd, now) => {
    const w = data.world;
    const { x, y } = parseId(id);
    if (hasOverdue(data, now)) throw new Error(OVERDUE_WORLD_TEXT);
    const mine = wd.players?.[uid]?.c || [w.home, ...w.land];
    const map = readCells(wd);
    if (map.has(id)) throw new Error("このマスは、もうだれかのものです");
    for (const m of mine) map.delete(m); // 自分のマスは手放すので、空いているものとして考える
    if (!canBeHome(map, x, y, wd.size)) throw new Error("まわりが全部ふさがっているマスには転居できません");
    // 先にたまった工場のお金を受け取る
    const paid = payout(w.factories, now);
    const yen = data.cash.JPY + paid.sum;
    if (yen < MOVE_COST) throw new Error(`円が足りません(${money(MOVE_COST, "JPY")} 必要です)`);
    // 持っていく土地: 家以外の自分のマスの工場レベル(高い順。工場がないものは 0)
    const carry = [...(w.carry || []), ...mine.filter((m) => m !== w.home).map((m) => wd.cells[m]?.l || 0)].sort((a, b) => b - a);
    const args = [];
    for (const m of mine) args.push(cellPath(m), deleteField());
    args.push(cellPath(id), { o: uid, x, y, h: true, l: 0 }, playerPath(), { k: myKey(), c: [id], t: id });
    tx.update(worldRef, ...args);
    let log = data.log;
    if (paid.sum) log = appendLog(log, { k: "factory", c: { JPY: paid.sum } });
    log = appendLog(log, { k: "move", c: { JPY: -MOVE_COST } });
    tx.update(userRef(), {
      cash: { ...data.cash, JPY: yen - MOVE_COST },
      world: { home: id, land: [], factories: {}, carry },
      log,
    });
    return carry.length
      ? `${xyText(id)} に転居しました。前の土地 ${carry.length}マス を、新しい家のとなりに無料でうつせます`
      : `${xyText(id)} に転居しました`;
  });
}

// ===== v2.0.0 のリセット =====
// ワールドを作り直したので、全員の土地をなくし、借金を帳消しにして、総資産を 500万円 にそろえる。
// だれでも、次にログインしたときに1回だけ自分のデータで行う(resetV が 1 になったら終わり)。
//   ・株はそのまま(減らさない)。持っているドルもそのまま
//   ・500万円 に足りないぶんは円でもらう。多いときはドルから減らす(ドルで減らしきれなければそのまま)
//   ・ランキングの記録はここから始め直す
let resetBusy = false;
let resetTriedAt = 0;

async function resetForV2(user) {
  if (resetBusy || !account || account.resetV || Date.now() - resetTriedAt < RETRY_MS) return;
  resetBusy = true;
  resetTriedAt = Date.now();
  try {
    const symbols = Object.keys(account.holdings || {});
    await loadQuotes([FX_SYMBOL, ...symbols]);
    const rate = fxRate();
    if (!rate) throw new Error("為替レートを取れませんでした");
    // フレンドとの貸し借りで、まだ終わっていないものを終わりにする(借金は帳消し)
    for (const field of ["from", "to"]) {
      const snap = await getDocs(query(collection(db, "loans"), where(field, "==", user.uid)));
      for (const d of snap.docs) {
        const l = d.data();
        if (["requested", "offered", "active", "declined"].includes(l.status) && l.createdAt < RESET_CUTOFF) {
          await updateDoc(d.ref, { status: "reset" });
        }
      }
    }
    const result = await runTransaction(db, async (tx) => {
      const data = (await tx.get(userRef())).data();
      if (data.resetV) return null;
      let stockJPY = 0;
      for (const [s, h] of Object.entries(data.holdings || {})) {
        const price = quotes.get(s)?.price ?? h.avgPrice; // 値段が取れない株は、買った値段で数える
        stockJPY += price * h.shares * (h.currency === "USD" ? rate : 1);
      }
      const before = { JPY: data.cash.JPY || 0, USD: data.cash.USD || 0 };
      const cash = resetCash(before.JPY, before.USD, stockJPY, rate);
      tx.update(userRef(), { cash, debts: [], log: [], logSince: Date.now(), world: deleteField(), resetV: 1 });
      return { before, cash };
    });
    if (result) {
      const gotJPY = result.cash.JPY - result.before.JPY;
      const lostUSD = result.before.USD - result.cash.USD;
      toast(`🌏 ワールドを作り直しました。土地と借金をなくして、総資産を500万円にそろえました`
        + (gotJPY > 0 ? `(+${money(gotJPY, "JPY")})` : lostUSD > 0 ? `(−${money(lostUSD, "USD")})` : ""));
    }
  } catch (err) {
    console.warn("reset:", err.code || err.message);
  } finally {
    resetBusy = false;
  }
}

// --- ワールドのページの表示 ---

function renderWorld() {
  if (!account || $("world-view").hidden) return;
  const w = account.world;
  const now = Date.now();
  $("world-home").textContent = w ? xyText(w.home) : "準備中…";
  $("world-land").textContent = w ? `${w.land.length}マス` : "-";
  $("world-income").textContent = money(totalIncome(w?.factories), "JPY");
  $("world-factories").textContent = `工場 ${Object.keys(w?.factories || {}).length}つ`;
  const next = nextPayAt(w?.factories);
  $("world-next").textContent = next ? dateTimeText(Math.max(next, now)) : "工場がありません";
  const carry = w?.carry || [];
  $("world-free").hidden = !carry.length;
  $("world-free-n").textContent = carry.length;
  $("world-free-f").textContent = carry.filter((l) => l > 0).length ? `(工場 ${carry.filter((l) => l > 0).length}つ を含む)` : "";

  if (!w || !cellsReady) {
    worldMap.setData(null);
    $("world-pick").innerHTML = `<p class="hint">読み込み中…</p>`;
    return;
  }
  const size = worldSize();
  // はじめて開いたときは、自分の家をまん中に出す
  if (!worldCentered) {
    const home = parseId(w.home);
    worldMap.setData({ size, cells, uid: auth.currentUser.uid, marks: new Map() });
    worldMap.center(home.x, home.y);
    worldCentered = true;
  }

  // 買える・無料でもらえるマス = 自分のマスのとなりの空き地
  const uid = auth.currentUser.uid;
  const marks = new Map();
  const free = carry.length > 0;
  for (const c of cells.values()) {
    if (c.owner !== uid) continue;
    for (const [x, y] of neighbors(c.x, c.y, size)) {
      const id = cellId(x, y);
      if (!cells.has(id)) marks.set(id, free ? "free" : "buy");
    }
  }
  worldMap.setData({ size, cells, uid, marks, pick: worldPick, initialOf: (c) => keyToName(c.key).slice(0, 1) });
  renderPick(w, uid);
}

// 世界の全体(小さな地図)。大きな地図で見ているところを白い枠で囲む
let miniFrame = 0;
function renderMiniMap() {
  cancelAnimationFrame(miniFrame);
  miniFrame = requestAnimationFrame(() => {
    const canvas = $("world-mini");
    const ctx = canvas.getContext("2d");
    const s = canvas.width / worldSize();
    const uid = auth.currentUser?.uid;
    ctx.fillStyle = "#0a1022";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const c of cells.values()) {
      ctx.fillStyle = c.owner === uid ? (c.home ? "#9ff4ff" : "#22e4ff") : "#ff3fd8";
      ctx.fillRect(c.x * s, c.y * s, Math.max(s, 1.5), Math.max(s, 1.5));
    }
    const v = worldMap.view();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.strokeRect(v.x0 * s, v.y0 * s, (v.x1 - v.x0) * s, (v.y1 - v.y0) * s);
    $("world-where").textContent = `まん中 (${Math.floor(v.cx)}, ${Math.floor(v.cy)}) ・ 世界 ${worldSize()}×${worldSize()}`;
  });
}

// 選んだマスのくわしい情報と、できること
function renderPick(w, uid) {
  if (!worldPick) {
    $("world-pick").innerHTML = `<p class="hint">地図のマスを押すと、ここに出ます</p>`;
    return;
  }
  const { x, y } = parseId(worldPick);
  const size = worldSize();
  if (!inWorld(x, y, size)) {
    $("world-pick").innerHTML = `<p class="hint">世界の外です</p>`;
    return;
  }
  const c = cells.get(worldPick);
  const lines = [];
  const actions = [];
  let title;
  if (c && c.owner === uid) {
    if (c.home) {
      title = "🏠 あなたの家";
    } else if (c.lv) {
      const f = w.factories?.[worldPick];
      title = `🏭 あなたの工場 レベル${c.lv}`;
      lines.push(`12時間ごとに <b>${money(incomeOf(c.lv), "JPY")}</b>`);
      if (f) lines.push(`次に入る: <b>${dateTimeText(Math.max(f.at + PERIOD, Date.now()))}</b>`);
      if (c.lv < MAX_LEVEL) {
        actions.push(`<button type="button" data-world="up">レベル${c.lv + 1}にする(${money(FACTORY[c.lv + 1].cost, "JPY")})</button>`);
        lines.push(`レベル${c.lv + 1}になると 12時間ごとに <b>${money(incomeOf(c.lv + 1), "JPY")}</b>`);
      } else {
        lines.push("いちばん上のレベルです");
      }
    } else {
      title = "あなたの土地";
      lines.push(`工場を建てると 12時間ごとに <b>${money(incomeOf(1), "JPY")}</b>`);
      actions.push(`<button type="button" data-world="up">🏭 工場を建てる(${money(FACTORY[1].cost, "JPY")})</button>`);
    }
  } else if (c) {
    const name = esc(keyToName(c.key));
    title = `${name} さんの${c.home ? "家" : c.lv ? `工場(レベル${c.lv})` : "土地"}`;
    lines.push("ほかの人のマスは買えません");
  } else {
    title = "空いているマス";
    const info = claimInfo(cells, uid, w, x, y, size);
    if (info?.free) {
      const lv = w.carry[0];
      actions.push(`<button type="button" data-world="free">前の土地をここにうつす(無料${lv ? `・工場レベル${lv}つき` : ""})</button>`);
    } else if (info) {
      actions.push(`<button type="button" data-world="buy">買う(${money(landPrice(w.land.length), "JPY")})</button>`);
    } else {
      lines.push("自分のマスのとなりではないので、買えません");
    }
    const others = new Map([...cells].filter(([, v]) => v.owner !== uid));
    if (canBeHome(others, x, y, size)) {
      actions.push(`<button type="button" class="secondary" data-world="move">ここに転居する(${money(MOVE_COST, "JPY")})</button>`);
    }
  }
  $("world-pick").innerHTML = `
    <h3 class="pick-title">${title} <small>(${x}, ${y})</small></h3>
    ${lines.length ? `<ul class="pick-lines">${lines.map((l) => `<li>${l}</li>`).join("")}</ul>` : ""}
    ${actions.length ? `<div class="row pick-actions">${actions.join("")}</div>` : ""}`;
}

// 大きな地図(ドラッグで動かす・拡大縮小・押したマスを選ぶ。くわしくは world-map.js)
const worldMap = createWorldMap($("world-canvas"), {
  onPick(id) {
    worldPick = id;
    showMessage("world-message", "");
    renderWorld();
  },
  onView: renderMiniMap,
});

// 「+」「−」「家へ」のボタン
document.addEventListener("click", (e) => {
  const button = e.target.closest("button[data-map]");
  if (!button || !account?.world) return;
  const act = button.dataset.map;
  if (act === "in") worldMap.zoom(1.5);
  else if (act === "out") worldMap.zoom(1 / 1.5);
  else {
    const home = parseId(account.world.home);
    worldMap.center(home.x, home.y);
  }
});

// 座標を入れて、そのマスを見る
$("world-go").addEventListener("submit", (e) => {
  e.preventDefault();
  const x = Number($("world-go-x").value);
  const y = Number($("world-go-y").value);
  if (!inWorld(x, y, worldSize())) {
    showMessage("world-message", `座標は 0〜${worldSize() - 1} の整数で入れてください`, true);
    return;
  }
  worldMap.center(x, y);
  worldPick = cellId(x, y);
  showMessage("world-message", "");
  renderWorld();
});

// 小さな地図を押したら、そこを大きな地図に出す
$("world-mini").addEventListener("click", (e) => {
  if (!account?.world || !cellsReady) return;
  const rect = e.currentTarget.getBoundingClientRect();
  worldMap.center(
    Math.floor(((e.clientX - rect.left) / rect.width) * worldSize()),
    Math.floor(((e.clientY - rect.top) / rect.height) * worldSize()),
  );
});

// 選んだマスでのボタン(買う・無料でうつす・工場・転居)
document.addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-world]");
  if (!button || !worldPick) return;
  const act = button.dataset.world;
  const id = worldPick;
  if (act === "move" && !confirm(`${xyText(id)} に転居しますか?(${money(MOVE_COST, "JPY")})\n今の家と土地は手放します。手放した土地は、新しい家のとなりに無料でうつせます(工場もそのまま)。`)) return;
  for (const b of document.querySelectorAll("button[data-world]")) b.disabled = true;
  showMessage("world-message", "処理中…");
  try {
    const text = act === "buy" ? await claimLand(id, false)
      : act === "free" ? await claimLand(id, true)
      : act === "up" ? await upgradeFactory(id)
      : await moveHome(id);
    if (act === "move") {
      const p = parseId(id);
      worldMap.center(p.x, p.y);
    }
    showMessage("world-message", text);
  } catch (err) {
    showMessage("world-message", err.code ? "うまくいきませんでした。通信を確認してください" : err.message, true);
    if (err.code) console.warn(err);
  } finally {
    for (const b of document.querySelectorAll("button[data-world]")) b.disabled = false;
  }
});

$("world-btn").addEventListener("click", () => {
  if (location.hash === "#/world") return;
  worldFromApp = true;
  location.hash = "#/world";
});
$("world-back-btn").addEventListener("click", () => {
  if (worldFromApp) history.back();
  else location.hash = "#/";
  worldFromApp = false;
});

// 1分ごとに、たまった工場のお金を受け取り、表示を新しくする(お金がたまっていなければ、何も読まない)
setInterval(() => {
  if (!account || account.banned || document.visibilityState !== "visible") return;
  if (!account.resetV) resetForV2(auth.currentUser);
  else if (!account.world?.home) ensureHome(auth.currentUser);
  else collectFactories();
  renderWorld();
}, 60_000);

// ===== 管理者(v2.1.0 / v2.2.0) =====
//
// 管理者(名前が ADMIN_NAME のアカウント)だけが使えるページ。
//   1. 招待パスワード(新規登録に必要)を作る。新しく作ると、前のものは使えなくなる
//   2. ユーザーを選ぶ(名前で探す・一覧から押す)と、パスワードとお金と状態が見られる
//   3. そのユーザーのお金を増やす・減らす(v2.2.0 で減らすも)
//   4. パスワードを変える(v2.2.0。中継サーバーにたのむ)
//   5. 一時ストップする・やめる(v2.2.0)
//   6. ユーザーの一覧(v2.2.0)、管理者の操作の記録(v2.2.0)
// このファイルはだれでも読めるので、ここでボタンをかくしても「守り」にはならない。
// 本当の守りは firestore.rules と中継サーバーで、管理者のログイン用アドレスのときだけ許している。

const inviteRef = doc(db, "config", "invite");
let adminTarget = null;        // 選んでいるユーザー { uid, name, user: users のデータ, secret: secrets のデータ }
let adminOpened = false;       // 管理者のページを開いて、招待パスワードと記録を読んだか
const adminUsers = new Map();  // 一覧で読んだユーザー: uid → { uid, name, user, secret }
let adminLogItems = [];        // 操作の記録(新しい順)
let lastGiftAt = null;         // お知らせずみの「管理者からのお金」の時刻

const isAdmin = () => !!auth.currentUser && account?.key === emailKey(nameToEmail(ADMIN_NAME));

function stopAdmin() {
  adminTarget = null;
  adminOpened = false;
  adminUsers.clear();
  adminLogItems = [];
  $("admin-user").hidden = true;
  $("admin-table").hidden = true;
  $("admin-list").innerHTML = "";
  $("admin-log").innerHTML = "";
  $("invite-code").textContent = "-";
  $("invite-at").textContent = "";
  for (const id of ["invite-message", "admin-search-message", "admin-gift-message", "admin-pw-message",
    "admin-ban-message", "admin-list-message", "admin-log-message"]) showMessage(id, "");
}

// 招待パスワードを作る: まぎらわしい文字(0 と O、1 と I など)を除いた英数字6文字。英字と数字を両方ふくめる
const INVITE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const INVITE_DIGITS = "23456789";
function makeInviteCode() {
  const all = INVITE_LETTERS + INVITE_DIGITS;
  for (;;) {
    const nums = crypto.getRandomValues(new Uint32Array(6)); // 予想されにくい乱数
    const code = Array.from(nums, (n) => all[n % all.length]).join("");
    if (/[A-Z]/.test(code) && /[0-9]/.test(code)) return code;
  }
}

function showInvite(data) {
  $("invite-code").textContent = data?.code || "まだありません";
  $("invite-at").textContent = data?.at ? `(${new Date(data.at).toLocaleString("ja-JP")} に作成)` : "";
}

// --- 操作の記録(adminLog) ---
// 記録は、その操作と同じトランザクション・バッチの中で書く(操作だけ成功して記録がない、ということがないように)
const ACTION_TEXT = {
  invite: "招待パスワードを作り直した",
  give: "お金をあげた",
  take: "お金を減らした",
  password: "パスワードを変えた",
  ban: "一時ストップした",
  unban: "一時ストップをやめた",
};
const newLogRef = () => doc(collection(db, "adminLog"));
const logEntry = (action, target, detail = "") =>
  ({ at: Date.now(), action, targetUid: target?.uid || "", targetName: target?.name || "", detail });

function pushAdminLog(entry) {
  adminLogItems = [entry, ...adminLogItems].slice(0, 30);
  renderAdminLog();
}

function renderAdminLog() {
  $("admin-log").innerHTML = adminLogItems.map((e) => `
    <li><small>${esc(new Date(e.at).toLocaleString("ja-JP"))}</small>${esc(ACTION_TEXT[e.action] || e.action)}${
      e.targetName ? ` <b>${esc(e.targetName)}</b> さん` : ""}${e.detail ? ` ${esc(e.detail)}` : ""}</li>`).join("");
  showMessage("admin-log-message", adminLogItems.length ? "" : "まだ記録はありません");
}

// 管理者のページを開いたとき、今の招待パスワードと操作の記録を1回だけ読む
async function openAdmin() {
  if (adminOpened) return;
  adminOpened = true;
  try {
    const [invite, logs] = await Promise.all([
      getDoc(inviteRef),
      getDocs(query(collection(db, "adminLog"), orderBy("at", "desc"), limit(30))),
    ]);
    showInvite(invite.exists() ? invite.data() : null);
    adminLogItems = logs.docs.map((d) => d.data());
    renderAdminLog();
  } catch (err) {
    adminOpened = false;
    showMessage("invite-message", "読めませんでした: " + (err.code || err.message), true);
  }
}

$("invite-new").addEventListener("click", async () => {
  if (!confirm("新しい招待パスワードを作りますか?\n今の招待パスワードは使えなくなります。")) return;
  $("invite-new").disabled = true;
  try {
    const data = { code: makeInviteCode(), at: Date.now() };
    const entry = logEntry("invite", null, data.code);
    const batch = writeBatch(db);
    batch.set(inviteRef, data);
    batch.set(newLogRef(), entry);
    await batch.commit();
    showInvite(data);
    pushAdminLog(entry);
    showMessage("invite-message", "新しい招待パスワードを作りました");
  } catch (err) {
    showMessage("invite-message", errorText(err), true);
  }
  $("invite-new").disabled = false;
});

// --- ユーザーを選ぶ ---

function stateText(user) {
  return user.banned ? "⛔ 一時ストップ中" : "ふつう";
}

function showAdminUser() {
  const t = adminTarget;
  $("admin-user").hidden = !t;
  if (!t) return;
  $("admin-user-name").textContent = t.name;
  $("admin-user-pw").textContent = t.secret?.pw ?? "まだ記録がありません(その人が次にログインしたときに記録されます)";
  $("admin-user-jpy").textContent = money(t.user.cash?.JPY ?? 0, "JPY");
  $("admin-user-usd").textContent = money(t.user.cash?.USD ?? 0, "USD");
  $("admin-user-state").textContent = stateText(t.user);
  $("admin-user-state").classList.toggle("tag-banned", !!t.user.banned);
  $("admin-ban").textContent = t.user.banned ? "一時ストップをやめる" : "一時ストップする";
  $("admin-ban").disabled = t.uid === auth.currentUser.uid; // 自分はストップできない
}

function pickUser(entry) {
  adminTarget = entry;
  for (const id of ["admin-gift-message", "admin-pw-message", "admin-ban-message"]) showMessage(id, "");
  showAdminUser();
}

// 選んでいるユーザーのデータが変わったら、画面と一覧の両方を新しくする
function updateTarget(patch) {
  if (!adminTarget) return;
  adminTarget = { ...adminTarget, ...patch };
  if (adminUsers.has(adminTarget.uid)) {
    adminUsers.set(adminTarget.uid, adminTarget);
    renderAdminList();
  }
  showAdminUser();
}

$("admin-search").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("admin-name").value.trim();
  if (!name) return;
  showMessage("admin-search-message", "探しています…");
  try {
    const found = await getDoc(doc(db, "names", emailKey(nameToEmail(name))));
    if (!found.exists()) return showMessage("admin-search-message", `「${name}」というユーザーは見つかりませんでした`, true);
    const uid = found.data().uid;
    const [userSnap, secretSnap] = await Promise.all([getDoc(doc(db, "users", uid)), getDoc(doc(db, "secrets", uid))]);
    if (!userSnap.exists()) return showMessage("admin-search-message", "このユーザーのデータがありません", true);
    pickUser({ uid, name, user: userSnap.data(), secret: secretSnap.exists() ? secretSnap.data() : null });
    showMessage("admin-search-message", "");
  } catch (err) {
    showMessage("admin-search-message", "読めませんでした: " + (err.code || err.message), true);
  }
});

// --- お金をあげる・減らす ---

$("admin-gift-mode").addEventListener("change", () => {
  $("admin-gift-submit").textContent = $("admin-gift-mode").value === "take" ? "減らす" : "あげる";
});

$("admin-gift").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!adminTarget) return;
  const target = adminTarget;
  const take = $("admin-gift-mode").value === "take";
  const currency = $("admin-gift-currency").value;
  const amount = roundMoney(Number($("admin-gift-amount").value), currency);
  if (!Number.isFinite(amount) || amount <= 0) return showMessage("admin-gift-message", "額を正しく入れてください", true);
  if (amount > 1e12) return showMessage("admin-gift-message", "一度に動かせるのは 1兆 までです", true);
  if (!confirm(`${target.name} さんの ${money(amount, currency)} を${take ? "減らし" : "あげ"}ますか?`)) return;

  showMessage("admin-gift-message", "処理中…");
  try {
    const ref = doc(db, "users", target.uid);
    const delta = take ? -amount : amount;
    const entry = logEntry(take ? "take" : "give", target, money(amount, currency));
    const user = await runTransaction(db, async (tx) => {
      const d = (await tx.get(ref)).data();
      const now = d.cash?.[currency] || 0;
      if (now + delta < 0) throw new Error(`${target.name} さんは ${money(now, currency)} しか持っていません`);
      const cash = { ...d.cash, [currency]: roundMoney(now + delta, currency) };
      // 記録の種類は「gift」。ランキングでは「外から入った(出た)お金」として数えるので、利益にも損にもならない
      const log = appendLog(d.log, { k: "gift", c: { [currency]: delta } });
      tx.update(ref, { cash, log });
      tx.set(newLogRef(), entry);
      return { ...d, cash, log };
    });
    updateTarget({ user });
    pushAdminLog(entry);
    $("admin-gift-amount").value = "";
    showMessage("admin-gift-message", `${target.name} さんの ${money(amount, currency)} を${take ? "減らし" : "あげ"}ました`);
  } catch (err) {
    showMessage("admin-gift-message", errorText(err), true);
  }
});

// --- パスワードを変える ---
// ログインのしくみ(Firebase Authentication)のパスワードは、本人しか変えられない。
// そこで、特別な鍵(サービスアカウント)を持っている中継サーバーにたのむ。
// 中継サーバーは「たのんだのが本当に管理者か」を確かめてから変える。

const ADMIN_API_ERRORS = {
  not_configured: "中継サーバーの準備ができていません(サービスアカウントの鍵がまだ登録されていません)",
  forbidden: "管理者だと確かめられませんでした。ログインし直してください",
  bad_request: "新しいパスワードは6文字以上にしてください",
  user_not_found: "そのユーザーはログインのしくみの中に見つかりませんでした",
};

$("admin-pw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!adminTarget) return;
  const target = adminTarget;
  const password = $("admin-pw-new").value;
  if (password.length < 6) return showMessage("admin-pw-message", ADMIN_API_ERRORS.bad_request, true);
  if (!confirm(`${target.name} さんのパスワードを「${password}」に変えますか?\nその人は、次から新しいパスワードでログインします。`)) return;

  showMessage("admin-pw-message", "変更中…");
  try {
    const idToken = await auth.currentUser.getIdToken(); // 「わたしは管理者です」という、Firebase が出した証明書
    let res;
    try {
      res = await fetch(PRICE_API_URL + "/admin/password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + idToken },
        body: JSON.stringify({ uid: target.uid, password }),
      });
    } catch {
      throw new Error("中継サーバーにつながりませんでした");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(ADMIN_API_ERRORS[data.error] || "パスワードを変えられませんでした(" + (data.error || res.status) + ")");

    // パスワードの記録も新しくする(記録には、パスワードそのものは書かない)
    const secret = { pw: password, name: target.name, at: serverTimestamp() };
    const entry = logEntry("password", target);
    const batch = writeBatch(db);
    batch.set(doc(db, "secrets", target.uid), secret);
    batch.set(newLogRef(), entry);
    await batch.commit();
    updateTarget({ secret: { ...secret, at: null } });
    pushAdminLog(entry);
    $("admin-pw-new").value = "";
    showMessage("admin-pw-message", `${target.name} さんのパスワードを変えました`);
  } catch (err) {
    showMessage("admin-pw-message", errorText(err), true);
  }
});

// --- 一時ストップ ---

$("admin-ban").addEventListener("click", async () => {
  if (!adminTarget || adminTarget.uid === auth.currentUser.uid) return;
  const target = adminTarget;
  const banned = !target.user.banned;
  if (!confirm(banned
    ? `${target.name} さんを一時ストップしますか?\nストップ中は、売り買いなどが何もできなくなります。`
    : `${target.name} さんの一時ストップをやめますか?`)) return;

  showMessage("admin-ban-message", "処理中…");
  try {
    const entry = logEntry(banned ? "ban" : "unban", target);
    const batch = writeBatch(db);
    batch.update(doc(db, "users", target.uid), { banned });
    batch.set(newLogRef(), entry);
    await batch.commit();
    updateTarget({ user: { ...target.user, banned } });
    pushAdminLog(entry);
    showMessage("admin-ban-message", banned ? "一時ストップしました" : "一時ストップをやめました");
  } catch (err) {
    showMessage("admin-ban-message", errorText(err), true);
  }
});

// --- ユーザーの一覧 ---

function loginText(secret) {
  const at = secret?.at?.toDate?.();
  return at ? at.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";
}

function renderAdminList() {
  const list = [...adminUsers.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
  $("admin-table").hidden = list.length === 0;
  $("admin-list").innerHTML = list.map((u) => `
    <tr class="${u.user.banned ? "banned" : ""}">
      <td><button type="button" class="toggle small" data-admin-pick="${esc(u.uid)}">${esc(u.name)}</button></td>
      <td class="admin-pw">${esc(u.secret?.pw ?? "-")}</td>
      <td class="num">${esc(money(u.user.cash?.JPY ?? 0, "JPY"))}</td>
      <td class="num">${esc(money(u.user.cash?.USD ?? 0, "USD"))}</td>
      <td class="num">${Object.keys(u.user.holdings || {}).length}銘柄</td>
      <td>${esc(loginText(u.secret))}</td>
      <td>${esc(stateText(u.user))}</td>
    </tr>`).join("");
}

$("admin-list-load").addEventListener("click", async () => {
  $("admin-list-load").disabled = true;
  showMessage("admin-list-message", "読みこみ中…");
  try {
    const [users, secrets] = await Promise.all([getDocs(collection(db, "users")), getDocs(collection(db, "secrets"))]);
    const secretOf = new Map(secrets.docs.map((d) => [d.id, d.data()]));
    adminUsers.clear();
    for (const d of users.docs) {
      const user = d.data();
      adminUsers.set(d.id, { uid: d.id, name: user.name || "(名前なし)", user, secret: secretOf.get(d.id) || null });
    }
    renderAdminList();
    showMessage("admin-list-message", `${adminUsers.size}人`);
  } catch (err) {
    showMessage("admin-list-message", "読めませんでした: " + (err.code || err.message), true);
  }
  $("admin-list-load").disabled = false;
});

$("admin-list").addEventListener("click", (e) => {
  const button = e.target.closest("[data-admin-pick]");
  const entry = button && adminUsers.get(button.dataset.adminPick);
  if (!entry) return;
  pickUser(entry);
  showMessage("admin-search-message", "");
  $("admin-user").scrollIntoView({ behavior: "smooth", block: "start" });
});

$("admin-btn").addEventListener("click", () => {
  if (location.hash !== "#/admin") location.hash = "#/admin";
});
$("admin-back-btn").addEventListener("click", () => {
  location.hash = "#/";
});

// 管理者がお金を動かしたら、お知らせを出す(自分の記録に「gift」が増えたとき)。
// どこまでお知らせしたかはブラウザに覚えておくので、ログインしていない間の分も、次に開いたときに出る
function noticeGifts() {
  const seenKey = "giftSeen_" + auth.currentUser.uid;
  if (lastGiftAt === null) lastGiftAt = Number(localStorage.getItem(seenKey)) || account.logSince || 0;
  const fresh = (account.log || []).filter((e) => e.k === "gift" && e.t > lastGiftAt);
  for (const g of fresh) {
    const [cur, amount] = Object.entries(g.c)[0];
    toast(amount >= 0
      ? `🎁 管理者から ${money(amount, cur)} をもらいました`
      : `管理者により ${money(-amount, cur)} 減りました`);
  }
  if (fresh.length) {
    lastGiftAt = Math.max(...fresh.map((e) => e.t));
    localStorage.setItem(seenKey, String(lastGiftAt));
  }
}

// --- 一時ストップされている人の画面 ---
// ストップ中は、アプリの画面のかわりに「一時ストップ中です」を出す(ログアウトはできる)
function showBanned(banned) {
  $("banned-view").hidden = !banned;
  $("app-view").hidden = banned || !auth.currentUser;
  for (const id of ["friends-btn", "bank-btn", "world-btn"]) $(id).hidden = banned;
}

// ===== バージョンと Update Log =====

const SEEN_KEY = "lastSeenVersion";

// 1つ前のバージョンと比べて、どの数字が上がったかでアップデートの種類を決める
function updateKind(index) {
  const prev = UPDATES[index + 1];
  if (!prev) return { cls: "release", label: "リリース" };
  const [a, b] = [UPDATES[index].version, prev.version].map((v) => v.split(".").map(Number));
  if (a[0] !== b[0]) return { cls: "major", label: "大型アップデート" };
  if (a[1] !== b[1]) return { cls: "minor", label: "機能追加" };
  return { cls: "patch", label: "修正" };
}

function renderUpdateLog() {
  $("update-log-body").innerHTML = UPDATES.map((u, i) => {
    const kind = updateKind(i);
    return `
      <section class="update">
        <h3>v${esc(u.version)} <span class="kind ${kind.cls}">${kind.label}</span> <small>${esc(u.date)}</small></h3>
        <ul>${u.changes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
      </section>`;
  }).join("");
}

// このブラウザで最後に Update Log を見たバージョンを覚えておき、新しいものがあれば NEW を出す
function readSeenVersion() {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return VERSION; // 保存が使えないブラウザでは NEW を出さない
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, VERSION);
  } catch {
    // 保存できなくても、表示が残るだけなので気にしない
  }
  $("version-btn").classList.remove("has-new");
}

$("version-btn").textContent = "v" + VERSION;
$("version-btn").classList.toggle("has-new", readSeenVersion() !== VERSION);
renderUpdateLog();

$("version-btn").addEventListener("click", () => {
  $("update-log").showModal();
  markSeen();
});
$("update-log-close").addEventListener("click", () => $("update-log").close());
// どの窓も、外側の暗いところを押したら閉じる
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
}

setInterval(refreshQuotes, REFRESH_MS);
