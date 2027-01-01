# mzslide 仕様書 v0.1

> 本書は Claude Code が実装するための仕様書である。
> 2026-12-11: Google スライド／Drive への書き出しは削除し、発表はツール内の発表モードで行う（§15、`docs/DECISIONS.md`）。以下の M0〜M3 の記述に残る「書き出し」は当時の経緯。
> 2026-12-11: 発表モードに、前後のコマの差分から決める動き（モーフ・段階表示の出方）を入れた（§15.1）。各コマの見た目と PNG は変わらない。
> 「推定値」と書かれた数値は既存スライド画像からの目測であり、M0 で実物（.pptx）から校正すること。

---

## 0. 背景と目的

### 0.1 背景

- ユーザー（mazrean）は技術系 LT・カンファレンス登壇資料を Google スライドで手作りしている（SpeakerDeck: https://speakerdeck.com/mazrean）。
- 既存の AI スライド生成で困った点は 2 つ。
  1. **情報量が過剰になり、直感的に頭に入らない。** 本人の信条は「スライドは読まず・考えずに理解できるべき」。
  2. **頭の中の論理構造と合わず、スムーズに話せない。**
- 大まかな流れ（構成）は本人の頭にある。AI に任せたいのは **言葉選び・作図・スライド 1 枚ごとの構成**。

### 0.2 目的

本人の書いたアウトラインから、本人の既存スライドと同じデザイン・同じリズムのスライドを安定して生成する。ローカル GUI で手直しして、そのままツール内で発表する。

### 0.3 非目標

- 汎用テンプレートエンジン（本人のデザイン 1 種類に特化する）
- Google スライドなど外部サービスへの書き出し・同期
- 複数人での共同編集、SaaS 化
- 種類・速さを任意に指定するスライド内アニメーション（段階表示は「複製スライド」で表現する。発表モードの動きは前後のコマの差分から自動で決め、Deck には書かない。§15.1）

---

## 1. 用語

| 用語 | 意味 |
|---|---|
| アウトライン | ユーザーが書く `talk.md`。構成の唯一の正 |
| 項目（OutlineItem） | アウトラインの箇条書き 1 行。原則 1 スライド（または段階表示の 1 グループ） |
| 論理ラベル | 項目先頭の `問い:` `例:` などの接頭辞。スライドの型を決める |
| Deck | `deck.yaml`。AI が生成し、GUI で編集されるスライド定義 |
| Slide | Deck 内の 1 要素。`type` を持つ |
| Step | 段階表示の 1 コマ。発表・PNG では独立した 1 枚になる |
| LayoutIR | 座標確定済みの描画命令列。プレビュー・発表・PNG の共通中間表現 |
| 3 秒テスト | 描画画像だけを AI に見せて主張を 1 文で答えさせ、意図と一致するかを判定するレビュー |

---

## 2. 要件

### 2.1 機能要件

| ID | 要件 |
|---|---|
| F1 | `talk.md` を解析し、OutlineItem の木を得る |
| F2 | AI が OutlineItem ごとに Slide（複数案可）を生成する。順序・項目の増減はしない |
| F3 | スキーマ違反・情報量超過をリンターで検出し、AI に自動修正させる |
| F4 | 3 秒テストで「直感的に伝わるか」を判定し、不合格なら作り直す |
| F5 | ローカル GUI で、プレビュー・テキストの直接編集・案の選択・AI への指示・アイコン差し替えができる |
| F6 | ツール内で発表できる（段階表示のコマ送り、全画面、発表者用の窓: 次のスライド・ノート・経過時間） |
| F7 | 図を宣言的 DSL で記述し、自動レイアウトする。段階表示（差分）に対応する |
| F8 | コードブロックをシンタックスハイライトし、文字列一致で囲み注釈を付ける |
| F9 | アイコンを検索・選択・再着色し、ローカルライブラリにライセンス情報付きで蓄積する |
| F10 | スピーカーノートと、前のスライドとの「つなぎ」を生成する |
| F11 | Claude Code から MCP 経由で同じ操作ができる |

### 2.2 非機能要件

- **AI はサブスク内で完結する。** Claude Agent SDK を、`claude login` 済み環境のプラン認証で使う。API キーは要求しない。
- **決定性。** 同じ `deck.yaml` からは常に同じ LayoutIR と同じ描画結果になる。
- **ローカル完結。** サーバは localhost のみで待ち受ける。
- **管理容易性。** 単一の pnpm パッケージ（モノレポにしない）。依存は最小限にする。

---

## 3. ユーザーワークフロー

```
① talk.md を書く（本人）
② mzslide dev → GUI で「生成」
   └ AI: 項目ごとに Slide 案を 2〜3 個 → lint → 3秒テスト → 合格案を提示
③ GUI で確認・手直し
   ├ 案の選択／テキストの直接編集／アイコン差し替え
   └ スライドごとの AI チャット（「もっと短く」「図にして」など）
④ アウトラインを直したら、該当項目だけ再生成（他は保持）
⑤ 「発表」→ 選んだスライドから発表モード（S で発表者用の窓）
⑥ 直前の微調整も GUI で行う（発表中の窓は Deck の変更で読み直す）
```

---

## 4. アーキテクチャ

### 4.1 ディレクトリ構成

```
mzslide/
  CLAUDE.md
  docs/SPEC.md, docs/DECISIONS.md
  src/
    core/
      outline/       # talk.md パーサ
      schema/        # zod スキーマ（Deck, Slide, Diagram ...）
      layout/        # tokens.ts, 各スライド型のレイアウト → LayoutIR
      lint/          # ルールと自動修正ヒント
      diagram/       # 図 DSL → elkjs → LayoutIR
      code/          # ハイライト（shiki）＋注釈位置計算
      steps/         # 段階表示の展開
    render/
      html/          # LayoutIR → HTML（GUI プレビューと PNG 化で共用）
      png/           # Playwright で HTML → PNG
    icons/           # Iconify 検索、ローカルライブラリ、再着色、PNG 化
    agent/
      tools/         # AI に渡す操作（MCP ツール定義）
      prompts/       # システムプロンプト、パターン集
      pipeline/      # 生成 → lint → review のオーケストレーション
      review/        # 3秒テスト
    server/          # Hono（REST + WebSocket）
    cli/             # mzslide コマンド
    mcp/             # Claude Code 用の stdio MCP サーバ
  web/               # Vite + React GUI
  fixtures/
    godebug/         # 再現用 Deck（talk.md, deck.yaml, reference/*.png）
  tests/
```

