"""
Internal chat: who the two sides are, what they wrote, and who is online.

Messages are stored one row per recipient in ``core.chat_messages`` with free-text ids,
because over time the same person was written as a user id, a username, an employee id or
an employee number. Everything here therefore works on the full set of ids ("aliases")
that belong to one person.

Nothing is kept in process memory: in production the API runs as several processes and
instances, so presence and typing live in ``core.chat_presence``.
"""
import logging
from concurrent.futures import ThreadPoolExecutor, wait
from typing import Any, Dict, Iterable, List, Optional, Set

from app.core.webpush_service import send_push_to_user
from app.database.connection import get_db_connection

logger = logging.getLogger("nexus.modules.notifications.chat")

SUPPORT_USERNAME = "admin"
# Fixed id of the system administrator account; other modules also address support by it.
SUPPORT_USER_ID = "691b0694-1c0f-49de-9213-1f4ed4ea2936"
SUPPORT_ALIASES = frozenset({"1", "admin", "admin-support", SUPPORT_USER_ID})
SUPPORT_NAME = "צוות תמיכה"
UNKNOWN_NAME = "משתמש לא פעיל"

MAX_MESSAGE_LENGTH = 4000
MAX_PAGE = 500
# The client reports every 20 seconds; allow two missed reports.
ONLINE_WINDOW_SECONDS = 60
TYPING_WINDOW_SECONDS = 6
PUSH_WAIT_SECONDS = 5

# Titles the clients attach to every plain message. Anything else is a system notice.
GENERIC_TITLES = frozenset({"", "הודעה חדשה", "הודעה חדשה בצ'אט", "הודעה ממנהל מערכת", "הודעה מ"})

CHAT_SCHEMA = """
    CREATE TABLE IF NOT EXISTS core.chat_messages (
        id SERIAL PRIMARY KEY,
        tenant_id TEXT,
        sender_id TEXT NOT NULL,
        sender_first TEXT,
        sender_last TEXT,
        recipient_id TEXT NOT NULL,
        title TEXT,
        description TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        read_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages_sender ON core.chat_messages (LOWER(sender_id), created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_recipient ON core.chat_messages (LOWER(recipient_id), created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_unread ON core.chat_messages (LOWER(recipient_id)) WHERE read_at IS NULL;
    CREATE TABLE IF NOT EXISTS core.chat_presence (
        user_id TEXT PRIMARY KEY,
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        chat_status TEXT NOT NULL DEFAULT 'online',
        chat_status_custom TEXT,
        typing_to TEXT,
        typing_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS support.alert_reads (
        user_id TEXT NOT NULL,
        alert_id TEXT NOT NULL,
        read_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (user_id, alert_id)
    );
"""


class ChatError(Exception):
    """A problem the sender can act on. The message is shown to the user."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def ensure_chat_schema() -> None:
    """Creates the chat tables on installations that predate migration 003."""
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                SELECT to_regclass('core.chat_messages') IS NOT NULL
                   AND to_regclass('core.chat_presence') IS NOT NULL
                   AND to_regclass('core.idx_chat_messages_unread') IS NOT NULL
                   AND to_regclass('support.alert_reads') IS NOT NULL;
            """)
            if cur.fetchone()[0]:
                return
            # Several processes start together; let only one of them run the DDL.
            cur.execute("SELECT pg_advisory_xact_lock(hashtext('chat_schema'));")
            cur.execute(CHAT_SCHEMA)
            conn.commit()


def is_generic_title(title: Optional[str]) -> bool:
    title = (title or "").strip()
    return title in GENERIC_TITLES or title.startswith(("הודעה מ ", "הודעה מאת "))


# ── People ─────────────────────────────────────────────────────────────────────

def _join(*parts: Any) -> str:
    return " ".join(str(p).strip() for p in parts if p and str(p).strip())


def _support_person() -> Dict[str, Any]:
    return {
        "id": SUPPORT_USER_ID,
        "user_id": SUPPORT_USER_ID,
        "name": SUPPORT_NAME,
        "subtitle": "תמיכה וניהול המערכת",
        "is_support": True,
        "is_active": True,
        "has_account": True,
        "aliases": set(SUPPORT_ALIASES),
    }


