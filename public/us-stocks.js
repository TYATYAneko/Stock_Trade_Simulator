// 米国株の「会社名と記号(ティッカー)」の一覧。よく知られている会社を、分野ごとに並べている。
// 日本語の会社名(アップル など)で探せるように、この一覧を使う。
// code は米国の取引所の記号。株価を取るときも、この記号をそのまま使う。
// en は英語の会社名(英語で探したときにも見つかるように)。
export const US_STOCKS = [
  { group: "IT・ネット", code: "AAPL", name: "アップル(iPhone)", en: "Apple" },
  { group: "IT・ネット", code: "MSFT", name: "マイクロソフト(Windows)", en: "Microsoft" },
  { group: "IT・ネット", code: "GOOGL", name: "アルファベット(Google・YouTube)", en: "Alphabet Google" },
  { group: "IT・ネット", code: "AMZN", name: "アマゾン", en: "Amazon" },
  { group: "IT・ネット", code: "META", name: "メタ(Facebook・Instagram)", en: "Meta Platforms" },
  { group: "IT・ネット", code: "ORCL", name: "オラクル", en: "Oracle" },
  { group: "IT・ネット", code: "CRM", name: "セールスフォース", en: "Salesforce" },
  { group: "IT・ネット", code: "ADBE", name: "アドビ(Photoshop)", en: "Adobe" },
  { group: "IT・ネット", code: "IBM", name: "IBM", en: "IBM International Business Machines" },
  { group: "IT・ネット", code: "CSCO", name: "シスコシステムズ", en: "Cisco" },
  { group: "IT・ネット", code: "UBER", name: "ウーバー", en: "Uber" },
  { group: "IT・ネット", code: "ABNB", name: "エアビーアンドビー", en: "Airbnb" },
  { group: "IT・ネット", code: "PLTR", name: "パランティア", en: "Palantir" },

  { group: "半導体", code: "NVDA", name: "エヌビディア", en: "NVIDIA" },
  { group: "半導体", code: "AMD", name: "AMD(アドバンスト・マイクロ・デバイセズ)", en: "Advanced Micro Devices" },
  { group: "半導体", code: "INTC", name: "インテル", en: "Intel" },
  { group: "半導体", code: "QCOM", name: "クアルコム", en: "Qualcomm" },
  { group: "半導体", code: "AVGO", name: "ブロードコム", en: "Broadcom" },
  { group: "半導体", code: "TXN", name: "テキサス・インスツルメンツ", en: "Texas Instruments" },

  { group: "ゲーム・エンタメ", code: "DIS", name: "ウォルト・ディズニー", en: "Walt Disney" },
  { group: "ゲーム・エンタメ", code: "NFLX", name: "ネットフリックス", en: "Netflix" },
  { group: "ゲーム・エンタメ", code: "SPOT", name: "スポティファイ", en: "Spotify" },
  { group: "ゲーム・エンタメ", code: "EA", name: "エレクトロニック・アーツ(EA)", en: "Electronic Arts" },
  { group: "ゲーム・エンタメ", code: "TTWO", name: "テイクツー(GTA)", en: "Take-Two Interactive" },
  { group: "ゲーム・エンタメ", code: "RBLX", name: "ロブロックス", en: "Roblox" },

  { group: "自動車・乗り物", code: "TSLA", name: "テスラ", en: "Tesla" },
  { group: "自動車・乗り物", code: "F", name: "フォード", en: "Ford Motor" },
  { group: "自動車・乗り物", code: "GM", name: "ゼネラル・モーターズ", en: "General Motors" },
  { group: "自動車・乗り物", code: "BA", name: "ボーイング(飛行機)", en: "Boeing" },
  { group: "自動車・乗り物", code: "DAL", name: "デルタ航空", en: "Delta Air Lines" },
  { group: "自動車・乗り物", code: "UPS", name: "UPS(宅配便)", en: "United Parcel Service" },

  { group: "食べ物・飲み物", code: "KO", name: "コカ・コーラ", en: "Coca-Cola" },
  { group: "食べ物・飲み物", code: "PEP", name: "ペプシコ", en: "PepsiCo" },
  { group: "食べ物・飲み物", code: "MCD", name: "マクドナルド", en: "McDonald's" },
  { group: "食べ物・飲み物", code: "SBUX", name: "スターバックス", en: "Starbucks" },
  { group: "食べ物・飲み物", code: "YUM", name: "ヤム・ブランズ(KFC・ピザハット)", en: "Yum! Brands" },
  { group: "食べ物・飲み物", code: "CMG", name: "チポトレ", en: "Chipotle" },
  { group: "食べ物・飲み物", code: "HSY", name: "ハーシー(チョコレート)", en: "Hershey" },
  { group: "食べ物・飲み物", code: "MDLZ", name: "モンデリーズ(オレオ)", en: "Mondelez" },

  { group: "お店・服", code: "WMT", name: "ウォルマート", en: "Walmart" },
  { group: "お店・服", code: "COST", name: "コストコ", en: "Costco" },
  { group: "お店・服", code: "TGT", name: "ターゲット", en: "Target" },
  { group: "お店・服", code: "HD", name: "ホーム・デポ", en: "Home Depot" },
  { group: "お店・服", code: "NKE", name: "ナイキ", en: "Nike" },

  { group: "お金・カード", code: "JPM", name: "JPモルガン・チェース(銀行)", en: "JPMorgan Chase" },
  { group: "お金・カード", code: "BAC", name: "バンク・オブ・アメリカ(銀行)", en: "Bank of America" },
  { group: "お金・カード", code: "GS", name: "ゴールドマン・サックス", en: "Goldman Sachs" },
  { group: "お金・カード", code: "V", name: "ビザ(Visa カード)", en: "Visa" },
  { group: "お金・カード", code: "MA", name: "マスターカード", en: "Mastercard" },
  { group: "お金・カード", code: "AXP", name: "アメリカン・エキスプレス", en: "American Express" },
  { group: "お金・カード", code: "PYPL", name: "ペイパル", en: "PayPal" },
  { group: "お金・カード", code: "BRK-B", name: "バークシャー・ハサウェイ", en: "Berkshire Hathaway" },

  { group: "薬・健康", code: "JNJ", name: "ジョンソン・エンド・ジョンソン", en: "Johnson & Johnson" },
  { group: "薬・健康", code: "PFE", name: "ファイザー", en: "Pfizer" },
  { group: "薬・健康", code: "LLY", name: "イーライリリー", en: "Eli Lilly" },
  { group: "薬・健康", code: "MRK", name: "メルク", en: "Merck" },

  { group: "工業・エネルギー", code: "CAT", name: "キャタピラー(工事の機械)", en: "Caterpillar" },
  { group: "工業・エネルギー", code: "GE", name: "GEエアロスペース(飛行機のエンジン)", en: "GE Aerospace General Electric" },
  { group: "工業・エネルギー", code: "XOM", name: "エクソンモービル(石油)", en: "Exxon Mobil" },
  { group: "工業・エネルギー", code: "CVX", name: "シェブロン(石油)", en: "Chevron" },

  { group: "暮らし・通信", code: "PG", name: "P&G(洗剤・おむつ)", en: "Procter & Gamble" },
  { group: "暮らし・通信", code: "T", name: "AT&T(携帯電話)", en: "AT&T" },
  { group: "暮らし・通信", code: "VZ", name: "ベライゾン(携帯電話)", en: "Verizon" },

  { group: "まとめて買う(ETF)", code: "SPY", name: "S&P500 ETF(米国の大きな会社500社のまとめ)", en: "SPDR S&P 500 ETF" },
  { group: "まとめて買う(ETF)", code: "QQQ", name: "ナスダック100 ETF(IT企業が多いまとめ)", en: "Invesco QQQ Nasdaq 100" },
  { group: "まとめて買う(ETF)", code: "DIA", name: "ダウ平均 ETF(有名な30社のまとめ)", en: "SPDR Dow Jones Industrial Average ETF" },
];

// 記号 → 日本語の名前(画面に日本語で出すため)
export const US_NAMES = new Map(US_STOCKS.map((s) => [s.code, s.name]));
