# mzslide

mazrean の登壇スライドを、本人のアウトラインから生成し、Google スライドへ書き出すツール。仕様は [docs/SPEC.md](docs/SPEC.md)。判断の記録は [docs/DECISIONS.md](docs/DECISIONS.md)。

## セットアップ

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
pnpm mzslide review path/to/talk-dir         # 3 秒テスト（結果は evals/）
pnpm mzslide build fixtures/godebug              # PNG を fixtures/godebug/out/ に出力（はみ出し検出つき）
pnpm mzslide ir fixtures/godebug                 # LayoutIR を JSON で出力
pnpm mzslide icons search server               # アイコンを探す
pnpm mzslide icons fetch fixtures/m4            # Deck で使うアイコンを素材集に取り込む
pnpm mzslide mcp path/to/talk-dir               # Claude Code 用の MCP サーバ（登録方法は下）
pnpm mzslide auth                                # Google の認可（初回のみ）
pnpm mzslide export fixtures/godebug --thumbnails  # Google スライドへ書き出し。サムネイルを out/gslides/ に保存
pnpm tsx scripts/compare.ts fixtures/godebug --diff  # 元資料・プレビュー・Google スライドを並べた比較画像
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

## Claude Code から使う（MCP）

```sh
claude mcp add mzslide -- /path/to/mzslide/node_modules/.bin/tsx /path/to/mzslide/src/cli/index.ts mcp /path/to/talk-dir
```

`get_outline`・`upsert_slide`・`render_slide`・`search_icons`・`sync_outline` などのツールが使える（GUI・generate と同じもの）。

## Google スライド書き出しの準備

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作り、**Google Slides API** と **Google Drive API** を有効にする。
2. OAuth 同意画面を作る。スコープは `https://www.googleapis.com/auth/presentations` と `https://www.googleapis.com/auth/drive.file`。
   - **公開ステータスを「本番環境」にしておく。** テストモードのままだと、更新トークンが 7 日で失効する。テストモードで、自分のアカウントを「テストユーザー」に入れていないと「アクセスをブロック: … は Google の審査プロセスを完了していません」になる。
   - 本番環境にしても審査は不要（自分だけで使う）。認可のときに「このアプリは Google で確認されていません」と出るので、「詳細」→「mzslide（安全ではないページ）に移動」で進む。
3. 「認証情報」→「OAuth クライアント ID」→ 種類は **デスクトップ アプリ**。JSON をダウンロードして次に置く。

   ```sh
   mkdir -p ~/.config/mzslide/google
   mv ~/Downloads/client_secret_*.json ~/.config/mzslide/google/client_secret.json
   chmod 600 ~/.config/mzslide/google/client_secret.json
   ```

4. `pnpm mzslide auth` でブラウザから認可する。トークンは `~/.config/mzslide/google/token.json` に保存される。

## fixture の参照画像

`fixtures/*/reference/`（元スライド画像）、元の `.pptx`、`assets/` はリポジトリに含めない。参照画像は `pnpm fetch:reference` で SpeakerDeck から取得する。`fixtures/godebug/assets/` の画像は元の .pptx の `ppt/media/` から取り出す（`image2.png` → `cat.png`、`image8.png` → `issue-76163.png`、`image9.png` → `godebugs-table.png`、`image6.png` → `removed-table.png`）。

## アウトライン（talk.md）

```markdown
---
title: Go 1.27からのGODEBUG
event: Go 1.27 リリースパーティ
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