### 4.2 データの流れ

```
talk.md ──parse──▶ Outline
                     │ (agent)
                     ▼
                 deck.yaml ◀──GUI編集──
                     │ validate(zod) + lint
                     ▼
           expandSteps → layout(tokens)
                     ▼
                  LayoutIR ──┬──▶ HTML プレビュー / PNG（review・visual test）
                             └──▶ 発表モード（HTML、1 コマずつ）
```

**LayoutIR がすべての描画の唯一の入力であることを厳守する。**

---

## 5. 入力フォーマット

### 5.1 アウトライン `talk.md`

```markdown
---
title: Go 1.27からのGODEBUG
event: Go 1.27 リリースパーティ
duration: 10min
---

# GODEBUGとは
- 問い: GODEBUGを知っていますか？
- 主張: 1.27でいくつかのフラグが消える
- 問い: バージョン更新で絶対に壊れないか？ → 壊れることもある
- 例: k8sでは年1くらいGo起因の破壊的変更
- 解決: GODEBUGで旧挙動に戻せる（1.21〜）

# 削除ポリシー策定
- 問題: フラグが53個まで増えた
- 手順: 永続 or 削除予定を導入時に決める
- 説明: 削除されたフラグはデフォルト以外を拒否

# これからの注意点
- 主張: 1.27で7個削除。環境変数で設定している人は要確認

# まとめ
```

**解析ルール**

- frontmatter: `title`（必須）、`event`、`duration`、`author`（デフォルト `@mazrean`）、`intro`（自己紹介の箇条書き）、`promo`（告知）
- `#`（H1）= 章。章が 2 つ以上あれば、目次スライドを自動生成する。各章の先頭に「現在の章を強調した目次」を自動挿入する（既存資料と同じ）。
- `-` = 項目。インデントした子項目は、その項目の補足材料（スライドにする／しないは AI 判断。ただし独立したスライドにはしない）。
- 論理ラベルは `ラベル: 本文`。ラベルなしは `説明` とみなす。
- `→` は「問い → 答え」などの対を表す。
- 章名が `まとめ` の場合は、本文を空にしてよい（AI が全体から生成する）。
- 冒頭のタイトル・自己紹介、末尾の告知は自動で付ける（`profile.yaml` / `intro` / `promo` 設定から）。

### 5.2 論理ラベル → スライド型の対応

既存資料のパターンから定義する。AI はこの対応から外れてよいが、外れた場合は `deck.yaml` に `rationale` を書く。

| ラベル | 既定のスライド型 | 既存資料の例 |
|---|---|---|
| `問い` | `inverse`（Q）。`→` があれば次に答え（`inverse` か `content`）。または Q と A を 1 枚に 2 行 | 「Q. どうする？ A. 型で解決する」 |
| `主張` | `content`（リード文中心、箇条書きは少なめ） | |
| `説明` | `content` | |
| `例` | `content` ＋ 図またはコード | k8s の破壊的変更の例 |
| `比較` | `content` ＋ 左右／上下に並べる図 | 通常 TLS と mTLS |
| `手順` | `diagram` ＋ steps（段階表示） | GODEBUG 削除手順 |
| `問題` | `content`（リード文で問題を言い切る） | 「自由度が過剰で解析が難しい」 |
| `解決` | `content` ＋ コードまたは図 | |
| `手応え` | `inverse`（1 語〜1 行） | 「嬉しい」 |
| `画面` | `screenshot` | GitHub issue の全面スクショ |
| `まとめ` | `summary` | |

### 5.3 プロフィール `profile.yaml`（ユーザー単位、`~/.config/mzslide/`）

```yaml
name: mazrean
ruby: マズリーン
avatar: ./assets/cat.png
qr: { url: "https://x.com/mazrean22", label: "@mazrean22", icon: x }
```

自己紹介の箇条書きはトークごとに違うので、`talk.md` の frontmatter の `intro` に書く。

---

## 6. Deck スキーマ（`deck.yaml`）

zod で定義し、`deck.schema.json` も生成する（AI ツールの入力スキーマに使う）。

### 6.1 共通

```ts
type Deck = {
  meta: { title: string; event?: string; author: string; outlineHash: string };
  symbols?: ConceptSymbol[]; // 記号の辞書（§18）
  slides: Slide[];
};

type SlideBase = {
  id: string;               // 安定 ID（nanoid）
  outlineRef: string;       // 対応する OutlineItem の ID（章 index + 項目 index のハッシュ）
  type: SlideType;
  transition?: string;      // 前スライドからのつなぎ（例: "では", "でも", "つまり"）
  notes?: string;           // スピーカーノート
  rationale?: string;       // 既定の型から外れた理由
  locked?: boolean;         // true なら再生成で上書きしない（GUI で手編集したら自動で true）
  variants?: SlideBody[];   // 未採用の案
};
```

### 6.2 インラインテキスト記法

- `**強調**` → 濃紺の太字。**唯一の装飾記法**とする。
- `` `code` `` → 等幅フォント。
- `{red:テキスト}` → 赤（図ラベル・注意喚起専用。本文では lint で警告）。
- 上記以外の Markdown は不可（lint エラー）。

### 6.3 スライド型と制約

制約値は初期値。`src/core/lint/limits.ts` に集約する。

| type | フィールド | 制約 |
|---|---|---|
| `title` | （meta から自動） | — |
| `profile` | （profile.yaml から）`bullets?`（`intro` から）, `topic?: string` | 冒頭のみ |
| `agenda` | `current: number` | 自動生成のみ。AI は生成しない |
| `section` | `text` | 全角 16 字以内。`inverse` の別名で、章扉用 |
| `inverse` | `lines: string[]` | 1〜2 行、各全角 20 字以内 |
| `content` | `title`, `lead?`, `bullets?`, `visual?` | 下記 |
| `diagram` | `title`, `lead?`, `diagram`, `steps?` | 下記 |
| `code` | `title`, `lead?`, `bullets?`, `code` | コードは 12 行以内 |
| `screenshot` | `image`, `caption?` | 全面表示 |
| `component` | `title?`, `component: {name, props}` | 専用の部品（§17）。title がなければ全面（QR があれば、その左まで）。AI は生成しない |
| `summary` | `bullets` | 最大 5 項目、2 段まで |
| `promo` | `title`, `bullets`, `image?`, `url?` | 末尾のみ |

