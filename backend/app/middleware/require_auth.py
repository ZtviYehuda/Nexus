"""
Global authentication guard.

Every request must carry a valid access token, except for a small explicit allowlist of
public endpoints (login / token refresh / password recovery / health / public assets).

Many routes historically used ``@jwt_required(optional=True)`` and fell back to identities
such as ``"admin"`` or ``"default-user"`` when no token was sent, which made most of the API
reachable without logging in. Enforcing authentication here closes that hole for every
route at once, regardless of how an individual route is decorated.
"""
import logging
import re

from flask import jsonify, request
from flask_jwt_extended import verify_jwt_in_request

logger = logging.getLogger("nexus.middleware.require_auth")

_AUTH_PREFIXES = ("/api/auth", "/api/security")

# Endpoints that must work before the user has an access token.
_PUBLIC_AUTH_ACTIONS = (
    "login",
    "refresh",
    "refresh-token",
    "forgot-password",
    "verify-code",
    "reset-password-with-code",
)

_PUBLIC_PATTERNS = [
    re.compile(r"^/(health|status|version)/?$"),
    re.compile(r"^/api/?$"),
    # Static assets and user-uploaded screenshots (rendered via <img>, random file names)
    re.compile(r"^/static/"),
    re.compile(r"^(/api)?/static/uploads/screenshots/"),
    # Web Push public key is public by definition
    re.compile(r"^/api/notifications/push/vapid-public-key/?$"),
    # Reminder cron: protected by its own X-Jobs-Token header, not a user token
    re.compile(r"^/api/notifications/jobs/run/?$"),
    # WebAuthn (biometric) login ceremony happens before a token exists
    re.compile(r"^/api/(auth/|security/)?webauthn/login/"),
]
for _prefix in _AUTH_PREFIXES:
    for _action in _PUBLIC_AUTH_ACTIONS:
        _PUBLIC_PATTERNS.append(re.compile(rf"^{re.escape(_prefix)}/{re.escape(_action)}/?$"))


def is_public_path(path: str) -> bool:
    return any(p.match(path) for p in _PUBLIC_PATTERNS)


def init_require_auth_middleware(app) -> None:
    @app.before_request
    def require_authentication():
        # CORS preflight requests never carry credentials.
        if request.method == "OPTIONS":
            return None
        if is_public_path(request.path):
            return None
        # Unknown URLs fall through to the normal 404 handling.
        if request.url_rule is None:
            return None
        try:
            verify_jwt_in_request()
        except Exception as exc:  # missing / expired / malformed token
            logger.info("Rejected unauthenticated request to %s %s: %s", request.method, request.path, exc)
            return jsonify({
                "success": False,
                "error": {"code": "UNAUTHORIZED", "message": "Authentication required."},
                "msg": "Authentication required.",
            }), 401
        return None
