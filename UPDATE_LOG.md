# Update Log(開発用)

裏のしくみも含めた、くわしいアップデートの記録です。新しいものを上に足していきます。

- サイトに表示する Update Log は [public/updates.js](public/updates.js) にあります。そちらには、遊ぶ人に関係のある「新しい機能」と「不具合の修正」だけを書きます。
- このファイルには、サイトには書かない内部の変更(Firebase、中継サーバー、テストのやり方など)も書きます。
- バージョンの上げ方(メジャー.マイナー.パッチ)は [README.md](README.md) の「バージョンと Update Log」を見てください。
- パスワードなどの秘密の情報は、ここにも書きません。

---

## v2.2.0 — 2026-12-18

### サイトの Update Log に載せた内容
- 管理者のページ: ユーザーの一覧・お金を減らす・パスワードを変える・一時ストップ・操作の記録
- パスワードを忘れたら管理者が新しくできる
- 一時ストップ中は売り買いなどができない

### 裏側の変更
- **ユーザーの一覧**: ボタンを押したときだけ `getDocs(users)` + `getDocs(secrets)`(人数 × 2 読み取り)。ルール `users` に `allow list: if isAdmin()`
- **お金を減らす**: 管理者の `users` 更新ルールを「cash・log・banned だけ、JPY/USD は 0 以上」に変更(前は増やすだけ)。記録は `{ k: "gift", c: { 通貨: マイナスの額 } }`。受け取った側のトーストも減ったとき用の文に
- **一時ストップ**: `users.banned`(bool)。ルール: 本人は `banned == true` のとき update/delete できない、`banned` を変えられない、create で `banned` を入れられない。`requests` の create も banned だと不可(`get(users/me)` を1回)。アプリ: `showBanned()` で `#banned-view` を出し、フレンド・銀行・ワールドのボタンをかくし、自動処理(リセット・家・工場)をしない
- **パスワードを変える**: 中継サーバーに `POST /admin/password`(`Authorization: Bearer <IDトークン>`, `{ uid, password }`)
  - `accounts:lookup?key=FIREBASE_API_KEY` で ID トークンを確かめ、email が `ADMIN_EMAIL` のときだけ続ける(ほかは 403)
  - サービスアカウントの鍵(シークレット `FIREBASE_SA`、JSON まるごと)で RS256 の JWT を作り、`oauth2.googleapis.com/token` で作業用トークン → `projects/{id}/accounts:update { localId, password }`
  - `wrangler.toml` の `[vars]` に `FIREBASE_API_KEY`(公開してよいキー)・`FIREBASE_PROJECT`・`ADMIN_EMAIL`
  - 鍵がない → 501 `not_configured`。CORS に POST と Authorization を追加
  - アプリは成功したら `secrets/{uid}` を書きかえる(ルール: secrets は管理者も書ける)
  - `.gitignore` にサービスアカウントの鍵のファイル名を追加
- **操作の記録**: `adminLog/{自動ID} = { at, action, targetUid, targetName, detail }`。action は invite / give / take / password / ban / unban。操作と同じトランザクション・バッチで書く。管理者だけ create・read、update/delete 不可。開いたときに `orderBy("at","desc"), limit(30)` で読む
- 新規登録の直後、まだ認められていない書きこみ(`hasPendingWrites`)の snapshot は無視(招待パスワードがちがって取り消されたときに、フレンドやワールドの処理が動いて警告が出ていた)
- **ルールの変更あり**、**中継サーバーの公開(と鍵の登録)が必要**

---

## v2.1.0 — 2026-12-18

### サイトの Update Log に載せた内容
- 新規登録に招待パスワード(英数字6文字)が必要
- 管理者のページ(管理者だけに見える)
- パスワードを忘れたら管理者が教えられる
- 管理者からもらったお金のお知らせ。ランキングの利益には入らない

### 裏側の変更
- 管理者 = 名前「tya」= ログイン用アドレス `u747961@stock-sim.example.com`。ルールの `isAdmin()` で `request.auth.token.email` を比べる。アプリ側の `isAdmin()`(`account.key`)はボタンを出すかどうかだけ
- **招待パスワード**: `config/invite = { code, at }`(管理者だけ読み書き、code は `^[A-Z0-9]{6}$`)。管理者のページで `crypto.getRandomValues` で作る(0/O/1/I を除く、英字と数字を両方ふくむ)。上書きなので前のものは使えなくなる
- **新規登録**: `createUserWithEmailAndPassword` → `writeBatch` で `joins/{uid} = { code, at }` と `users/{uid}` を一緒に作る
  - ルール: `joins` の create は `code == get(config/invite).data.code`。`users` の create は `existsAfter(joins/{uid})`。`joins` は管理者だけ読める、変更・削除できない
  - 失敗したら `deleteUser(cred.user)`(名前が使えなくなるのを防ぐ)
  - `names` の create に `member()`(`exists(users/{me})`)を追加。招待なしで Auth アカウントだけ作った人は、名前の登録 → フレンド申請・ワールドの家ができない
- **パスワードの記録**: `secrets/{uid} = { pw, name, at }`。ログイン・新規登録・パスワード変更のときに `rememberPassword()` で書く。本人は書くだけ(読めない)、管理者だけ読める。ログインの画面に「管理者はパスワードを見られます」と注意書き
- **管理者のページ** `#/admin`(管理者でなければホームを表示): 招待パスワード(開いたとき getDoc 1回)、名前で検索(`names` → `users` + `secrets`)、お金をあげる(トランザクションで `cash` と `log` に `{ k: "gift", c: { 通貨: 額 } }`)
  - ルール: 管理者は `users/{uid}` の `cash`・`log` だけ変えられる。JPY・USD とも減らせない
- `ranking.js`: `FLOW_KINDS` に `gift`(もらっただけで利益にならない)
- もらった人: 自分の snapshot で `log` の `gift` が増えたらトースト。どこまでお知らせしたかは `localStorage`(`giftSeen_{uid}`)
- **ルールの変更あり**(firestore.rules を Firebase コンソールに貼って公開が必要)

---

## v2.0.1 — 2026-12-17

### サイトの Update Log に載せた内容
- アプリを軽くした(開き直したとき・フレンドが取引したときの読み込みを減らした)
- フレンドのお金や株は、フレンドのページを開いている間だけ新しくする