**`content` の制約**

- `title`: 全角 16 字以内
- `lead`: 1 行、全角 24 字以内。そのスライドの主張を言い切る文
- `bullets`: 最大 4 項目、ネスト 2 段まで。各 20 字以内。`visual` がある場合は最大 2 項目
- `**強調**`: 1 行に最大 2 か所、スライド全体で最大 5 か所
- `visual`: `diagram | code | image | images | icons | component`（下半分に置く。`component` は §17）
  - `images`: 画像 1〜4 枚を横に並べる。高さを揃え、枠に収まる最大の大きさで中央に置く（間はトークン `visual.imageGap`）。読めない画像は 16:9 の枠
- 文末の「。」は禁止（既存資料に合わせる）

**`steps`（段階表示）**

```yaml
steps:
  - {}                                   # 1コマ目: 初期状態
  - highlight: ["edge:permanent->removed"]   # 2コマ目: 赤くする
  - reveal: ["node:removed"]             # 3コマ目: 表示する
```

- 操作: `reveal`（非表示→表示）、`hide`、`highlight`（赤くする）、`dim`（グレーにする）
- 対象: `node:<id>` / `edge:<from>-><to>` / `group:<id>` / `bullet:<index>` / `annot:<index>`
- 発表・PNG では 1 コマ = 1 枚に展開する。ページ番号はコマごとに進める（既存資料と同じ）。発表モードでは、コマの間を動きでつなぐ（§15.1）。

---

## 7. デザイントークンとレイアウト

### 7.1 キャンバス

- 16:9、**720 × 405 pt**（Google スライド標準の 10in × 5.625in）。内部単位は pt（HTML では 1pt = 4/3 px）。

### 7.2 色（推定値。M0 で校正）

```ts
export const color = {
  bg:        "#F1F3F8", // 背景（薄い青グレー）
  navy:      "#13204F", // メイン。見出し・強調・マーカー・反転背景
  text:      "#595959", // 本文
  textSub:   "#6B6B6B", // 2段目の箇条書き
  white:     "#FFFFFF",
  red:       "#E0442B", // 図の強調・注意
  gray:      "#808080", // 図の線・枠
  green:     "#8BC34A", // 図の枠（状態など）
  purple:    "#7E57C2", // 図の枠／塗り（Control Plane など）
  orange:    "#F4A04A", // 図の枠／塗り（Worker Node など）
  teal:      "#2BA3B5", // コード注釈
  codeBg:    "#FFFFFF",
};
```

### 7.3 タイポグラフィ

- 本文: **Arial**（ユーザー指定）。日本語はフォールバックで表示される。
  - **M0 で検証する**: Google スライドで Arial に日本語を入れたときに実際に使われるフォントを特定し、プレビューの `font-family` を `Arial, <同じフォント>` にそろえる。改行位置が一致することを確認する。
- コード: Google スライドで使える等幅フォント（候補: Roboto Mono）。注釈位置の計算に等幅性を使う。

| 要素 | サイズ（pt, 推定） | 太さ | 色 |
|---|---|---|---|
| 見出し | 32 | regular | navy |
| リード文 | 20 | regular（強調は bold） | text / navy |
| 箇条書き 1 段目 | 20 | regular | text |
| 箇条書き 2 段目 | 16 | regular | textSub |
| 反転スライド | 32 | regular | white |
| コード | 13 | regular | ハイライト |
| 図のラベル | 14 | regular | gray / 枠の色 |
| ページ番号 | 9 | regular | white |

### 7.4 レイアウト座標（推定値。M0 で校正）

**共通（`title` / `inverse` / `section` / `screenshot` を除く）**

- 背景: `bg` で全面
- 見出しマーカー: 濃紺の正方形 `x=0, y=24, w=27, h=27`
- 見出しテキスト: `x=42, y=18, h=40`、マーカーと縦中央をそろえる
- リード文: `x=108, y=72`
- 箇条書き: 開始 `y=110`。1 段目のマーカー（■ navy）は `x=115`、テキストは `x=135`、行送り 34pt。2 段目のマーカー（● textSub）は `x=150`、テキストは `x=168`、行送り 28pt
- ビジュアル領域: 箇条書きの下端 +12pt から `y=380` まで、`x=60〜660`
- ページ番号: 濃紺の四角 `x=668, y=372, w=24, h=26`、白文字で中央

**`title`**

- 濃紺の帯: `x=0, y=166, w=95, h=38`
- イベント名: `x=108, y=162`、14pt、text
- タイトル: `x=108, y=180`、26pt、navy
- 著者: `x=108, y=218`、16pt、text

**`inverse` / `section`**: 背景は navy、テキストは中央寄せで白、32pt、行送り 1.3。

**`agenda`**: 項目ごとに、番号（20pt、navy）＋縦線（gray、1pt、高さ 30pt）＋項目名（20pt）。現在の章は navy の太字、それ以外は text。縦方向に等間隔で中央に置く。

**`profile`**: 2 段組。左に大きな円いアバター（`w=250`。このスライドの主役）。右にルビ（16pt）と名前（46pt、navy、太字）、そのすぐ右に QR の札（`w=108`）。下に箇条書き。

**連絡先の QR**: `profile.yaml` に `qr` があれば出す。値はトークン `qr`。
- `profile`: 紺の札 1 枚に、白地の QR（真ん中に X のアイコン）と、下の帯のアカウント名をまとめる。
- 内容を伝えるスライド（`content` / `diagram` / `code` / `screenshot` / `component` / `summary` / `promo`）: 右下に、囲みなしの灰色の QR（`w=60`）と小さなアカウント名（9pt）。内容の邪魔にならないよう目立たせない。ページ番号はその右、スライドの右端。
- 図など（`visual` の領域）・見出しのない `component` の枠・`screenshot` の画像は、QR の左に収める。QR の横に来る本文の行も、QR の手前まで（届いたら L020）。

### 7.5 レイアウトエンジン

- 各スライド型のレイアウト関数 `layoutX(slide, tokens): LayoutIR` を純粋関数で実装する。
- LayoutIR の要素: `rect`、`text`（runs: text, bold, color, font, size）、`line`（矢印、点線、色、太さ）、`image`（src, 位置, サイズ）、`group`。
- **はみ出し検出**: HTML 描画時に DOM で計測し、`overflow` 警告を lint 結果に返す（フォントは縮小しない）。

