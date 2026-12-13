// ペインのリサイズモード。開いている間はキーボードを占有し、押したキーを端末に渡さない。
// esc は Herdr がポップアップを閉じる既定の動作で抜ける。

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { closeOverlay, props, run, theme } from "herdr";

const DIRECTIONS = {
  h: "left", j: "down", k: "up", l: "right",
  left: "left", down: "down", up: "up", right: "right",
};
const STEP = 40;
const LARGE_STEP = 120;

export default class ResizeMode extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  key(e, cx) {
    cx.stop_propagation();
    if (e.key === "enter") return closeOverlay(props().overlay);
    const direction = DIRECTIONS[e.key];
    if (direction) run("pane.resize", { direction, px: e.modifiers.shift ? LARGE_STEP : STEP });
  }

  render() {
    const t = theme();
    return h_flex().id("resize-mode").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .justify_between().px(14).py(10).text_size(12).bg(t.popover).text_color(t.foreground)
      .child(div().font_semibold().child("Resize"))
      .child(div().text_color(t.muted).child("hjkl / 矢印 · shift で大きく · enter / esc で終了"));
  }
}
