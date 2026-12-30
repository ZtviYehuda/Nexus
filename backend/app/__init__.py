import logging
from flask import Flask
from flask_cors import CORS
from app.config import get_settings
from app.core import configure_logging, register_error_handlers
from app.database import DatabaseConnectionManager
from app.middleware import register_request_logging
from app.api.v1 import health_bp
from app.modules.security.auth import jwt
from app.modules.security.routes import security_bp

logger = logging.getLogger("nexus.app")

def create_app() -> Flask:
    """Application factory for Flask configuration."""
    # 1. Initialize logging
    configure_logging()
    
    # 2. Instantiate Flask App
    app = Flask(__name__)
    
    # Behind proxies X-Forwarded-For is a chain ("client, proxy, proxy"). Everything that logs
    # an address expects one value that fits the column, so keep only the client.
    wsgi_app = app.wsgi_app

    def keep_client_address(environ, start_response):
        forwarded = environ.get("HTTP_X_FORWARDED_FOR")
        if forwarded:
            environ["HTTP_X_FORWARDED_FOR"] = forwarded.split(",")[0].strip()[:45]
        return wsgi_app(environ, start_response)

    app.wsgi_app = keep_client_address

    # 3. Load settings
    settings = get_settings()
    app.config.from_object(settings)
    
    # Configure JWT Secret Keys dynamically
    app.config["JWT_SECRET_KEY"] = settings.JWT_SECRET_KEY
    
    # 4. Enable Cross-Origin Resource Sharing (CORS)
    cors_origins = "*" if settings.CORS_ORIGINS == ["*"] else settings.CORS_ORIGINS
    CORS(app, resources={r"/*": {"origins": cors_origins}}, supports_credentials=cors_origins != "*")
    
    # 5. Initialize JWT Manager
    jwt.init_app(app)
    
    # 6. Initialize database pool
    try:
        # Avoid database connection check failure blocking app startup in development/docker environments
        DatabaseConnectionManager.initialize()
    except Exception as e:
        logger.error(f"Could not initialize database on startup: {e}. App will start, but db-dependent features will fail.")

    # 6b. Load the schema into an empty database, then apply pending migrations (DB_AUTO_INIT=true).
    # Fails the start on purpose: a revision must not serve on a half-built or outdated database.
    from app.database.bootstrap import auto_init_enabled, init_schema_if_empty
    from app.database.migrations import apply_pending_migrations
    if auto_init_enabled():
        conn = DatabaseConnectionManager.get_connection()
        try:
            loaded = init_schema_if_empty(conn)
            apply_pending_migrations(conn)
        finally:
            DatabaseConnectionManager.release_connection(conn)
        if loaded:
            # These ran at import time, before the schema existed; run them again now.
            from app.modules.feedback.routes import _ensure_tables_schema
            from app.modules.security.repositories import UserPreferenceRepository
            _ensure_tables_schema()
            UserPreferenceRepository()
        
    if not settings.TESTING:
        from app.modules.notifications.chat_service import ensure_chat_schema
        try:
            ensure_chat_schema()
        except Exception as e:
            logger.error(f"Could not verify the chat tables: {e}")

    # 7. Register request logging middleware
    register_request_logging(app)

    # Global authentication guard: every non-public endpoint requires a valid access token
    from app.middleware.require_auth import init_require_auth_middleware
    init_require_auth_middleware(app)
    
    # 8. Register tenant context middleware
    from app.middleware.tenant_context import init_tenant_context_middleware
    init_tenant_context_middleware(app)

    # 9. Register authorization global context middleware
    from app.core.authorization import init_authorization_middleware
    init_authorization_middleware(app)


    
    # 8. Register global JSON error handlers
    register_error_handlers(app)
    
    # 9. Register health/status blueprint directly on root as requested:
    # (GET /health, GET /version, GET /status, GET /api)
    app.register_blueprint(health_bp, url_prefix="")
    
    # 6. Register blueprints
    from app.modules.security.routes import security_bp
    app.register_blueprint(security_bp, url_prefix="/api/auth")
    app.register_blueprint(security_bp, url_prefix="/api/security", name="security_api")

    from app.modules.workforce.routes import workforce_bp
    app.register_blueprint(workforce_bp, url_prefix="/api/workforce")
    app.register_blueprint(workforce_bp, url_prefix="/api", name="workforce_api")

    from app.modules.organization.routes import org_bp
    app.register_blueprint(org_bp, url_prefix="/api/organization")

    from app.modules.workforce_schedule.routes import scheduling_bp
    app.register_blueprint(scheduling_bp, url_prefix="/api/scheduling")

    from app.modules.intelligence import dashboard_bp
    app.register_blueprint(dashboard_bp, url_prefix="/api/dashboard")

    from app.modules.transfers.routes import transfers_bp
    app.register_blueprint(transfers_bp, url_prefix="/api")

    from app.modules.notifications.routes import notifications_bp
    app.register_blueprint(notifications_bp, url_prefix="/api")

    from app.modules.messaging.routes import messaging_bp
    app.register_blueprint(messaging_bp, url_prefix="/api/messaging")
    app.register_blueprint(messaging_bp, url_prefix="/api", name="messaging_api")

    from app.modules.admin.routes import admin_bp
    app.register_blueprint(admin_bp, url_prefix="/api/admin")

    from app.modules.analytics.routes import analytics_bp
    app.register_blueprint(analytics_bp, url_prefix="/api/v1/analytics")

    from app.modules.reports.routes import reports_bp
    app.register_blueprint(reports_bp, url_prefix="/api/v1/reports")

    from app.modules.audit.routes import audit_bp
    app.register_blueprint(audit_bp, url_prefix="/api/audit")

    from app.modules.feedback.routes import feedback_bp
    app.register_blueprint(feedback_bp, url_prefix="/api")
    app.register_blueprint(feedback_bp, url_prefix="", name="feedback_root_api")

    from app.modules.support.routes import support_bp
    app.register_blueprint(support_bp, url_prefix="/api/support")








    
    logger.info(f"Flask Application Factory initialized for environment: {settings.ENV}")
    
    return app