---

## 8. 図 DSL

### 8.1 記法

```yaml
diagram:
  direction: down          # down | right
  nodes:
    - { id: new, label: 新規フラグ, style: plain }
    - { id: old, label: 既存フラグ, style: box-gray }
    - { id: permanent, label: permanent, style: box-green }
    - { id: slated, label: slated for removal, style: box-purple }
    - { id: removed, label: removed, style: box-orange }
    - { id: user, icon: "mdi:account", label: クライアント, iconColor: navy }   # iconColor は省略可（文字の色）
  edges:
    - { from: new, to: permanent }
    - { from: new, to: slated }
    - { from: old, to: permanent }
    - { from: old, to: slated, label: Go issue trackerに記録 }
    - { from: slated, to: removed }
    - { from: permanent, to: removed, label: Proposal accept 必須, dashed: true }
  groups:
    - { id: cluster, label: クラスタ, children: [cp, w1, w2], style: dashed }
  callouts:
    - { target: user, text: 軽い？ }   # 吹き出し
```

### 8.2 スタイルトークン

- `plain`（枠なし）、`box-<color>`（枠線のみ 2pt）、`fill-<color>`（塗り＋白文字、角丸）、`dark`（navy 塗り＋白文字）
- 線: 既定は gray 1.5pt ＋矢印。`dashed`、`color: red`（または steps の highlight で赤）
- 色は §7.2 のトークン名のみ。HEX 直接指定は禁止
- 個別の色（省略時は style の色）: ノード `textColor` / `borderColor` / `fillColor` / `iconColor`、線 `color` / `labelColor`、グループ `color`（枠）/ `labelColor`、吹き出し `color`（塗り）/ `textColor`

### 8.3 レイアウト

- elkjs（`layered`）で配置を計算し、ビジュアル領域に収まるように拡大縮小する。ノード内文字の縮小下限は 12pt で、それを下回る場合は lint エラー（図を分割せよ）。
- `position: {row, col}` によるヒントを任意で指定できる（AI が使ってよいのは grid ヒントのみ。座標は不可）。
- 図の要素数は 8 ノード以内（lint で警告。超える場合は分割か段階表示）。

---

## 9. コードブロック

```yaml
code:
  lang: go
  src: |
    var _ = kessoku.Inject[*App](
        "InjectApp",
        kessoku.Async(kessoku.Provide(NewCache)),
    )
  annotate:
    - { match: "kessoku.Async", nth: 1, label: 並行化対象, color: purple }
    - { match: "NewCache", label: 初期化関数, color: orange }
  focus: [3]      # 任意: 強調する行（他は薄く）
```

- ハイライトは shiki（ライトテーマ）。トークンの色ごとに run を分ける。
- 注釈: 等幅フォントの文字幅 × 列位置から矩形を計算し、色付きの枠（2pt）を描く。ラベルは同じ色で、枠の左か下に置く。
- `match` が見つからない、または複数あって `nth` がない場合は lint エラー。

---

## 10. アイコン

### 10.1 取得元

- 主: Iconify API
  - 検索: `GET https://api.iconify.design/search?query=<q>&limit=<n>`
  - SVG: `GET https://api.iconify.design/<prefix>/<name>.svg?color=<hex>`
  - ライセンス: `GET https://api.iconify.design/collections` の `license`（SPDX）
- 許可するライセンスは設定で指定する。既定は `MIT, Apache-2.0, ISC, CC0-1.0, CC-BY-4.0`（CC-BY は出典表記の対象）。
- ユーザーが持ち込んだ素材: GUI へのドロップか URL 指定で取り込む。`source`、`license`（ユーザー入力）、`memo` を記録する。

### 10.2 ローカルライブラリ

```
~/.config/mzslide/icons/
  index.json      # { id, keywords[], source, license, attribution?, usedCount, lastUsed }
  <id>.svg | <id>.png
```

- 検索時はローカルライブラリを先に出し、`usedCount` の多いものを優先する。
- 単色の SVG は、トークン色に再着色できる（`fill` / `currentColor` の置換）。
- 描画用に resvg で 4 倍解像度の PNG にする。

### 10.3 AI による選定

- AI は、スライドの意図から英語のキーワードを 3 個まで作り、ツール `search_icons` で候補を取って `icon: "<prefix>:<name>"` を指定する。
- GUI ではアイコンをクリックすると候補（ローカル＋Iconify）が出て、差し替えられる。
- CC-BY 素材を使った Deck では、`promo` の前に「素材出典」スライドを自動で追加する。

---

## 11. AI パイプライン

### 11.1 実行基盤

- `@anthropic-ai/claude-agent-sdk`（TypeScript）を使う。
- 認証: ユーザーが事前に `claude login` を済ませておく。コードは `ANTHROPIC_API_KEY` を設定・要求しない。起動時に環境変数に API キーがあれば警告する（サブスクではなく従量課金になるため）。
- ツールは SDK のインプロセス MCP サーバ（`createSdkMcpServer` / `tool` 相当。**正確な API は公式ドキュメントで確認すること**）で渡す。
- 同じツール群を `src/mcp`（stdio MCP サーバ）でも公開し、Claude Code から使えるようにする。
- 組み込みツールは既定ですべて無効。`--source <dir>`（題材のディレクトリ）を渡したときだけ、調査とチャットに Read・Glob・Grep・Bash、各スライドの生成に Read・Glob・Grep を許す（§11.7）。ファイル書き込み用の組み込みツールは使わせず、Deck の変更は必ず専用ツール経由にする。
- モデル: 生成はデフォルトのモデル、3 秒テストは軽量なモデル（設定で変更可能）。

### 11.2 AI に渡すツール

すべての入出力を zod で検証し、変更後に自動で lint を実行して結果をツールの返り値に含める。

| ツール | 説明 |
|---|---|
| `get_outline` | アウトラインの木（ID 付き） |
| `get_deck` / `get_slide(id)` | 現在の Deck／スライド |
| `upsert_slide(outlineRef, slide)` | スライドを作成・更新（`locked` なら拒否） |
| `define_symbols(symbols[])` | 記号の辞書に足す（§18）。決まった記号は変えられない |
| `write_component(name, code)` | スライド専用の部品を書く（§17） |
| `add_variant(slideId, body)` | 別案を追加 |
| `propose_split(slideId, slides[])` | 分割を提案（同じ outlineRef の下に入る。GUI で承認） |
| `set_notes(slideId, notes, transition)` | ノートとつなぎを設定 |
| `search_icons(keywords[])` | アイコン候補 |
| `render_slide(slideId)` | PNG を返す（AI が自分で見た目を確認するため） |
| `lint(slideId?)` | lint 結果 |

