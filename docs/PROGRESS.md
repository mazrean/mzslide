# 進捗（マイルストーンのチェックリスト）

作業のたびに更新する。受け入れ条件のうち「ユーザーの判断」が要るものは、ユーザーが確認するまで未完了のままにする。

## M0: テンプレート再現と技術検証 — 完了（2026-11-17 ユーザー承認）

## M1: アウトラインとリンター — 完了（2026-11-17）

- [x] `talk.md` パーサ（frontmatter、章、前置き、論理ラベル、`→`、子項目、空の まとめ）
- [x] アウトライン ID（位置 + 内容ハッシュ）
- [x] スケルトン Deck の生成（タイトル、自己紹介、章ごとの目次、項目ごとのスライド、まとめ、告知）
- [x] リンター全ルール（`src/core/lint/`、上限は `limits.ts`）、`lintOverride`
- [x] 書き出しの関門（error が 1 つでもあれば書き出さない。L020 も含む）— 2026-12-11 に書き出しごと削除
- [x] CLI: `skeleton`、`lint`、`build`、`export`（`export`・`auth` は 2026-12-11 に削除）
- [x] 受け入れ: fixture のアウトラインからスケルトンを作り、lint（`--render` 込み）が通る。手書きの deck.yaml と型・outlineRef の並びが全 20 枚で一致（`tests/outline.test.ts`）
- 段階表示の展開は M0 で実装済み（`src/core/steps/expand.ts`）

## M2: AI 生成 — 実装済み・ユーザーの判断待ち

- [x] Agent SDK の組み込み（サブスクの認証、組み込みツールなし、CLAUDE.md を読まない）
- [x] ツール群（`src/agent/tools.ts`。担当の outlineRef だけ変更できる。アイコンは M4）
- [x] 生成の手順（1 項目ずつ、lint の再試行、3 秒テストで作り直し、案、ノート）
- [x] 3 秒テスト（補助指標 → 見る側 haiku が PNG だけを見る → 判定 sonnet）
- [x] `prompts/patterns.md`（既存資料 4 本から）
- [x] CLI: `generate`、`review`
- [x] 受け入れ（機械で確かめられる分）: 4 本すべてで、全スライドが lint を通過。生成時の 3 秒テストは 44/44（1 回目で 41、作り直して 3）。生成後に `review` で単独に測り直すと 43/45（96%。godebug 11/13、gocon2026 11/11、k8s 14/14、anime 7/7）。元資料（手書き）の基準線は 69〜85%（`evals/`）
- [ ] 受け入れ（ユーザーの判断）:「元資料と同程度に読まずに分かる」— 生成物は `fixtures/*/out/gen/`（PNG は `mzslide build fixtures/<name>/out/gen`）

## M3: GUI — 実装済み・ユーザーの判断待ち

- [x] 3 画面（アウトライン、プレビューとその場編集、AI とプロパティ）
- [x] 案の切り替え、分割の承認、lint と 3 秒テストの表示、書き出しボタン
- [x] 変更を即座に保存、undo/redo、手編集で locked
- [x] 受け入れ: 空のディレクトリから、アウトラインの作成 → 生成 → 書き出しまで、GUI だけで操作できた（ブラウザで確認）
- [x] アイコンの差し替え（M4 で入れた。プロパティで検索して選ぶ）
- [ ] ユーザーが触って確かめる

## M4: 作図・アイコン・コードの強化 — 実装済み・ユーザーの判断待ち

- [x] 図 DSL: グループ（線の端にもなる）、吹き出し、アイコン付きノード（文字の左 / plain なら上にアイコン・下にラベル）、`style: code`、太い矢印（`kind: block`）、`route: elbow`、`arrow: false`、往復の線のずらし、`labelColor`、0.5 刻みの `position`
- [x] 段階表示: node / edge / group / callout
- [x] アイコン: Iconify の検索（許可したライセンスのみ）、素材集（`~/.config/mzslide/icons/`）への取り込み、色を塗り直した PNG（resvg）。lint L060（ライセンス未記録）・L061（素材集にない、error）
- [x] コード: shiki（github-light）で色付け、注釈ラベルをコードの左に、余裕があれば 18pt まで拡大
- [x] AI: `search_icons` ツール。使うアイコンは保存の前に取り込む（ライセンスがだめなら保存しない）。実際に 2 項目を生成して確かめた（`search_icons` を 2 回呼び、`style: code`・`kind: block`・グループを使った図ができた。lint・3 秒テストとも 2/2 合格、推定 $1.09、`evals/gen-m4/`）
- [x] MCP サーバ（`mzslide mcp <dir>`、Claude Code 用）。ツールは generate と共有し、`sync_outline` を足した
- [x] GUI: プロパティでアイコンの差し替え（M3 の残り）
- [x] GUI: アイコンの取り込み。持ち込み素材（SVG / PNG のドロップか URL、ライセンス・出典・メモを記録）と、L061 のときの一括取り込み。ブラウザで確かめた（作業用のコピーと設定ディレクトリで）
- [x] 既知の問題の修正: 小さい図は拡大して縦も中央に。線のラベルがノードに重ならないよう、ノードの間隔を広げる
- [x] 受け入れ（機械で確かめた分）: `fixtures/m4/deck.yaml` で 3 枚（Kessoku の注釈付きコード、kanata の構成図、mTLS の比較）を作り、lint は error なし。Google スライドにも書き出して、プレビューとほぼ同じ見た目になることを確かめた（確認後に削除）。元資料との違いは docs/DECISIONS.md
- [ ] 受け入れ（ユーザーの判断）: 「再現できている」か — 比べた画像は `pnpm mzslide build fixtures/m4`（アイコンは先に `pnpm mzslide icons fetch fixtures/m4`）

