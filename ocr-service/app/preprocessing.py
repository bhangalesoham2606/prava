"""Image and PDF preprocessing pipeline for CPU-based PaddleOCR inference."""

from __future__ import annotations

import io
import logging
from typing import List, Tuple

import cv2
import numpy as np
import pypdfium2 as pdfium
from PIL import Image, ImageOps

logger = logging.getLogger("prava.ocr.preprocessing")

ALLOWED_MIME_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}


def detect_file_kind(data: bytes, mime_type: str | None = None, filename: str = "") -> str:
    """Validate magic bytes rather than trusting client-supplied MIME types."""
    if not data:
        raise ValueError("Uploaded document is empty (0 bytes).")

    if data[:4] == b"%PDF":
        if b"/Encrypt" in data[:16384]:
            raise ValueError("This PDF is password-protected or encrypted. Remove the password and upload again.")
        return "pdf"

    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image"

    if data[:3] == b"\xff\xd8\xff":
        return "image"

    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image"

    # Fallback check if caller declared PDF without valid header
    if mime_type == "application/pdf" or filename.lower().endswith(".pdf"):
        raise ValueError("Invalid PDF format: missing %PDF header.")

    raise ValueError("Unsupported or corrupted file format. Upload a valid PDF, PNG, JPG, or WEBP document.")


def normalize_resolution(img: np.ndarray, min_width: int = 1200, max_width: int = 2400) -> np.ndarray:
    """Upscale low-resolution photos/scans and cap oversized images for fast CPU inference."""
    h, w = img.shape[:2]
    if w <= 0 or h <= 0:
        return img

    if w < min_width:
        scale = min_width / float(w)
        new_w = int(w * scale)
        new_h = int(h * scale)
        return cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_CUBIC)

    if w > max_width:
        scale = max_width / float(w)
        new_w = int(w * scale)
        new_h = int(h * scale)
        return cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)

    return img


def estimate_skew_angle(gray: np.ndarray) -> float:
    """Estimate small skew angle (-15 to +15 degrees) using foreground text contours."""
    try:
        # Invert binary image so text is white on black
        thresh = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
        # Dilate horizontally to merge characters into text lines
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3))
        dilated = cv2.dilate(thresh, kernel, iterations=1)
        coords = np.column_stack(np.where(dilated > 0))
        if len(coords) < 50:
            return 0.0
        angle = cv2.minAreaRect(coords)[-1]
        if angle < -45:
            angle = -(90 + angle)
        else:
            angle = -angle
        # Only correct plausible small skews; large angles are handled by angle classifier
        if abs(angle) < 0.4 or abs(angle) > 15.0:
            return 0.0
        return float(angle)
    except Exception:
        return 0.0


def deskew_image(img: np.ndarray) -> Tuple[np.ndarray, float]:
    """Rotate image by estimated skew angle with white border fill."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    angle = estimate_skew_angle(gray)
    if angle == 0.0:
        return img, 0.0

    h, w = img.shape[:2]
    center = (w // 2, h // 2)
    matrix = cv2.getRotationMatrix2D(center, angle, 1.0)
    rotated = cv2.warpAffine(
        img,
        matrix,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )
    return rotated, round(angle, 2)


def enhance_document_image(img: np.ndarray) -> np.ndarray:
    """Apply gentle denoising and CLAHE contrast enhancement for poor-quality scans/photos."""
    if len(img.shape) == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)

    # Light bilateral filter preserves sharp text edges while smoothing paper/camera noise
    denoised = cv2.bilateralFilter(img, d=5, sigmaColor=35, sigmaSpace=35)

    # Enhance luminance channel only via LAB + CLAHE
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    cl = clahe.apply(l_ch)
    merged = cv2.merge((cl, a_ch, b_ch))
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def preprocess_pil_image(pil_img: Image.Image) -> Tuple[np.ndarray, dict]:
    """Convert PIL image (applying EXIF orientation) into normalized, deskewed, enhanced BGR array."""
    oriented = ImageOps.exif_transpose(pil_img).convert("RGB")
    rgb = np.array(oriented)
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    normalized = normalize_resolution(bgr)
    deskewed, skew_angle = deskew_image(normalized)
    enhanced = enhance_document_image(deskewed)

    meta = {
        "width": int(enhanced.shape[1]),
        "height": int(enhanced.shape[0]),
        "skew_corrected_deg": skew_angle,
    }
    return enhanced, meta


def extract_pdf_pages(
    pdf_bytes: bytes,
    max_pages: int = 8,
    dpi: int = 220,
) -> Tuple[List[Tuple[int, np.ndarray, str, dict]], int, bool]:
    """
    Render PDF pages to preprocessed BGR images AND extract any embedded digital text layer.
    Returns: (pages_list[(page_num, bgr_image, embedded_text, meta)], total_pages, truncated)
    """
    pdf = pdfium.PdfDocument(pdf_bytes)
    try:
        total_pages = len(pdf)
        if total_pages == 0:
            raise ValueError("The uploaded PDF contains 0 pages.")

        truncated = total_pages > max_pages
        render_count = min(total_pages, max_pages)
        scale = dpi / 72.0
        pages: List[Tuple[int, np.ndarray, str, dict]] = []

        for idx in range(render_count):
            page = pdf[idx]
            try:
                embedded_text = ""
                try:
                    textpage = page.get_textpage()
                    embedded_text = (textpage.get_text_range() or "").strip()
                    textpage.close()
                except Exception:
                    embedded_text = ""

                bitmap = page.render(scale=scale)
                pil_img = bitmap.to_pil()
                bitmap.close()
                bgr, meta = preprocess_pil_image(pil_img)
                pages.append((idx + 1, bgr, embedded_text, meta))
            finally:
                page.close()

        return pages, total_pages, truncated
    finally:
        pdf.close()


def load_document_pages(
    data: bytes,
    mime_type: str | None = None,
    filename: str = "",
    max_pages: int = 8,
    dpi: int = 220,
) -> Tuple[str, List[Tuple[int, np.ndarray, str, dict]], int, bool]:
    """Load PDF or image bytes into preprocessed page tuples."""
    kind = detect_file_kind(data, mime_type=mime_type, filename=filename)
    if kind == "pdf":
        pages, total_pages, truncated = extract_pdf_pages(data, max_pages=max_pages, dpi=dpi)
        return "pdf", pages, total_pages, truncated

    pil_img = Image.open(io.BytesIO(data))
    bgr, meta = preprocess_pil_image(pil_img)
    return "image", [(1, bgr, "", meta)], 1, False
