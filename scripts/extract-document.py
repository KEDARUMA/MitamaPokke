"""PDFのページ本文とXLSXの行をローカルで読み取る。"""

import json
import sys
from zipfile import ZipFile

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from pypdf import PdfReader


# 分割と索引化がPoCの処理時間内に収まるよう、読み取り量を制限する。
MAX_PAGES = 50
MAX_ROWS = 500
MAX_COLUMNS = 80
MAX_ZIP_BYTES = 32 * 1024 * 1024
MAX_PAGE_CHARS = 16_000


class UnsupportedDocument(Exception):
    """パスワード付き、またはPoCの上限を超える原本を表す。"""


def extract_pdf(path):
    """文字レイヤーをページ番号とともに返す。"""
    with open(path, "rb") as stream:
        pdf = PdfReader(stream)
        if pdf.is_encrypted or len(pdf.pages) > MAX_PAGES:
            raise UnsupportedDocument
        for number, page in enumerate(pdf.pages, 1):
            text = page.extract_text().strip()
            if len(text) > MAX_PAGE_CHARS:
                raise UnsupportedDocument
            if text:
                yield {"text": text, "location": {"page": number}}


def extract_xlsx(path):
    """列見出しを各行の値と結び付け、シート名と使用セル範囲を返す。"""
    with ZipFile(path) as archive:
        entries = archive.infolist()
        if len(entries) > 2000 or sum(entry.file_size for entry in entries) > MAX_ZIP_BYTES:
            raise UnsupportedDocument
    with open(path, "rb") as stream:
        book = load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        try:
            rows_read = 0
            for sheet in book.worksheets:
                if (sheet.max_row or 0) > MAX_ROWS or (sheet.max_column or 0) > MAX_COLUMNS:
                    raise UnsupportedDocument
                sheet.reset_dimensions()
                header = None
                for row_num, row in enumerate(sheet.iter_rows(values_only=True), 1):
                    if row_num > MAX_ROWS or len(row) > MAX_COLUMNS:
                        raise UnsupportedDocument
                    cells = {
                        col: str(value).strip()
                        for col, value in enumerate(row, 1)
                        if value is not None and str(value).strip()
                    }
                    if not cells:
                        continue
                    rows_read += 1
                    if rows_read > MAX_ROWS or sum(map(len, cells.values())) > MAX_PAGE_CHARS:
                        raise UnsupportedDocument
                    start = f"{get_column_letter(min(cells))}{row_num}"
                    end = f"{get_column_letter(max(cells))}{row_num}"
                    text = " | ".join(
                        f"{(header or {}).get(col, get_column_letter(col))}: {value}" for col, value in cells.items()
                    )
                    if header is None:
                        header = cells if all(isinstance(row[col - 1], str) for col in cells) else {}
                    yield {"text": text, "location": {
                        "sheetName": sheet.title,
                        "cellRange": start if start == end else f"{start}:{end}",
                    }}
        finally:
            book.close()


if __name__ == "__main__":
    try:
        kind, path = sys.argv[1:]
        extract = {"pdf": extract_pdf, "xlsx": extract_xlsx}[kind]
        print(json.dumps(list(extract(path)), ensure_ascii=True))
    except UnsupportedDocument:
        sys.exit(2)
