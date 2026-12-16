# 株取引シミュレーター

名前とパスワードでアカウントを作り、**本物の株価** で日本株・米国株の売り買いを練習できるWebアプリです。
お金はゲーム用です。最初に100万円がもらえて、米国株を買うときは現在の為替レートでドルに両替します。
アカウントと持ち株は Firebase に保存されるので、どのブラウザ・どの端末からでも続きができます。

## ファイル構成

```
Stock_Trade_Simulator/
├─ public/                 ← ブラウザに配るファイル(GitHub Pages で公開)
│   ├─ index.html          画面の骨組み
│   ├─ style.css           見た目
│   ├─ app.js              動き(ログイン・検索・売り買い・両替・ページの切りかえ・フレンド・銀行)
│   ├─ chart.js            株価のグラフをかく
│   ├─ ranking.js          フレンドの利益ランキングの計算
│   ├─ loans.js            借金の利子(返す額)の計算
│   ├─ updates.js          バージョンと、サイトに出す Update Log
│   ├─ jp-stocks.js        日本株の会社名とコードの一覧(日本語検索に使う)
│   ├─ us-stocks.js        米国株の会社名と記号の一覧(日本語検索に使う)
│   ├─ help.js             「?」ボタンで出す説明の文
│   ├─ world.js            ワールド(土地と工場)の決まりと計算
│   ├─ world-map.js        ワールドの地図(canvas。ドラッグ・拡大縮小)
│   └─ config.js           Firebase と株価サーバーの設定
├─ worker/                 ← 株価の中継サーバー(Cloudflare Workers で公開)
│   ├─ src/index.js
│   └─ wrangler.toml
├─ firestore.rules         データベースの鍵のルール
├─ firebase.json           Firebase の設定
├─ UPDATE_LOG.md           開発用の Update Log(裏のしくみも含めたくわしい記録)
└─ 解説.md                 中学生向けの解説
```

## セットアップ

### 0. Node.js を入れる
https://nodejs.org から LTS版 をインストールします。インストール後に新しいターミナルを開いて `node --version` でバージョンが出ればOKです。

### 1. Firebase(アカウントとデータの保存)
1. https://console.firebase.google.com で「プロジェクトを追加」します。
2. **Authentication** → 「始める」 → 「ログイン方法」で **メール/パスワード** を有効にします。
3. **Firestore Database** → 「データベースを作成」 → 本番環境モードで作成します(ロケーションは `asia-northeast1`(東京)がおすすめ)。
4. Firestore の「ルール」タブに [firestore.rules](firestore.rules) の中身を貼り付けて「公開」します。firestore.rules を変えたとき(v1.6.0 のフレンド機能など)は、毎回貼り付け直してください。
5. 「プロジェクトの設定」 → 「マイアプリ」 → `</>`(ウェブ)でアプリを登録します。表示された `firebaseConfig` の値を [public/config.js](public/config.js) に貼り付けます。

### 2. Cloudflare Workers(株価の中継サーバー)
1. https://dash.cloudflare.com/sign-up で無料アカウントを作ります(クレジットカードは不要です)。
2. ターミナルで次を実行します。
   ```
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```
3. 最後に表示される `https://stock-price-proxy.〇〇.workers.dev` を [public/config.js](public/config.js) の `PRICE_API_URL` に貼り付けます。
4. 確認するには、ブラウザで `https://stock-price-proxy.〇〇.workers.dev/quote?symbols=AAPL,7203.T,JPY=X` を開きます。株価が並んだ文字が出れば成功です。

### 3. 自分のパソコンで動かす
```
npx serve public
```
表示された `http://localhost:3000` を開きます。

### 4. インターネットに公開する(GitHub Pages)
公開先: **https://tyatyaneko.github.io/Stock_Trade_Simulator/**

- `main` にプッシュすると、GitHub Actions([.github/workflows/pages.yml](.github/workflows/pages.yml))が自動で `public` フォルダの中身だけを GitHub Pages に公開します。数分で反映されます。
- 最初の1回だけ、GitHub のリポジトリの **Settings → Pages → Build and deployment → Source** を **「GitHub Actions」** にしておく必要があります。
- 公開のようすは、リポジトリの **Actions** タブで見られます。失敗したときもここに理由が出ます。
- GitHub Pages はファイルを10分ほどブラウザに覚えさせるので、公開してもすぐには新しい版にならないことがあります。
- Firebase Authentication の承認済みドメインに `tyatyaneko.github.io` を足さなくても、メール/パスワードのログインは動くことを確かめています。
- `firebase.json` は Firebase Hosting 用の設定です。今は使っていませんが、`firebase deploy --only firestore:rules` で鍵のルールを送るときに使えます。

## しくみのメモ
- **株価**: Yahoo Finance の(非公式の)データを、Worker 経由で30秒ごとに取得しています。最大20分ほど遅れることがあります。非公式なので、Yahoo の都合で急に使えなくなる可能性があります。
- **検索**: Yahoo の検索は日本語に対応していないので、日本語の会社名は [public/jp-stocks.js](public/jp-stocks.js)(日本株81社)と [public/us-stocks.js](public/us-stocks.js)(米国株66社)の一覧の中から探します。英数字のときは、一覧と Yahoo の両方から探します。一覧にない日本株は、コード(7203 など)か英語名で探せます。
- **通貨**: 日本株は円、米国株はドルで売り買いします。為替レートは Yahoo の `JPY=X`(1ドルが何円か)を使っていて、手数料はかかりません。
- **保存されるデータ**: `users/{uid}` に次の形で保存されます。
  ```
  {
    name: "たろう",
    cash: { JPY: 1000000, USD: 0 },
    holdings: { "AAPL": { shares, avgPrice, currency: "USD", name }, "7203.T": { ... } },
    createdAt
  }
  ```
- **ログイン**: 名前を `u<名前をUTF-8の16進数にしたもの>@stock-sim.example.com` に変換し、Firebase のメール/パスワード認証で使っています。

## バージョンと Update Log
- Update Log は2つあります。アップデートのたびに両方に書きます。
  - **サイト用** [public/updates.js](public/updates.js): 遊ぶ人に関係のある「新しい機能」と「不具合の修正」だけ。Firebase などの裏のしくみは書きません。新しいアップデートは配列の **いちばん上** に足します(いちばん上が現在のバージョンになります)。
  - **開発用** [UPDATE_LOG.md](UPDATE_LOG.md): 裏のしくみやテストのやり方も含めたくわしい記録。
- バージョンは `メジャー.マイナー.パッチ` の3つの数字で、アップデートの規模で上げる数字を決めます。
  - **メジャー**: 大きな作り直し。前のデータがそのままでは使えなくなるような変更
  - **マイナー**: 新しい機能の追加
  - **パッチ**: 不具合の修正や小さな調整
- Update Log の「機能追加」「修正」などの種類は、1つ前のバージョンとの違いから自動で決まります。
- まだ Update Log を開いていないブラウザでは、バージョンの横に「NEW」が付きます(ブラウザの localStorage に、最後に見たバージョンを覚えています)。

## 注意点
- 偽物のメールアドレスなので、パスワードを忘れたときの再設定メールは送れません。ログイン中なら「設定」からパスワードを変更できます(今のパスワードが必要です)。パスワードは元に戻せない形で保管されているので、表示はできません。
- 売り買いのチェックはブラウザ側で行っているので、開発者ツールを使えば自分の残高を書き換えられます(他人のデータはルールで守られています)。同じ理由で、ランキングの利益も「自分のデータを書き換えた人」には正しく出ません。
- 日本株も1株単位で買えます(本物は100株単位が基本です)。
