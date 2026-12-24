"""Local development only: start the WhatsApp gateway (whatsapp-service) next to the backend.

Skipped when the gateway is already listening, when WHATSAPP_GATEWAY_URL points to
another host (cloud), when WHATSAPP_AUTOSTART=0, or when node / the service folder is missing.
"""
import atexit
import logging
import os
import shutil
import socket
import subprocess
from pathlib import Path
from urllib.parse import urlparse

logger = logging.getLogger("nexus.dev_gateway")

SERVICE_DIR = Path(__file__).resolve().parents[2] / "whatsapp-service"


def _port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def start_whatsapp_gateway() -> None:
    if os.getenv("WHATSAPP_AUTOSTART", "1") == "0":
        return
    url = urlparse(os.getenv("WHATSAPP_GATEWAY_URL") or os.getenv("LOCAL_GATEWAY_URL") or "http://localhost:3001")
    host, port = url.hostname or "localhost", url.port or 3001
    if host not in ("localhost", "127.0.0.1"):
        return
    if _port_open("127.0.0.1", port):
        logger.info("WhatsApp gateway already running on port %s", port)
        return
    node = shutil.which("node")
    if not node or not (SERVICE_DIR / "server.js").exists():
        logger.warning("WhatsApp gateway not started: node or whatsapp-service is missing")
        return
    if not (SERVICE_DIR / "node_modules").exists():
        logger.warning("WhatsApp gateway not started: run 'npm install' in whatsapp-service first")
        return

    log = open(SERVICE_DIR / "gateway.log", "a", encoding="utf-8")
    proc = subprocess.Popen(  # nosemgrep: fixed local command, no user input
        [node, "server.js"],
        cwd=SERVICE_DIR,
        env={**os.environ, "PORT": str(port)},
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    logger.info("Started WhatsApp gateway (pid %s) on port %s", proc.pid, port)

    def _stop():
        if proc.poll() is None:
            proc.terminate()
        log.close()

    atexit.register(_stop)
