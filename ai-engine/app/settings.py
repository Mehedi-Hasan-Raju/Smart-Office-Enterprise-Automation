import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    backend_internal_url: str = os.getenv("BACKEND_INTERNAL_URL", "http://localhost:5000/api/v1").rstrip("/")
    internal_secret: str = os.getenv("AI_ENGINE_INTERNAL_SECRET", "")
    openai_api_key: str = os.getenv("OPENAI_API_KEY", "")
    openai_base_url: str = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    openai_model: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
    request_timeout_seconds: float = float(os.getenv("AI_REQUEST_TIMEOUT_SECONDS", "45"))


settings = Settings()