### 問題
- 約10人で Firestore の読み取りが 1時間 約3,000回(このままだと1日 5万回の無料枠に届く)
- 主な原因: ログイン中はずっと、フレンド全員の `users/{uid}` を onSnapshot していた。だれかの users が書きかわるたびに、見張っている全員で1読み取り(人数² でふえる)。使い道はランキングだけ
- 毎回のページ読み込みで、全部のクエリを読み直していた(キャッシュはメモリだけ)
- `transfers` の受け取りずみ(送金は v1.9.0 で廃止)を、ログインのたびに全部読んでいた

### 裏側の変更
- `syncFriendWatch()`: フレンドの users の見張りは「`#/friends` を開いていて、`visibilityState === "visible"`」のときだけ。`route()`・`visibilitychange`・フレンド一覧の変化で呼ぶ。条件を外れたら止める(`friendData` は残す。開き直すと見張りの最初の読み取りで新しくなる)
- ワールド: `visibilitychange` で見えなくなったら `pauseCells()`、`#/world` で見えるようになったら `startCells()`
- `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })`: IndexedDB にキャッシュ。開き直したとき、30分以内なら変わったドキュメントだけ数えられる。使えない環境では SDK がメモリのキャッシュにもどる。お金の処理はすべて runTransaction(サーバーから読む)なので、キャッシュの古いデータでお金がずれることはない
- `transfers` のクエリに `where("claimed", "==", false)` を追加(等号だけなので複合インデックスはいらない。ルールの変更もいらない)
- ルール(firestore.rules)の変更はなし

### 見こみ
- 1人1時間 50〜150 読み取りほど。1日2〜3時間遊ぶ人なら 100人くらいまで無料枠におさまる見こみ

---

## v2.0.0 — 2026-12-17

### サイトの Update Log に載せた内容
- ワールドの作り直し(これまでの土地と工場はなくなる)
- 全員の借金を帳消し、総資産を500万円にそろえた(株とドルはそのまま)
- 土地 600,000円〜、工場 1,200,000円〜、収入も変更
- 転居で今の土地を手放し、その数だけ新しい家のとなりへ無料でうつす(工場ごと)
- 混んできたら世界が広がる / ランキングは記録し直し / 新しいアカウントは500万円から

### 問題(v1.10.0)
- Firestore の読み取りが1日 約7万回(無料枠 5万回をこえた)。原因: `cells` を1マス1ドキュメントにし、地図を開くたびにコレクション全体を onSnapshot していた(マス数 × 開いた回数)。見張りはページを閉じても止めていなかった。`ensureHome` は失敗するとスナップショットのたびに `getDocs(cells)` をやり直す可能性もあった
- 転居で前の土地が残り、さらに無料でもらえた(v1.10.0 では仕様どおりだったが、仕様を変更)
- 工場の収入が多すぎた(Lv1 で25日で元が取れた)

### 裏側の変更
- **世界を1ドキュメント `world/main` に**: `{ size, cells: { "x_y": { o, x, y, h, l } }, players: { uid: { k, c: [マス], t: 今さわったマス } } }`
  - 地図を開いたときの読み取りは1回。ワールドのページを離れたら `pauseCells()` で見張りを止める
  - 書きこみは `FieldPath("cells", id)` / `FieldPath("players", uid)` を使ってトランザクションで(自分の users と一緒に)
  - 弱点: 1ドキュメント1MiBまで(1マス約60〜80バイト)。近づいたら区画ごとのドキュメントに分ける。同じドキュメントへの書きこみが混むと遅くなる(人数が少ないうちは問題ない)
- **ルール(world/main)**: ルールにはくり返しがないので、`players[me].c`(自分のマスの一覧)と `t` を手がかりにする
  - はじめての家 / 土地(`c == 前の c.concat([t])`、上下左右に自分のマス)/ 工場(`l` だけ +1、5まで)/ 転居(`removedKeys == 前の c`、追加は家1つ)/ 広げる(`cells.size()*5 >= size*size*2` のとき size + 20)
  - `players` は自分の分しか変えられない。名前のキー `k` が変わるときは `uidOfKey(k) == 自分`
  - 土地を足すときの `l` は 0〜5 を許す(転居で工場ごとうつすため。お金と同じく、ここは画面側を信用)
  - `cells` コレクションのルールを消した(だれも読み書きできない。古いドキュメントは残るが、Firebase コンソールから消してもよい)
- **loans**: 2026-12-17 16:00 JST(`1797490800000`)より前に作られ、requested / offered / active / declined のものは、貸す人・借りる人のどちらからでも `status: "reset"` にできる。アプリ側も同じ時刻(`RESET_CUTOFF`)。reset のものは返ってきたお金を受け取らない
- **リセット `resetForV2`**: `resetV` のない人がログインしたら1回だけ
  - 為替と持ち株の株価を取得(取れない株は avgPrice で数える。為替が取れなければ5分後にもう一度)
  - 自分の貸し借りを `reset` に → トランザクションで `cash`(`resetCash`: 500万円に足りなければ円を足す、こえたらドルから減らす、株は変えない)、`debts: []`、`log: []`、`logSince: 今`、`world` を消す、`resetV: 1`
  - 新規登録は `resetV: 1`、`START_YEN = 5,000,000`
- **転居**: 自分のマス(`players.c`)を全部消して新しい家を1つ。`world.carry` に土地の工場レベル(高い順)。無料のマスには `carry` の先頭のレベルの工場が置かれる。転居の前に工場のお金を精算
- **世界を広げる**: 家を用意するとき、マスが4割うまっていたら先に size + 20
- **値段**(world.js): 土地 600,000 + 100,000 × 持っている数 / 工場 Lv1 1,200,000→1,500、Lv2 1,600,000→2,700、Lv3 2,000,000→4,000、Lv4 2,500,000→5,500、Lv5 3,000,000→7,000(12時間ごと)。払ったお金に対して1か月 約3〜5%
- 「家の用意」「リセット」は失敗しても5分に1回までしかためさない(読み取りの使いすぎ防止)
- `payout` は `at` がこわれていても NaN にならないようにした

