"""Extract exactly one PDF page before passing it to Study-Agent OCR."""
import sys
import pymupdf

page = int(sys.argv[1]) - 1
with pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf") as source:
    if source.needs_pass or not 0 <= page < len(source):
        raise ValueError("Invalid page")
    with pymupdf.open() as out:
        out.insert_pdf(source, from_page=page, to_page=page, links=False)
        sys.stdout.buffer.write(out.tobytes(garbage=1))
