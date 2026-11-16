# mzslide（仮称）

mazrean の登壇スライドを「本人のアウトライン」から AI ネイティブに生成し、ローカル GUI で手直しして Google スライドへ書き出すツール。
**詳細仕様は必ず `docs/SPEC.md` を読んでから作業すること。** 本ファイルは作業ルールの要約。

## 最重要の設計原則（迷ったらここに戻る）

1. **構成はユーザーのアウトライン（`talk.md`）が正。** AI はスライドの順序変更・追加・削除をしない。分割は「提案」までで、元のアウトライン項目に紐づける。
2. **読まず・考えずに理解できるスライド。** 情報量の上限はスキーマとリンターで強制する。上限超過時は「フォント縮小」ではなく「分割・段階表示・図化」で解決する。
3. **AI は見た目を決めない。** AI が触るのは `deck.yaml`（構造化データ）のみ。座標・色・フォントは `src/core/layout` が決定的に決める。
4. **1 つのレイアウト IR → 2 つのバックエンド。** プレビュー（HTML）と Google スライド書き出しは同じ `LayoutIR` から生成し、見た目を一致させる。
5. **AI はサブスク内で完結。** Claude Agent SDK を `claude login` 済み環境で使う。`ANTHROPIC_API_KEY` をコードや設定で要求・設定しない。

## 技術スタック

- TypeScript（strict）/ Node.js 22+ / pnpm
- スキーマ: zod
- GUI: Vite + React（`web/`）、ローカルサーバ: Hono（`src/server`）
- 図の自動レイアウト: elkjs
- 画像処理: @resvg/resvg-js（SVG→PNG）、sharp（必要時）
- Google: googleapis（Slides v1 / Drive v3）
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
pnpm mzslide auth                           # Google OAuth（初回のみ、ブラウザ）
pnpm mzslide export <deckDir> --thumbnails  # Google スライドへ書き出し（error があれば止まる）+ サムネイルを out/gslides/ に保存
pnpm tsx scripts/compare.ts <deckDir> --diff  # 元資料・プレビュー・Google スライドの比較画像 → out/compare/
pnpm fetch:reference [name]                 # 元スライド画像を SpeakerDeck から取得
# 未実装（M2 以降）: pnpm dev / pnpm test:visual / mzslide review / generate
```

## 作業の進め方

- `docs/SPEC.md` の「13. マイルストーン」の順に実装する。各マイルストーンの受け入れ条件を満たしてから次へ進む。
- 進み具合は `docs/PROGRESS.md` のチェックリストに書く（作業のたびに更新する）。
- 見た目に関わる変更をしたら、必ず `pnpm mzslide build fixtures/godebug` で PNG を出力し、画像を自分で開いて確認する。`fixtures/godebug/reference/` の元スライド画像があれば並べて比較する。
- デザイントークン（色・座標・サイズ）は `src/core/layout/tokens.ts` 以外にハードコードしない。
- 仕様の不明点・推測で決めた点は `docs/DECISIONS.md` に追記する（日付・判断・理由）。
- 外部 API（Agent SDK / Google Slides API / Iconify API）の細部は推測で書かず、公式ドキュメントで確認してから実装する。

## やってはいけないこと

- AI 出力から座標やフォントサイズを受け取る設計にしない。
- テキストのはみ出しをフォント縮小（autofit）で解決しない。
- Google スライドからツールへの逆同期を実装しない（一方向のみ）。
- OAuth トークンやクライアントシークレットをリポジトリにコミットしない（`~/.config/mzslide/` に保存）。