def load_people(cur, ids: Iterable[Any]) -> Dict[str, Dict[str, Any]]:
    """Maps every given id, and every other id of the same person, to that person."""
    wanted = sorted({str(i).strip().lower() for i in ids if i is not None and str(i).strip()})
    if not wanted:
        return {}

    people: Dict[str, Dict[str, Any]] = {}

    def register(person: Dict[str, Any]) -> None:
        for alias in person["aliases"]:
            people.setdefault(alias, person)

    cur.execute("""
        SELECT id FROM security.users WHERE LOWER(username) = %s;
    """, (SUPPORT_USERNAME,))
    admin = cur.fetchone()
    support = _support_person()
    if admin:
        support["aliases"].add(str(admin[0]).lower())
        support["user_id"] = str(admin[0])
    if support["aliases"].intersection(wanted):
        register(support)

    cur.execute("""
        SELECT e.id, e.employee_number, e.first_name, e.last_name, e.position, e.rank, ou.name,
               e.deleted_at IS NULL,
               u.id, u.username, u.deleted_at IS NULL AND COALESCE(u.is_active, TRUE)
        FROM workforce.employees e
        LEFT JOIN security.users u ON u.id = e.user_id OR LOWER(u.username) = LOWER(e.employee_number)
        LEFT JOIN core.organization_units ou ON ou.id = e.org_unit_id
        WHERE LOWER(e.id::text) = ANY(%(ids)s) OR LOWER(e.employee_number) = ANY(%(ids)s)
           OR LOWER(u.id::text) = ANY(%(ids)s) OR LOWER(u.username) = ANY(%(ids)s)
        ORDER BY e.deleted_at IS NOT NULL;
    """, {"ids": wanted})
    for (e_id, number, first, last, position, rank, unit, emp_active, u_id, username, user_active) in cur.fetchall():
        aliases = {str(a).lower() for a in (e_id, number, u_id, username) if a}
        if str(username or "").lower() == SUPPORT_USERNAME:
            # The administrator's own employee card is still "support" to everyone else
            support["aliases"].update(aliases)
            register(support)
            continue
        register({
            "id": str(e_id),
            "user_id": str(u_id) if u_id else None,
            "name": _join(first, last) or str(number),
            "subtitle": " · ".join(dict.fromkeys(str(p) for p in (position or rank, unit) if p)),
            "is_support": False,
            "is_active": bool(emp_active and (user_active or not u_id)),
            "has_account": bool(u_id and user_active),
            # An employee number such as "1" must never open the support inbox
            "aliases": aliases - SUPPORT_ALIASES,
        })

    cur.execute("""
        SELECT u.id, u.username, u.deleted_at IS NULL AND COALESCE(u.is_active, TRUE), p.display_preferences,
               EXISTS (
                   SELECT 1 FROM security.user_roles ur JOIN security.roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND UPPER(r.name) = 'ADMIN'
               )
        FROM security.users u
        LEFT JOIN security.user_preferences p ON p.user_id = u.id::text
        WHERE LOWER(u.id::text) = ANY(%(ids)s) OR LOWER(u.username) = ANY(%(ids)s);
    """, {"ids": wanted})
    for u_id, username, active, prefs, is_admin in cur.fetchall():
        if str(u_id).lower() in people:
            continue
        prefs = prefs if isinstance(prefs, dict) else {}
        register({
            "id": str(u_id),
            "user_id": str(u_id),
            "name": _join(prefs.get("first_name"), prefs.get("last_name")) or str(username),
            "subtitle": "מנהל מערכת" if is_admin else "",
            "is_support": False,
            "is_active": bool(active),
            "has_account": bool(active),
            "aliases": {str(u_id).lower(), str(username).lower()} - SUPPORT_ALIASES,
        })

    return people


def get_aliases(identifier: Any) -> Set[str]:
    """Every id the given person may appear under, in lower case."""
    key = str(identifier).strip().lower()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            person = load_people(cur, [key]).get(key)
    return set(person["aliases"]) | {key} if person else {key}


def _unknown_person(partner_id: str, name: Optional[str]) -> Dict[str, Any]:
    return {
        "id": partner_id,
        "user_id": None,
        "name": name or UNKNOWN_NAME,
        "subtitle": "אינו פעיל במערכת",
        "is_support": False,
        "is_active": False,
        "has_account": False,
        "aliases": {partner_id.lower()},
    }


