# mzslide（仮称）

mazrean の登壇スライドを「本人のアウトライン」から AI ネイティブに生成し、ローカル GUI で手直しして、そのままツール内で発表するツール。
**詳細仕様は必ず `docs/SPEC.md` を読んでから作業すること。** 本ファイルは作業ルールの要約。

## 最重要の設計原則（迷ったらここに戻る）

1. **構成はユーザーのアウトライン（`talk.md`）が正。** AI はスライドの順序変更・追加・削除をしない。分割は「提案」までで、元のアウトライン項目に紐づける。
2. **読まず・考えずに理解できるスライド。** 情報量の上限はスキーマとリンターで強制する。上限超過時は「フォント縮小」ではなく「分割・段階表示・図化」で解決する。
3. **AI は見た目を決めない。** AI が触るのは `deck.yaml`（構造化データ）のみ。座標・色・フォントは `src/core/layout` が決定的に決める。
4. **1 つのレイアウト IR。** プレビュー・発表モード（HTML）と PNG は同じ `LayoutIR` から生成し、見た目を一致させる。
5. **AI はサブスク内で完結。** Claude Agent SDK を `claude login` 済み環境で使う。`ANTHROPIC_API_KEY` をコードや設定で要求・設定しない。

## 技術スタック

- TypeScript（strict）/ Node.js 22+ / pnpm
- スキーマ: zod
- GUI: Vite + React（`web/`）、ローカルサーバ: Hono（`src/server`）
- 図の自動レイアウト: elkjs
- 画像処理: @resvg/resvg-js（SVG→PNG）、sharp（必要時）
- AI: @anthropic-ai/claude-agent-sdk
- テスト: vitest、ビジュアル回帰は Playwright のスクリーンショット

## コマンド

```
pnpm install && pnpm exec playwright install chromium
pnpm test                                   # 単体テスト + batchUpdate スナップショット
pnpm typecheck
pnpm mzslide skeleton <dir>                 # talk.md → スケルトン deck.yaml（構造だけ）
pnpm mzslide lint <dir> [--render]          # lint（--render ではみ出し L020 も）
pnpm mzslide build <deckDir>                # PNG レンダリング（lint・はみ出し検出つき）→ <deckDir>/out/
pnpm mzslide ir <deckDir>                   # LayoutIR を JSON で出力
pnpm mzslide gui <dir>                      # GUI。ヘッダの「発表」で発表モード（/api/present）
pnpm tsx scripts/compare.ts <deckDir> --diff  # 元資料とプレビューの比較画像 → out/compare/
pnpm tsx scripts/verify-motion.ts fixtures/motion fixtures/godebug  # 発表モードの動き: 動き終わり＝各コマ（--mid で途中の画面 → out/motion/）
pnpm fetch:reference [name]                 # 元スライド画像を SpeakerDeck から取得
pnpm mzslide generate <dir>                 # AI でスライドを生成（talk.md → deck.yaml）
pnpm mzslide review <dir>                   # 3 秒テスト（結果は evals/。--write で deck.yaml にも）
pnpm dev [deckDir]                          # GUI の開発（サーバ 5174 + Vite の開発サーバ 5173）
# 未実装: pnpm test:visual
```

## 作業の進め方

- `docs/SPEC.md` の「13. マイルストーン」の順に実装する。各マイルストーンの受け入れ条件を満たしてから次へ進む。
- 進み具合は `docs/PROGRESS.md` のチェックリストに書く（作業のたびに更新する）。
- 見た目に関わる変更をしたら、必ず `pnpm mzslide build fixtures/godebug` で PNG を出力し、画像を自分で開いて確認する。`fixtures/godebug/reference/` の元スライド画像があれば並べて比較する。
- デザイントークン（色・座標・サイズ）は `src/core/layout/tokens.ts` 以外にハードコードしない。
- 仕様の不明点・推測で決めた点は `docs/DECISIONS.md` に追記する（日付・判断・理由）。
- 外部 API（Agent SDK / Iconify API）の細部は推測で書かず、公式ドキュメントで確認してから実装する。

## やってはいけないこと

- AI 出力から座標やフォントサイズを受け取る設計にしない。
- テキストのはみ出しをフォント縮小（autofit）で解決しない。
- 秘密情報をリポジトリにコミットしない（設定は `~/.config/mzslide/` に置く）。