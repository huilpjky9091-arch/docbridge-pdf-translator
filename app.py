import os
import re
import sqlite3
import hashlib
from pathlib import Path
from typing import List, Optional

import pymupdf
import argostranslate.package
import argostranslate.translate
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
CACHE_DB = BASE_DIR / "translation_cache.db"
MAX_FILE_SIZE = 25 * 1024 * 1024  # 25 MB
MAX_CHUNK_CHARS = 4200

app = FastAPI(title="DocBridge — Zero-Token EN to TH PDF Translator")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def ensure_argos_en_th_installed() -> None:
    installed = argostranslate.translate.get_installed_languages()
    has_en = any(lang.code == "en" for lang in installed)
    has_th = any(lang.code == "th" for lang in installed)
    if has_en and has_th:
        return

    argostranslate.package.update_package_index()
    available = argostranslate.package.get_available_packages()
    pkg = next((p for p in available if p.from_code == "en" and p.to_code == "th"), None)
    if pkg is None:
        raise RuntimeError("ไม่พบแพ็กเกจแปลภาษาอังกฤษเป็นไทยใน Argos Translate")
    argostranslate.package.install_from_path(pkg.download())


def init_cache_db() -> None:
    with sqlite3.connect(CACHE_DB) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS translations (
                text_hash TEXT PRIMARY KEY,
                source_text TEXT NOT NULL,
                translated_text TEXT NOT NULL
            )
            """
        )
        conn.commit()


init_cache_db()


def get_cached_translation(text: str) -> Optional[str]:
    text_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
    with sqlite3.connect(CACHE_DB) as conn:
        row = conn.execute(
            "SELECT translated_text FROM translations WHERE text_hash = ?",
            (text_hash,),
        ).fetchone()
        return row[0] if row else None


def save_cached_translation(text: str, translated: str) -> None:
    text_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
    with sqlite3.connect(CACHE_DB) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO translations (text_hash, source_text, translated_text)
            VALUES (?, ?, ?)
            """,
            (text_hash, text, translated),
        )
        conn.commit()


def split_into_chunks(text: str, max_chars: int = MAX_CHUNK_CHARS) -> List[str]:
    if len(text) <= max_chars:
        return [text]

    chunks: List[str] = []
    sentences = re.split(r"(?<=[.!?])\s+", text)
    current = ""
    for sentence in sentences:
        if len(sentence) > max_chars:
            if current:
                chunks.append(current.strip())
                current = ""
            for i in range(0, len(sentence), max_chars):
                chunks.append(sentence[i : i + max_chars])
        elif len(current) + len(sentence) + 1 <= max_chars:
            current = f"{current} {sentence}".strip()
        else:
            if current:
                chunks.append(current.strip())
            current = sentence
    if current:
        chunks.append(current.strip())
    return chunks


def translate_text_en_to_th(text: str) -> str:
    cleaned = text.strip()
    if not cleaned:
        return ""

    cached = get_cached_translation(cleaned)
    if cached is not None:
        return cached

    ensure_argos_en_th_installed()
    chunks = split_into_chunks(cleaned)
    translated_parts: List[str] = []

    for chunk in chunks:
        result = argostranslate.translate.translate(chunk, "en", "th")
        translated_parts.append(result or chunk)

    final_translation = " ".join(translated_parts).strip()
    save_cached_translation(cleaned, final_translation)
    return final_translation


def parse_page_range(page_range_str: Optional[str], total_pages: int) -> List[int]:
    if not page_range_str or not page_range_str.strip():
        return list(range(1, total_pages + 1))

    selected = set()
    parts = [p.strip() for p in page_range_str.split(",") if p.strip()]
    for part in parts:
        if "-" in part:
            bounds = part.split("-", 1)
            if len(bounds) != 2 or not bounds[0].isdigit() or not bounds[1].isdigit():
                raise HTTPException(
                    status_code=400,
                    detail=f"รูปแบบช่วงหน้าไม่ถูกต้อง: '{part}' (ตัวอย่างที่ถูกต้อง: 1-5 หรือ 1,3,5)",
                )
            start, end = int(bounds[0]), int(bounds[1])
            if start < 1 or end > total_pages or start > end:
                raise HTTPException(
                    status_code=400,
                    detail=f"ช่วงหน้า '{part}' อยู่นอกขอบเขตของเอกสาร (มีทั้งหมด {total_pages} หน้า)",
                )
            for p in range(start, end + 1):
                selected.add(p)
        else:
            if not part.isdigit():
                raise HTTPException(
                    status_code=400,
                    detail=f"หมายเลขหน้าไม่ถูกต้อง: '{part}'",
                )
            p = int(part)
            if p < 1 or p > total_pages:
                raise HTTPException(
                    status_code=400,
                    detail=f"หน้า {p} อยู่นอกขอบเขตของเอกสาร (มีทั้งหมด {total_pages} หน้า)",
                )
            selected.add(p)

    return sorted(selected)


def extract_page_paragraphs(page: pymupdf.Page) -> List[str]:
    """Extract clean text paragraphs from a PDF page, joining mid-line wraps."""
    blocks = page.get_text("blocks")
    # Sort top-to-bottom, then left-to-right
    blocks.sort(key=lambda b: (round(b[1], 1), round(b[0], 1)))

    paragraphs: List[str] = []
    for b in blocks:
        # b[6] == 0 means text block (1 is image block)
        if len(b) >= 7 and b[6] == 0:
            raw_text = b[4].strip()
            if not raw_text:
                continue
            # Normalize hyphenated line breaks and single newlines within a paragraph
            normalized = re.sub(r"-\n(\S)", r"\1", raw_text)
            normalized = re.sub(r"\s*\n\s*", " ", normalized)
            normalized = re.sub(r"\s{2,}", " ", normalized).strip()
            if normalized:
                paragraphs.append(normalized)
    return paragraphs


@app.get("/")
async def serve_index():
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.post("/api/translate")
async def translate_pdf(
    file: UploadFile = File(...),
    page_range: Optional[str] = Form(default=None),
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="กรุณาอัปโหลดไฟล์ .pdf เท่านั้น")

    pdf_bytes = await file.read()
    if len(pdf_bytes) == 0:
        raise HTTPException(status_code=400, detail="ไฟล์ PDF ว่างเปล่า")
    if len(pdf_bytes) > MAX_FILE_SIZE:
        raise HTTPException(status_code=400, detail="ไฟล์มีขนาดใหญ่เกิน 25 MB")

    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"ไม่สามารถเปิดไฟล์ PDF ได้: {exc}")

    try:
        total_pages = len(doc)
        if total_pages == 0:
            raise HTTPException(status_code=400, detail="ไม่พบหน้าในไฟล์ PDF")

        target_pages = parse_page_range(page_range, total_pages)
        translated_pages = []

        for page_num in target_pages:
            page = doc[page_num - 1]
            paragraphs = extract_page_paragraphs(page)
            blocks = []
            for para in paragraphs:
                try:
                    th_text = translate_text_en_to_th(para)
                except Exception as exc:
                    raise HTTPException(
                        status_code=502,
                        detail=f"การเชื่อมต่อระบบแปลภาษาขัดข้องในหน้า {page_num}: {exc}",
                    )
                blocks.append({"original": para, "translated": th_text})

            translated_pages.append(
                {
                    "page_number": page_num,
                    "blocks": blocks,
                }
            )

        return {
            "filename": file.filename,
            "total_pages": total_pages,
            "translated_pages_count": len(translated_pages),
            "pages": translated_pages,
        }
    finally:
        doc.close()


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)
