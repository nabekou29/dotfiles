#!/bin/bash

# ~/.terminfo には Rex など他の端末の定義も入るので、ディレクトリの有無ではなく wezterm の定義で判定する
if ! infocmp wezterm >/dev/null 2>&1; then
    # https://wezfurlong.org/wezterm/faq.html#how-do-i-enable-undercurl-curly-underlines
    tempfile=$(mktemp) &&
        curl -o $tempfile https://raw.githubusercontent.com/wez/wezterm/master/termwiz/data/wezterm.terminfo &&
        tic -x -o ~/.terminfo $tempfile &&
        rm $tempfile
fi
