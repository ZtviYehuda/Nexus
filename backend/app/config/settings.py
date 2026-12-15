import logging
import os
from functools import lru_cache
from typing import Optional
from urllib.parse import quote
from dotenv import load_dotenv

# Load .env file if it exists
load_dotenv()

class Settings:
    """Base application settings managed via environment variables."""
    
    # Flask configuration
    FLASK_APP: str = os.getenv("FLASK_APP", "run.py")
    ENV: str = os.getenv("FLASK_ENV", "development").lower()
    DEBUG: bool = ENV == "development"
    TESTING: bool = ENV == "testing"
    # Dev-only fallbacks. ProductionSettings.validate() refuses to start with these.
    SECRET_KEY: str = os.getenv("SECRET_KEY", "dev-only-insecure-secret-key-change-me-0001").strip()
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "dev-only-insecure-jwt-secret-change-me-0002").strip()
    PORT: int = int(os.getenv("PORT", 5000))
    # Password for the first 'admin' account. Only read when no such account exists yet.
    INITIAL_ADMIN_PASSWORD: str = os.getenv("INITIAL_ADMIN_PASSWORD", "").strip()
    
    # PostgreSQL configuration
    DB_USER: str = os.getenv("POSTGRES_USER", "postgres")
    DB_PASSWORD: str = (
        # Secrets created from PowerShell end with a line break
        os.getenv("POSTGRES_PASSWORD", "postgres_secure_pass_123").strip()
    )
    DB_NAME: str = os.getenv("POSTGRES_DB", "matzevet_db")
    DB_HOST: str = os.getenv("POSTGRES_HOST", "localhost")
    DB_PORT: int = int(os.getenv("POSTGRES_PORT", 5432))
    
    # DB connection pool configurations
    DB_MIN_CONNECTIONS: int = int(os.getenv("DB_MIN_CONNECTIONS", 1))
    DB_MAX_CONNECTIONS: int = int(os.getenv("DB_MAX_CONNECTIONS", 10))

    # SMTP / Email Configuration
    SMTP_HOST: str = os.getenv("SMTP_HOST", "")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", 587))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
    SMTP_FROM_EMAIL: str = os.getenv("SMTP_FROM_EMAIL", os.getenv("SMTP_USER", "no-reply@pikud360.gov.il"))
    SMTP_USE_TLS: bool = os.getenv("SMTP_USE_TLS", "true").lower() == "true"
    
    # CORS: comma-separated list of allowed browser origins.
    # Same-origin deployments (Vercel rewrite / nginx proxy / Vite proxy) do not need CORS at all.
    # Set CORS_ORIGINS="*" only if you really need to allow any origin.
    CORS_ORIGINS: list = [
        o.strip()
        for o in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080",
        ).split(",")
        if o.strip()
    ]

    # Google Cloud Storage (GCS) Configuration
    GCS_BUCKET_NAME: Optional[str] = os.getenv("GCS_BUCKET_NAME")
    USE_GCS: bool = os.getenv("USE_GCS", "false").lower() in ("true", "1") or bool(os.getenv("GCS_BUCKET_NAME"))

    @property
    def database_url(self) -> str:
        """Returns the PostgreSQL connection string with Cloud SQL & Unix socket support."""
        explicit_url = os.getenv("DATABASE_URL")
        if explicit_url:
            return explicit_url
            
        # Generated passwords may contain "/", "+" or "@", which would break the URL
        user, password = quote(self.DB_USER, safe=""), quote(self.DB_PASSWORD, safe="")

        # Support GCP Cloud SQL Unix Sockets (e.g. /cloudsql/project:region:instance)
        if self.DB_HOST.startswith("/"):
            return f"postgresql://{user}:{password}@/{self.DB_NAME}?host={self.DB_HOST}"
            
        return f"postgresql://{user}:{password}@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"

class DevelopmentSettings(Settings):
    ENV: str = "development"
    DEBUG: bool = True

class TestingSettings(Settings):
    ENV: str = "testing"
    TESTING: bool = True
    DEBUG: bool = True
    DB_NAME: str = f"{os.getenv('POSTGRES_DB', 'matzevet_db')}_test"

_INSECURE_SECRET_MARKERS = ("dev-only-insecure", "dev_secret_key", "dev_jwt_secret_key", "change_this")


class ProductionSettings(Settings):
    ENV: str = "production"
    DEBUG: bool = False
    TESTING: bool = False

    def validate(self) -> None:
        """Fail fast if production is about to run with missing / placeholder secrets."""
        for name in ("SECRET_KEY", "JWT_SECRET_KEY"):
            value = os.getenv(name, "")
            if not value or any(marker in value for marker in _INSECURE_SECRET_MARKERS):
                raise RuntimeError(
                    f"{name} is missing or uses an insecure placeholder value. "
                    f"Set a strong random {name} in the production environment."
                )
            if len(value) < 32:
                logging.getLogger("matzevet.config").warning(
                    "%s is shorter than 32 characters; use a longer random value.", name
                )
        if not os.getenv("POSTGRES_PASSWORD") and not os.getenv("DATABASE_URL"):
            raise RuntimeError("POSTGRES_PASSWORD (or DATABASE_URL) must be set in production.")

@lru_cache()
def get_settings() -> Settings:
    """Returns the cached configurations based on current FLASK_ENV."""
    env = os.getenv("FLASK_ENV", "development").lower()
    if env == "production":
        settings = ProductionSettings()
        settings.validate()
        return settings
    elif env == "testing":
        return TestingSettings()
    return DevelopmentSettings()
