"""End-to-end FastAPI endpoint tests for Prava PaddleOCR service using ASGITransport."""

import asyncio
import os
import sys
from pathlib import Path

os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"
os.environ["FLAGS_use_mkldnn"] = "0"

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app


async def _request(method: str, path: str, **kwargs):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        return await client.request(method, path, **kwargs)


def test_health_endpoint():
    res = asyncio.run(_request("GET", "/health"))
    assert res.status_code == 200
    body = res.json()
    assert body["engine"] == "paddleocr"


def test_extract_rejects_empty_file():
    res = asyncio.run(_request(
        "POST",
        "/v1/ocr/extract",
        files={"file": ("empty.pdf", b"", "application/pdf")},
    ))
    assert res.status_code == 400
    assert "empty" in res.json()["detail"].lower()


def test_extract_rejects_invalid_pdf_header():
    res = asyncio.run(_request(
        "POST",
        "/v1/ocr/extract",
        files={"file": ("fake.pdf", b"NOT_A_PDF", "application/pdf")},
    ))
    assert res.status_code == 400
    assert "pdf" in res.json()["detail"].lower()
