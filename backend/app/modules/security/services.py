import uuid
import bcrypt
import hashlib
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
from app.modules.security.reset_codes import ResetCodeStore, hash_code
from app.modules.security.models import User, UserSession, UserLoginHistory
from app.modules.security.repositories import (
    UserRepository, 
    UserSessionRepository, 
    UserLoginHistoryRepository,
    TenantRepository,
    AuditLogRepository
)

logger = logging.getLogger("nexus.security.services")

MAX_FAILED_ATTEMPTS = 5
LOCKOUT_DURATION = timedelta(minutes=15)
RESET_CODE_LIFETIME = timedelta(minutes=15)
MAX_RESET_REQUESTS = 3  # codes per user within RESET_CODE_LIFETIME
MAX_RESET_ATTEMPTS = 5  # wrong guesses per code

# No look-alike characters (0/O, 1/l/I): temporary passwords are read out or typed by hand
_TEMP_PASSWORD_LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ"
_TEMP_PASSWORD_DIGITS = "23456789"


def _utc_now() -> datetime:
    """Timezone-aware now. PostgreSQL reads naive values in its own session timezone."""
    return datetime.now(timezone.utc)


def generate_temporary_password(length: int = 12) -> str:
    """Random one-time password containing both letters and digits."""
    alphabet = _TEMP_PASSWORD_LETTERS + _TEMP_PASSWORD_DIGITS
    while True:
        candidate = "".join(secrets.choice(alphabet) for _ in range(length))
        if any(c.isdigit() for c in candidate) and any(c.isalpha() for c in candidate):
            return candidate