### テスト
- `drive-v200.mjs`: リセット(resetV・借金0・総資産)/ world/main に家 / 土地 600,000円 / 工場 1,200,000円・Lv2 / 25時間で 5,400円 / 他人の家に買うボタンなし / ルール9つ(となりでない・他人の家のレベル・他人の家を消す・他人の players・2つ上げ・他人の家を自分のものに・転居のふりで他人の家を消す・空いているのに広げる・古い cells を読む)/ 転居で土地が消えて carry に / 無料でうつす(工場ごと)/ 期限切れ / スマホ

---

## v1.10.0 — 2026-12-17

### サイトの Update Log に載せた内容
- ワールド: 100 × 100 マスの世界のどこかに家ができる
- 地図はドラッグで移動、ホイール・ピンチで拡大縮小
- となりの土地を買って広げる(ほかの人のマスは買えない)
- 工場: 12時間ごとに収入、レベル1〜5
- 転居(30,000円): 買った土地は残り、買ったマスの数だけ新しい家のとなりに無料
- 期限切れのときは、土地・工場を買う・転居もできない

### 裏側の変更
- **新しいファイル `public/world.js`**: 世界の広さ(100)・値段・収入の表と、`claimInfo`(買える/無料でもらえるか)・`canBeHome`・`payout`(工場のお金の計算)などの計算だけ
- **Firestore `cells/{x_y}`**: `{ owner, key, x, y, region, home, lv }`。空き地はデータなし
- **users/{uid}.world**: `{ home, moves, bought, freeLeft, land[], factories{ id: { lv, at } } }`
  - `at` は最後に受け取った時刻。`payout` で `floor((今 − at) / 12h)` 回分を払い、`at` を回数 × 12h だけ進める
  - 自分のデータのスナップショットが来るたび + 1分ごとに `collectFactories`(たまっているときだけトランザクション)。工場を建てる/上げるときも、先に今のレベルで精算する
- **家の用意 `ensureHome`**: `world.home` がない人(新規・既存とも)に、ログイン時に `getDocs(cells)` → 「空き かつ 上下左右に空きが1つ以上」からランダム → トランザクションで作成(5回までやり直し)
- **地区(region)**: 家は `world.moves` の番号。土地はとなりの自分のマスの地区を受けつぐ。無料のマスは今の地区のとなりだけ
- **転居**: 前の家のマスを delete、新しい家を create、`freeLeft = bought`(お金で買った数。無料のマスは数えないので、転居で土地が倍々にならない)
- **firestore.rules(cells)**:
  - read: ログインしていれば誰でも
  - create: 形のチェック、`uidOfKey(key) == 自分`、id と x,y が一致、lv は 0。家なら `getAfter` で自分の world.home / moves と一致し、上下左右に空きがある。土地なら上下左右に自分の同じ地区のマスがある
  - update: 自分の家以外のマスの `lv` だけ、1ずつ、5まで
  - delete: 自分の家のマスで、トランザクション後の world.home がそれではないとき(転居)
  - **Firebase コンソールでの公開が必要**
- **期限切れ**: お金を払う土地・工場・転居を止める(`OVERDUE_WORLD_TEXT`)。無料のマスと工場の収入は止めない。お知らせの文も変更
- **ランキング(ranking.js)**: log の種類 `land` / `build` を `FLOW_KINDS` に入れた(買っても損にならない)。`factory` は利益、`move` は損
- 画面: ヘッダーに「🌏 ワールド」、`#/world`。選んだマスの枠、あなたの土地のまとめ、全体の小さな地図(canvas、押すとそこへ・今見ている範囲を白枠)。説明は「?」(help.js の `map` / `world`)
- **地図 `public/world-map.js`(`createWorldMap`)**: canvas に描く。カメラ `cam`(まん中の位置、小数)と `size`(1マスの px、6〜72)
  - Pointer Events でドラッグ(`setPointerCapture`)、2本指でピンチ(長さの比で size、中点の動きで移動)、`wheel`(`passive: false` で preventDefault)で拡大縮小(カーソルの下を固定)。動いた量 < 6px で離したら `onPick`
  - `touch-action: none`。devicePixelRatio に合わせて描く。`ResizeObserver` で大きさに追従。描くのは `requestAnimationFrame` で1フレーム1回
  - 見えている範囲だけ描く。size が小さいときは線・絵文字・文字を省く。ネオン色はサイトの `--cyan` / `--pink` / `--green`、光は `shadowBlur`
  - 「+」「−」「家へ」ボタンと、座標を入れて「見る」(キーボードでも選べるように。テストもこれで選ぶ)
- 弱点: 地図は `cells` を全部見張るので、マスが数千になったら「近くだけ読む」形にする必要がある

### テスト
- `drive-v1100.mjs`: 家ができる / 土地を買う(値段) / 工場 Lv1→2 / 25時間前にしたら 9,000円 入る / 他人のマスは買えない / ルールの確認6つ / 転居(前の家が空く・無料の数)/ 無料でもらう / 期限切れで土地・工場が止まる / スマホではみ出さない
- テスト用アカウント A の円は、最後にテスト前の額へもどす(土地と工場は残る)

---

## v1.9.0 — 2026-12-16

### サイトの Update Log に載せた内容
- フレンドへの送金をなくした
- 期限切れのときは、株を買う・銀行から借りるを止める(売る・フレンドから借りるはできる)
- 「?」ボタンの説明で画面をすっきり
- 売り買いの画面に、買った値段と1株あたりの損得
- 米国株のコード一覧、米国株も日本語の会社名で探せる

### 裏側の変更
- **送金をなくした**: 複数のアカウントから1つにお金を集められるため
  - `app.js`: 送金の窓(`#send-dialog`)・フレンド一覧の「送金」ボタン・送金の記録(`#transfers-list`)・`openSend` / `renderSendForm` / 送金の submit・`transfersOut` の見張りを消した。前に送られた未受け取りの封筒のために `transfersIn` の見張りと `claimTransfer` は残した
  - **firestore.rules**: `transfers` の `allow create: if false`(読む・受け取り済みにするは前のまま)。Firebase コンソールで公開ずみ
  - ランキングの `send` / `recv` は前の記録のために出入りとして数えるまま
