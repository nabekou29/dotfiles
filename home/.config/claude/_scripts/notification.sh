#!/usr/bin/env bash

# Read JSON input from stdin
input=$(cat)

MESSAGE=$(echo "$input" | jq -r '.message // ""')
NOTIFICATION_TYPE=$(echo "$input" | jq -r '.notification_type // ""')
CWD=$(echo "$input" | jq -r '.cwd // ""')
TRANSCRIPT_PATH=$(echo "$input" | jq -r '.transcript_path // ""')

# Build title with repo/worktree name
if git -C "$CWD" rev-parse --is-inside-work-tree &>/dev/null; then
  REPO_NAME=$(git -C "$CWD" remote get-url origin 2>/dev/null | perl -pe 's/.*\///; s/\.git//')
  WORKTREE_NAME=$(basename "$(git -C "$CWD" rev-parse --show-toplevel)")
  if [[ -n "$REPO_NAME" && "$REPO_NAME" != "$WORKTREE_NAME" ]]; then
    TITLE="Claude Code: ${REPO_NAME} (${WORKTREE_NAME})"
  else
    TITLE="Claude Code: ${WORKTREE_NAME}"
  fi
else
  TITLE="Claude Code: $(basename "$CWD")"
fi

# Build remote control URL from the latest bridge-session entry in transcript
# (resume/continue creates a new entry, so we need the last one).
# The entry has no URL; bridgeSessionId "cse_XXX" maps to https://claude.ai/code/session_XXX
REMOTE_URL=""
if [[ -n "$TRANSCRIPT_PATH" && -f "$TRANSCRIPT_PATH" ]]; then
  REMOTE_URL=$(jq -r 'select(.type == "bridge-session") | .bridgeSessionId // empty' "$TRANSCRIPT_PATH" \
    | tail -n 1 | perl -ne 'print "https://claude.ai/code/session_$1" if /^cse_(\w+)$/')
fi

case "$NOTIFICATION_TYPE" in
  idle_prompt)
    NOTIFY_MSG="入力を待っています"
    ;;
  auth_success)
    exit 0
    ;;
  permission_prompt)
    if [[ "$MESSAGE" == 'Claude needs your permission to use '* ]]; then
      NOTIFY_MSG="${MESSAGE#Claude needs your permission to use }の許可が必要です"
    else
      NOTIFY_MSG="許可が必要です"
    fi
    ;;
  *)
    [[ -z "$MESSAGE" ]] && exit 0
    NOTIFY_MSG="${MESSAGE}"
    ;;
esac

[[ -n "$CC_NOTIFICATION_DISABLED" ]] && exit 0

# Desktop notification
# alerter はデフォルトでユーザー操作を待つので、--timeout でプロセスが残り続けないようにする
# 加えて、フックを止めないよう必ずバックグラウンド実行する
alerter --message "$NOTIFY_MSG" --title "$TITLE" --sound default --timeout 60 --content-image 'https://uxwing.com/wp-content/themes/uxwing/download/brands-and-social-media/claude-ai-icon.png' >/dev/null 2>&1 &

# Pushover notification (true で iPhone への通知を送る)
PUSHOVER_ENABLED=false
[[ "$PUSHOVER_ENABLED" == true ]] || exit 0

PUSHOVER_ARGS=(
    --form-string "token=${CC_PUSHOVER_API_KEY}"
    --form-string "user=${CC_PUSHOVER_USER_KEY}"
    --form-string "message=${NOTIFY_MSG}"
    --form-string "device=iphone"
    --form-string "title=${TITLE}"
)
if [[ -n "$REMOTE_URL" ]]; then
    PUSHOVER_ARGS+=(--form-string "url=${REMOTE_URL}" --form-string "url_title=Open Remote Control")
fi
curl -s "${PUSHOVER_ARGS[@]}" https://api.pushover.net/1/messages.json > /dev/null
