"""選んだ絵文字を検索語と一緒に記録し、次の検索で優先する。"""

import json
import os
import pathlib

import dictionary

# Alfred UI のスクリプトには workflow の環境変数が渡らないので、Alfred が決めている場所を直接指定する
FOLDER = pathlib.Path(
    os.environ.get("alfred_workflow_data")
    or pathlib.Path.home()
    / "Library/Application Support/Alfred/Workflow Data/com.nabekou29.alfred.emoji-picker"
)
FILE = FOLDER / "history.json"
LIMIT = 1000


def load():
    """古い順に並んだ [検索語, 絵文字] の配列。"""
    try:
        return json.loads(FILE.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def record(query, emoji):
    entries = [*load(), [dictionary.normalize(query), emoji]][-LIMIT:]
    FOLDER.mkdir(parents=True, exist_ok=True)
    temporary = FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(entries, ensure_ascii=False))
    temporary.replace(FILE)


def ranked(query):
    """よく使う順の絵文字。検索語があれば、それか、その続きの言葉で選んだものに限る。"""
    query = dictionary.normalize(query)
    scores = {}
    for age, (past, emoji) in enumerate(reversed(load())):
        if query and not past.startswith(query):
            continue
        # 回数を基本に、最近のものほど重くする
        scores[emoji] = scores.get(emoji, 0) + 1 / (1 + age / 50)
    return sorted(scores, key=lambda e: -scores[e])