- **期限切れの制限**: `hasOverdue` を株を買う(`trade` の isBuy)と銀行から借りる(`borrow-form`)だけに。`takeLoan` と `ask-form` から外した。文言 `OVERDUE_TEXT`(銀行)と `OVERDUE_BUY_TEXT`(株)
- **「?」の説明**: `public/help.js`(`HELP[キー] = { title, html }`)と `#help-dialog`。`button[data-help]` を document のクリックでまとめて受ける。消した説明文: 検索・両替・株価の更新・くわしい情報・ランキング・銀行のルール・お願い・貸す。銀行のルールは `.facts` の1行(金利・期限・1万円から)だけ残した。くわしい情報の項目名を短くした
- **売り買い**: `#trade-price` の下に `.day-change`(ラベル「前日の終わりから」+ `diffHtml` で金額と%)。持っているときだけ `#trade-mine.mine-box`(ピンクの枠: 持っている数・買った値段(平均)・1株あたりの差と%、▲▼)。持っていないときは `#trade-none`
- **米国株の一覧**: `public/us-stocks.js`(66件、`{group, code, name, en}`、`US_NAMES`)。`displayName` が `US_NAMES` も見る。`searchUsList`(日本語名・英語名・分野・記号。記号は2文字以上なら前方一致、1文字はぴったり)。コード一覧に日本株/米国株のタブ(`data-code-market`)
- 銀行のページ: 「貸しているお金」は途中のもの全部 + 終わったもの新しい3件、「断られたお願い」は1日以内だけ
- スマホでホームが横にはみ出す問題(検索結果の長い英語名で `.columns` の 1fr が広がる)を `minmax(0, …)` と、検索結果の名前の折り返しで直した
- テスト: `drive-v190.mjs` を追加(「?」全部、米国株一覧・日本語検索、売り買いの2つの差、期限切れの制限、送金がない、送金を作るルール、スマホ)。`drive-v160.mjs` から送金の部分を外し、`drive-v180.mjs` の期限切れの期待を「株を買えない」に戻した

---

## v1.8.1 — 2026-12-14

### サイトの Update Log に載せた内容
- 返す期限を過ぎても、株の取引・送金・貸すことはできるようにした。新しく借りることだけ、返し終わるまでできない

### 裏側の変更
- `app.js`: `hasOverdue` のチェックを、株を買う(`trade`)・送金(`send-form`)・貸す(`lend-form`)・お願いへの返事(`answerRequest`)から外した。残したのは銀行から借りる(`borrow-form`)・「貸すよ」を受ける(`takeLoan`)・「貸して」とお願いする(`ask-form`)
- `OVERDUE_TEXT` と期限切れの帯(`#overdue-banner`)、銀行のルールの文を変更
- firestore.rules は変えていない(期限切れのチェックはもともと画面側だけ)
- テスト: `drive-v180.mjs` の期限切れの部分を「借りるのは止まる・株は買える」に変更

---

## v1.8.0 — 2026-12-14

### サイトの Update Log に載せた内容
- 「銀行」(1000万円まで、1日0.1%、30日以内に返す)
- フレンドどうしの貸し借り(金利は貸す人が1日0%〜5%で決める)
- フレンドに「貸して」とお願いする(相手が決めた金利を見て、よければ借りる)
- 返す期限を過ぎると、株を買う・送金・貸す・借りるができなくなる
- ランキングで借金を資産から引き、貸したお金の利子は利益に入れる

### 裏側の変更
- **`public/loans.js` を追加**(利子の計算をまとめた): `DAY` `LOAN_DAYS=30` `LOAN_TERM` `BANK={rate:0.001, limit:10_000_000, min:10_000, currency:"JPY"}` `MAX_FRIEND_RATE=0.05`
  - 利子は1日ごとの複利。借りた日の分もつく: `periodsAt(start, t) = floor((t-start)/DAY)+1`
  - `owedAt(loan, t)` は返した記録(`payments: [{t, a}]`)を時刻順に再生して残りを出す(1回ごとに通貨の単位で丸める)
  - `owedAtDue` `isOpen` `isOverdue`(期限を過ぎて残りがある)`totalOwed(debts, currency, t)`
- **`users/{uid}.debts`**(新しいフィールド): `{id, lender: "bank" | 貸した人の uid, lenderKey, currency, principal, rate, start, due, payments}`。返し終わって40日たったものは消す(`pruneDebts`)
  - 銀行の上限は「銀行への借金を今返すときの額」の合計で判定(利子込み)
- **`loans/{id}`**(新しいコレクション、フレンドとの貸し借り。送金の封筒と同じく、それぞれ自分の users だけを書く):
  - フィールド: `from`(貸す人)`to`(借りる人)`fromKey` `toKey` `currency` `principal` `rate` `note` `status` `createdAt` `start` `due` `payments` `paid` `collected` `asked`
  - 状態: `requested`(借りる人のお願い、rate は null)→ `offered`(貸す人が金利を決めてお金を預けた)→ `active`(借りる人がOK)→ `repaid`
    - ほか: `refused`(お願いを断った)`withdrawn`(お願いを取り下げた)`declined` → `refunded`(借りる人が断り、貸す人の画面が自動で戻す)`cancelled`(貸す人が取り消した)
  - 返すとき: 借りる人が `payments` に1つ足して `paid` を増やす。貸す人の画面は `paid > collected` を見つけたら自動で受け取る
- **firestore.rules に `match /loans/{loanId}` を追加(Firebase コンソールで公開ずみ)**
  - 作れるのは「貸す人が offered(金利 0〜0.05、asked なし)」か「借りる人が requested(asked=true、rate=null)」だけ。どちらもフレンドどうしのときだけ
  - 借りる人: requested→withdrawn / offered→active(start は今±5分、due = start + 30日)/ offered→declined / active で payments を1つ足す(t は今±5分、a>0、paid が増える)
  - 貸す人: requested→offered(status と rate だけ、金利 0〜0.05)/ requested→refused / offered→cancelled / declined→refunded / collected を paid まで増やす
