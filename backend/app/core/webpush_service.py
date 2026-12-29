import base64
import hashlib
import hmac
import json
import logging
import os
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.database.connection import get_db_connection

logger = logging.getLogger("nexus.webpush")


def _b64u_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(data: str) -> bytes:
    padding = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _hkdf_sha256(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm = b""
    t = b""
    counter = 1
    while len(okm) < length:
        t = hmac.new(prk, t + info + bytes([counter]), hashlib.sha256).digest()
        okm += t
        counter += 1
    return okm[:length]


def _ensure_tables(cur) -> None:
    cur.execute("""
        CREATE TABLE IF NOT EXISTS core.push_subscriptions (
            id SERIAL PRIMARY KEY,
            user_id TEXT NOT NULL,
            endpoint TEXT UNIQUE NOT NULL,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            user_agent TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
            ON core.push_subscriptions (LOWER(user_id));
    """)


def get_or_create_vapid_keys() -> Tuple[str, str]:
    """Loads persistent VAPID keypair from core.system_settings or generates & stores one."""
    env_pub = os.getenv("VAPID_PUBLIC_KEY")
    env_priv = os.getenv("VAPID_PRIVATE_KEY")
    if env_pub and env_priv:
        return env_pub, env_priv

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                CREATE TABLE IF NOT EXISTS core.system_settings (
                    key VARCHAR(100) PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TIMESTAMPTZ DEFAULT NOW()
                );
            """)
            cur.execute("SELECT value FROM core.system_settings WHERE key = 'vapid_keys_json';")
            row = cur.fetchone()
            if row and row[0]:
                try:
                    parsed = json.loads(row[0])
                    if parsed.get("public_key") and parsed.get("private_pem"):
                        return parsed["public_key"], parsed["private_pem"]
                except Exception:
                    pass

            # Generate fresh EC P-256 VAPID keypair
            priv_key = ec.generate_private_key(ec.SECP256R1())
            pub_bytes = priv_key.public_key().public_bytes(
                encoding=serialization.Encoding.X962,
                format=serialization.PublicFormat.UncompressedPoint,
            )
            priv_pem = priv_key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.PKCS8,
                encryption_algorithm=serialization.NoEncryption(),
            ).decode("utf-8")
            pub_b64u = _b64u_encode(pub_bytes)

            cur.execute("""
                INSERT INTO core.system_settings (key, value, updated_at)
                VALUES ('vapid_keys_json', %s, NOW())
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
            """, (json.dumps({"public_key": pub_b64u, "private_pem": priv_pem}),))
            conn.commit()
            return pub_b64u, priv_pem


def encrypt_webpush_payload(payload_bytes: bytes, p256dh_b64u: str, auth_b64u: str) -> bytes:
    """Encrypts a Web Push payload according to RFC 8291 (aes128gcm)."""
    ua_pub_bytes = _b64u_decode(p256dh_b64u)
    auth_secret = _b64u_decode(auth_b64u)

    ua_pub_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_bytes)
    as_priv_key = ec.generate_private_key(ec.SECP256R1())
    as_pub_bytes = as_priv_key.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )

    shared_secret = as_priv_key.exchange(ec.ECDH(), ua_pub_key)
    salt = os.urandom(16)

    key_info = b"WebPush: info\x00" + ua_pub_bytes + as_pub_bytes
    ikm = _hkdf_sha256(auth_secret, shared_secret, key_info, 32)

    cek = _hkdf_sha256(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_sha256(salt, ikm, b"Content-Encoding: nonce\x00", 12)

    padded_plaintext = payload_bytes + b"\x02"
    ciphertext = AESGCM(cek).encrypt(nonce, padded_plaintext, b"")

    header = salt + struct.pack(">I", 4096) + struct.pack("B", len(as_pub_bytes)) + as_pub_bytes
    return header + ciphertext


def build_vapid_headers(endpoint: str, public_key_b64u: str, private_pem: str) -> Dict[str, str]:
    parsed = urllib.parse.urlparse(endpoint)
    aud = f"{parsed.scheme}://{parsed.netloc}"
    claims = {
        "aud": aud,
        "exp": int(time.time()) + 12 * 3600,
        "sub": os.getenv("VAPID_SUBJECT", "mailto:support@pikud360.gov.il"),
    }
    private_key = serialization.load_pem_private_key(private_pem.encode("utf-8"), password=None)
    token = jwt.encode(claims, private_key, algorithm="ES256")
    if isinstance(token, bytes):
        token = token.decode("ascii")
    return {
        "Authorization": f"vapid t={token}, k={public_key_b64u}",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": "86400",
        "Urgency": "high",
    }


# Browser push services. Anything else would let a user make the server call any address.
PUSH_HOSTS = ("fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com")


def is_allowed_endpoint(endpoint: str) -> bool:
    try:
        parsed = urllib.parse.urlsplit(str(endpoint))
        host = (parsed.hostname or "").lower()
        return parsed.scheme == "https" and parsed.port in (None, 443) and any(
            host == allowed or host.endswith("." + allowed) for allowed in PUSH_HOSTS)
    except ValueError:
        return False


def save_push_subscription(user_id: str, subscription: Dict[str, Any], user_agent: str = "") -> bool:
    endpoint = (subscription or {}).get("endpoint")
    keys = (subscription or {}).get("keys") or {}
    p256dh = keys.get("p256dh")
    auth = keys.get("auth")
    if not endpoint or not p256dh or not auth or not is_allowed_endpoint(endpoint):
        return False

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            _ensure_tables(cur)
            cur.execute("""
                INSERT INTO core.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, updated_at)
                VALUES (%s, %s, %s, %s, %s, NOW())
                ON CONFLICT (endpoint) DO UPDATE
                SET user_id = EXCLUDED.user_id,
                    p256dh = EXCLUDED.p256dh,
                    auth = EXCLUDED.auth,
                    user_agent = EXCLUDED.user_agent,
                    updated_at = NOW();
            """, (str(user_id), endpoint, p256dh, auth, user_agent[:500]))
            conn.commit()
    return True


def delete_push_subscription(endpoint: str) -> bool:
    if not endpoint:
        return False
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            _ensure_tables(cur)
            cur.execute("DELETE FROM core.push_subscriptions WHERE endpoint = %s;", (endpoint,))
            conn.commit()
    return True


def send_push_to_user(
    user_identifiers: List[str],
    title: str,
    body: str,
    url: str = "/",
    tag: str = "nexus-alert",
) -> Dict[str, int]:
    """Sends a Web Push notification to all active subscriptions matching user_identifiers."""
    clean_ids = tuple(set(str(i).lower() for i in user_identifiers if i))
    if not clean_ids:
        return {"sent": 0, "failed": 0, "removed": 0}

    with get_db_connection() as conn:
        with conn.cursor() as cur:
            _ensure_tables(cur)
            cur.execute("""
                SELECT endpoint, p256dh, auth
                FROM core.push_subscriptions
                WHERE LOWER(user_id) IN %s;
            """, (clean_ids,))
            subs = cur.fetchall()

    if not subs:
        return {"sent": 0, "failed": 0, "removed": 0}

    pub_b64u, priv_pem = get_or_create_vapid_keys()
    payload_bytes = json.dumps(
        {"title": title, "body": body, "url": url, "tag": tag},
        ensure_ascii=False,
    ).encode("utf-8")

    sent = 0
    failed = 0
    removed = 0

    for endpoint, p256dh, auth in subs:
        if not is_allowed_endpoint(endpoint):
            failed += 1
            continue
        try:
            encrypted = encrypt_webpush_payload(payload_bytes, p256dh, auth)
            headers = build_vapid_headers(endpoint, pub_b64u, priv_pem)
            req = urllib.request.Request(endpoint, data=encrypted, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=8) as resp:
                if 200 <= resp.status < 300:
                    sent += 1
                else:
                    failed += 1
        except urllib.error.HTTPError as he:
            if he.code in (404, 410):
                delete_push_subscription(endpoint)
                removed += 1
            else:
                logger.warning(f"WebPush HTTP error {he.code} for {endpoint[:40]}: {he.reason}")
                failed += 1
        except Exception as e:
            logger.warning(f"WebPush error for {endpoint[:40]}: {e}")
            failed += 1

    return {"sent": sent, "failed": failed, "removed": removed}