class SecurityService:
    """Authentication and session management controller layer."""

    def __init__(
        self,
        user_repo: UserRepository,
        session_repo: UserSessionRepository,
        login_history_repo: UserLoginHistoryRepository,
        tenant_repo: TenantRepository,
        audit_repo: AuditLogRepository
    ):
        self._user_repo = user_repo
        self._session_repo = session_repo
        self._login_history_repo = login_history_repo
        self._tenant_repo = tenant_repo
        self._audit_repo = audit_repo

    def hash_password(self, password: str) -> str:
        """Hashes plain text credentials using bcrypt."""
        salt = bcrypt.gensalt()
        return bcrypt.hashpw(password.encode('utf-8'), salt).decode('utf-8')

    def verify_password(self, password: str, hashed: str) -> bool:
        """Matches input password against saved hash."""
        if not hashed:
            return False
        try:
            return bcrypt.checkpw(password.encode('utf-8'), hashed.encode('utf-8'))
        except Exception as e:
            logger.error(f"Error checking password hashing signature: {e}")
            return False

    def is_rate_limited(self, username: str, ip_address: str) -> bool:
        """Rate limit: blocks if more than 10 failed login attempts occurred in 15 minutes."""
        since = _utc_now() - timedelta(minutes=15)
        failed_count = self._login_history_repo.count_failed_attempts(username, ip_address, since)
        return failed_count >= 10

    def is_account_locked(self, user: User) -> bool:
        """True while a lockout is active. An expired lockout is cleared, so the count restarts."""
        locked_until = user.locked_until
        if not locked_until:
            return False
        if locked_until.tzinfo is None:
            locked_until = locked_until.replace(tzinfo=timezone.utc)
        if locked_until > _utc_now():
            return True

        self._user_repo.reset_failed_attempts(user.id)
        user.failed_login_attempts = 0
        user.locked_until = None
        return False

    def resolve_tenant(self, tenant_code: str) -> Optional[dict]:
        """Resolves tenant ID and metadata from core catalogs."""
        return self._tenant_repo.get_by_code(tenant_code)

    def authenticate_user(
        self, 
        username: str, 
        password: str, 
        tenant_id: str
    ) -> Tuple[Optional[User], Optional[str]]:
        """
        Authenticates user profile.
        Returns (User object or None, Error message or None)
        """
        user = self._user_repo.get_by_username_and_tenant(username, tenant_id)
        if not user:
            user = self._user_repo.get_by_email_and_tenant(username, tenant_id)

        if not user:
            return None, "Invalid username or password"

        if not user.is_active:
            return None, "User account is deactivated"

        # Check account lockout
        if self.is_account_locked(user):
            return None, "Account is temporarily locked due to multiple failed attempts"

        if self.verify_password(password, user.password_hash):
            return user, None

        return None, "Invalid username or password"

    def create_session(
        self,
        user_id: str,
        refresh_token: str,
        expires_in_seconds: int,
        device_name: Optional[str] = None,
        ip_address: Optional[str] = None
    ) -> UserSession:
        """Registers a refresh session token in the database."""
        token_hash = self.hash_token(refresh_token)
        expires_at = _utc_now() + timedelta(seconds=expires_in_seconds)

        session = UserSession(
            id=str(uuid.uuid4()),
            user_id=user_id,
            refresh_token_hash=token_hash,
            device_name=device_name,
            ip_address=ip_address,
            expires_at=expires_at
        )
        return self._session_repo.create(session)

    def verify_refresh_token(self, refresh_token: str) -> Optional[UserSession]:
        """Loads and verifies a session token from the repository."""
        token_hash = self.hash_token(refresh_token)
        session = self._session_repo.get_by_token_hash(token_hash)
        
        if not session:
            return None

        # Check expiration
        expires_at = session.expires_at
        if expires_at and expires_at.tzinfo is not None:
            now = datetime.now(expires_at.tzinfo)
        else:
            now = datetime.utcnow()

        if expires_at and expires_at < now:
            logger.warning(f"Session token expired for user_id={session.user_id}")
            self.revoke_session(refresh_token)
            return None

        return session

    def revoke_session(self, refresh_token: str) -> bool:
        """Sets revoked timestamp on target session."""
        token_hash = self.hash_token(refresh_token)
        return self._session_repo.revoke(token_hash)

    def log_login_attempt(
        self,
        user_id: Optional[str],
        tenant_id: Optional[str],
        session_id: Optional[str],
        ip_address: str,
        user_agent: str,
        is_successful: bool,
        failure_reason: Optional[str] = None,
        login_method: str = "PASSWORD"
    ) -> Optional[UserLoginHistory]:
        """Records sign-in audits in core logs."""
        target_user = user_id if (user_id and str(user_id) != "00000000-0000-0000-0000-000000000000") else None
        
        history = UserLoginHistory(
            id=str(uuid.uuid4()),
            user_id=target_user,
            tenant_id=tenant_id,
            session_id=session_id,
            login_method=login_method,
            ip_address=ip_address,
            device_information=None,
            user_agent=user_agent,
            is_successful=is_successful,
            failure_reason=failure_reason
        )
        try:
            return self._login_history_repo.create(history)
        except Exception as e:
            logger.warning(f"Could not write login attempt history: {e}")
            return None

    def create_audit_log(
        self,
        tenant_id: str,
        user_id: Optional[str],
        session_id: Optional[str],
        request_id: str,
        event_type: str,
        action: str,
        table_name: str,
        record_id: str,
        old_values: Optional[dict] = None,
        new_values: Optional[dict] = None,
        ip_address: str = "",
        user_agent: str = "",
        severity: str = "INFO"
    ) -> bool:
        """Saves a structured system action event to the partitioning audit logs."""
        log_entry = {
            "id": str(uuid.uuid4()),
            "tenant_id": tenant_id,
            "user_id": user_id,
            "session_id": session_id,
            "request_id": str(request_id),
            "event_type": event_type,
            "action": action,
            "table_name": table_name,
            "record_id": record_id,
            "old_values": old_values,
            "new_values": new_values,
            "ip_address": ip_address,
            "user_agent": user_agent,
            "severity": severity
        }
        return self._audit_repo.create(log_entry)

    def hash_token(self, token: str) -> str:
        """Returns standard SHA256 hashed signature of token."""
        return hashlib.sha256(token.encode('utf-8')).hexdigest()

    def increment_failed_attempts(self, user: User) -> int:
        count = self._user_repo.increment_failed_attempts(user.id)
        if count >= MAX_FAILED_ATTEMPTS:
            lock_until = _utc_now() + LOCKOUT_DURATION
            self._user_repo.lock_account(user.id, lock_until)
            logger.warning(f"User account locked: user_id={user.id} until={lock_until}")
        return count

    def reset_failed_attempts(self, user_id: str) -> bool:
        return self._user_repo.reset_failed_attempts(user_id)

    def is_password_in_use_by_others(self, plain_password: str, current_user_id: Optional[str] = None) -> bool:
        """Checks whether this exact password is already used by any other active user in the system."""
        try:
            all_users = self._user_repo.get_all()
            for u in all_users:
                if current_user_id and str(u.id) == str(current_user_id):
                    continue
                if u.password_hash and self.verify_password(plain_password, u.password_hash):
                    return True
        except Exception as e:
            logger.error(f"Error verifying password uniqueness: {e}")
        return False

    def is_username_taken(self, username: str, current_user_id: Optional[str] = None) -> bool:
        """Checks whether a username already exists in the system."""
        try:
            clean = (username or "").strip().lower()
            if not clean:
                return False
            user = self._user_repo.get_by_username(clean)
            if user:
                if current_user_id and str(user.id) == str(current_user_id):
                    return False
                return True
        except Exception as e:
            logger.error(f"Error verifying username existence: {e}")
        return False

    def change_password(self, user_id: str, old_password: str, new_password: str) -> Tuple[bool, str]:
        """Verifies old password, updates password hash using bcrypt, and invalidates all existing user sessions."""
        user = self._user_repo.get_by_id(user_id)
        if not user:
            return False, "משתמש לא נמצא"

        if not self.verify_password(old_password, user.password_hash):
            return False, "סיסמה נוכחית שגויה"

        if len(new_password) < 6:
            return False, "הסיסמה החדשה חייבת להכיל לפחות 6 תווים"

        # Verify password uniqueness across all users
        if self.is_password_in_use_by_others(new_password, user.id):
            return False, "סיסמה זו נמצאת כבר בשימוש אצל משתמש אחר במערכת. אנא בחר סיסמה ייחודית."

        new_hash = self.hash_password(new_password)
        
        # Update user password in DB
        from app.database.connection import get_db_connection
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE security.users SET password_hash = %s, updated_at = CURRENT_TIMESTAMP WHERE id = %s;",
                    (new_hash, user.id)
                )
                # Clear must_change_password flag
                cur.execute("""
                    INSERT INTO security.user_preferences (user_id, display_preferences)
                    VALUES (%s, '{"must_change_password": false}'::jsonb)
                    ON CONFLICT (user_id) DO UPDATE
                    SET display_preferences = COALESCE(security.user_preferences.display_preferences, '{}'::jsonb) || '{"must_change_password": false}'::jsonb;
                """, (str(user.id),))
                # Revoke all existing sessions for user
                cur.execute(
                    "UPDATE security.user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = %s AND revoked_at IS NULL;",
                    (user.id,)
                )
                conn.commit()

        # Create audit log
        self.create_audit_log(
            tenant_id=user.tenant_id,
            user_id=user.id,
            session_id=None,
            request_id=str(uuid.uuid4()),
            event_type="SECURITY_EVENT",
            action="PASSWORD_CHANGE",
            table_name="security.users",
            record_id=user.id,
            severity="WARNING"
        )
        return True, "הסיסמה שונתה בהצלחה. כל החיבורים הקודמים נותקו."

    # Verification state by user id: {code (hash), expires_at, attempts, requests}.
    # In the database, so every server instance sees the same codes.
    _reset_codes = ResetCodeStore()

    def _find_reset_user(self, identifier: str) -> Optional[User]:
        clean = (identifier or "").strip().lower()
        if not clean:
            return None
        return self._user_repo.get_by_email(clean) or self._user_repo.get_by_username(clean)

    def request_password_reset(self, email: str) -> Tuple[bool, str, int]:
        """Emails a 6-digit code. Returns (success, message, HTTP status); never exposes the code."""
        from app.config import get_settings
        from app.core.email_service import is_email_configured, send_password_reset_email

        # Without email the code can't reach its owner. In development it is written to the server log.
        email_configured = is_email_configured()
        if not email_configured and not get_settings().DEBUG:
            return False, "איפוס סיסמה במייל אינו זמין כרגע. פנה למנהל המערכת לאיפוס הסיסמה.", 503

        user = self._find_reset_user(email)
        if not user:
            return False, "כתובת האימייל אינה קיימת במערכת", 404

        now = _utc_now()
        previous = self._reset_codes.get(str(user.id), {})
        requests = [t for t in previous.get("requests", []) if t > now - RESET_CODE_LIFETIME]
        if len(requests) >= MAX_RESET_REQUESTS:
            return False, "יותר מדי בקשות לאיפוס סיסמה. אנא נסה שוב בעוד 15 דקות.", 429

        code = f"{secrets.randbelow(1_000_000):06d}"
        self._reset_codes[str(user.id)] = {
            "code": hash_code(code),
            "expires_at": now + RESET_CODE_LIFETIME,
            "attempts": 0,
            "requests": requests + [now],
        }

        if not send_password_reset_email(user.email, code) and email_configured:
            return False, "שליחת המייל נכשלה. נסה שוב מאוחר יותר או פנה למנהל המערכת.", 502
        return True, "קוד אימות נשלח בהצלחה", 200

    def _check_reset_code(self, email: str, code: str) -> Tuple[Optional[User], str]:
        """Returns the user when the code is right. A code dies after MAX_RESET_ATTEMPTS wrong guesses."""
        user = self._find_reset_user(email)
        stored = self._reset_codes.get(str(user.id)) if user else None
        if not stored or not stored["code"]:
            return None, "לא נמצאה בקשת איפוס פעילה. נא לבקש קוד חדש."

        if _utc_now() > stored["expires_at"]:
            stored["code"] = None
            self._reset_codes[str(user.id)] = stored
            return None, "קוד האימות פג תוקף. נא לבקש קוד חדש."

        if not secrets.compare_digest(stored["code"], hash_code(code)):
            stored["attempts"] += 1
            if stored["attempts"] >= MAX_RESET_ATTEMPTS:
                stored["code"] = None
                self._reset_codes[str(user.id)] = stored
                return None, "יותר מדי ניסיונות שגויים. נא לבקש קוד חדש."
            self._reset_codes[str(user.id)] = stored
            return None, "קוד אימות שגוי"

        return user, "הקוד אומת בהצלחה"

    def verify_reset_code(self, email: str, code: str) -> Tuple[bool, str]:
        """Validates submitted verification code against stored active code."""
        user, msg = self._check_reset_code(email, code)
        return user is not None, msg

    def reset_password_with_code(self, email: str, code: str, new_password: str) -> Tuple[bool, str]:
        """Resets user password after verifying code."""
        user, msg = self._check_reset_code(email, code)
        if not user:
            return False, msg

        if len(new_password) < 6:
            return False, "הסיסמה חייבת להכיל לפחות 6 תווים"

        # Verify password uniqueness across all users
        if self.is_password_in_use_by_others(new_password, user.id):
            return False, "סיסמה זו נמצאת כבר בשימוש אצל משתמש אחר במערכת. אנא בחר סיסמה ייחודית."

        new_hash = self.hash_password(new_password)
        self._user_repo.update_password_hash(user.id, new_hash)
        # The owner proved their identity, so lift any lockout
        self._user_repo.reset_failed_attempts(user.id)

        # Clear reset code
        self._reset_codes.pop(str(user.id), None)

        # Audit log
        self.create_audit_log(
            tenant_id=user.tenant_id,
            user_id=user.id,
            session_id=None,
            request_id=str(uuid.uuid4()),
            event_type="SECURITY_EVENT",
            action="PASSWORD_RESET_WITH_CODE",
            table_name="security.users",
            record_id=user.id,
            severity="WARNING"
        )
        return True, "הסיסמה עודכנה בהצלחה"

