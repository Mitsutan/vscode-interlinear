# 開発ガイド

## 試す

1. リポジトリのルートを VS Code で開く。
2. 実行とデバッグから **「拡張機能を起動 (Interlinear)」**（F5）を選ぶ。
3. 拡張がビルドされ、`test/fixtures` を開いた開発用ウィンドウが立ち上がる。

翻訳サーバーの用意の仕方は2通りある。

- **自動管理（既定）**: 初回にセットアップを実行する。
- **外部サーバー**: 自分で起動した llama-server（起動方法は [README](README.ja.md#自分で起動したサーバーを使う)）を使い、`interlinear.server.mode` を `external` にする。

## コマンド

```bash
npm install
npm run typecheck          # 型チェック
npm test                   # 単体テスト（Node の型ストリップで .ts を直接実行。Node 23.6 以上）
npm run build              # dist/extension.cjs と dist/wasm/ を生成
npm run package            # 配布用にビルドして VSIX を作る（interlinear-<版>.vsix。マイナー版が奇数ならプレリリース）
npm run check:manifest     # 自動管理でダウンロードするファイルの URL とサイズを確かめる
```

### 統合テスト

VS Code（stable）をダウンロードし、モックサーバーを相手に、ホバー・先読み・コメントの上と右の訳文・自動管理などを確かめる。

```bash
npm run test:integration                 # デスクトップ環境
xvfb-run -a npm run test:integration     # ディスプレイのない Linux（下の準備が必要）
```

環境変数を指定すると、追加の確認をする。

| 環境変数 | 内容 |
|---|---|
| `INTERLINEAR_E2E_ENDPOINT=http://127.0.0.1:18080` | 起動中の llama-server で、ホバーに実際の訳文が出るか |
| `INTERLINEAR_REAL_LLAMA_SERVER=<llama-server のパス>` と `INTERLINEAR_REAL_MODEL=<GGUF のパス>` | 自動管理モードで、本物の llama-server を拡張が起動して訳せるか |
| `INTERLINEAR_SCREENSHOT_DIR=<ディレクトリ>` | `INTERLINEAR_E2E_ENDPOINT` と一緒に使う。撮影する場面ごとに、`ready-<名前>` を作って止まり、外部から `<名前>.png` が置かれるのを待つ（`scripts/screenshots.sh` が使う） |
| `INTERLINEAR_EXTENSION_PATH=<展開した VSIX の extension/>` | ソースではなく、VSIX の中身を読み込んでテストする |

単体テストも、`INTERLINEAR_REAL_LLAMA_SERVER` と `INTERLINEAR_REAL_MODEL` を指定すると、本物の llama-server で起動して訳せるかを確かめる。自動管理でセットアップ済みなら、拡張の保存領域（`globalStorage/mitsutan.interlinear/` の下の `llama.cpp/` と `models/`）にあるものを指定できる。自動管理と同じ方法でダウンロードすることもできる。

```bash
node scripts/install-real.ts /tmp/interlinear 0.8b > /tmp/interlinear.env   # 環境変数を KEY=VALUE で出力する
set -a; . /tmp/interlinear.env; set +a
npm test
```

### Dev Container で統合テストを動かす準備

```bash
sudo apt-get install -y --no-install-recommends xvfb xauth libnss3 libatk-bridge2.0-0t64 libgtk-3-0t64 \
  libgbm1 libasound2t64 libxkbfile1 libsecret-1-0 libxss1
# スクリーンショットを撮る場合
sudo apt-get install -y --no-install-recommends imagemagick xdotool fonts-noto-cjk
```

### README のスクリーンショット

README の画像は、実モデルで訳した画面を撮ったもの。表示や訳文が変わったら撮り直す。

| 画像 | README | 撮る画面 |
|---|---|---|
| `images/screenshot-*.en.png` | 英語（`README.md`） | `test/fixtures/showcase-ja.ts`（日本語のコメント）を英語に訳した画面 |
| `images/screenshot-*.png` | 日本語（`README.ja.md`） | `test/fixtures/showcase.ts`（英語のコメント）を日本語に訳した画面 |

```bash
INTERLINEAR_E2E_ENDPOINT=http://127.0.0.1:18080 bash scripts/screenshots.sh
```

起動中の llama-server が要る。訳の質が最も高い 8B で撮る（README にもそう書いてある）。

既定では英語の README の画像だけを撮る。テスト用の VS Code は英語で表示されるので、日本語の README の画像を撮り直すと、ホバーの下の「ローカル翻訳」などの拡張の表示が英語になってしまう。いまの日本語の画像は、拡張の表示が日本語だけだったとき（0.1.1）に撮ったもの。ただし、コメントの上の訳文（`screenshot-inline-above.png`）は 0.3.0 で加えたので、そのときに撮った（拡張の表示が写らないので、英語の画面でも困らない）。日本語の画像を撮り直すときは、`INTERLINEAR_SCREENSHOT_LANGS=en,ja` を指定し、撮り直さない画像は `git checkout` で元に戻す。

日本語の画像の名前に `.ja` を付けていないのは、公開済みの版の Marketplace のページがこの名前で画像を参照しているため。vsce は README の画像を GitHub の `HEAD` の URL に書き換えるので、名前を変えると、公開済みのページで画像が表示されなくなる。

テーマは Dark Modern にしている。行末の訳文の文字と背景のコントラスト比が 5.79 あり、青みもない（Light Modern は 3.15 と低い）。テーマを比べるときは、`INTERLINEAR_SCREENSHOT_THEMES='Dark Modern,Light Modern'` のようにカンマ区切りで指定すると、画像の名前にテーマ名が付く。

## VSIX の確認

```bash
npm run package
rm -rf /tmp/vsix && mkdir /tmp/vsix && python3 -m zipfile -e interlinear-*.vsix /tmp/vsix
node esbuild.mjs --tests
INTERLINEAR_EXTENSION_PATH=/tmp/vsix/extension xvfb-run -a node test/integration/run.ts
```

## 構成

| パス | 内容 |
|---|---|
| `src/core/` | VS Code に依存しない部分。PFML3 プロンプト、llama-server クライアント、tree-sitter による抽出、正規化、ホバーの Markdown の分割、訳文を出す場所の判定、行末表示の配置、CodeLens の文字 |
| `src/translation/` | キャッシュ（LRU と永続化）、優先度付きキュー、翻訳サービス |
| `src/managed/` | 自動管理モード。ダウンロードするファイルの固定（manifest）、検証付きダウンロード、配置、llama-server の起動・停止 |
| `src/editor/` | HoverProvider（コメント用・ドキュメント用）、先読み、行末表示、コメントの上の CodeLens、ステータスバー、セットアップの流れ |
| `src/extension.ts` | エントリポイント（設定・コマンドの登録） |
| `src/l10n.ts` | 表示言語に合わせた文言の準備（`@vscode/l10n` に訳を渡す）と、列挙の書式 |
| `l10n/`、`package.nls.json`、`package.nls.ja.json` | 画面の文言の日本語訳と、`package.json` の文言（下の「画面の文言」を参照） |
| `test/unit/` | 単体テスト（`node --test`） |
| `test/integration/` | 統合テスト（`@vscode/test-electron`） |
| `test/fixtures/` | F5 で開くサンプルと、スクリーンショット用のファイル（型チェックの対象外）。`showcase-ja.ts` と `showcase.ts` は README の画像用 |
| `scripts/check-manifest.ts` | manifest の URL とサイズの確認 |
| `scripts/install-real.ts` | 自動管理と同じ方法で llama.cpp とモデルをダウンロードし、実物を使うテスト用の環境変数を出力する |
| `scripts/screenshots.sh` | 仮想ディスプレイで VS Code を動かし、README のスクリーンショットを撮る |
| `images/icon.svg` | アイコンの元データ。Marketplace は SVG のアイコンを受け付けないので、PNG にしたもの（`images/icon.png`）を使う。変えたら `magick -background none -density 96 images/icon.svg -resize 256x256 -strip PNG32:images/icon.png` で作り直す |
| `images/logo.png` | README の先頭のロゴ。GitHub のソーシャルプレビュー（リポジトリの Settings で設定する）と同じ画像なので、2:1 の大きさ（1280×640）にしている。変えたらソーシャルプレビューも差し替える |

## 画面の文言（英語・日本語）

原文は英語で書き、日本語訳は別のファイルに置く。VS Code の表示言語が日本語なら日本語で、それ以外なら英語で表示される。

| 文言の場所 | 原文 | 日本語訳 |
|---|---|---|
| `package.json`（コマンド名、設定の説明など） | 値を `%キー%` にして、英語を `package.nls.json` に書く | `package.nls.ja.json` |
| コード（通知、ホバー、ステータスバーなど） | `vscode.l10n.t('English text {0}', arg)`。vscode に依存しない `src/managed/` と `src/translation/` では、`@vscode/l10n` の `l10n.t` を使う | `l10n/bundle.l10n.ja.json`。キーは英語の原文そのもの |

- `l10n.t` の最初の引数は文字列リテラルにする（訳を引くキーになるため）。原文を変えたら、訳のキーも合わせて変える。
- モジュールの読み込み時に `l10n.t` を呼ばない。activate の `configureL10n()` が `@vscode/l10n` に訳を渡すより前に評価され、英語になってしまう。
- ログ（出力パネル）は訳さず、英語で書く。issue に貼られたときに誰でも読めるようにするため。
- `npm test`（`test/unit/l10n.test.ts`）が、訳の過不足、`{0}` などの数の不一致、コードに書かれた日本語の文字列を見つける。
- 日本語の表示を確かめるには、表示言語を日本語にした VS Code（Japanese Language Pack）で F5 を押す。統合テストの VS Code は英語で表示される。

## CI

| ワークフロー | 実行するとき | 内容 |
|---|---|---|
| `ci.yml` | main への push、PR | Linux と macOS で、型チェック、単体テスト、VSIX の作成、展開した VSIX での統合テストを行う。Linux で作った VSIX を成果物として残す |
| `downloads.yml` | 毎週月曜、`src/managed/` を変えたとき、手動 | manifest のすべての URL とサイズを、ダウンロードせずに確かめる（HEAD）。`src/managed/` を変えたときと手動で実行したときは、Linux・macOS・Windows で実物の llama.cpp と 0.8B のモデルをダウンロードし、起動して訳せるかも確かめる |
| `release.yml` | `v*` のタグを push したとき | 下の「リリース」を参照 |

## リリース

1. `package.json` の `version` を上げ、`CHANGELOG.md` にその版の節を書く。見出しは `## 0.2.0（2026-12-01）` のように版で始め、`（未リリース）` を外す。
2. PR を作り、CI が通ったらマージする（main へは PR でしか変更できない）。
3. マージした main を取り込んで、タグを push する（PR のブランチのコミットに付けない）。`v*` のタグは、ruleset「release tags」で admin しか作成・更新・削除できない。

   ```bash
   git switch main && git pull && git tag v0.2.0 && git push origin v0.2.0
   ```

4. `release.yml` が、タグのコミットが main にあるかと、タグ・`package.json`・`CHANGELOG.md` の版がそろっているかを確かめ、CI と同じテストを通した VSIX を Marketplace に公開する。続けて、その VSIX と `CHANGELOG.md` の節で GitHub Release を作る。

**版の付け方**: マイナー版が奇数ならプレリリース、偶数なら正式版（例: 0.1.x はプレリリース、0.2.x は正式版）。`npm run package`（`scripts/package.ts`）が版から決めて VSIX に書き込む。プレリリースと正式版で同じ版は使えない。

**Marketplace への認証**: Trusted Publishing（OIDC）を使い、トークンは保存しない。publisher `mitsutan` の管理画面（Trusted Publishing）で、次のポリシーを登録する。

| 項目 | 値 |
|---|---|
| Repository owner | `Mitsutan` |
| Repository | `vscode-interlinear` |
| Workflow | `release.yml` |
| Environment | （空） |

ワークフローのファイル名を変えたら、ポリシーも直す。非公開リポジトリでは、ポリシーを作ってから 48 時間以内にワークフローを実行しないと使えなくなる。

## 採用しなかった表示方式

拡張の API で行と行の間に何かを出せるのは、CodeLens（1行の文字だけ）と Comments API のスレッドだけ（エディタ内部の view zone は公開されていない）。そのため、訳文はホバーと、コメントの上の CodeLens（`above`）と、行末の装飾（`short` / `all` と、`above` での行末コメント）で出している。CodeLens はコマンド ID を空にして、押せない文字として出している。

| 方式 | 採用しなかった理由 |
|---|---|
| CodeLens を押すと、訳文の全体をコメントの下に Comments API のスレッドで開く | 試作して確かめた。複数行の訳文を Markdown で行間に出せるが、VS Code はスレッドを表示するたびに Comments パネルを開くかを判断し、`comments.openView` の既定値（`firstFile`）では、セッションで初めて表示したときにパネルを開く（ターミナルなどのタブから切り替わる）。スレッドの状態では止められない。拡張の名前とアイコン、Comments パネルの一覧、行番号の横の吹き出しも出る（返信欄は `canReply = false` で消せる）。全体はホバーと CodeLens の tooltip で読める |
| CodeLens で空けた行に、CSS を注入して訳文を押し下げる | 非公式の方法で壊れやすく、同じ行のほかの CodeLens（参照数など）と重なる。訳文を CodeLens の文字そのものにすれば、CSS は要らない |
| 訳文入りの読み取り専用の仮想ドキュメントを横に並べる | 元のコードと行がずれるうえ、編集中の内容と同期させる仕組みが要る |
| CSS を注入して原文を隠し、訳文を重ねる | 非公式の方法で、VS Code の更新で壊れやすい |

## llama.cpp やモデルを更新するとき

1. `src/managed/manifest.ts` を書き換える。
   - llama.cpp: ビルド番号と、各プラットフォームのファイル名・サイズ・SHA-256（GitHub Release の digest）。
   - Linux 版の `minGlibc`: 展開したファイルを `readelf -V --wide` で調べ、`GLIBC_` の最大のバージョンにする（arm64 と x64 でビルド環境が違う）。
   - モデル: Hugging Face のコミット・サイズ・SHA-256（LFS のハッシュ）。
2. `npm run check:manifest` で、URL とサイズを確かめる。PR を作ると、`downloads.yml` が各 OS で実物を確かめる。
3. ライセンスの条件が変わったら、`LICENSE_CONSENT_VERSION` をその改定日に上げる。利用者に同意を取り直すため。