**存在してはいけないツール**: スライドの並べ替え、outlineRef を持たないスライドの追加、座標の指定。生成・チャットには、スライドの統合（`merge_slides`）も渡さない（粒度を変えるため。統合はユーザーが GUI か Claude Code で指示する）。

### 11.3 生成の手順（1 項目ごと）

1. 項目、その子項目、前後の項目（文脈用）、論理ラベルを入力にする。
2. 型を決める（§5.2）。
3. **主張を 1 文で決める**（`lead`、または inverse の文言）。言葉選びの要。
4. 主張を支える最小限の要素（箇条書き 2〜3 項目、または図 1 つ）を決める。足し算ではなく引き算で考える。
5. 必要ならアイコンを選び、図やコードを作る。
6. `upsert_slide` → lint エラーがあれば直す（最大 3 回）。
7. `render_slide` で見た目を確認する。
8. 3 秒テスト（§11.5）。不合格なら、理由を踏まえて作り直す（最大 2 回）。それでも不合格なら、警告を付けて GUI に出す。
9. ノートとつなぎを作る。

案は 2〜3 個作る。見せ方が違う案にする（例: 箇条書き中心と図中心）。

### 11.4 システムプロンプトの要点（`src/agent/prompts/`）

- 「スライドは読まず・考えずに理解できるべき」を最上位の原則にする。
- 1 スライド 1 メッセージ。迷ったら削る。説明は話す言葉（ノート）に回す。
- 体言止めと短い言い切りを優先する。文末に「。」は付けない。
- 強調は、聴衆に覚えて帰ってほしい語だけにする。
- アウトラインの順序と粒度を変えない。足りない情報を作らない（事実は項目と、あれば調査結果・題材にあるものだけ使う）。
- 既存資料から抜き出した良い例・悪い例を Few-shot として `prompts/patterns.md` に置く（M2 で fixtures から作る）。

### 11.5 3 秒テスト

- 入力: 描画した PNG **だけ**（Deck のテキストは渡さない）。
- 質問:「このスライドを 3 秒見た聴衆が受け取る主張を 1 文で。視線が最初に行く場所。読まないと分からない要素があれば挙げて」
- 判定（別の呼び出し）: 項目の意図とスライドの `lead` を比べて、`pass | fail(reason)` を返す。
- 補助指標（決定的に計算するもの）: 総文字数、強調の数、要素数。基準を超えたら即 fail。

### 11.6 再生成のルール

- `talk.md` の変更を項目単位の差分で検出し（outlineRef とハッシュ）、変わった項目だけ再生成する。
- `locked: true` のスライドは再生成しない（GUI に「アウトラインが変わっています」と表示するだけ）。

### 11.7 題材の調査（`--source <dir>`）

ツールの紹介など、コードや実験が材料になるスライドのためのもの。

1. 生成の前に 1 回だけ、調査役がアウトラインを見て、題材のコードと memory（`~/.claude/projects/<slug>/memory`）を読み、必要なら実験する。結果は根拠つきで `<deckDir>/research.md` に書く（手で直してよい）。
2. 各スライドの生成とチャットは、`research.md` があれば `--source` なしでも事実として使う。既にあれば調べ直さない（`--research` か `mzslide research` で作り直す）。
3. コマンドの許可は Claude Code の auto mode（分類器）に任せる。サンドボックスは使わない。`.env` や鍵のファイルは Read / Grep で読めないようにする。
4. 実験の数値は `visual.chart`（横棒グラフ。2〜6 本、0 から始まる）で見せられる。

---

## 12. リンター

ルール ID と重大度。`error` は GUI と CLI で知らせる（発表は止めない）。

| ID | 重大度 | 内容 |
|---|---|---|
| L001 | error | スキーマ違反 |
| L010 | error | `lead` が 2 行以上、または字数超過 |
| L011 | error | 箇条書きの項目数・段数超過 |
| L012 | warn | 箇条書き 1 項目の字数超過 |
| L013 | error | 強調の数が超過 |
| L014 | warn | 本文で `{red:}` を使用 |
| L015 | warn | 文末に「。」 |
| L020 | error | 描画時のはみ出し |
| L030 | warn | 図のノードが 8 個超 |
| L031 | error | 図の文字が 12pt 未満 |
| L040 | error | コード注釈の match が見つからない／一意でない |
| L041 | warn | コードが 12 行超 |
| L050 | error | outlineRef が存在しない |
| L051 | error | アウトラインの順序とスライドの順序が一致しない |
| L060 | warn | アイコンのライセンスが未記録 |
| L080 | error | 部品（§17）が見つからない |
| L090 | error | 記号 `sym:<id>` が辞書（§18）にない |
| L091 | error | 再掲（`recall`）の元の図・ノードがない、または前のスライドでない |
| L092 | warn | 記号のない語（英単語と図のノード）、または記号のある語が文字だけで出ている content（辞書のある Deck だけ） |
| L093 | warn | 図が色分けされていない（同上） |
| L094 | warn | 図に段階表示がない（同上） |
| L095 | warn | 箇条書きを順に出している（同上。同じコマで highlight する行は除く） |
| L096 | warn | 赤の使いすぎ: 指定が 1 枚に 2 か所以上、または 1 コマの highlight が 3 つ以上（同上） |
| L097 | warn | 2 コマ目からの 1 コマで、ノードを 3 つ以上出している（同上） |

結果は `{ ruleId, severity, slideId, path, message, fixHint }` で返し、AI と GUI の両方が使う。

---

## 13. マイルストーン

各マイルストーンは受け入れ条件を満たして完了とする。

### M0: テンプレート再現と技術検証

- `fixtures/godebug/deck.yaml` を手書きする（§付録 A。全 27 枚のうち代表的な 10 枚以上）。
- スキーマ、レイアウト、HTML 描画、PNG 化。
- Google OAuth と書き出し（テキスト、図形、線、画像、ノート）。
- 検証項目（結果は `docs/DECISIONS.md` に書く）:
  - Arial に日本語を入れたときのフォールバックフォントと、改行位置の一致
  - 画像挿入用の一時公開 URL の方式（Drive のリンク共有 → 取り込み → 共有解除・削除）が使えるか
  - API で作ったプレゼンテーションのページサイズが 16:9（720×405pt）になるか
