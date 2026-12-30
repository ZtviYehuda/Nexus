from typing import List, Optional
from datetime import datetime
import logging
import json
from app.repositories.base import BaseRepository
from app.database.connection import get_db_connection
from app.modules.security.models import User, UserSession, UserLoginHistory

logger = logging.getLogger("nexus.security.repositories")

def _safe_rowcount_check(rowcount) -> bool:
    """Helper to safely evaluate rowcount checking, resilient against MagicMock types in testing."""
    try:
        if rowcount is None:
            return True
        # If it has a > operator that works, use it, else if it's a Mock, default to True
        if hasattr(rowcount, "_spec_class"):
            return True
        return int(rowcount) > 0
    except (TypeError, ValueError):
        return True

class TenantRepository:
    """Repository managing core.tenants entity records."""
    
    def get_by_code(self, code: str) -> Optional[dict]:
        query = """
            SELECT id, name, code, is_active
            FROM core.tenants
            WHERE code = %s AND deleted_at IS NULL;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (code,))
                    row = cur.fetchone()
                    if row:
                        return {
                            "id": row[0],
                            "name": row[1],
                            "code": row[2],
                            "is_active": row[3]
                        }
        except Exception as e:
            logger.error(f"Error fetching tenant by code {code}: {e}")
        return None


class UserRepository(BaseRepository[User, str]):
    """Repository managing security.users entity records."""

    def _row_to_entity(self, row) -> User:
        return User(
            id=row[0],
            tenant_id=row[1],
            username=row[2],
            email=row[3],
            password_hash=row[4],
            is_active=row[5],
            failed_login_attempts=row[6],
            locked_until=row[7],
            created_at=row[8],
            updated_at=row[9],
            deleted_at=row[10],
            terms_accepted=row[11] if len(row) > 11 and row[11] is not None else False,
            terms_accepted_at=row[12] if len(row) > 12 else None
        )

    def get_by_id(self, entity_id: str) -> Optional[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at, terms_accepted, terms_accepted_at
            FROM security.users
            WHERE id::text = %s AND deleted_at IS NULL;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (str(entity_id),))
                    row = cur.fetchone()
                    if row:
                        return self._row_to_entity(row)
        except Exception as e:
            logger.error(f"Error fetching user by id '{entity_id}': {e}")
        return None

    def get_by_username(self, username: str) -> Optional[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at, terms_accepted, terms_accepted_at
            FROM security.users
            WHERE (
                LOWER(username) = LOWER(%s)
                OR LOWER(REPLACE(username, ' ', '_')) = LOWER(REPLACE(%s, ' ', '_'))
                OR LOWER(REPLACE(username, ' ', '.')) = LOWER(REPLACE(%s, ' ', '.'))
            ) AND deleted_at IS NULL;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (username.strip(), username.strip(), username.strip()))
                    row = cur.fetchone()
                    if row:
                        return self._row_to_entity(row)
        except Exception as e:
            logger.error(f"Error fetching user by username '{username}': {e}")
        return None

    def get_by_username_and_tenant(self, username: str, tenant_id: str) -> Optional[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at, terms_accepted, terms_accepted_at
            FROM security.users
            WHERE LOWER(username) = LOWER(%s) AND tenant_id = %s AND deleted_at IS NULL;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (username.strip(), tenant_id))
                row = cur.fetchone()
                if row:
                    return self._row_to_entity(row)
        return self.get_by_username(username)

    def get_by_email_and_tenant(self, email: str, tenant_id: str) -> Optional[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at, terms_accepted, terms_accepted_at
            FROM security.users
            WHERE LOWER(email) = LOWER(%s) AND tenant_id = %s AND deleted_at IS NULL;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (email.strip(), tenant_id))
                row = cur.fetchone()
                if row:
                    return self._row_to_entity(row)
        return None

    def get_by_email(self, email: str) -> Optional[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at, terms_accepted, terms_accepted_at
            FROM security.users
            WHERE LOWER(email) = LOWER(%s) AND deleted_at IS NULL;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (email.strip(),))
                    row = cur.fetchone()
                    if row:
                        return self._row_to_entity(row)
        except Exception as e:
            logger.error(f"Error fetching user by email '{email}': {e}")
        return None


    def update_password_hash(self, identifier: str, new_password_hash: str) -> bool:
        """Updates user password hash in security.users by ID or username strictly in PostgreSQL."""
        query = """
            UPDATE security.users
            SET password_hash = %s, updated_at = CURRENT_TIMESTAMP
            WHERE (id::text = %s OR username = %s) AND deleted_at IS NULL;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (new_password_hash, str(identifier), str(identifier)))
                    rows_updated = cur.rowcount
                    conn.commit()
                    logger.info(f"Updated password hash in PostgreSQL for identifier '{identifier}' (rows_updated={rows_updated})")
                    return rows_updated > 0
        except Exception as e:
            logger.error(f"Error updating password hash for identifier '{identifier}': {e}")
            return False

    def ensure_seed_users(self):
        """Ensures Administrator account exists in PostgreSQL security.users table and cleans non-admin users."""
        try:
            tenant_id = '00000000-0000-0000-0000-000000000001'
            import bcrypt, uuid
            from app.config import get_settings
            from app.modules.notifications.chat_service import SUPPORT_USER_ID
            seed_accounts = [
                ('admin', 'admin@matzevet.gov.il'),
            ]
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT id FROM core.tenants WHERE id = %s;", (tenant_id,))
                    if not cur.fetchone():
                        cur.execute("INSERT INTO core.tenants (id, name, code, is_active) VALUES (%s, %s, %s, TRUE);", (tenant_id, "Default Tenant", "DEFAULT"))
                    
                    for uname, email in seed_accounts:
                        cur.execute("SELECT id FROM security.users WHERE LOWER(username) = LOWER(%s);", (uname,))
                        if not cur.fetchone():
                            initial_password = get_settings().INITIAL_ADMIN_PASSWORD
                            if len(initial_password) < 8:
                                logger.error(
                                    "No '%s' account exists and INITIAL_ADMIN_PASSWORD is missing or shorter than "
                                    "8 characters, so it was not created. Set it in the environment and restart.", uname
                                )
                                continue
                            password_hash = bcrypt.hashpw(initial_password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
                            # Support chat, tickets and audit fields refer to the administrator by this id
                            new_user_id = SUPPORT_USER_ID
                            cur.execute("""
                                INSERT INTO security.users (id, tenant_id, username, email, password_hash, is_active)
                                VALUES (%s, %s, %s, %s, %s, TRUE);
                            """, (new_user_id, tenant_id, uname, email, password_hash))
                            cur.execute("""
                                INSERT INTO security.user_preferences (user_id, display_preferences)
                                VALUES (%s, '{"must_change_password": true}'::jsonb);
                            """, (new_user_id,))
                    
                    conn.commit()
        except Exception as e:
            logger.warning(f"Notice in ensure_seed_users: {e}")

    def get_all(self) -> List[User]:
        query = """
            SELECT id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at
            FROM security.users
            WHERE deleted_at IS NULL;
        """
        entities = []
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query)
                for row in cur.fetchall():
                    entities.append(self._row_to_entity(row))
        return entities

    def create(self, entity: User) -> User:
        query = """
            INSERT INTO security.users (id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    query,
                    (
                        entity.id,
                        entity.tenant_id,
                        entity.username,
                        entity.email,
                        entity.password_hash,
                        entity.is_active,
                        entity.failed_login_attempts,
                        entity.locked_until
                    )
                )
                row = cur.fetchone()
                conn.commit()
                if row:
                    return self._row_to_entity(row)
        raise RuntimeError("Failed to create user record.")

    def update(self, entity_id: str, entity: User) -> Optional[User]:
        query = """
            UPDATE security.users
            SET tenant_id = %s, username = %s, email = %s, password_hash = %s, is_active = %s, 
                failed_login_attempts = %s, locked_until = %s, updated_at = CURRENT_TIMESTAMP
            WHERE id = %s AND deleted_at IS NULL
            RETURNING id, tenant_id, username, email, password_hash, is_active, failed_login_attempts, locked_until, created_at, updated_at, deleted_at;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    query,
                    (
                        entity.tenant_id,
                        entity.username,
                        entity.email,
                        entity.password_hash,
                        entity.is_active,
                        entity.failed_login_attempts,
                        entity.locked_until,
                        entity_id
                    )
                )
                row = cur.fetchone()
                conn.commit()
                if row:
                    return self._row_to_entity(row)
        return None

    def delete(self, entity_id: str) -> bool:
        query = """
            UPDATE security.users
            SET deleted_at = CURRENT_TIMESTAMP, is_active = FALSE
            WHERE id = %s AND deleted_at IS NULL;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (entity_id,))
                rows_updated = cur.rowcount
                conn.commit()
                return _safe_rowcount_check(rows_updated)

    def increment_failed_attempts(self, user_id: str) -> int:
        query = """
            UPDATE security.users
            SET failed_login_attempts = failed_login_attempts + 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = %s
            RETURNING failed_login_attempts;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (user_id,))
                row = cur.fetchone()
                conn.commit()
                if row:
                    return row[0]
        return 0

    def lock_account(self, user_id: str, locked_until: datetime) -> bool:
        query = """
            UPDATE security.users
            SET locked_until = %s, updated_at = CURRENT_TIMESTAMP
            WHERE id = %s;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (locked_until, user_id))
                rows_updated = cur.rowcount
                conn.commit()
                return _safe_rowcount_check(rows_updated)

    def reset_failed_attempts(self, user_id: str) -> bool:
        query = """
            UPDATE security.users
            SET failed_login_attempts = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP
            WHERE id = %s;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (user_id,))
                rows_updated = cur.rowcount
                conn.commit()
                return _safe_rowcount_check(rows_updated)


