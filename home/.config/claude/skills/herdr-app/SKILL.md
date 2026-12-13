---
name: herdr-app
description: Herdr のデスクトップアプリ (Herdr app) のペイン・タブ・スペースと、その中で動くプログラムやエージェントを操作する。ユーザーが Herdr に触れたとき、または「右のペインでテストを流して」「別のタブで開いて」のように画面上のペイン・タブ・スペースの操作を頼んだときに使う。バックグラウンド実行や並列作業に便利そうというだけの理由では使わない。環境変数 HC_TERMINAL_ID がある端末が対象で、HERDR_ENV=1 のターミナル版では herdr skill を使う。
---

# Herdr app

最初に、Herdr app の端末の中にいることを確かめる。

```sh
test -n "${HC_TERMINAL_ID:-}"
```

失敗したら、Herdr app の中ではないと伝えて止まる。
ターミナル版の `herdr` コマンドは別製品で、このアプリは操作できない。

## マニュアルを読む

コマンドの使い方はインストール済みのバージョンが出力するものを正とし、操作の前に該当するほうを読む。

| やりたいこと                                             | 読むもの            |
| -------------------------------------------------------- | ------------------- |
| 画面を変える（ペイン・タブ・スペースを作る、移動する）   | `herdr-app --skill` |
| プログラムやエージェントの起動・出力の読み取り・待機     | `hc --skill`        |
| 個々のコマンドの引数                                     | `herdr-app commands` / `hc <command> --help` |

## 対象は ID で指定する

`herdr-app do` の多くは、対象を省くとフォーカス中のペインに作用する。
ユーザーは別のペインやタブを見ていることがあるので、省略せずに ID を渡す。

自分のいる場所:

```sh
herdr-app ls | jq --arg t "$HC_TERMINAL_ID" '
  .spaces[] as $s | $s.tabs[] as $tab | $tab.terminals[]
  | select(.terminal == $t) | {space: $s.id, tab: $tab.id, pane, terminal}'
```

`ls` にペインの位置関係は出ない。「右のペイン」のような指定で候補が複数あるときは、
`herdr-app shot <file.png>` で画面を見て確かめる。

## 守ること

- ペイン・タブ・スペースを閉じると中の端末も終了する。自分が作ったもの以外は、頼まれたときだけ閉じる。
- 既存の端末に入力する前に `hc read <t>` で画面を見る。ユーザーの作業中のプログラムに文字を送らない。
- 別のエージェントは、ユーザーに頼まれたときだけ起動する。

## 設定を変える

アプリの設定・キー割り当て・自作 mod・テーマは `~/ghq/github.com/nabekou29/dotfiles` で管理している。
`~/.config/herdr-app/` を直接編集せず、リポジトリの `home/.config/herdr-app/` を変えて
`mise bootstrap dotfiles apply` で反映する。書き方は `~/.config/herdr-app/AGENTS.md` にある。