- **受け入れ条件**: 書き出した Google スライドと、プレビューの PNG と、元スライド画像（`fixtures/godebug/reference/`）を並べて、ユーザーが「同じデザイン」と判断できる。

### M1: アウトラインとリンター

- `talk.md` パーサ、目次の自動挿入、タイトル・自己紹介・告知の自動付与、段階表示の展開、全リンタールール。
- CLI: `build`、`export`。
- **受け入れ条件**: fixture のアウトラインから「スケルトン Deck」（構造だけ）が作られ、lint が通る。

### M2: AI 生成

- Agent SDK の組み込み、ツール群、生成手順、3 秒テスト、案の生成、ノート。
- `prompts/patterns.md` を、既存資料（SpeakerDeck の 4 本以上）から作る。
- CLI: `generate`、`review`。
- **受け入れ条件**: 既存資料 4 本からアウトラインを書き起こして生成したとき、すべてのスライドが lint を通り、3 秒テストの合格率が 80% 以上で、ユーザーの目視で「元資料と同程度に読まずに分かる」。

### M3: GUI

- 3 画面: アウトライン（左）、プレビュー（中央、その場で編集）、AI チャットとプロパティ（右）。
- 案の切り替え、分割提案の承認、アイコン差し替え、lint 結果の表示、書き出しボタン。
- 続いているスライドを 1 枚に統合する（違う項目なら `talk.md` の項目もまとめる）。
- 変更は即座に `deck.yaml` に保存する（undo/redo あり）。
- **受け入れ条件**: CLI を使わずに、アウトラインの作成から書き出しまでできる。

### M4: 作図・アイコン・コードの強化

- 図 DSL の完全対応（グループ、吹き出し、アイコン付きノード、steps）、Iconify とローカルライブラリ、コード注釈。
- MCP サーバ（Claude Code 用）。
- **受け入れ条件**: fixture のうち図・コードを含むスライド（Kessoku の注釈付きコード、mTLS の比較、kanata の構成図）が再現できる。

---

## 14. テスト

- **単体**: パーサ、スキーマ、各 lint ルール、steps の展開、コード注釈の位置計算、EMU 変換。
- **ビジュアル回帰**: fixture の LayoutIR を HTML → PNG にし、ゴールデン画像と比べる（しきい値は 0.5%）。トークンを変えたらゴールデン画像を更新する。
- **発表モード**: `/api/present` の HTML に全コマとノートが入ることをサーバのテストで確かめる。
- **AI**: 実行コストがかかるので CI では動かさない。`pnpm eval` で手動評価し、結果を `evals/` に保存する。

---

## 15. 発表モード

- `GET /api/present`: LayoutIR の全コマを `deckHtml` で 1 枚の HTML にし、1 コマずつ表示する（プレビューと同じ描画。編集用のスクリプトは入れない）。`?slide=<id>` でそのスライドから始める。位置は URL の `#<n>` に残す。
- 聴衆用: 黒地に、画面に合わせて拡大縮小したスライドだけ。→ / Space / Enter / PageDown / クリックで次、← / PageUp / 右クリックで前、Home / End、F で全画面、B で暗転、S で発表者用の窓。
- 発表者用（`?view=presenter`）: 今のコマ、次のコマ、ノート（`notes`）、何枚目か、経過時間（クリックでリセット）、時刻。
- 窓どうしは `BroadcastChannel` で同じコマを指す。Deck が変わったら（`/api/events` の版が変わったら）同じ位置で読み直す。
- lint の error があっても発表は止めない（ボタンの説明に件数を出す）。

### 15.1 コマの間の動き

参考: https://cp-20.github.io/regex-calc/ （同じ要素はコマをまたいで動かし、それ以外は入れ替える）。
HTML の表現力を使うが、デザインのルールは変えない。

- **動きは前後のコマの LayoutIR の差分から決定的に決める。** Deck に動きの指定は書かない。AI も決めない。時間・緩急はトークン `motion`（`src/core/layout/tokens.ts`）。
- **動き終わったときの見た目は、動きのないコマ（＝PNG）と同じ。** 描画（`deckHtml`）には属性（`data-k`・`data-t`・`data-shape`・`data-type`）を足すだけで、DOM の形は変えない。
- 対応キー（`data-k`、`src/render/html/motion.ts`）:
  - 同じスライドの段階どうし: 要素 ID がそのまま対応する
  - スライドをまたぐとき: ID の先頭のスライド ID を外した役割で対応させる（見出し・ページ番号・目次・同じ ID の図のノード。箇条書きは対応させない）。図の線は「どこからどこへ」で、コードの行は中身で対応させる
- 同じキーで中身も同じ要素: 位置・大きさ・色・太さを補間する（強調の赤・グレーへの変化もこれ）。それ以外: 前のコマの複製を薄く消し、新しい要素を出す。背景色が違えば（章扉など）背景ごと入れ替える。
- 新しく出る要素の出方は、段階表示の対象（`data-t`）で決める（同じスライドの段階どうしのときだけ。別のスライドへは、図だけを組み立て、文章などは静かに出す）:

| 対象 | 出方 |
|---|---|
| `edge:`（線） | 始点から引く（点線でも形が崩れないよう、マスクを伸ばす）。矢じり・ラベルは引き終わりに。引いたあと、粒が 1 回流れる（矢じりのある線。1 コマに 1 つ、最後に引く線か強調した線） |
| `edge:`（太い矢印） | 向きに沿ってワイプ |
| `node:` / `group:` / `recall` | 対象全体の中心から少し拡大（記号ははずんで出る） |
| `annot:` / `callout:` | はずむように出る |
| `line:`、強調（highlight）した `bullet:` | 少し下から |
| `bullet:`（それ以外） | 動かさず、すぐ出す（別のスライドへ移ったときも） |
| その他 | 薄く出る |

  複数の対象が同じコマで出るときは、少しずつずらす（上限あり）。
