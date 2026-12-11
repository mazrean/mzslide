# mzslide

mazrean の登壇スライドを、本人のアウトラインから生成し、手直しして、そのまま発表するツール。仕様は [docs/SPEC.md](docs/SPEC.md)。判断の記録は [docs/DECISIONS.md](docs/DECISIONS.md)。

## npx で使う

GitHub Packages（`npm.pkg.github.com`）から入れるので、最初に `~/.npmrc` を設定する。トークンは、`read:packages` を付けた GitHub の personal access token (classic)。

```ini
@mazrean:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<トークン>
```

```sh
npx -p @mazrean/mzslide playwright install chromium   # 初回だけ（PNG 化に使う）
npx @mazrean/mzslide gui path/to/talk-dir
```

Node.js 22 以上が要る。コマンドは下の「使い方」と同じ（`pnpm mzslide` を `npx @mazrean/mzslide` に読み替える）。

## セットアップ（開発）

```sh
pnpm install
pnpm exec playwright install chromium   # PNG 化に使う（カラー絵文字のため通常版）
```

初回の PNG 化で、カラー絵文字フォント（Noto Color Emoji, COLRv1, 約 25MB）を `~/.cache/mzslide/fonts/` に取得する。

## 使い方

```sh
pnpm mzslide skeleton fixtures/godebug --out /tmp/deck.yaml  # talk.md からスケルトン Deck
pnpm mzslide lint fixtures/godebug --render     # lint（はみ出し検出つき）
pnpm mzslide gui path/to/talk-dir            # GUI（http://127.0.0.1:5174）。空のディレクトリなら雛形を作る
pnpm mzslide generate path/to/talk-dir       # AI でスライドを生成（talk.md → deck.yaml）
pnpm mzslide generate path/to/talk-dir --source path/to/repo  # 題材のコード・memory を読み、実験してから生成
pnpm mzslide review path/to/talk-dir         # 3 秒テスト（結果は evals/）
pnpm mzslide build fixtures/godebug              # PNG を fixtures/godebug/out/ に出力（はみ出し検出つき）
pnpm mzslide ir fixtures/godebug                 # LayoutIR を JSON で出力
pnpm mzslide icons search server               # アイコンを探す
pnpm mzslide icons fetch fixtures/m4            # Deck で使うアイコンを素材集に取り込む
pnpm mzslide mcp path/to/talk-dir               # Claude Code 用の MCP サーバ（登録方法は下）
pnpm tsx scripts/compare.ts fixtures/godebug --diff  # 元資料とプレビューを並べた比較画像
pnpm test
```

## AI の準備

`claude login`（Claude のサブスク）を済ませておく。`ANTHROPIC_API_KEY` は使わない（設定されていると従量課金になるので警告する）。モデルは `~/.config/mzslide/config.yaml` で変えられる。

```yaml
ai:
  generate: opus      # 省略時は Claude Code の既定
  review: haiku       # 3 秒テストの見る側
  judge: sonnet       # 3 秒テストの判定
  concurrency: 2
```

GUI を使う前に `pnpm build:web` で画面をビルドする（開発中は `pnpm dev`）。

## 題材のコードから作る（`--source`）

`generate` と `gui` に `--source <dir>` を付けると、AI がそのディレクトリのコードと Claude Code の memory を読み、コマンドで実験できる（付けなければ何も読まない）。

- 生成の前に 1 回だけ調べて、結果を `<talk-dir>/research.md` に残す。直してから生成し直してもよい
- 調べ直すとき: `generate --research`、または `mzslide research <talk-dir> --source <dir>`（調査だけ）
- GUI のチャットでも「実際に測って図にして」のように頼める
- コマンドの許可は Claude Code の auto mode と同じ。サンドボックスはない

## 記号と図の再掲

`generate` は最初に、トークの特殊な単語ごとに記号（アイコン・図形・色の組み合わせ）を決め、deck.yaml の `symbols` に書く。その語が図に出ると、同じ記号が自動で付く（文章には付けない）。説明済みの図は `recall` で縮小して使い回す。気に入らない記号は `symbols` を直せば、全スライドに効く（仕様は [docs/SPEC.md](docs/SPEC.md) §18）。

## アイコン

図のノードの `icon` には Iconify の ID（例: `mdi:server`）を書く。使う前に素材集（`~/.config/mzslide/icons/`）に取り込む。

```sh
pnpm mzslide icons search server database   # 探す（許可したライセンスのみ）
pnpm mzslide icons fetch path/to/talk-dir   # Deck で使うアイコンを取り込む
```