- **log の種類を追加**: `borrow` `repay` `lend` `refund` `collect`。`collect` には `f`(そのうちの元金のぶん)を入れる
- **ランキング**(`ranking.js`): 資産から借金(`debtIn`)を引く。外からの出入りは `fx` `send` `recv` `lend` `refund` と、`collect` の `f`。だから貸した人は利子のぶんだけ利益、借りた人は利子のぶんだけ損になる。`borrow` / `repay` は出入りに入れない(借金として数えるため)
- **期限切れのとき止めること**(画面側のチェック): 株を買う・送金・貸す(お願いへの返事も)・銀行から借りる・「貸すよ」を受ける・お願いを送る。売る・両替・返すはできる
- 画面: ヘッダーの「🏦 銀行」(返事が必要な数のバッジ)、所持金の横の赤い「借金」、期限切れの帯、`#bank-view`(借金・銀行から借りる・お願いする・貸す・届いたお願い・届いた話・貸しているお金)、フレンド一覧の「貸す」ボタン。1分ごとに表示を更新
- テスト: `drive-v180.mjs`(2アカウント。銀行の下限・上限・返す・期限切れ、貸す/断る/取り消す/借りる/返す/自動の受け取り、お願い/取り下げ/断る/金利を決めて返事/OK、ルールで止まるか14項目、ランキング、スマホ)。利子の計算は手計算と合うことを確かめた(100万円を30日 → 1,030,439円)

---

## v1.7.0 — 2026-12-13

### サイトの Update Log に載せた内容
- 利益ランキングを「円」と「ドル」で別々にくらべられるようにした
- ホームの「持っている株」を、持っている数・今の価値・買ったときとくらべた損益と割合を大きく出すカードにした

### 裏側の変更
- **`public/ranking.js` を通貨ごとの計算に書き直した**: `buildRanking(members, periodMs, currency, { nowPriceOf, pastPriceOf })`
  - 資産 = その通貨のお金 + その通貨の株の価値(`valueIn`)。為替レートは使わない(`fxNow` / `pastFx` と `JPY=X` の6か月分の取得をやめた)
  - 利益 = 今の資産 − はじめの資産 − 期間中の外からの出入り(`flow`)。外からの出入りは log の `k` が `fx` `send` `recv` の `c[通貨]` の合計。`buy` `sell` は入れない
  - 利益率の元手 = はじめの資産 + 期間中に入ったぶん(`inflow`、プラスの出入りだけの合計)。0 以下なら「-」
  - 同じ順位の判定は、円は1円、ドルは1セント単位
  - log の形と firestore.rules は変えていない(`j` はもう計算に使っていないが、書くのは続けている)
- ランキングに「円 / ドル」ボタン(`data-rank-currency`、`rankCurrency`)、表の見出し `#ranking-value-head`(今の円の資産 / 今のドルの資産)、説明文を変更
- **持っている株**: `<table>` をやめて `#holdings-body.holdings` に `.holding` カード。`.holding-stats` の3つ(持っている数 / 今の価値(合計) / 買ったときとくらべて + 割合 + 「買ったときは ○○」)。▲▼ の記号付き。560px 以下は損益を下の段に。平均購入価格・今の株価・円に換算の列はなくした。使わなくなった `toYen()` を消した
- テスト: `drive-v170.mjs` を追加(カードの中身・昔の項目が消えた・スマホではみ出さない・円/ドルの切りかえ・両替したお金が利益に入らない・片付け)。`drive.mjs` と `drive-v140.mjs` の持ち株の場所を `.holding` に変えた。ランキングの計算は、作ったデータで手計算と合うことを確かめた(円: トヨタ +1,000円 / ドル: 両替した $1,250 で +$50 → +4%、送金だけの人は 0)

---

## v1.6.0 — 2026-12-13

### サイトの Update Log に載せた内容
- フレンド機能(右上の「フレンド」から。アカウント名で申請・承認・断る・取り消し・やめる)
- フレンドへの送金(円かドル、メッセージ付き)
- 1週間・1か月の利益ランキング
- お金が届いたときのお知らせ

### 裏側の変更
- **firestore.rules を書き直した(Firebase コンソールの「ルール」タブに貼り付けて公開ずみ)**
  - `users/{uid}`: 読めるのは本人と、そのフレンド(`users/{uid}/friends/{自分}` があるとき)。書けるのは本人だけ(前と同じ)
  - `users/{uid}/friends/{friendUid}` `{key, since}`: 作れるのは、相手から自分への申請(`requests/{相手}_{自分}`)があるときだけ。`key` は電話帳で `friendUid` を指していないとだめ。消すのはどちらからでも
  - `names/{key}` `{uid}`: 名前の電話帳。key はログイン用アドレスの @ の前(`u` + 名前の UTF-8 の16進数)。`request.auth.token.email == key + "@stock-sim.example.com"` のときだけ作れるので、他人の名前を登録できない
  - `requests/{from}_{to}` `{from, to, fromKey, toKey, at}`: ID の形・自分 → 相手・電話帳の key と一致・すでにフレンドでない、を確かめる。読む・消すのは2人だけ
  - `transfers/{自動ID}` `{from, to, fromKey, toKey, currency, amount, jpy, note, at, claimed}`: 送る人が `claimed:false` で作る(フレンドあてだけ、JPY/USD、amount > 0、note 40文字まで)。受け取る人だけが `claimed` を false → true にできる(ほかの項目は変えられない)
- **取引の記録 `log`** を `users/{uid}` に足した: `{t, k: buy|sell|fx|send|recv, c: {通貨: 増減}, s, n, j}`。`j` は送金の円での価値。40日より古いものは書くときに捨てる(`LOG_KEEP_MS`)。`logSince` は記録を始めた時刻
  - 前からあるアカウントは、ログインしたときに `key` `logSince` `log` を足し、電話帳に登録する(`prepareFriends`)。新規登録のときは最初から入れる
- **送金**: 送る人はトランザクションで「自分のお金を減らす + 封筒を作る + log に send」。受け取る人は `transfers where to == 自分` を見張り、`claimed:false` を見つけたらトランザクションで「claimed:true + お金を足す + log に recv」(`claimTransfer`、同時に2回動かないよう `claiming` で止める)。お知らせは `#toast`
- **ランキング** `public/ranking.js`(新規): 利益 = 今の総資産 − はじめの総資産 − 期間内の送金の出入り(`j` の合計)
  - はじめの状態は、今の状態から log を新しい順に巻きもどして作る(`stateAt`)。はじめ = max(今 − 期間, logSince)。logSince で切られたら「○/○から」と出す(`clipped`)
  - はじめの株の値段は `/chart?range=6mo` の終値から、その時刻の値段を取る(`priceAtTime`、10分キャッシュ)。為替も同じく `JPY=X` の6か月分から、その時の値を使う(取れなければ今のレート)
  - 同じ利益は同じ順位。300ms まとめて計算(`scheduleRanking`)、フレンドページでは60秒ごとに取り直す
