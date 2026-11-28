import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    host: str = os.getenv("OCR_HOST", "0.0.0.0")
    port: int = int(os.getenv("OCR_PORT", "8001"))
    internal_token: str = os.getenv("OCR_INTERNAL_TOKEN", "")
    model_dir: str = os.getenv("OCR_MODEL_DIR", os.path.join(os.getcwd(), ".paddleocr_cache"))
    lang: str = os.getenv("OCR_LANG", "en")
    max_file_bytes: int = int(os.getenv("OCR_MAX_FILE_BYTES", str(20 * 1024 * 1024)))  # 20 MB
    max_pages: int = int(os.getenv("OCR_MAX_PAGES", "8"))
    max_concurrency: int = int(os.getenv("OCR_MAX_CONCURRENCY", "2"))
    render_dpi: int = int(os.getenv("OCR_RENDER_DPI", "220"))
    request_timeout_sec: int = int(os.getenv("OCR_REQUEST_TIMEOUT_SEC", "90"))
    use_angle_cls: bool = os.getenv("OCR_USE_ANGLE_CLS", "true").lower() in ("1", "true", "yes")
    allow_unauthenticated_dev: bool = os.getenv("NODE_ENV", "development") != "production"


settings = Settings()