def _public(person: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in person.items() if k != "aliases"}


# ── Messages ───────────────────────────────────────────────────────────────────

def _iso(value) -> Optional[str]:
    return value.isoformat() if value is not None and hasattr(value, "isoformat") else value


def list_conversations(user_id: str) -> List[Dict[str, Any]]:
    """One entry per person the user wrote to or heard from, newest first."""
    me = sorted(get_aliases(user_id))
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                WITH mine AS (
                    SELECT id, title, description, created_at,
                           LOWER(sender_id) = ANY(%(me)s) AS is_own,
                           CASE WHEN LOWER(sender_id) = ANY(%(me)s)
                                THEN LOWER(recipient_id) ELSE LOWER(sender_id) END AS partner,
                           LOWER(sender_id) <> ALL(%(me)s) AND read_at IS NULL AS unread,
                           NULLIF(TRIM(CONCAT_WS(' ', sender_first, sender_last)), '') AS sender_name
                    FROM core.chat_messages
                    WHERE LOWER(sender_id) = ANY(%(me)s) OR LOWER(recipient_id) = ANY(%(me)s)
                )
                SELECT partner,
                       (ARRAY_AGG(id ORDER BY created_at DESC, id DESC))[1],
                       (ARRAY_AGG(title ORDER BY created_at DESC, id DESC))[1],
                       (ARRAY_AGG(description ORDER BY created_at DESC, id DESC))[1],
                       (ARRAY_AGG(is_own ORDER BY created_at DESC, id DESC))[1],
                       MAX(created_at),
                       COUNT(*) FILTER (WHERE unread),
                       (ARRAY_AGG(sender_name ORDER BY created_at DESC)
                           FILTER (WHERE NOT is_own AND sender_name IS NOT NULL))[1]
                FROM mine
                WHERE partner <> ALL(%(me)s)
                GROUP BY partner
                ORDER BY MAX(created_at) DESC;
            """, {"me": me})
            rows = cur.fetchall()
            people = load_people(cur, [r[0] for r in rows])
            presence = _load_presence(cur, people.values())

    conversations: Dict[str, Dict[str, Any]] = {}
    for partner, m_id, title, text, is_own, created_at, unread, known_name in rows:
        person = people.get(partner) or _unknown_person(partner, known_name)
        existing = conversations.get(person["id"])
        if existing:  # the same person under another id; rows are newest first
            existing["unread_count"] += unread
            continue
        conversations[person["id"]] = {
            "other_id": person["id"],
            "partner": {**_public(person), **presence.get(person["id"], OFFLINE)},
            "last_message_id": m_id,
            "title": None if is_generic_title(title) else title,
            "description": text,
            "is_own": is_own,
            "created_at": _iso(created_at),
            "unread_count": unread,
        }
    return list(conversations.values())


def get_conversation(
    user_id: str, partner_id: str, limit: int = MAX_PAGE, before_id: Optional[int] = None
) -> List[Dict[str, Any]]:
    """The latest messages with one person, oldest first. Marks what they sent as read."""
    me = sorted(get_aliases(user_id))
    partner = sorted(get_aliases(partner_id))
    limit = max(1, min(int(limit), MAX_PAGE))
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            if before_id is None:
                cur.execute("""
                    UPDATE core.chat_messages SET read_at = NOW()
                    WHERE LOWER(recipient_id) = ANY(%s) AND LOWER(sender_id) = ANY(%s) AND read_at IS NULL;
                """, (me, partner))
                conn.commit()
            cur.execute("""
                SELECT id, sender_id, recipient_id, title, description, created_at,
                       sender_first, sender_last, read_at, LOWER(sender_id) = ANY(%(me)s)
                FROM core.chat_messages
                WHERE ((LOWER(sender_id) = ANY(%(me)s) AND LOWER(recipient_id) = ANY(%(partner)s))
                    OR (LOWER(sender_id) = ANY(%(partner)s) AND LOWER(recipient_id) = ANY(%(me)s)))
                  AND (%(before)s::int IS NULL OR id < %(before)s::int)
                ORDER BY id DESC
                LIMIT %(limit)s;
            """, {"me": me, "partner": partner, "before": before_id, "limit": limit})
            rows = cur.fetchall()

    return [{
        "id": r[0],
        "sender_id": r[1],
        "recipient_id": r[2],
        "title": None if is_generic_title(r[3]) else r[3],
        "description": r[4],
        "created_at": _iso(r[5]),
        "sender_first": r[6] or "",
        "sender_last": r[7] or "",
        "read_at": _iso(r[8]),
        "is_own": r[9],
    } for r in reversed(rows)]


def send_message(user_id: str, tenant_id: str, recipient_ids: Iterable[Any], text: str,
                 title: Optional[str] = None) -> List[Dict[str, Any]]:
    """Stores one message per recipient and notifies their devices."""
    text = (text or "").strip()
    keys = list(dict.fromkeys(str(r).strip().lower() for r in recipient_ids if r is not None and str(r).strip()))
    if not text:
        raise ChatError("אי אפשר לשלוח הודעה ריקה.")
    if len(text) > MAX_MESSAGE_LENGTH:
        raise ChatError(f"ההודעה ארוכה מדי. אפשר לשלוח עד {MAX_MESSAGE_LENGTH:,} תווים.")
    if not keys:
        raise ChatError("לא נבחר נמען.")

    me_key = str(user_id).lower()
    sent: List[Dict[str, Any]] = []
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            people = load_people(cur, [me_key, *keys])
            sender = people.get(me_key) or _unknown_person(me_key, None)
            # One copy per person, even when they were picked under two ids
            recipients: Dict[str, Dict[str, Any]] = {}
            for key in keys:
                person = people.get(key)
                if person and person["is_active"] and person["id"] != sender["id"]:
                    recipients[person["id"]] = person
    if not recipients:
        raise ChatError("אי אפשר לשלוח: הנמען אינו פעיל במערכת.", 404)

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            first, _, last = sender["name"].partition(" ")
            stored_title = (title or "").strip()[:255] or "הודעה חדשה"
            for person in recipients.values():
                stored_id = person["user_id"] or person["id"]
                cur.execute("""
                    INSERT INTO core.chat_messages (
                        tenant_id, sender_id, sender_first, sender_last, recipient_id, title, description, created_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                    RETURNING id, created_at;
                """, (str(tenant_id), str(user_id), first, last, stored_id, stored_title, text))
                message_id, created_at = cur.fetchone()
                sent.append({
                    "id": message_id,
                    "sender_id": str(user_id),
                    "recipient_id": stored_id,
                    "title": None if is_generic_title(stored_title) else stored_title,
                    "description": text,
                    "created_at": _iso(created_at),
                    "sender_first": first,
                    "sender_last": last,
                    "read_at": None,
                    "is_own": True,
                })
            conn.commit()

    _notify_devices(
        recipients.values(),
        title=sender["name"] if is_generic_title(stored_title) else stored_title,
        body=text if len(text) <= 180 else text[:177] + "...",
        url=f"/messaging?tab=messages&contact_id={sender['id']}",
        tag=f"chat-{sender['id']}",
        # The bell alert of each copy, so an open app does not show the message twice
        tags={person["id"]: f"msg-{message['id']}" for person, message in zip(recipients.values(), sent)},
    )
    return sent


def _notify_devices(people: Iterable[Dict[str, Any]], tags: Optional[Dict[str, str]] = None, **payload) -> None:
    """
    Sends Web Push before the response goes out, for at most PUSH_WAIT_SECONDS.

    Cloud Run stops giving an instance CPU once its response was sent, so a plain
    background thread may never finish. A failed push never fails the message itself.
    """
    def push(person):
        try:
            own = {**payload, "tag": tags[person["id"]]} if tags and person["id"] in tags else payload
            send_push_to_user(list(person["aliases"]), **own)
        except Exception as err:
            logger.warning(f"Chat push failed for {person['id']}: {err}")

    people = [p for p in people if p["has_account"]]
    if not people:
        return
    executor = ThreadPoolExecutor(max_workers=min(4, len(people)))
    wait([executor.submit(push, p) for p in people], timeout=PUSH_WAIT_SECONDS)
    executor.shutdown(wait=False)


def delete_conversation(user_id: str, partner_id: str) -> None:
    me, partner = sorted(get_aliases(user_id)), sorted(get_aliases(partner_id))
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                DELETE FROM core.chat_messages
                WHERE (LOWER(sender_id) = ANY(%(me)s) AND LOWER(recipient_id) = ANY(%(partner)s))
                   OR (LOWER(sender_id) = ANY(%(partner)s) AND LOWER(recipient_id) = ANY(%(me)s));
            """, {"me": me, "partner": partner})
            conn.commit()