- 新しく `highlight` されたものは一度だけ脈打つ（線は粒が流れる）。記号（§18）は、別のスライドの同じ記号と対応する。
- 目次へ進むときは、前の目次の「今の章」の色・太さで出してから、今の章へ移す。
- 隣のコマへ動くときだけ動く（→ / ← / クリック / 発表者用の窓から）。Home / End・URL・読み直しはすぐ切り替える。連打したら前の動きを終わらせてから次へ。`prefers-reduced-motion` では動かない。
- 画像（`<img>`）を動かすときは、最初のキーフレームにごく小さな縮小（トークン `motion.imageNudge`）を混ぜる（Chrome は初めて描く画像を不透明度や平行移動だけで動かすと、動き終わっても粗い補間で描き続ける）。
- 箇条書き・吹き出し・コードの注釈は番号でしか区別できないので、別のスライドとは対応させない（同じスライドの段階どうしは対応する）。
- 検証: `pnpm tsx scripts/verify-motion.ts fixtures/motion fixtures/godebug fixtures/m4`（全コマを前後にめくり、動き終わり＝直接開いたコマをピクセル単位で確かめる。`--mid` で途中の画面を保存）。

---

## 16. GUI の詳細（M3）

- **左（アウトライン）**: `talk.md` のエディタ（CodeMirror）。項目をクリックすると、対応するスライドへ移動する。変更があった項目に印を付ける。
- **中央（プレビュー）**: LayoutIR の HTML。テキストはクリックしてその場で編集できる（`**` は表示時に太字に変換、編集時は記法）。下にサムネイル一覧。段階表示はコマ送りで見られる。
- **右（AI とプロパティ）**
  - スライドごとのチャット（例:「もっと短く」「図にして」「別案」）
  - 案のタブ（A/B/C）
  - lint 結果と 3 秒テストの結果（AI が受け取った主張を表示）
  - アイコンピッカー
- **サーバ API（Hono）**: `GET/PUT /deck`、`GET /outline`、`POST /generate`、`POST /slides/:id/chat`、`GET /render/:id.png`、`GET /present`、`WS /events`（AI の進捗をストリーミング）。

---

## 17. 部品（Web Component）

スライド専用の見せ方（カウンタ、グラフ、デモなど）を、Web Component で作れる。レイアウトは箱だけを決め、中身は部品が描く。

```yaml
- type: content            # 下半分に置く（diagram や image と同じ場所）
  visual: { component: { name: mz-counter, props: { value: 2080, label: フォロワー, goal: 2000 } } }
- type: component          # 見出しの下いっぱい。title を省くと全面（QR があればその左まで）
  title: 投票の結果
  component: { name: demo-bars, props: { values: "Go:42,Rust:30" } }
  steps: [{}, {}]          # 段階の番号が部品の data-step に入る
```

- **置き場所**: `<deckDir>/components/<name>.js` → 同梱（`src/render/html/components/`）の順に探す。ファイルの中で `customElements.define("<name>", …)` する。名前はハイフン入り。例: `fixtures/motion/components/demo-bars.js`
- **入力**: `props` は属性になる（`fooBar` → `foo-bar`、`true` は属性だけ、`false` は付けない）。段階は `data-step`（0 から）。
- **デザイン**: 色・書体・文字の大きさは CSS 変数で受け取る。`--mz-navy`・`--mz-text`・`--mz-red` など（トークン `color`）、`--mz-sans`・`--mz-mono`、`--mz-size-display / title / body / sub / caption`（トークン `component.size`）。部品の中に色や大きさを直接書かない。見た目は Shadow DOM に閉じ込める。箱は CSS コンテナなので `cqw`・`cqh` も使える。
- **静止画が基本**: `connectedCallback` の時点で最後の見た目にする（PNG・プレビュー・ジャンプ先はこれ）。データの読み込みなどを待たせるときは、要素の `mzReady` に Promise を入れる（PNG 化が最大 5 秒待つ）。
- **動き**: 発表モードで隣のコマからめくられると `mz-play` イベントが届く。`detail` は `{ duration, delay, step, from }`。`from` は前のコマにあった同じ部品の属性（なければ null）で、前の値から続けて動かせる。終わりは静止画と同じにする。めくる前に `mz-stop` が届く。動きを減らす設定では `mz-play` は届かない。
- 操作: 部品の中のボタン・入力欄（または `data-interactive`）を使っている間は、クリックやキーでめくらない。
- 部品のファイルを保存すると、プレビューと発表の窓が読み直す。
- lint: 部品がなければ L080（error）、中身が箱からはみ出せば L020。
- AI も部品を選び（content の `visual.component`）、`write_component` で書く（`component` 型は使わない）。AI が書いたファイルの先頭には `// mzslide:generated` が付き、それのないファイル（人が書いた部品）は上書きしない。通信・保存・外部の読み込みを使うコードは受け付けないが、簡単な文字列の検査なので、悪意のあるコードを防ぎきるものではない。
- 記号（§18）の画像を `--mz-sym-<id>`（CSS 変数）で受け取れる。
- 部品は GUI と同じ権限で動く（ローカルの API も呼べる）。他人の Deck を開くときは `components/` を確かめる。

同梱: `mz-counter`（`value`・`label`・`prefix`・`suffix`・`goal`・`from`）。めくると数え上げ、`goal` があれば棒と「達成」を出す。

---

## 18. 記号と図の再掲

同じ概念は、説明しなくても同じだと分かるようにする。検証用: `fixtures/symbols`。

### 18.1 記号の辞書

```yaml
symbols:                     # deck.yaml の直下。なければ何も変わらない
  - { id: api, term: API Server, aliases: [kube-apiserver], icons: ["mdi:server"], shape: hexagon, color: purple }
  - { id: expired, term: 期限切れ, icons: ["mdi:certificate", "mdi:close"], color: red }   # 2 つ目は右下に小さく
```

- 記号は、アイコン（2 つまで）・図形（`circle`・`square`・`hexagon`・`diamond`・`triangle`・`cylinder`・`document`）・色の組み合わせ。1 枚の PNG にまとめる（`src/icons/symbol.ts`）。色地・紺地の上では白抜きの版を使う。
- **図**: ノードの `icon: "sym:<id>"`（`visual.icons` も）。ラベルが term / aliases そのものなら、書かなくても付く。`style` が `box-gray` なら、枠も記号の色になる。
- **図の中のラベル**: 線のラベル・吹き出し・グループの見出し・グラフの項目が、term / aliases そのものなら頭に記号を付ける。入りきらなければ付けない。
- **文章**（見出し・リード文・箇条書き・反転スライド）には付けない。文の途中に絵があると目が滑る。
- 発表モードでは、別のスライドの同じ記号へ動いてつながる（1 枚に 2 つ以上あれば最初の 1 つ）。

