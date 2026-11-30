import os
from pathlib import Path
from dotenv import load_dotenv

# Carrega .env da pasta backend ou da raiz do projeto
BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent

load_dotenv(BASE_DIR / ".env")
load_dotenv(ROOT_DIR / ".env")


class Settings:
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    GEMINI_AGENT_MODEL: str = os.getenv("GEMINI_AGENT_MODEL", "gemini-3.5-flash-lite")
    GEMINI_EMBEDDING_MODEL: str = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")

    DATABASE_URL: str = os.getenv("DATABASE_URL", f"sqlite:///{(BASE_DIR / 'data' / 'second_brain.db').as_posix()}")
    UPLOAD_DIR: Path = Path(os.getenv("UPLOAD_DIR", str(BASE_DIR / "data" / "uploads")))

    # Chave-mestra que criptografa as chaves que cada conta salva em Configurações
    APP_SECRET_KEY: str = os.getenv("APP_SECRET_KEY", "")

    # Pluggy (Open Finance): credenciais do app em dashboard.pluggy.ai
    PLUGGY_CLIENT_ID: str = os.getenv("PLUGGY_CLIENT_ID", "")
    PLUGGY_CLIENT_SECRET: str = os.getenv("PLUGGY_CLIENT_SECRET", "")
    # Opcional: itemIds já conectados (separados por vírgula), além dos salvos pelo app
    PLUGGY_ITEM_IDS: str = os.getenv("PLUGGY_ITEM_IDS", "")
    # Opcional: URL pública https para receber webhooks (não funciona com localhost)
    PLUGGY_WEBHOOK_URL: str = os.getenv("PLUGGY_WEBHOOK_URL", "")
    PLUGGY_INCLUDE_SANDBOX: bool = os.getenv("PLUGGY_INCLUDE_SANDBOX", "false").lower() == "true"

    CORS_ORIGINS: list[str] = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000",
        ).split(",")
        if origin.strip()
    ]
    # Origem do app Android (Capacitor); o acesso continua exigindo o token de login
    if "https://localhost" not in CORS_ORIGINS:
        CORS_ORIGINS.append("https://localhost")


settings = Settings()
settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
(BASE_DIR / "data").mkdir(parents=True, exist_ok=True)