# ── Presence ───────────────────────────────────────────────────────────────────

OFFLINE = {"is_online": False, "chat_status": "offline", "chat_status_custom": None, "last_seen_at": None}


def _load_presence(cur, people: Iterable[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    owner = {alias: p["id"] for p in people for alias in p["aliases"]}
    if not owner:
        return {}
    cur.execute("""
        SELECT user_id, last_seen_at > NOW() - make_interval(secs => %s), chat_status, chat_status_custom, last_seen_at
        FROM core.chat_presence WHERE user_id = ANY(%s) ORDER BY last_seen_at;
    """, (ONLINE_WINDOW_SECONDS, list(owner)))
    return {
        owner[user]: {
            "is_online": online,
            "chat_status": status if online else "offline",
            "chat_status_custom": custom if online else None,
            "last_seen_at": _iso(seen),
        }
        for user, online, status, custom, seen in cur.fetchall()
    }


def touch_presence(user_id: str, recipient_id: Optional[str] = None, is_typing: bool = False) -> Dict[str, Any]:
    """Records that the user is here and returns the other side's state, when asked for."""
    me = str(user_id).lower()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            people = load_people(cur, [me, recipient_id]) if recipient_id else {}
            recipient = people.get(str(recipient_id).strip().lower()) if recipient_id else None
            typing_to = recipient["id"] if recipient and is_typing else None
            cur.execute("""
                INSERT INTO core.chat_presence AS p (user_id, last_seen_at, typing_to, typing_at)
                VALUES (%(me)s, NOW(), %(to)s, CASE WHEN %(to)s::text IS NULL THEN NULL ELSE NOW() END)
                ON CONFLICT (user_id) DO UPDATE
                SET last_seen_at = NOW(),
                    typing_to = CASE WHEN %(in_chat)s THEN EXCLUDED.typing_to ELSE p.typing_to END,
                    typing_at = CASE WHEN %(in_chat)s THEN EXCLUDED.typing_at ELSE p.typing_at END;
            """, {"me": me, "to": typing_to, "in_chat": bool(recipient_id)})
            conn.commit()
            if not recipient:
                return {**OFFLINE, "is_typing": False}

            state = _load_presence(cur, [recipient]).get(recipient["id"], OFFLINE)
            my_id = (people.get(me) or {"id": me})["id"]
            cur.execute("""
                SELECT EXISTS (
                    SELECT 1 FROM core.chat_presence
                    WHERE user_id = ANY(%s) AND typing_to = %s AND typing_at > NOW() - make_interval(secs => %s)
                );
            """, (sorted(recipient["aliases"]), my_id, TYPING_WINDOW_SECONDS))
            return {**state, "is_typing": bool(cur.fetchone()[0])}


def set_status(user_id: str, status: str, custom: Optional[str] = None) -> Dict[str, Any]:
    if status not in ("online", "busy", "away", "custom"):
        raise ChatError("סטטוס לא מוכר.")
    custom = (custom or "").strip()[:80] or None if status == "custom" else None
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO core.chat_presence (user_id, chat_status, chat_status_custom)
                VALUES (%s, %s, %s)
                ON CONFLICT (user_id) DO UPDATE
                SET chat_status = EXCLUDED.chat_status, chat_status_custom = EXCLUDED.chat_status_custom,
                    last_seen_at = NOW();
            """, (str(user_id).lower(), status, custom))
            conn.commit()
    return {"chat_status": status, "chat_status_custom": custom}


def describe_contacts(contacts: List[Dict[str, Any]]) -> None:
    """Adds display name, role, account and presence to a contact list, in place."""
    if not contacts:
        return
    key = lambda c: str(c.get("id") or "").lower()
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            people = load_people(cur, [key(c) for c in contacts])
            presence = _load_presence(cur, people.values())
    for contact in contacts:
        person = people.get(key(contact))
        if not person:
            continue
        contact.update(
            display_name=person["name"],
            subtitle=person["subtitle"],
            has_account=person["has_account"],
            is_support=person["is_support"],
            **presence.get(person["id"], OFFLINE),
        )