AI の生成と GUI の差し替えでは、自動で取り込む。

GUI からも取り込める（プロパティタブ → アイコン）:

- **差し替え → 検索**: 素材集と Iconify から選ぶ
- **差し替え → 持ち込む / 素材集に持ち込む**: 手元の SVG・PNG をドロップ（または URL を指定）して、`local:<名前>` で取り込む。ライセンスは必須（自作なら「自作」）。出典・キーワード・メモも記録する。SVG は「単色として塗り直す」で図の色に合わせられる（色を `currentColor` に置き換える。白抜きの模様も同じ色になるので、多色ならチェックを外す）
- **足りないアイコンを取り込む**: L061（素材集にない）が出たスライドに出るボタン。Deck 全体の `icons fetch` と同じ

## スライドを統合する

GUI のサムネイルを Shift+クリックで続けて選び、「選んだ N 枚を 1 枚に統合」を押す（2 枚なら「次のスライドと統合」でもよい）。AI が 1 枚に作り直す。違う項目のスライドなら、talk.md の項目も先頭の項目の子項目にまとめる。「元に戻す」で両方とも戻る。

## 画像を入れる

GUI のプロパティタブ → 画像。ドロップ、クリックしてファイルを選ぶ、Ctrl+V（スクリーンショットの貼り付け。文字の入力欄の外で）のどれでも入る。PNG・JPEG・SVG（10 MiB まで）。

- ファイルは Deck の `assets/` にコピーされ、スライドには相対パスで書かれる
- `content` は本文の下半分に 4 枚まで。2 枚以上は横に並び、高さが揃う（`visual.images`）。←→ で並べ替え。図などがあれば入れ替わる
- `screenshot` は 1 枚（全面）
- 手で入れたスライドは locked になる

```yaml
visual:
  images:
    - src: assets/before.png
    - src: assets/after.png
```

## Claude Code から使う（MCP）

```sh
claude mcp add mzslide -- npx -y @mazrean/mzslide mcp /path/to/talk-dir
```

`get_outline`・`upsert_slide`・`render_slide`・`search_icons`・`sync_outline` などのツールが使える（GUI・generate と同じもの）。

## 発表する

GUI のヘッダの「発表」で、選んでいるスライドから発表モードが新しいタブで開く（`/api/present?slide=<id>`）。

- → / Space / Enter / クリック: 次（段階表示は 1 コマずつ）、← / 右クリック: 前、Home / End
- F: 全画面、B: 暗転、S: 発表者用の窓（今・次のスライド、ノート、経過時間。窓どうしは同じ位置を指す）
- GUI で直すと、発表中の窓も同じ位置で読み直す

## fixture の参照画像

`fixtures/*/reference/`（元スライド画像）、元の `.pptx`、`assets/` はリポジトリに含めない。参照画像は `pnpm fetch:reference` で SpeakerDeck から取得する。`fixtures/godebug/assets/` の画像は元の .pptx の `ppt/media/` から取り出す（`image2.png` → `cat.png`、`image8.png` → `issue-76163.png`、`image9.png` → `godebugs-table.png`、`image6.png` → `removed-table.png`）。

## アウトライン（talk.md）

```markdown
---
title: Go 1.27からのGODEBUG
event: Go 1.27 リリースパーティ
intro:                                # 自己紹介の箇条書き（名前・アイコン・QR は ~/.config/mzslide/profile.yaml）
  - { text: Goでツール等を作っている, children: [DIツール Kessoku] }
  - SRE @DeNA
promo:
  - { title: "宣伝: ...", bullets: [...], url: https://... }
---

- 問い: GODEBUG知っている？          # 最初の章より前は「前置き」（目次の前に置く）

# GODEBUGとは                         # 章。2 つ以上あれば章ごとに目次が入る
- 問い: 壊れないか？ → 壊れるときは壊れる
- 例: k8sでは年1くらいGo起因の破壊的変更
  - 1.17: net.ParseIPで先頭0付きアドレス拒否   # 子項目は補足材料

# まとめ                              # 本文は空でよい
```

ラベル（`問い` `主張` `説明` `例` `比較` `手順` `問題` `解決` `手応え` `画面` `まとめ`）でスライドの型が決まる。ラベルなしは `説明`。

## 公開する

`v1.2.3` の形の tag を push すると、GitHub Actions がその番号で GitHub Packages に公開する（`.github/workflows/publish.yml`）。
