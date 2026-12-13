-- Rex の既定と異なるキー割り当てだけを書く。
-- 既定の一覧: https://www.superlogical.com/rex/docs/reference/mac-actions

local terminal = "com.superlogical.terminal"
local shell_flavor = "com.superlogical.terminal.shell"

-- フォーカス中のターミナルの前面プロセス。ターミナル以外のブロックでは nil
local function foreground(ctx)
  local info = rex.block.call(terminal, "process", { block_id = ctx.block_id })
  return info and info.foreground
end

-- 新しいペインの作業ディレクトリ。zsh が作業ディレクトリを Rex に報告しないため
-- (terminal の pwd が空になる)、前面プロセスの cwd を使う
local function cwd(ctx)
  local fg = foreground(ctx)
  return fg and fg.cwd
end

-- Herdr app と同じ ctrl+b プレフィックス
rex.bind("ctrl+b>v", "pane.split", { direction = "right" })
rex.bind("ctrl+b>s", "pane.split", { direction = "down" })
rex.bind("ctrl+b>shift+c", "client.tab.rename")
rex.bind("ctrl+b>p", "client.settings")
rex.bind("ctrl+b>x", "pane.close")
rex.bind("ctrl+b>b", "client.sidebar.toggle")
-- シーケンスの開始キーにした ctrl+b は単独では端末内のプログラムに届かなくなるので、2 回押しで送る
rex.bind("ctrl+b>ctrl+b", "pane.send_key", { key = "ctrl+b" })

rex.action({
  name = "nvim_split",
  title = "Open Neovim in Split",
  run = function(ctx)
    assert(rex.session.new_split({
      anchor_id = ctx.block_id,
      direction = "horizontal",
      side = "after",
      focus = true,
      layout = rex.layout.block({ flavor = shell_flavor, options = { command = { "nvim" }, cwd = cwd(ctx) } }),
    }))
  end,
})
rex.bind("ctrl+b>n", "nvim_split")

rex.action({
  name = "lazygit_float",
  title = "Open Lazygit in Floating Pane",
  run = function(ctx)
    assert(rex.session.new_layer({
      bounds = { 0.1, 0.1, 0.8, 0.8 },
      focus = true,
      layout = rex.layout.block({ flavor = shell_flavor, options = { command = { "lazygit" }, cwd = cwd(ctx) } }),
    }))
  end,
})
rex.bind("ctrl+b>ctrl+g", "lazygit_float")

-- タブはサイドバーに縦に並べているので上下 (k/j)、セッションは左右 (h/l)
rex.bind("alt+shift+k", "client.tab.previous")
rex.bind("alt+shift+j", "client.tab.next")
rex.bind("alt+shift+h", "session.previous")
rex.bind("alt+shift+l", "session.next")

-- ペイン
rex.bind("ctrl+shift+enter", "pane.zoom")

-- リサイズモード。exclusive にして、モード中に押したキーが端末に入力されないようにする。
-- esc (Rex の既定) か enter で抜ける。
rex.mode("resize", { exclusive = true })
rex.bind("ctrl+b>r", "client.mode.enter", { name = "resize" })
for key, direction in pairs({ h = "left", j = "down", k = "up", l = "right" }) do
  for _, k in ipairs({ key, direction }) do
    rex.bind("resize/" .. k, "pane.resize", { direction = direction })
    rex.bind("resize/shift+" .. k, "pane.resize", { direction = direction, amount = 15 })
  end
end
rex.bind("resize/=", "pane.balance")
rex.bind("resize/enter", "client.mode.exit")

-- ctrl+shift+hjkl でペイン移動。前面が vim 系ならキーをそのまま渡し、
-- vim 側でウィンドウを移動させる (画面端では vim 側から rex focus を呼ぶ)
local vim_names = { nvim = true, neovim = true, vim = true }
for key, direction in pairs({ h = "left", j = "down", k = "up", l = "right" }) do
  rex.bind("ctrl+shift+" .. key, function(ctx)
    local fg = foreground(ctx)
    if fg and (vim_names[fg.name] or vim_names[fg.argv0]) then
      return false
    end
    rex.session.focus_direction({ direction = direction })
    return true
  end)
end

-- クリップボード・コピーモード
rex.bind("cmd+c", "pane.copy")
rex.bind("cmd+v", "pane.paste")
rex.bind("alt+x", "pane.copy_mode.enter")

-- シェルのプロンプト間移動
rex.bind("shift+up", "client.prompt.previous")
rex.bind("shift+down", "client.prompt.next")

-- フォント・設定
rex.bind("cmd+0", "client.font.reset")
rex.bind("shift+cmd+,", "client.config.reload")