- 画面: `#friends-view`(ランキング・申請・フレンド一覧・送金の記録)、`#send-dialog`、フレンドボタンのバッジ(届いた申請の数)。スマホ(500px 以下)ではランキングの「今の総資産」の列を隠す
- 利益率が四捨五入で 0 になるときに「-0.00%」と出ないよう、丸めてから符号を決めるようにした
- **テスト用アカウントを1つ追加した: 「テスト用2」**(フレンドのテストに2人必要なため)。パスワードは `.test-accounts.local.json`(`.gitignore` に `*.local.json` を追加してコミットしない)にだけ置いている
- テスト: `drive-v160.mjs` を追加(2つのブラウザで申請・重複・自分あて・いない人・承認・バッジ・送金・ドル不足・お知らせ・送金の記録・ランキング・ルールのチェック6つ・送り返し・やめる・取り消し・断る・スマホ)。前のテスト5本もすべて通った

---

## v1.5.0 — 2026-12-13

### サイトの Update Log に載せた内容
- 株ごとのくわしいページ(検索結果・持っている株の「見る」から)
- 値段の動きのグラフ(1日・5日・1か月・6か月・1年・5年、指やマウスで値段が見られる)
- くわしい情報(前日終値・始値・高値・安値・出来高・1年の最高値と最安値など)
- 15秒ごとの自動更新、値段が変わると数字が光る
- 株のページから、そのまま売り買いと両替

### 裏側の変更
- **中継サーバー(worker)に `/chart?symbol=&range=` を追加して、デプロイした**(`npx wrangler deploy`、Version ID 427ee541)。`/search` と `/quote` は変えていない
  - Yahoo v8 chart を、期間ごとの間かくで呼ぶ: `1d→5m` `5d→15m` `1mo→1d` `6mo→1d` `1y→1d` `5y→1wk`。それ以外の range は 400
  - 前日終値・始値は「今日1日」のデータからしか取れないので、range が 1d 以外のときは `range=1d&interval=5m` も同時に取る(Yahoo へのアクセスは最大2回)
  - 返すもの: `name currency exchange timezone price previousClose open dayHigh dayLow volume yearHigh yearLow time marketStart marketEnd range points`。`points` は `[時刻(秒), 終値]` の列で、値段が null の点は抜く
  - ない銘柄は 404 `{error:"not_found"}`。キャッシュは今までと同じ15秒
- **ページの切りかえ**: `#/stock/<記号>` のハッシュで、`#home-view` と `#stock-view` を出し分ける(`route()`、`hashchange`)。記号は `SYMBOL_PATTERN` で確かめる。ログイン直後にも `route()` を呼ぶので、URL を直接開いても株のページが出る
  - 「見る ›」(`data-select`)は、ハッシュを変えるだけ。ホームから来たときの「← もどる」は `history.back()`、それ以外は `#/`
  - 両替の枠(`#fx-card`)は1つだけで、`#home-fx-slot` と `#stock-fx-slot` の間を `append` で動かす
  - 売り買いの枠(`#trade-card`)は株のページだけに移した。ホームの右の列は両替だけ
  - タブの名前を「会社名 値段 | 株取引シミュレーター」にする
- **自動更新**: `STOCK_REFRESH_MS = 15000` で `loadStock()`。株のページを開いていて、タブが見えているとき(`visibilityState`)だけ。タブにもどったらすぐ取り直す
  - `stockRequest` の番号で、古い返事(期間を切りかえる前の返事など)を捨てる
  - 取れた値段は `quotes` にも入れるので、売り買い・持っている株の表も同じ値段になる
  - 失敗したときは前のグラフを残して、メッセージだけ出す。読み込み中は `.chart.loading`(うすくする)
- **グラフ** `public/chart.js`(新規): ライブラリを使わず SVG でかく
  - 1日は取引時間(`marketStart`〜`marketEnd`)を横はばにした時刻の軸、ほかは等間かく(夜・休日のすきまを作らない)
  - 1日で30分より長く点がないところ(東京の昼休み)は線を切る
  - 目もりは 1/2/5×10^n。目もり線は 1px の実線、前日終値は 1.5px の点線(1日のときだけ)、右はしに今の値段のラベル、最後の点は r=4 でカードの色のふち
  - 線の色 `#10acd0`: ボタンの `#22e4ff` をグラフの色の検査にかけると、暗い背景に対して明るすぎ(OKLCH L 0.844 > 0.70)だったので、範囲内の色にした。ぼかしフィルターで光らせる
  - ホバーは横の位置がいちばん近い点に縦線と吹き出し(値段を太く、日時を小さく)。キーボード(← → Home End Esc)でも同じ。`aria-label` に最高・最低・今の値段。「表で見る」(`<details>`)で同じデータを表でも
  - `ResizeObserver` で、はばが変わったらかき直す。自動更新しても、吹き出しは出したままにする
- `trade()` に「円かドル以外の銘柄は取引できない」チェックを足した(URL で直接ほかの通貨の銘柄を開いたとき用)
- テスト: `drive-v150.mjs` を追加(ページの切りかえ・URL を直接開く・戻る/進む・くわしい情報・期間の切りかえ・吹き出し・キーボード・表・15秒の自動更新・売り買い・ない銘柄・スマホのはば)。前のテスト(`drive.mjs`、`drive-v140.mjs`)は、ホームの部品を使う前にホームへもどる `goHome()` を足した。テスト用アカウントを元にもどす `cleanup.mjs` も作った

### 見つけて直した不具合(公開前)
- スマホのはばで、グラフの枠が画面より広くなっていた(グリッドの列が中身の幅に引っぱられていた)。`minmax(0, 1fr)` と `min-width: 0` で直した
- 前日終値の名前が折れ線と重なって読みにくかったので、文字のまわりをカードの色でふち取った
- 前のテストの途中で止まったせいで、テスト用アカウントにトヨタ11株とドルが残っていたので、`cleanup.mjs` で片付けた

---

## v1.4.0 — 2026-12-13

