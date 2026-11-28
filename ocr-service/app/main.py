"""FastAPI microservice for Prava's self-hosted PaddleOCR and GST extraction pipeline."""

from __future__ import annotations

import hmac
import logging
import time
from contextlib import asynccontextmanager
from typing import Any, Dict, List

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from .config import settings
from .gst_extractor import extract_gst_invoice_fields
from .ocr_engine import ocr_engine
from .preprocessing import load_document_pages

logging.basicConfig(
    level=logging.INFO,
    format='{"ts":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}',
)
logger = logging.getLogger("prava.ocr.api")


def verify_internal_auth(x_ocr_token: str = Header(default="")) -> None:
    """Protect internal OCR endpoints with constant-time shared token verification."""
    expected = settings.internal_token.strip()
    if not expected:
        if settings.allow_unauthenticated_dev:
            return
        raise HTTPException(status_code=503, detail="OCR_INTERNAL_TOKEN is not configured in production.")
    if not x_ocr_token or not hmac.compare_digest(x_ocr_token, expected):
        raise HTTPException(status_code=401, detail="Unauthorized OCR service request.")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Pre-initialize PaddleOCR once at startup so requests reuse the cached model
    ocr_engine.initialize()
    yield


app = FastAPI(
    title="Prava PaddleOCR Service",
    version="1.0.0",
    lifespan=lifespan,
)


@app.get("/health")
async def health() -> Dict[str, Any]:
    return {
        "status": "ok" if ocr_engine.is_ready else "degraded",
        "engine": "paddleocr",
        "model": ocr_engine.model_version,
        "ready": ocr_engine.is_ready,
        "error": ocr_engine.init_error,
    }


@app.get("/ready")
async def ready() -> JSONResponse:
    if not ocr_engine.is_ready:
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "error": ocr_engine.init_error or "Model not initialized"},
        )
    return JSONResponse(status_code=200, content={"status": "ready", "model": ocr_engine.model_version})


@app.post("/v1/ocr/extract", dependencies=[Depends(verify_internal_auth)])
async def extract_document(
    file: UploadFile = File(...),
    mime_type: str = Form(default=""),
) -> Dict[str, Any]:
    started = time.perf_counter()
    raw_bytes = await file.read()

    if len(raw_bytes) > settings.max_file_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum size limit ({settings.max_file_bytes // (1024 * 1024)} MB).",
        )

    filename = file.filename or "document"
    effective_mime = mime_type or file.content_type or ""

    try:
        kind, pages, total_pages, truncated = load_document_pages(
            raw_bytes,
            mime_type=effective_mime,
            filename=filename,
            max_pages=settings.max_pages,
            dpi=settings.render_dpi,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    page_results: List[Dict[str, Any]] = []
    combined_text_parts: List[str] = []
    confidences: List[float] = []

    for page_num, bgr_img, embedded_text, meta in pages:
        # Use digital PDF text layer when substantial, otherwise run PaddleOCR on preprocessed image
        if kind == "pdf" and len(embedded_text) >= 60:
            page_text = embedded_text
            page_conf = 0.98
            mode = "pdf_text_layer"
            lines_meta = []
        else:
            ocr_out = ocr_engine.recognize_image(bgr_img)
            page_text = ocr_out["text"]
            page_conf = ocr_out["avg_confidence"]
            mode = "paddleocr_cpu"
            lines_meta = ocr_out["lines"]

        if page_text:
            combined_text_parts.append(page_text)
        if page_conf > 0:
            confidences.append(page_conf)

        page_results.append({
            "page_number": page_num,
            "mode": mode,
            "char_count": len(page_text),
            "confidence": round(page_conf, 4),
            "has_text": bool(page_text.strip()),
            "preprocessing": meta,
            "line_count": len(lines_meta),
        })

    full_text = "\n\n".join(combined_text_parts).strip()
    avg_conf = (sum(confidences) / len(confidences)) if confidences else 0.0

    if not full_text:
        return {
            "ok": True,
            "readable": False,
            "provider": "paddleocr",
            "model": ocr_engine.model_version,
            "document_kind": kind,
            "page_count": total_pages,
            "truncated": truncated,
            "pages": page_results,
            "raw_text": "",
            "extracted": None,
            "validation": {"status": "insufficient_data", "checks": [], "discrepancies": ["No readable text detected."], "missing_fields": []},
            "field_confidence": {},
            "overall_confidence": 0.0,
            "confidence_tier": "low",
            "processing_ms": int((time.perf_counter() - started) * 1000),
        }

    gst_result = extract_gst_invoice_fields(full_text, avg_ocr_confidence=avg_conf, filename=filename)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    logger.info("Processed %s (%s, %d pages) in %dms (conf=%.2f)", filename, kind, total_pages, elapsed_ms, avg_conf)

    return {
        "ok": True,
        "readable": True,
        "provider": "paddleocr",
        "model": ocr_engine.model_version,
        "document_kind": kind,
        "page_count": total_pages,
        "truncated": truncated,
        "pages": page_results,
        "raw_text": full_text,
        **gst_result,
        "processing_ms": elapsed_ms,
    }
