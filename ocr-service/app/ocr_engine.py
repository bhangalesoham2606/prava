"""Singleton PaddleOCR engine with model caching and bounding-box layout sorting."""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import numpy as np

from .config import settings

logger = logging.getLogger("prava.ocr.engine")


@dataclass
class OcrLine:
    text: str
    confidence: float
    box: List[List[float]]
    y_center: float
    x_left: float


class PaddleOcrEngine:
    """Thread-safe singleton wrapper around PaddleOCR (CPU mode)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._semaphore = threading.BoundedSemaphore(settings.max_concurrency)
        self._ocr: Any = None
        self._init_error: Optional[str] = None
        self._initialized = False
        self._model_version = "PP-OCRv4/mobile"

    def initialize(self) -> bool:
        """Initialize PaddleOCR once and cache model weights locally."""
        if self._initialized and self._ocr is not None:
            return True
        with self._lock:
            if self._initialized and self._ocr is not None:
                return True
            try:
                os.makedirs(settings.model_dir, exist_ok=True)
                os.environ.setdefault("PADDLE_HOME", settings.model_dir)
                os.environ.setdefault("HUB_HOME", settings.model_dir)
                os.environ.setdefault("PADDLE_PDX_CACHE_HOME", settings.model_dir)
                if os.path.isdir(os.path.join(settings.model_dir, "official_models")):
                    os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")
                # Disable oneDNN/MKLDNN to avoid Paddle 3.3.x PIR onednn_instruction crashes on CPU
                os.environ["FLAGS_use_mkldnn"] = "0"
                os.environ["PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT"] = "False"

                from paddleocr import PaddleOCR  # type: ignore

                started = time.perf_counter()
                # Support both PaddleOCR 3.x and 2.x signatures gracefully
                try:
                    self._ocr = PaddleOCR(
                        lang=settings.lang,
                        ocr_version="PP-OCRv4",
                        use_doc_orientation_classify=False,
                        use_doc_unwarping=False,
                        use_textline_orientation=False,
                        device="cpu",
                        enable_mkldnn=False,
                    )
                    self._model_version = "PP-OCRv4-mobile-cpu"
                except TypeError:
                    self._ocr = PaddleOCR(
                        use_angle_cls=False,
                        lang=settings.lang,
                        use_gpu=False,
                        enable_mkldnn=False,
                        show_log=False,
                    )
                    self._model_version = "PP-OCRv4-cpu"

                self._initialized = True
                self._init_error = None
                elapsed = round(time.perf_counter() - started, 2)
                logger.info("PaddleOCR initialized (%s) in %.2fs", self._model_version, elapsed)
                return True
            except Exception as exc:
                self._init_error = str(exc)
                self._initialized = False
                logger.exception("Failed to initialize PaddleOCR: %s", exc)
                return False

    @property
    def is_ready(self) -> bool:
        return self._initialized and self._ocr is not None

    @property
    def init_error(self) -> Optional[str]:
        return self._init_error

    @property
    def model_version(self) -> str:
        return self._model_version

    def recognize_image(self, bgr_image: np.ndarray) -> Dict[str, Any]:
        """Run PaddleOCR on a preprocessed BGR image and return reading-order lines."""
        if not self.is_ready:
            if not self.initialize():
                raise RuntimeError(f"PaddleOCR engine is unavailable: {self._init_error}")

        with self._semaphore:
            started = time.perf_counter()
            raw_result = self._run_paddle(bgr_image)
            lines = self._parse_result(raw_result)
            ordered_text = self._reconstruct_reading_order(lines)
            avg_conf = (
                sum(line.confidence for line in lines) / len(lines)
                if lines
                else 0.0
            )
            return {
                "text": ordered_text,
                "lines": [
                    {
                        "text": l.text,
                        "confidence": round(l.confidence, 4),
                        "y": round(l.y_center, 1),
                        "x": round(l.x_left, 1),
                    }
                    for l in lines
                ],
                "avg_confidence": round(avg_conf, 4),
                "duration_ms": int((time.perf_counter() - started) * 1000),
            }

    def _run_paddle(self, bgr_image: np.ndarray) -> Any:
        # PaddleOCR 3.x uses predict(); 2.x uses ocr(..., cls=...)
        if hasattr(self._ocr, "predict") and not hasattr(self._ocr, "ocr"):
            return self._ocr.predict(bgr_image)
        try:
            return self._ocr.ocr(bgr_image, cls=settings.use_angle_cls)
        except TypeError:
            return self._ocr.ocr(bgr_image)

    def _parse_result(self, raw_result: Any) -> List[OcrLine]:
        lines: List[OcrLine] = []
        if not raw_result:
            return lines

        # PaddleOCR 3.x dict-like OCRResult
        first = raw_result[0] if isinstance(raw_result, list) and raw_result else raw_result
        if isinstance(first, dict) or hasattr(first, "get"):
            rec_texts = first.get("rec_texts") or []
            rec_scores = first.get("rec_scores") or []
            dt_polys = first.get("dt_polys") or first.get("rec_polys") or []
            for idx, txt in enumerate(rec_texts):
                text_str = str(txt or "").strip()
                if not text_str:
                    continue
                conf = float(rec_scores[idx]) if idx < len(rec_scores) else 0.75
                poly = dt_polys[idx] if idx < len(dt_polys) else [[0, idx * 20], [100, idx * 20], [100, idx * 20 + 16], [0, idx * 20 + 16]]
                box_list = [[float(p[0]), float(p[1])] for p in poly]
                y_center = sum(p[1] for p in box_list) / len(box_list)
                x_left = min(p[0] for p in box_list)
                lines.append(OcrLine(text=text_str, confidence=conf, box=box_list, y_center=y_center, x_left=x_left))
            return lines

        # PaddleOCR 2.x list of [box, (text, score)]
        entries = raw_result[0] if isinstance(raw_result, list) and len(raw_result) == 1 and isinstance(raw_result[0], list) else raw_result
        if not isinstance(entries, list):
            return lines

        for item in entries:
            if not isinstance(item, (list, tuple)) or len(item) < 2:
                continue
            box = item[0]
            rec = item[1]
            if not isinstance(rec, (list, tuple)) or len(rec) < 2:
                continue
            text_str = str(rec[0] or "").strip()
            if not text_str:
                continue
            conf = float(rec[1])
            box_list = [[float(p[0]), float(p[1])] for p in box]
            y_center = sum(p[1] for p in box_list) / len(box_list)
            x_left = min(p[0] for p in box_list)
            lines.append(OcrLine(text=text_str, confidence=conf, box=box_list, y_center=y_center, x_left=x_left))
        return lines

    def _reconstruct_reading_order(self, lines: List[OcrLine], y_threshold: float = 14.0) -> str:
        """Group OCR boxes into horizontal rows so table columns and label:value pairs align."""
        if not lines:
            return ""
        sorted_by_y = sorted(lines, key=lambda l: (l.y_center, l.x_left))
        rows: List[List[OcrLine]] = []
        for line in sorted_by_y:
            if not rows or abs(line.y_center - rows[-1][0].y_center) > y_threshold:
                rows.append([line])
            else:
                rows[-1].append(line)

        rendered_rows = []
        for row in rows:
            row.sort(key=lambda l: l.x_left)
            rendered_rows.append("  ".join(item.text for item in row))
        return "\n".join(rendered_rows)


ocr_engine = PaddleOcrEngine()