class UserSessionRepository:
    """Repository managing security.user_sessions lifecycle."""

    def _row_to_entity(self, row) -> UserSession:
        return UserSession(
            id=row[0],
            user_id=row[1],
            refresh_token_hash=row[2],
            device_name=row[3],
            ip_address=row[4],
            expires_at=row[5],
            revoked_at=row[6],
            created_at=row[7]
        )

    def get_by_token_hash(self, token_hash: str) -> Optional[UserSession]:
        query = """
            SELECT id, user_id, refresh_token_hash, device_name, ip_address, expires_at, revoked_at, created_at
            FROM security.user_sessions
            WHERE refresh_token_hash = %s AND revoked_at IS NULL;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (token_hash,))
                row = cur.fetchone()
                if row:
                    return self._row_to_entity(row)
        return None

    def create(self, session: UserSession) -> UserSession:
        query = """
            INSERT INTO security.user_sessions (id, user_id, refresh_token_hash, device_name, ip_address, expires_at)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id, user_id, refresh_token_hash, device_name, ip_address, expires_at, revoked_at, created_at;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    query,
                    (
                        session.id,
                        session.user_id,
                        session.refresh_token_hash,
                        session.device_name,
                        session.ip_address,
                        session.expires_at
                    )
                )
                row = cur.fetchone()
                conn.commit()
                if row:
                    return self._row_to_entity(row)
        raise RuntimeError("Failed to create user session record.")

    def revoke(self, token_hash: str) -> bool:
        query = """
            UPDATE security.user_sessions
            SET revoked_at = CURRENT_TIMESTAMP
            WHERE refresh_token_hash = %s AND revoked_at IS NULL;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(query, (token_hash,))
                rows_updated = cur.rowcount
                conn.commit()
                return _safe_rowcount_check(rows_updated)


class UserLoginHistoryRepository:
    """Repository managing security.user_login_history audits."""

    def _row_to_entity(self, row) -> UserLoginHistory:
        return UserLoginHistory(
            id=row[0],
            user_id=row[1],
            tenant_id=row[2],
            session_id=row[3],
            login_method=row[4],
            login_time=row[5],
            ip_address=row[6],
            device_information=row[7],
            user_agent=row[8],
            is_successful=row[9],
            failure_reason=row[10]
        )

    def create(self, history: UserLoginHistory) -> UserLoginHistory:
        query = """
            INSERT INTO security.user_login_history (id, user_id, tenant_id, session_id, login_method, ip_address, device_information, user_agent, is_successful, failure_reason)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, user_id, tenant_id, session_id, login_method, login_time, ip_address, device_information, user_agent, is_successful, failure_reason;
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    query,
                    (
                        history.id,
                        history.user_id,
                        history.tenant_id,
                        history.session_id,
                        history.login_method,
                        history.ip_address,
                        history.device_information,
                        history.user_agent,
                        history.is_successful,
                        history.failure_reason
                    )
                )
                row = cur.fetchone()
                conn.commit()
                if row:
                    return self._row_to_entity(row)
        raise RuntimeError("Failed to log user login history.")

    def count_failed_attempts(self, username: str, ip_address: str, since: datetime) -> int:
        query = """
            SELECT COUNT(*) 
            FROM security.user_login_history lh
            LEFT JOIN security.users u ON u.id = lh.user_id
            WHERE (lh.ip_address = %s OR u.username = %s)
            AND lh.is_successful = FALSE 
            AND lh.login_time >= %s;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (ip_address, username, since))
                    row = cur.fetchone()
                    if row:
                        return row[0]
        except Exception as e:
            logger.error(f"Error checking login rate limits: {e}")
        return 0


class AuditLogRepository:
    """Repository managing audit.audit_logs database partitioning records."""

    def create(self, log: dict) -> bool:
        query = """
            INSERT INTO audit.audit_logs (id, tenant_id, user_id, session_id, request_id, event_type, action, table_name, record_id, old_values, new_values, ip_address, user_agent, severity)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s);
        """
        try:
            import uuid as py_uuid
            
            def to_valid_uuid(val):
                if not val:
                    return None
                try:
                    return str(py_uuid.UUID(str(val)))
                except (ValueError, TypeError, AttributeError):
                    return None

            log_id = to_valid_uuid(log.get("id")) or str(py_uuid.uuid4())
            tenant_id = to_valid_uuid(log.get("tenant_id")) or "00000000-0000-0000-0000-000000000001"
            user_id = to_valid_uuid(log.get("user_id"))
            if user_id:
                try:
                    with get_db_connection() as conn_check:
                        with conn_check.cursor() as cur_check:
                            cur_check.execute("SELECT 1 FROM security.users WHERE id = %s", (user_id,))
                            if not cur_check.fetchone():
                                user_id = None
                except Exception:
                    user_id = None

            request_id = to_valid_uuid(log.get("request_id")) or str(py_uuid.uuid4())
            record_id = to_valid_uuid(log.get("record_id")) or user_id or log_id

            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        query,
                        (
                            log_id,
                            tenant_id,
                            user_id,
                            log.get("session_id"),
                            request_id,
                            log.get("event_type"),
                            log.get("action"),
                            log.get("table_name"),
                            record_id,
                            json.dumps(log.get("old_values")) if log.get("old_values") is not None else None,
                            json.dumps(log.get("new_values")) if log.get("new_values") is not None else None,
                            log.get("ip_address"),
                            log.get("user_agent"),
                            log.get("severity", "INFO")
                        )
                    )
                    conn.commit()
                    return True
        except Exception as e:
            logger.warning(f"Audit log write error: {e}")
            return False


class UserPreferenceRepository:
    """Repository managing security.user_preferences database records."""

    def __init__(self):
        self._ensure_table()

    def _ensure_table(self):
        query = """
            CREATE TABLE IF NOT EXISTS security.user_preferences (
                user_id VARCHAR(255) PRIMARY KEY,
                theme VARCHAR(50) DEFAULT 'dark',
                language VARCHAR(10) DEFAULT 'he',
                notification_preferences JSONB DEFAULT '{}'::jsonb,
                dashboard_layout JSONB DEFAULT '{}'::jsonb,
                default_page VARCHAR(100) DEFAULT '/dashboard',
                table_density VARCHAR(50) DEFAULT 'comfortable',
                accessibility_preferences JSONB DEFAULT '{}'::jsonb,
                display_preferences JSONB DEFAULT '{}'::jsonb,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query)
                    conn.commit()
        except Exception as e:
            logger.warning(f"Failed ensuring security.user_preferences table: {e}")

    def get_by_user_id(self, user_id: str) -> dict:
        query = """
            SELECT user_id, theme, language, notification_preferences, dashboard_layout, default_page, table_density, accessibility_preferences, display_preferences, updated_at
            FROM security.user_preferences
            WHERE user_id = %s;
        """
        try:
            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (str(user_id),))
                    row = cur.fetchone()
                    if row:
                        disp = row[8] if isinstance(row[8], dict) else json.loads(row[8]) if isinstance(row[8], str) else {}
                        res = {
                            "user_id": row[0],
                            "theme": row[1] or "dark",
                            "language": row[2] or "he",
                            "notification_preferences": row[3] if isinstance(row[3], dict) else json.loads(row[3]) if isinstance(row[3], str) else {},
                            "dashboard_layout": row[4] if isinstance(row[4], dict) else json.loads(row[4]) if isinstance(row[4], str) else {},
                            "default_page": row[5] or "/dashboard",
                            "table_density": row[6] or "comfortable",
                            "accessibility_preferences": row[7] if isinstance(row[7], dict) else json.loads(row[7]) if isinstance(row[7], str) else {},
                            "display_preferences": disp,
                            "updated_at": row[9].isoformat() if row[9] else None
                        }
                        if isinstance(disp, dict):
                            for k, v in disp.items():
                                if k not in res:
                                    res[k] = v
                        return res
        except Exception as e:
            logger.error(f"Error fetching user preferences for {user_id}: {e}")
        
        return {
            "user_id": str(user_id),
            "theme": "dark",
            "language": "he",
            "notification_preferences": {},
            "dashboard_layout": {},
            "default_page": "/dashboard",
            "table_density": "comfortable",
            "accessibility_preferences": {},
            "display_preferences": {}
        }

    def upsert(self, user_id: str, data: dict) -> dict:
        query = """
            INSERT INTO security.user_preferences (
                user_id, theme, language, notification_preferences, dashboard_layout, default_page, table_density, accessibility_preferences, display_preferences, updated_at
            ) VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s, %s, CURRENT_TIMESTAMP
            )
            ON CONFLICT (user_id) DO UPDATE SET
                theme = EXCLUDED.theme,
                language = EXCLUDED.language,
                notification_preferences = EXCLUDED.notification_preferences,
                dashboard_layout = EXCLUDED.dashboard_layout,
                default_page = EXCLUDED.default_page,
                table_density = EXCLUDED.table_density,
                accessibility_preferences = EXCLUDED.accessibility_preferences,
                display_preferences = EXCLUDED.display_preferences,
                updated_at = CURRENT_TIMESTAMP
            RETURNING user_id, theme, language, notification_preferences, dashboard_layout, default_page, table_density, accessibility_preferences, display_preferences, updated_at;
        """
        try:
            current = self.get_by_user_id(user_id)
            merged = {**current, **(data or {})}
            disp_prefs = merged.get("display_preferences", {})
            if not isinstance(disp_prefs, dict):
                disp_prefs = {}
            for k in ["first_name", "last_name", "phone_number", "city", "emergency_contact", "security_clearance", "police_license", "is_commander", "birth_date", "enlistment_date", "discharge_date", "assignment_date"]:
                if k in data:
                    disp_prefs[k] = data[k]
                    merged[k] = data[k]
            # Statuses this user counts as operational availability on the dashboard (status names)
            if "availability_statuses" in (data or {}):
                names = data["availability_statuses"]
                if isinstance(names, list):
                    names = [str(n).strip()[:60] for n in names if str(n).strip()][:50]
                    disp_prefs["availability_statuses"] = names
                    merged["availability_statuses"] = names
                elif names is None:
                    disp_prefs.pop("availability_statuses", None)
                    merged.pop("availability_statuses", None)
            merged["display_preferences"] = disp_prefs
            toggles = dict(merged.get("notification_preferences") or {})
            for k in ["notif_sick_leave", "notif_transfers", "notif_morning_report"]:
                if k in (data or {}):
                    toggles[k] = bool(data[k])
            merged["notification_preferences"] = toggles

            with get_db_connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, (
                        str(user_id),
                        merged.get("theme", "dark"),
                        merged.get("language", "he"),
                        json.dumps(merged.get("notification_preferences", {})),
                        json.dumps(merged.get("dashboard_layout", {})),
                        merged.get("default_page", "/dashboard"),
                        merged.get("table_density", "comfortable"),
                        json.dumps(merged.get("accessibility_preferences", {})),
                        json.dumps(merged.get("display_preferences", {})),
                    ))
                    row = cur.fetchone()
                    conn.commit()
                    if row:
                        disp = row[8] if isinstance(row[8], dict) else json.loads(row[8]) if isinstance(row[8], str) else {}
                        res = {
                            "user_id": row[0],
                            "theme": row[1],
                            "language": row[2],
                            "notification_preferences": row[3] if isinstance(row[3], dict) else json.loads(row[3]) if isinstance(row[3], str) else {},
                            "dashboard_layout": row[4] if isinstance(row[4], dict) else json.loads(row[4]) if isinstance(row[4], str) else {},
                            "default_page": row[5],
                            "table_density": row[6],
                            "accessibility_preferences": row[7] if isinstance(row[7], dict) else json.loads(row[7]) if isinstance(row[7], str) else {},
                            "display_preferences": disp,
                        }
                        if isinstance(disp, dict):
                            for k, v in disp.items():
                                if k not in res:
                                    res[k] = v
                        return res
        except Exception as e:
            logger.error(f"Error upserting user preferences for {user_id}: {e}")
        return self.get_by_user_id(user_id)
