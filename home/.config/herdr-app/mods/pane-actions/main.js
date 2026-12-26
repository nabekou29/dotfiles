// keys.json だけでは書けないキー操作 (前面のプログラムによる出し分け、コマンドの起動) を受け持つ。
//
// `pane-actions.<command>` は表示中の mod にしか届かないので、何も描かないウィンドウとして
// 開いたままにする。keep: true なので次の起動からは Herdr が開き直すが、開いた状態はレイアウトごとに
// 記録されるため、マシンごと・レイアウトごとに最初の 1 回は `herdr-app do mod.open --name pane-actions` で開く必要がある。

import { View, div } from "gpui-kit";
import {
  appHome, focused, hc, layout, layoutOptions, nextCommand, notify, openOverlay, panes, readTextFile, run, shared,
  writeTextFile,
} from "herdr";

const KEYS = { left: "h", down: "j", up: "k", right: "l" };
const VIM = new Set(["nvim", "vim"]);

export default class PaneActions extends View {
  init(_props, cx) {
    this.lazygitTerminal = null;
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "lazygit") await this.lazygit();
        else if (command.startsWith("focus-")) this.focus(command.slice("focus-".length));
        else if (command.startsWith("opacity-")) await this.opacity(command.slice("opacity-".length));
      }
    });
  }

  // 前面が vim 系ならキーをそのまま渡し、vim 側でウィンドウを移動させる
  // (画面端では vim 側から pane.go を呼ぶ)
  focus(direction) {
    const pane = panes().find((p) => p.focused);
    if (pane?.terminal && VIM.has(pane.program.key)) {
      run("terminal.send_key", { terminal: pane.terminal, keys: `ctrl-shift-${KEYS[direction]}` });
    } else {
      run("pane.go", { direction });
    }
  }

  // 表示中のレイアウトが宣言する opacity オプションを切り替える。オプションを変えるコマンドは
  // Herdr に無いので、設定画面と同じ保存先の settings.json に書く
  async opacity(level) {
    const levels = layout()?.options?.opacity?.choices?.map((c) => c.value);
    if (!levels) {
      notify({ title: "このレイアウトは透明度の切り替えに対応していません" });
      return;
    }
    const next = level === "next" ? levels[(levels.indexOf(layoutOptions().opacity) + 1) % levels.length] : level;
    if (!levels.includes(next)) {
      notify({ title: `透明度 ${next} はありません`, body: levels.join(" / "), level: "error" });
      return;
    }
    try {
      const path = `${appHome()}/settings.json`;
      const text = await readTextFile(path);
      const settings = JSON.parse(text ?? "{}");
      const name = shared("layout") ?? "main";
      settings.layouts = { ...settings.layouts, [name]: { ...settings.layouts?.[name], opacity: next } };
      await writeTextFile(path, `${JSON.stringify(settings, null, 2)}\n`, text);
    } catch (error) {
      notify({ title: "透明度を変更できませんでした", body: String(error), level: "error" });
    }
  }

  async lazygit() {
    // lazygit を終了せずにダイアログだけ閉じると端末が裏に残るので、次に開くときに片付ける
    if (this.lazygitTerminal) await hc(["kill", this.lazygitTerminal]);
    this.lazygitTerminal = null;

    const cwd = focused()?.cwd;
    const result = await hc(["run", "--bg", "--json", "--rm", ...(cwd ? ["--cwd", cwd] : []), "--", "lazygit"]);
    if (result.code !== 0) {
      notify({ title: "lazygit を起動できませんでした", body: result.stderr, level: "error" });
      return;
    }
    this.lazygitTerminal = JSON.parse(result.stdout).address;
    openOverlay({
      kind: "dialog",
      modal: true,
      width: 0.8,
      height: 0.8,
      layout: { type: "block", content: { terminal: this.lazygitTerminal } },
    });
  }

  render() {
    return div();
  }
}