### サイトの Update Log に載せた内容
- 画面のデザインを、暗い背景に光る色のネオン風に変えた
- 持っているお金を、画面の上に小さく「円」と「ドル」だけで表示するようにした

### 裏側の変更
- **style.css を作り直した**: 色を `:root` の CSS 変数(`--bg` `--panel` `--panel-2` `--line` `--text` `--muted` `--cyan` `--pink` `--green` `--red`、光の影 `--glow-cyan/pink/red`)にまとめた。`color-scheme: dark` で入力欄・select・スクロールバーも暗くした
  - ボタンは「半透明の塗り + 光る色の枠」。ホバーで `box-shadow` を光らせる。`.secondary`(設定)はピンク、`.sell` は赤、`.toggle` は目立たない灰色
  - 見出し・タイトル・為替レートなどに `text-shadow` の光
  - `.kind` バッジ(Update Log の大きさの印)は、塗りから「色つきの枠と文字」に変えた
  - 背景は `radial-gradient` を2つ重ねて、左上に青、右上にピンクのうすい光
- **総資産の枠をやめた**: `index.html` の「総資産」カード(`.assets` / `.asset` / `.breakdown`、id `total-jpy` `stock-jpy` `total-usd` `stock-usd`)を消して、`#app-view` のいちばん上に `.wallet`(所持金)を置いた。中身は `.chip.jpy > b#cash-jpy` と `.chip.usd > b#cash-usd` だけ
- `renderSummary` は現金だけを書くようにした(株の評価額の合計の計算をなくした)。`holdingValue` は「持っている株」の表で今も使っている
- 「持っている株」の表の「円に換算」の列はそのまま
- テスト: `drive-v140.mjs` を追加(所持金の表示・古い枠が消えたこと・背景とカードの色・スクショ)。`drive.mjs` と `drive-login.mjs` から消えた id を使わないようにした。固定のテスト用アカウントで、全部の流れ・v1.1.0・v1.4.0 のテストが通った

### 見つけて直した不具合
- ログイン/新規登録のタブに、ボタン共通の光る枠がついて二重線に見えたので、タブだけ枠を消した(公開前に直した)

---

## 公開 — 2026-12-13(アプリは v1.3.0 のまま)

### 裏側の変更
- GitHub Pages で公開した: https://tyatyaneko.github.io/Stock_Trade_Simulator/
- `.github/workflows/pages.yml` を追加した。`main` にプッシュすると、GitHub Actions が `public` フォルダだけを Pages に公開する
  - それまでの Pages は「ブランチから公開(Jekyll)」の設定で、リポジトリが丸ごと公開されていた(アプリは `/public/`、`UPDATE_LOG.md` などもページとして見えていた)。Source を「GitHub Actions」に変えて、`public` だけにした
- Firebase Authentication の承認済みドメインに `tyatyaneko.github.io` を足さなくても、メール/パスワードのログインが動くことを確かめた
- Firebase Hosting は使わないことにした(`firebase.json` は残してある)
- GitHub Pages のキャッシュは10分ほどなので、公開しても少しのあいだ古い版に見えることがある

---

## v1.3.0 — 2026-12-13

### サイトの Update Log に載せた内容
- 総資産を円とドルに分けて表示(それぞれ現金と株の内訳つき)
- 為替レートを両替のところに表示
- 日本株の「コード一覧」を追加
- 日本語の会社名でも検索できるようにした
- 日本株の会社名を日本語で表示

### 裏側の変更
- **総資産**: 円に換算して1つにまとめるのをやめた。`renderSummary` で、円(現金 + 日本株)とドル(現金 + 米国株)を別々に計算して、「総資産」の枠の中に左右に並べる。表示する id は `total-jpy / cash-jpy / stock-jpy` と `total-usd / cash-usd / stock-usd`
- **為替レート**: 表示を両替の枠(`.fx-rate-box`)に移した。値は `renderExchange` で出す
- **日本株の一覧**: `public/jp-stocks.js` を新しく作った。よく知られた81社を、11の分野に分けて、コードと日本語名で持っている
  - 81社すべてのコードを中継サーバーの `/quote` に問い合わせて、Yahoo の英語名と日本語名が合っていることを確かめた
  - `JP_NAMES`(`"7203.T"` → `"トヨタ自動車"`)を使って、検索結果・売り買い・持っている株で日本語の会社名を出す。一覧にない日本株は、今までどおり Yahoo の英語名
  - 画面に出すコードは `.T` を取って `7203` のようにした(内部の記号は `7203.T` のまま)
- **コード一覧**: `<dialog id="code-list">` で開く。分野ごとにボタンを並べ、押すとその銘柄を売り買いパネルで選んで一覧を閉じる。上の欄で、会社名・分野・コードでしぼりこめる
- **検索**: まず日本株の一覧から探し(`searchJpList`)、英数字のときだけ Yahoo でも探して、重ならないように合わせる(最大20件)
  - Yahoo は日本語を受け付けないので、日本語の検索は一覧の中からだけ見つかる
  - くらべるときは、全角→半角、大文字→小文字、ひらがな→カタカナにそろえる(「とよた」でもトヨタが見つかる)
  - 分野名でも見つかる(「ゲーム」で任天堂やカプコンなど)
- **残したもの**: 「持っている株」の表の「円に換算」の列はそのまま残した

---

## v1.2.1 — 2026-12-13

### サイトの Update Log に載せた内容
- Update Log の内容を整理しました

### 裏側の変更
- サイトの Update Log(`public/updates.js`)を、利用者向けの内容だけにした
  - 1.0.1 の「Firebase の設定が足りないときのエラーを日本語で表示」を削除した(裏のしくみの話のため)
  - ファイルの先頭に「裏のしくみの話は書かない」というルールを書いた
- 開発用の Update Log として、このファイル(`UPDATE_LOG.md`)を作った。1.0.0 までさかのぼって記録した
- 動作確認のやり方を変えた。毎回新しいテスト用アカウントを作るのをやめて、固定のテスト用アカウントを1つ使い続ける
  - 新規登録そのものを確かめるときだけ、新しいアカウントを作る

---

## v1.2.0 — 2026-12-12

### サイトの Update Log に載せた内容
- 右上に「設定」ボタンを追加 / ログアウトボタンを設定の中に移動
- 設定からパスワードを変更できるようにした
- ログイン・新規登録・パスワード変更のあとに、ブラウザにパスワードを保存できるようにした

