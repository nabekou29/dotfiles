"""絵文字の辞書と、検索語との一致度。"""

import json
import pathlib
import re
import unicodedata

DATA = pathlib.Path(__file__).parent.parent / "resources/emoji.json"

KATAKANA_TO_HIRAGANA = {code: code - 0x60 for code in range(ord("ァ"), ord("ヶ") + 1)}
SKIN_TONES_AND_VARIATION = re.compile("[\U0001F3FB-\U0001F3FF\ufe0f]")
HIRAGANA = re.compile("[ぁ-んー]+")
CONJUGATED = re.compile(r"([一-龥々]+)[ぁ-ん]+")
# 「締め切り」の「切り」のような、複合動詞の後ろ側を除く
NOT_IN_COMPOUND = "(?<![一-龥][いきしちみりえけせねめれ])"


def load():
    return json.loads(DATA.read_text())


def normalize(text):
    text = unicodedata.normalize("NFKC", text).lower().translate(KATAKANA_TO_HIRAGANA)
    return " ".join(text.split())


def key(emoji):
    """異体字セレクタや肌の色の違いを無視して照合するためのキー。"""
    return SKIN_TONES_AND_VARIATION.sub("", emoji)


def search(entries, query):
    """一致した絵文字を、一致度の高い順に返す。"""
    query = normalize(query)
    terms = query.split()
    scored = []
    for entry in entries:
        emoji, _, _, words = entry
        if key(emoji) == key(query):
            score = 200
        else:
            score = min(term_score(term, words) for term in terms) or phrase_score(query, words)
        if score:
            scored.append((score, entry))
    # sort は安定なので、同点なら絵文字キーボードの並び順のまま残る
    scored.sort(key=lambda s: -s[0])
    return [entry for _, entry in scored]


def term_score(term, words):
    """検索語がキーワードの全体か一部になっているか。名前 (先頭の要素) との一致を優先する。"""
    best = 0
    for index, word in enumerate(words):
        bonus = 5 if index == 0 else 0
        if word == term:
            best = max(best, 100 + bonus)
        elif word.startswith(term):
            best = max(best, 80 + bonus)
        elif f" {term}" in word or (not term.isascii() and term in word):
            best = max(best, 60 + bonus)
    return best


def phrase_score(query, words):
    """検索語が文のとき、その中にキーワードが含まれるか。活用する語は漢字の部分だけで比べる。"""
    best = 0
    for word in words:
        # 以降の比較はどれも、語の先頭の文字が検索語に含まれなければ一致しない
        if word[0] not in query:
            continue
        if word.isascii():
            if len(word) >= 3 and f" {word} " in f" {query} ":
                best = max(best, 20 + len(word))
            continue
        # 短いひらがなの語は、「それはちょっと」の中の「はち」のように、語の区切りをまたいで一致しやすい
        if len(word) >= (3 if HIRAGANA.fullmatch(word) else 2) and word in query:
            best = max(best, 20 + len(word))
        conjugated = CONJUGATED.fullmatch(word)
        if conjugated and re.search(f"{NOT_IN_COMPOUND}{conjugated[1]}[ぁ-ん]", query):
            best = max(best, 10 + len(conjugated[1]))
    return best
