"""Read-only locator for the two local interview references. No extraction or indexing on disk."""
import argparse
import os
import re
import sys
import unicodedata
from pathlib import Path
from zipfile import ZipFile


def configured_path(key):
    """Also support Windows sessions started before the user set these variables."""
    value = os.getenv(key)
    if value is None and sys.platform == "win32":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as env:
                value, kind = winreg.QueryValueEx(env, key)
                if kind == winreg.REG_EXPAND_SZ:
                    value = os.path.expandvars(value)
        except OSError:
            return None
    return value if isinstance(value, str) and value.strip() else None


PDF = configured_path("OFFER_INTERVIEW_PDF")
ARCHIVE = configured_path("OFFER_INTERVIEW_ZIP")


def normalized(text):
    return unicodedata.normalize("NFKC", text).replace("\0", "").replace("\u200b", "")


def compact(text):
    return "".join(normalized(text).casefold().split())


def pdf_units(path, pages):
    from pypdf import PdfReader
    doc = PdfReader(path)
    first, last = pages or (1, len(doc.pages))
    if last > len(doc.pages):
        raise ValueError(f"PDF 只有 {len(doc.pages)} 页")
    for number in range(first, last + 1):
        text = normalized(doc.pages[number-1].extract_text() or "")
        if not text.strip():
            print(f"PDF 第 {number} 页无可提取文字，请核对页面图", file=sys.stderr)
        yield f"第 {number} 页", text


def markdown_units(path):
    with ZipFile(path) as archive:
        for item in archive.infolist():
            if item.is_dir() or not item.filename.lower().endswith(".md"):
                continue
            with archive.open(item) as stream:
                for number, raw in enumerate(stream, 1):
                    yield f"{item.filename} L{number}", raw.decode("utf-8-sig").strip()


def search(path, units, terms, limit):
    counts = dict.fromkeys(terms, 0)
    total = 0
    print(f"\n[{path}]", flush=True)
    for location, text in units:
        total += 1
        line = compact(text)
        for term, needle in terms.items():
            at = line.find(needle)
            if at == -1:
                continue
            counts[term] += 1
            if counts[term] <= limit:
                print(f"{term} | {location} | {line[max(0,at-30):at+len(needle)+65]}")
    if not total:
        raise ValueError("没有可检索的内容")
    print("命中位置数", counts, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("terms", nargs="*", help="按任一关键词检索位置，忽略空白和大小写")
    parser.add_argument("--only", choices=("pdf", "zip"))
    parser.add_argument("--pdf", type=Path, default=PDF)
    parser.add_argument("--zip", type=Path, default=ARCHIVE)
    parser.add_argument("--pages", help="读取 PDF 正文页，如 156-157，页码从 1 开始")
    parser.add_argument("--member", help="读取 ZIP 中指定 Markdown 的正文，使用完整成员路径")
    parser.add_argument("--lines", help="与 --member 搭配，如 467-506")
    parser.add_argument("--limit", type=int, default=8, help="每份资料每个词显示的位置上限")
    args = parser.parse_args()

    def bounds(value):
        if not value:
            return None
        if not re.fullmatch(r"[1-9]\d*(-[1-9]\d*)?", value):
            parser.error("范围必须是正整数或起止编号")
        nums = list(map(int, value.split("-")))
        if nums[0] > nums[-1]:
            parser.error("起始编号不能大于结束编号")
        return nums[0], nums[-1]

    pages, lines = bounds(args.pages), bounds(args.lines)
    terms = {s: compact(s) for s in args.terms}
    if lines and not args.member:
        parser.error("--lines 需要 --member")
    if args.member and not lines:
        parser.error("--member 需要 --lines")
    if args.limit < 1 or not all(terms.values()):
        parser.error("请指定有效关键词和正数上限")
    if not terms and not (pages or args.member):
        parser.error("请指定关键词或正文范围")
    if (terms or args.only) and (pages or args.member):
        parser.error("位置检索和正文读取请分开执行")
    if args.pages or args.only == "pdf":
        if not args.pdf:
            parser.error("请通过 --pdf 或 OFFER_INTERVIEW_PDF 指定 PDF 文件")
    if args.member or args.only == "zip":
        if not args.zip:
            parser.error("请通过 --zip 或 OFFER_INTERVIEW_ZIP 指定 ZIP 文件")
    if not args.pdf and not args.zip:
        parser.error("请指定 --pdf 或 --zip，或设置 OFFER_INTERVIEW_PDF / OFFER_INTERVIEW_ZIP")
    failed = False
    for source, path in (("pdf", args.pdf), ("zip", args.zip)):
        if path is None or (args.only and args.only != source):
            continue
        path = path.expanduser()
        try:
            if terms:
                units = pdf_units(path, None) if source == "pdf" else markdown_units(path)
                search(path, units, terms, args.limit)
            elif source == "pdf" and pages:
                for location, text in pdf_units(path, pages):
                    print(f"[{path.name} {location}]\n{text}")
            elif source == "zip" and args.member:
                if not args.member.lower().endswith('.md'):
                    raise ValueError("请指定 Markdown 文件")
                with ZipFile(path) as archive:
                    text = archive.read(args.member).decode("utf-8-sig").splitlines()
                if lines[1] > len(text):
                    raise ValueError(f"文件只有 {len(text)} 行")
                print(f"[{path.name} / {args.member}]")
                for n in range(lines[0], lines[1]+1):
                    print(f"L{n} {text[n-1]}")
        except Exception as error:
            print(f"{path} 检索未完成：{error}", file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