### 18.2 図の再掲

```yaml
recall: { from: s12, keep: [api, kubelet], focus: [kubelet] }   # content / diagram / code / summary
```

- 前のスライド `from` の図を、線のラベルと吹き出しを省いて縮小する。文字が 12pt を下回るなら、アイコンのあるノードはアイコンだけにする。主役（図・コードなど）があれば左に、なければ中央に置く。
- `keep` のノードだけにし、`focus` 以外を薄くする。段階表示の対象は `recall`（全体で 1 つ）。
- 元の図を参照しているので、元を直せば再掲も変わる。

### 18.3 生成

1. スライドを作る前に 1 回、見せ方の計画（`src/agent/plan.ts`）で、辞書と「どの項目がどの項目の図を再掲するか」「どの項目を部品で見せるか」（3 つまで）を決める。スライドは並行して作るので、先に決めないと揃わない。辞書は Deck に残り、決まった記号は変わらない（足すだけ）。`--only` のときは、辞書があれば省く。
2. 再掲するスライドは、元の図ができるのを待って作る。
3. 見せ方の警告（L092〜L097）が残ったスライドは、1 回だけ作り直させる（残っても合格）。

### 18.4 色と視線

- **赤は、聴衆の視線を集めたい所だけ**（強調の highlight、スライドに 1 か所の指定）。記号・概念・役割には使わない。グラフの強調する棒も赤。記号に赤は選べず、前に決めたものは描くときに gray に変える。
- **紺（navy）は、図の飾りの色**。グループの枠・見出し、吹き出し、線などを引き締めるためだけに使い、意味を持たせない。概念（記号・ノード・アイコン）の色には使えず（AI の保存を断る）、図の中の強調にも使わない。前に決めた紺の記号は gray で描く。手書きの Deck と GUI では、ノードの紺も使える。
- **緑は、アイコンと記号（概念）の色に使う**。線・枠・文字・塗りでは見づらいので、AI の保存を断る（手書きの Deck と GUI では使える）。緑の記号のノードは、絵だけが緑で、枠は gray。
- **動いた所に視線が集まる**: 1 コマで動かすのは、今話す 1 か所。最後のコマは主張の所で終える。発表モードは、線 → 行き先のノードの順に出し、強調を最後に動かし、粒は 1 コマに 1 つだけ流す。再掲した図・薄くしたものは静かに出す。部品は動き続けない。
- 役割の区別は purple・teal・gray。orange は控えめに。

---

## 付録 A: fixture（GODEBUG）の deck.yaml の抜粋

```yaml
meta:
  title: Go 1.27からのGODEBUG
  event: Go 1.27 リリースパーティ
  author: "@mazrean"
slides:
  - { id: s01, type: title, outlineRef: meta }
  - { id: s02, type: profile, outlineRef: meta }
  - id: s03
    type: inverse
    outlineRef: "c0.i0"
    lines: ["Q. GODEBUGを知っていますか？"]
  - { id: s05, type: agenda, outlineRef: "c0", current: 1 }
  - id: s07
    type: inverse
    outlineRef: "c0.i2"
    lines: ["Q. バージョン更新で絶対に壊れないか？"]
  - id: s08
    type: inverse
    outlineRef: "c0.i2"
    lines: ["A. 壊れることもある"]
  - id: s14
    type: diagram
    outlineRef: "c1.i1"
    title: GODEBUGフラグ削除手順
    lead: "**永続** or **削除予定** を導入時点で決める"
    bullets:
      - "削除予定なら**削除予定リリース** も設定"
      - "**1リリース前** に削除予定を必ず宣言"
    diagram:
      direction: down
      nodes:
        - { id: new, label: 新規フラグ, style: plain }
        - { id: old, label: 既存フラグ, style: box-gray }
        - { id: permanent, label: permanent, style: box-green }
        - { id: slated, label: slated for removal, style: box-purple }
        - { id: removed, label: removed, style: box-orange }
      edges:
        - { from: new, to: permanent }
        - { from: new, to: slated }
        - { from: old, to: permanent }
        - { from: old, to: slated, label: Go issue trackerに記録 }
        - { from: slated, to: removed }
        - { from: permanent, to: removed, label: Proposal accept 必須, dashed: true }
    steps:
      - {}
      - {}
      - highlight: ["edge:permanent->removed"]
  - id: s24
    type: summary
    outlineRef: "c3"
    bullets:
      - "**後方互換性** のための**GODEBUGフラグ** がある"
      - text: "GODEBUGフラグの**削除ルール** が決まった"
        children:
          - 永続のもの以外は導入時に削除予定リリースが設定
          - 1リリース前までに削除予定であることが宣言
      - text: "削除されると**最終デフォルト値以外拒否**"
        children: ["**コンパイルエラー・起動時panic**"]
      - text: "**1.27**で**7個**のフラグが**削除**される"
        children: ["特に**環境変数** で設定している場合は注意"]
```

> 注: 元資料の まとめ は強調の数が §6.3 の上限を超えている。fixture では元資料を優先し、`lintOverride: [L013]` で抑制してよい（スキーマに `lintOverride?: string[]` を用意する）。

## 付録 B: 参照する既存資料

| 資料 | URL | 参照する点 |
|---|---|---|
| Go 1.27からのGODEBUG | https://speakerdeck.com/mazrean/go127party | 目次の繰り返し、Q&A、段階表示、全面スクショ、まとめ |
| 型解析で実現する Go の言語内 DSL | https://speakerdeck.com/mazrean/gocon2026-timetable | 注釈付きコード、リアクションのスライド、タイトル、自己紹介 |
| kubernetes コンポーネント開発入門 | https://speakerdeck.com/mazrean/n-study202609 | 構成図、塗りノード、比較図、章扉 |
| 瑠璃の宝石に学ぶ技術の声の聴き方 | https://speakerdeck.com/mazrean/engineers-anime-2026 | イラスト・吹き出しの組み合わせ図 |

スライド画像は `https://files.speakerdeck.com/presentations/<id>/slide_<n>.jpg`（n は 0 始まり）で取得できる。M0 で `fixtures/*/reference/` に保存する（個人利用の参照用。リポジトリを公開する場合は含めない）。