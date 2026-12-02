"""史官：只读档案，不改世界。"""
import shutil
import subprocess

PROMPT = """你是一个小世界的史官。下面是第{a}年到第{b}年的档案，每一行都是真实发生过的事。

请把这段时期写成一章编年史：
- 只能使用档案里的事实，不得编造档案里没有的人物、事件或数字；
- 可以推测原因、指出因果，但推测要用“或许”“看来”之类的措辞；
- 挑最有意味的几件事写，不必面面俱到；
- 用简洁的白话写，语气克制，像史书；300 字以内；
- 只输出正文本身，不要标题，不要分隔线，不要字数统计或任何关于写作的说明。

{prev}档案：
{lines}
"""


def write_chapter(events, a, b, prev, use_ai=True):
    lines = "\n".join(f"第{y}年：{line}" for y, line in events) or "（这段时间没有值得记下的事）"
    claude = shutil.which("claude") if use_ai else None
    if claude:
        prev_text = f"上一章是这样写的，供你衔接：\n{prev}\n\n" if prev else ""
        try:
            r = subprocess.run([claude, "-p"], input=PROMPT.format(a=a, b=b, prev=prev_text, lines=lines),
                               capture_output=True, text=True, encoding="utf-8", timeout=600)
            if r.returncode == 0 and r.stdout.strip():
                return r.stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            pass
    return lines  # 没有 AI 可用时，档案本身就是史书
