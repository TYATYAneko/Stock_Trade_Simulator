// Firebaseコンソールの「プロジェクトの設定 → マイアプリ」に表示される値をここに貼り付けてください。
export const firebaseConfig = {
  apiKey: "ここに貼り付け",
  authDomain: "ここに貼り付け",
  projectId: "ここに貼り付け",
  storageBucket: "ここに貼り付け",
  messagingSenderId: "ここに貼り付け",
  appId: "ここに貼り付け",
};

// 株価の中継サーバー(Cloudflare Worker)のURL。最後に / は付けないでください。
// 例: "https://stock-price-proxy.あなたの名前.workers.dev"
export const PRICE_API_URL = "https://stock-price-proxy.tyatyaneko.workers.dev";
