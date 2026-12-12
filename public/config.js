// Firebaseコンソールの「プロジェクトの設定 → マイアプリ」に表示される値をここに貼り付けてください。
export const firebaseConfig = {
  apiKey: "AIzaSyCHE1aML-T21jMJuA-qb2CVaJHViQ4WONI",
  authDomain: "stock-trade-simulator-1631c.firebaseapp.com",
  projectId: "stock-trade-simulator-1631c",
  storageBucket: "stock-trade-simulator-1631c.firebasestorage.app",
  messagingSenderId: "126189393649",
  appId: "1:126189393649:web:cafc815df3f1fde9c2bb50",
  measurementId: "G-B0NX05LNPL"
};

// 株価の中継サーバー(Cloudflare Worker)のURL。最後に / は付けないでください。
// 例: "https://stock-price-proxy.あなたの名前.workers.dev"
export const PRICE_API_URL = "https://stock-price-proxy.tyatyaneko.workers.dev";
