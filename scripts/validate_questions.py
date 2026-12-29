"""Read-only checks for OfferForge interview question drafts. Python 3.9+."""
import argparse
import json
import re
from urllib.parse import urlsplit
import sys
from pathlib import Path

ANCHOR = re.compile(r'<a id="([^"]+)"></a>\s*')
HEAD = re.compile(r'#####\s+(\S+)\s+(.+)')
FIELD = re.compile(r'- (来源|原问法|状态|项目|复习|得分点(?:（\d+）)?|追问|追问来源|答案)：(.*)')
MEMORY = re.compile(r'^\*\*记忆主线\*\*[：:]\s*(\S.*)$')
BOUNDARY = '<!-- offerforge:points-revised -->'
STATUS = {'⏳', '❌', '✅', '🟡', '⏸', '📝'}


def valid_source(ref):
    if not isinstance(ref, dict):
        return False
    kind = ref.get('kind')
    if kind == 'ai':
        return set(ref) == {'kind'}
    if kind == 'local':
        file = ref.get('file')
        key = 'pages' if 'pages' in ref else 'lines'
        return (set(ref) == {'kind', 'file', key} and isinstance(file, str) and file.strip()
                and not re.search(r'[\\/:\r\n]', file) and (key == 'pages' or not file.lower().endswith('.pdf'))
                and isinstance(ref[key], str) and re.fullmatch(r'[1-9]\d*(?:[-–～][1-9]\d*)?', ref[key]))
    title = ref.get('title')
    if kind not in ('interview', 'web') or not isinstance(title, str) or not title.strip() or set(ref) - {'kind', 'title', 'url'}:
        return False
    if kind == 'interview' and 'url' not in ref:
        return True
    link = ref.get('url')
    if not isinstance(link, str) or re.search(r'[\s\\]', link):
        return False
    url = urlsplit(link)
    return url.scheme in ('http', 'https') and url.hostname and not url.username and not url.password


def check_question(body, legacy):
    seen = set()
    questions = []
    answer = []
    history = markers = 0
    for line in body:
        if not line.strip():
            continue
        if '答案' in seen:
            if not line.startswith('  '):
                yield '答案之后不得有顶层字段，续行须缩进两格'
            answer.append(line.strip())
            continue
        if line == BOUNDARY:
            markers += 1
            if markers > 1 or not history or '得分点' in seen:
                yield '统计分界重复或位置错误'
            continue
        match = FIELD.fullmatch(line)
        if not match:
            yield '字段或格式无法识别'
            continue
        key, value = match.groups()
        value = value.strip()
        name = key.split('（')[0]
        if name != '复习' and name in seen:
            yield f'{name}字段重复'
        seen.add(name)
        if name != '答案' and not value:
            yield f'{name}不能为空'
        if name == '状态' and value not in STATUS:
            yield '需要一个有效的当前状态'
        if name == '复习':
            history += 1
            if '得分点' in seen:
                yield '复习记录须在得分点之前'
        if name == '得分点':
            points = [p.strip() for p in value.split('｜')]
            count = re.search(r'（(\d+)）', key)
            if (count and count[1] != str(len(points))) or (not count and not legacy):
                yield '得分点数量标注缺失或与实际不符'
            if not legacy and not 3 <= len(points) <= 6:
                yield '新题应有 3～6 个得分点'
            if '' in points or len(set(points)) != len(points):
                yield '得分点为空或文字重复'
        if name == '追问':
            questions = [q.strip() for q in value.split('｜')]
            keys = {re.sub(r'[\s？?。]', '', q).casefold() for q in questions}
            if '得分点' not in seen:
                yield '追问须在得分点之后'
            if not 1 <= len(questions) <= 3 or not all(q.endswith(('？', '?')) for q in questions):
                yield '追问应为 1～3 个问句'
            if '' in keys or len(keys) != len(questions):
                yield '追问为空或文字重复'
        if name == '追问来源':
            try:
                data = json.loads(value)
                if not questions or not isinstance(data, dict) or set(data) != set(questions) or not all(
                        isinstance(refs, list) and refs and all(map(valid_source, refs)) for refs in data.values()):
                    yield '追问来源须逐条对应问句，请检查链接、文件名、页码或行号'
            except ValueError:
                yield '追问来源 JSON 或链接格式错误'
        if name == '答案' and value:
            answer.append(value)
    for required in ('状态', '得分点', '答案'):
        if required not in seen:
            yield f'缺少{required}字段'
    if answer and MEMORY.fullmatch(answer[0]):
        answer.pop(0)
    elif not legacy:
        yield '答案首行应为 **记忆主线**：提示词'
    if not answer:
        yield '缺少口述正文'


def validate(text, legacy=False, selected=()):
    lines = text.lstrip('\ufeff').splitlines()
    seen, errors, total = set(), [], 0
    for i, line in enumerate(lines):
        anchor = ANCHOR.fullmatch(line)
        if anchor and (not selected or anchor[1] in selected):
            if i+1 >= len(lines) or not HEAD.fullmatch(lines[i+1]):
                errors.append(f'{i+1} 锚点后缺少题目')
        if not re.match(r'^#####(?:\s|$)', line):
            continue
        head = HEAD.fullmatch(line)
        if not head or not head[2].strip():
            if not selected:
                errors.append(f'{i+1} 缺少题号或题干')
            continue
        qid = head[1]
        if selected and qid not in selected:
            continue
        total += 1
        prefix = f'{i+1} {qid} '
        prior = ANCHOR.fullmatch(lines[i-1]) if i else None
        if not prior or prior[1] != qid:
            errors.append(prefix + '锚点缺失或不匹配')
        if qid in seen:
            errors.append(prefix + '题号重复')
        seen.add(qid)
        end = i+1
        while end < len(lines):
            row = lines[end]
            if ANCHOR.fullmatch(row) or re.match(r'^(?:#{1,5}\s|---\s*$)', row):
                break
            end += 1
        errors.extend(prefix + issue for issue in check_question(lines[i+1:end], legacy))
    if not total:
        errors.append('没有匹配的题目')
    for qid in sorted(set(selected) - seen):
        errors.append(f'找不到题号 {qid}')
    return total, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files', nargs='+', help='UTF-8 Markdown files, or - for stdin')
    parser.add_argument('--legacy', action='store_true', help='allow older scoring and answer layouts')
    parser.add_argument('--id', action='append', default=[], help='only inspect this ID in each file')
    args = parser.parse_args()
    failed = False
    for filename in args.files:
        try:
            data = sys.stdin.buffer.read() if filename == '-' else Path(filename).read_bytes()
            count, errors = validate(data.decode('utf-8-sig'), args.legacy, args.id)
        except (OSError, UnicodeError) as error:
            count, errors = 0, [str(error)]
        print(f'{filename} | {count} 题 | {len(errors)} 个问题')
        for error in errors:
            print('  ' + error)
        failed |= bool(errors)
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
