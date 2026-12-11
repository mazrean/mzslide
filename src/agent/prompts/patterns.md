既存の登壇資料（GODEBUG、言語内 DSL、k8s コンポーネント、瑠璃の宝石）から抜き出した型。

## 良い例: リード文は主張を 1 文で、強調は要の語だけ

```yaml
- type: content
  title: Kubernetesの事例
  lead: "**毎年1つ**程度、**Go起因**の**破壊的変更**が発生"
  bullets:
    - text: "1.17: net.ParseIPで先頭0付きアドレス拒否"
    - text: "1.15: SANsなし証明書CN fallback削除"
```

```yaml
- type: content
  title: 設定のパース
  lead: "**静的解析**で簡単にパース可能"
  bullets:
    - text: "**型解析**は**標準・準標準ライブラリ**で可能"
      children: [ "go/types", "golang.org/x/tools/go/packages" ]
    - あとは型を再帰的に解析するだけ
```

- `title` はそのスライドの話題（「Kubernetesの事例」「設定のパース」）。章名の繰り返しではない。
- `lead` が主張。`bullets` は根拠・具体例で、主張を言い直さない。

## 良い例: 難しさ・問題は、見出しで言い切って箇条書きで理由を並べる

```yaml
- type: content
  title: Goを設定ファイルにする難しさ
  lead: "**自由度**が**過剰**で**解析**が**難しい**"
  bullets:
    - text: 変数の追跡
      children: [ "ssa 使えば不可能ではない" ]
    - text: 想定外の値の使用防止
      children: [ "バリデーションに際限がない" ]
```

## 良い例: inverse は短く、感情・問いかけ・転換に使う

```yaml
- { type: inverse, lines: [ "嬉しい" ] }
- type: inverse
  lines: [ "Q. どうする？", "A. 型で解決する" ]
  steps: [ {}, { reveal: [ "line:2" ] } ]
- { type: inverse, lines: [ "瑠璃の宝石、ご存じですか？" ] }
```

## 良い例: 手順・流れは図にして、リード文で全体を言う

```yaml
- type: diagram
  title: Pod作成までの通信フロー
  lead: かなりざっくり説明すると以下
  diagram:
    direction: down
    nodes:
      - { id: reg, label: "Node登録(起動時)" }
      - { id: watch, label: "Pod割り当て監視" }
      - { id: status, label: "Podステータス更新" }
    edges: [ { from: reg, to: watch }, { from: watch, to: status } ]
```

## 良い例: 構成要素の関係（誰が誰と通信するか）は図

```yaml
- type: diagram
  title: Node登録(起動時)
  lead: "**Worker Node**をクラスタに**登録**"
  diagram:
    direction: right
    nodes:
      - { id: api, label: "API Server", style: box-purple }
      - { id: kubelet, label: kubelet, style: box-orange }
    edges: [ { from: kubelet, to: api, label: "POST /api/v1/nodes" } ]
```

## 良い例: 登場人物には記号、役割で色分け、話す順に出す

辞書に `sym:api`（API Server、purple）・`sym:kubelet`（kubelet、orange）・`sym:pod`（Pod、teal）があるとき:

```yaml
- type: diagram
  title: Podが動くまで
  lead: "**kubelet**が割り当てを**見に行く**"
  diagram:
    direction: right
    nodes:
      - { id: api, icon: "sym:api", label: API Server }
      - { id: kubelet, icon: "sym:kubelet", label: kubelet }
      - { id: pod, icon: "sym:pod", label: Pod }
    edges:
      - { from: kubelet, to: api, label: 監視, color: orange }
      - { from: kubelet, to: pod, label: 起動, color: orange }
  steps:
    - {}
    - { reveal: [ "edge:kubelet->api" ] }
    - { reveal: [ "edge:kubelet->pod", "node:pod" ] }
    - { highlight: [ "node:kubelet" ] }
```

## 良い例: 説明済みの図は、小さく再掲して「今ここ」を示す

```yaml
- type: content
  title: 監視が切れたら
  lead: "**kubelet**は**再接続**する"
  recall: { from: s_pod, focus: [ kubelet, api ] }
```

- 図の中身を、もう一度言葉で説明しない。

## 良い例: まとめは各章の主張を 1 行ずつ

```yaml
- type: summary
  bullets:
    - "**後方互換性**のため**GODEBUGフラグ**がある"
    - text: "GODEBUGフラグの**削除ルール**が決まった"
    - text: "**1.27**で**7個**のフラグが**削除**される"
```

## 悪い例と直し方

- 悪い: `lead: Go 1の後方互換性。ソースコードレベルで保障されている。` — 2 文・文末の「。」・説明調。
  良い: `lead: ソースコードレベルの後方互換性を保障`
- 悪い: 箇条書き 5 項目に 2 段目が 3 つずつ — 読まないと分からない。
  良い: 1 段目 2〜3 項目に絞り、残りはノートで話す。
- 悪い: すべての名詞を強調 — 何が大事か分からない。
  良い: 覚えて帰ってほしい語だけ（数字・結論の語）。
- 悪い: アウトラインにない数字や事例を足す（「約 30% 高速化」など）。
  良い: 項目と子項目（あれば調査結果・題材）にある事実だけを使う。
- 悪い: `title` に章名（「GODEBUGとは」）を毎回入れる。
  良い: その 1 枚の話題（「Go 1の後方互換性」「増えていくGODEBUGフラグ」）。
