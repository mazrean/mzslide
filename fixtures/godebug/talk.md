---
title: Go 1.27からのGODEBUG
event: Go 1.27 リリースパーティ
duration: 10min
intro:
  - text: Goでツール等を作っている
    children: [DIツール Kessoku]
  - Proposalまとめサイト開発
  - SRE @DeNA
promo:
  - title: "宣伝2: DeNA.go ~ 1.27 Deep Dive ~"
    lead: "Go 1.27を**ワイワイ話して**深掘る(Not LT)"
    bullets: ["Release Note見て**議論・深掘り**をする", "**明日開催**"]
    url: https://dena.connpass.com/event/381352/
---

- 問い: GODEBUG知っている？
- 問い: 1.27でGODEBUGフラグがいくつか消えるのに気が付いた？

# GODEBUGとは
- 説明: Go 1の後方互換性。ソースコードレベルで保障
  - 新バージョンでもコンパイルが通り、正しく実行できる
  - 例外はある（セキュリティ上の問題・コンパイラバグ）
- 問い: バージョン更新で絶対に壊れないか？ → 壊れるときは壊れる
- 例: k8sでは年1くらいGo起因の破壊的変更
  - 1.17: net.ParseIPで先頭0付きアドレス拒否
  - 1.15: SANsなし証明書CN fallback削除
- 解決: GODEBUGで旧挙動に戻せる（1.21〜）
  - フラグを設定して切り替え
  - 一度入れたフラグは最低2年維持

# GODEBUG削除ポリシー策定
- 問題: フラグが53個まで増えた
  - Go Teamのメンテナンス負担が大きい
- 画面: 削除ポリシーの proposal（golang/go#76163）
- 手順: 永続 or 削除予定を導入時に決める
- 説明: 削除予定フラグは go vet で報告する

# これからの注意点
- 主張: 1.27で7個削除。環境変数で設定している人は要確認
- 主張: GODEBUGフラグは短期かつ最小限で使う

# まとめ