## Google 書き出しの削除と発表モード（2026-12-11）

- [x] Google スライド／Drive への書き出しを削除（`src/export/`、`auth`・`export` コマンド、`/api/export`、GUI のボタン、`meta.presentationId`・`meta.url`、googleapis）
- [x] 発表モード（`/api/present`）: 1 コマずつ、全画面、暗転、発表者用の窓（次のスライド・ノート・経過時間）、窓どうしの同期、Deck の変更で読み直し
- [x] GUI のヘッダに「発表」ボタン（選んでいるスライドから）
- [x] ブラウザで確認: 段階表示のコマ送り、発表者用の窓とのどちら向きの同期、ノートの表示、GUI から開いた位置
- [ ] ユーザーが実際の発表環境（外部ディスプレイ・全画面）で確かめる

## 発表モードの動き（2026-12-11）

- [x] 前後のコマの差分から決める動き: 同じ要素の位置・大きさ・色・太さの補間、前のコマの複製を消しながらの入れ替え、背景ごとの入れ替え（§15.1）
- [x] 段階表示の出方: 線は始点から引く、太い矢印はワイプ、ノード・グループは拡大、注釈・吹き出しははずむ、箇条書き・行は下から。複数の対象は時間差
- [x] スライドをまたぐ対応: 見出し・ページ番号・目次・同じ ID の図のノード、図の線（どこからどこへ）、コードの行（中身）
- [x] 目次: 前の目次の「今の章」から今の章へ移す
- [x] 確認: `scripts/verify-motion.ts` で 3 つの Deck（`fixtures/motion`・godebug・m4）の全コマ、動き終わり＝直接開いたコマ（ピクセル一致）。PNG は変更前とバイト一致。連打・発表者用の窓からの操作・`prefers-reduced-motion`
- [ ] ユーザーが実際の発表環境で動きの速さ・強さを確かめる（トークン `motion` で調整）

## スライド専用の部品（2026-12-11）

- [x] 部品（Web Component）: `visual.component` と `component` 型、Deck の `components/`、同梱の `mz-counter`、トークンの CSS 変数、`mz-play` / `mz-stop`、保存で読み直し、L080（SPEC §17）
- [x] 確認: `fixtures/motion` の 25 コマで動き終わり＝直接開いたコマ。部品の作成・編集での読み直し、部品内のボタンではめくらない
- [ ] GUI から部品を選ぶ・属性を直す（今は deck.yaml に書く）

## 題材の調査（2026-12-11）

- [x] `--source`（generate・gui）、`mzslide research`、`research.md`、横棒グラフ（SPEC §11.7）
- [x] 確認: mzslide 自身を題材に、調査 → 実験（各 20 回の計測）→ 構成図と横棒グラフの生成（lint・3 秒テスト 2/2）。チャットで Bash が動き、`.env` は Read・Grep とも読めない
- [ ] GUI から `--source` を選ぶ・調べ直す（今は起動時の引数と CLI）

## 記号・図の再掲・積極的な動きと部品（2026-12-11）

- [x] 記号の辞書（`symbols`）、図・文章への自動の記号、`recall`、L090〜L094（SPEC §18）
- [x] 動き: 線の上の粒、強調の脈動、記号のはずみ、スライドをまたぐ図の組み立て・記号の対応
- [x] AI: 見せ方の計画、`define_symbols`、`write_component`、プロンプトの書き直し
- [x] 確認: 変更前の 3 つの fixture の PNG がバイト一致。`verify-motion` が 4 つとも一致
- [ ] ユーザーが実際の原稿で、記号の量・動きの強さを確かめる（トークン `symbol`・`recall`・`motion`）
- [ ] GUI から辞書を編集する（今は deck.yaml に書く）
