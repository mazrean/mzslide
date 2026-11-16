---
title: kubernetes コンポーネント開発入門
event: 新卒N年目の勉強会&交流会！～〇〇への誘い～
duration: 15min
---

- 説明: kubernetes はコンテナをクラスタ化して管理するツール
  - マシンを跨いだコンテナ管理ができる
  - Control Plane・Worker Node で構成
- 説明: kubernetes は複数コンポーネントが連携して動作する
  - 手動でのクラスタ構築は手間がかかる
- 説明: mazrean/kanata は mac 上で k8s クラスタを自動構築するツール
  - Apple Container を用いている
  - 起動コンテナ分のリソースのみ使用
- 主張: 今日は k8s クラスタ構築入門ではなく kubelet 自作入門
- 説明: kanata は kubelet を自作した代替物に置き換えている
  - kubelet はコンテナ構築を行うコンポーネント
  - virtual-kubelet と呼ばれる方法

# 開発用クラスタ構築
- 説明: 開発用クラスタには kubelet のアクセス先の Control Plane が必要
  - 少なくとも 4 コンポーネントは必須
  - できればローカルに欲しい
- 解決: 既存の k8s クラスタ構築ツールに頼るのが手軽
  - kanata 初期開発時には kind を使用
  - 当然 kanata を使ってもよい

# API Serverとの通信方法
- 説明: 基本は kubelet から API Server への HTTP リクエスト
  - HTTP の REST API で通信
  - mTLS で認証と暗号化、データ形式は ProtoBuf
- 比較: 通常の TLS と mTLS。mTLS はクライアントも証明書を持つ
  - 「クライアントが誰か」も証明される
  - kubelet にも証明書を設定する必要がある

# API Serverとの通信フロー
- 手順: Pod 作成までの通信フロー
  - Node 登録（起動時）
  - Pod 割り当て監視
  - Pod ステータス更新
- 説明: Node 登録で Worker Node をクラスタに登録する
  - POST /api/v1/nodes
  - 登録後、Pod が割り当てられるように
- 説明: Pod の割り当てを監視する
  - GET /api/v1/pods を HTTP/2 streaming で
  - 通知が来たら Pod を構築
- 説明: Pod の状態変更を通知する
  - PATCH /api/v1/namespaces/<ns>/pods/<name>/status

# まとめ