### 裏側の変更
- 設定画面を `<dialog id="settings">` で作った。名前の表示・パスワード変更・ログアウトを置いた
- パスワード変更は Firebase Auth の `reauthenticateWithCredential`(今のパスワードで本人確認)のあとに `updatePassword` を呼ぶ
  - エラーは「今のパスワードがちがいます」「確認のために入れたパスワードが一致しません」「今と同じパスワードです」に分けて表示
  - 6文字未満は、入力欄の `minlength` でブラウザが送信前に止める
- **パスワードを画面に表示する機能は作らなかった**
  - Firebase Auth はパスワードをハッシュで保管しているので、元のパスワードは取り出せない
  - Firestore に読める形で保存する案は、管理者に全員のパスワードが見えてしまうので採用しなかった(利用者と相談して決定)
- ブラウザのパスワードマネージャーへの保存は、Credential Management API(`navigator.credentials.store(new PasswordCredential(...))`)で促す。対応していないブラウザでは何もしない
- パスワード変更フォームに、見えない `autocomplete="username"` の欄と `autocomplete="new-password"` を付けて、ブラウザが保存済みのパスワードを更新できるようにした
- パスワードの表示切替を、`data-toggle-for="入力欄のid"` を付けたボタンならどれでも使える形にした
- どの `<dialog>` も、外側の暗いところを押すと閉じるようにした。設定を閉じたら、入れかけたパスワードを消して隠す
- ログアウトしたら設定画面を閉じる

### 見つけて直した不具合
- ログイン前なのに設定ボタンが見えていた。`.user-box { display: flex }` が `hidden` 属性より優先されていたのが原因
  → `[hidden] { display: none !important; }` を足した
- スマホの幅で、設定ボタンが2行目の左に回り込んでいた → `.user-box` に `margin-left: auto` を付けて右に寄せた

---

## v1.1.0 — 2026-12-12

### サイトの Update Log に載せた内容
- タイトルの右にバージョンを表示
- Update Log を追加(バージョンを押すと開く)
- ログイン・新規登録でパスワードの表示/非表示を切り替えられるようにした

### 裏側の変更
- `public/updates.js` を作り、バージョンとアップデート内容をここ1か所で管理するようにした。`UPDATES[0].version` が今のバージョン
- Update Log の「大型アップデート/機能追加/修正/リリース」の札は、1つ前のバージョンとどの数字がちがうかで自動で決める
- まだ見ていないアップデートがあるときの「NEW」は、localStorage の `lastSeenVersion` と比べて出す。localStorage が使えないブラウザでは出さない
- Update Log は `<dialog>` の `showModal()` で開く(Esc・✕・外側クリックで閉じる)
- パスワードの表示切替は、入力欄の `type` を `password` と `text` で入れ替える。`aria-pressed` と `aria-label` も切り替える。ログイン・ログアウトのたびに隠した状態へ戻す
- README と解説.md に、バージョンの決まりを書いた
- この版から、GitHub にバージョンのタグ(`v1.1.0`)を付けるようにした

---

## v1.0.1 — 2026-12-12

### サイトの Update Log に載せた内容
- 損益が「-$0.00」と表示されることがある問題を修正
- ブラウザのタブにアイコンを付けた

### 裏側の変更
- `config.js` に Firebase プロジェクトの設定を入れた
- Firebase Authentication が始められていないときのエラー(`auth/configuration-not-found`)を、日本語で表示するようにした
- 初めて Firebase につないで、Chrome を自動操作するテスト(Playwright)で通しの動作確認をした
  - 新規登録 → 両替 → 日本株・米国株の売買 → ログアウト → 再ログインでデータが残ること
  - お金や株が足りないとき、間違ったパスワード、同じ名前での登録、日本語検索のときのメッセージ
  - スマホの幅での見た目

### 見つけて直した不具合
- 損益が「-$0.00」になる: 平均購入価格(1015.95 ÷ 3)の小数の誤差で、損益がほんのわずかにマイナスになっていた → `roundMoney` で1円・1セント単位に丸めてから表示
- コンソールに 404 エラーが出ていた: favicon が無かった → SVG の data URI で 📈 のアイコンを付けた

---

## v1.0.0 — 2026-12-12

### サイトの Update Log に載せた内容
- 名前とパスワードでアカウントを作れる
- 日本株・米国株を本物の株価で売り買いできる
- 英語の会社名やコードで株を検索できる
- 円とドルを今の為替レートで両替できる
- どのブラウザ・どの端末からでも同じアカウントで続きができる

### 裏側のしくみ
- **アカウント**: Firebase Authentication のメール/パスワード認証を使う。名前は UTF-8 の16進数に変えて、`u<16進数>@stock-sim.example.com` という形のメールアドレスとして使う
- **データ**: Firestore の `users/{uid}` に保存する
  - `{ name, cash: { JPY, USD }, holdings: { 記号: { shares, avgPrice, currency, name } }, createdAt }`
  - セキュリティルールで、本人しか読み書きできないようにした(`firestore.rules`)
- **売買・両替**: `runTransaction` で「読む → チェック → 書く」をまとめて行う。直前に株価・為替レートを取り直す
- **株価**: Cloudflare Workers の中継サーバー(`worker/src/index.js`)から、Yahoo Finance の非公式データを取ってくる
  - `/quote?symbols=...`: v8 chart API。1回20銘柄まで。為替レートは `JPY=X`(1ドルが何円か)
  - `/search?q=...`: v1 search API。日本株(`.T`)と米国株だけを残す。4けたのコードなら `.T` を付けた候補を足す
  - Yahoo の検索は日本語を受け付けない(400 を返す)ので、そのときは空の結果を返す
  - ブラウザから使えるように CORS のヘッダーを付ける。15秒キャッシュ
- **画面**: 30秒ごとに株価を取り直す。総資産はドルを為替レートで円に換算して足す
- **お金の単位**: 円は1円、ドルは1セント単位に丸める。両替の端数は切り捨て
- **公開**: GitHub で管理する。Firebase Hosting で公開するための設定(`firebase.json`)も作った

### 1.0.0 より前
- 最初は、架空の5社の株価を sin の波で計算するしくみで作った。公開する前に、本物の株価を使うしくみに作り直した
