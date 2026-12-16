import express from "express";
import pino from "pino";
import QRCode from "qrcode";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion
} from "@whiskeysockets/baileys";

/*
 * WhatsApp gateway: one WhatsApp session per Nexus user.
 *
 * Only the Nexus backend calls this service; it passes the signed-in user's id as the session id,
 * so a user can only reach their own WhatsApp. A session is either
 *   - saved:     the login is kept on disk and reconnects by itself until the user disconnects, or
 *   - temporary: the login lives in a scratch folder that is wiped when the user finishes,
 *                after IDLE_MS without use, or when this service restarts.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3001;
const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR || path.join(__dirname, "whatsapp_auth");
const SAVED_DIR = path.join(AUTH_DIR, "sessions");
const TEMP_DIR = path.join(AUTH_DIR, "temporary");
// When set, every request must carry it in X-Gateway-Token (the backend sends it)
const GATEWAY_TOKEN = process.env.WHATSAPP_GATEWAY_TOKEN || "";
const IDLE_MS = 20 * 60 * 1000; // a temporary session ends after this long without use
const QR_TIMEOUT_MS = 3 * 60 * 1000; // a QR nobody scans stops being offered

const app = express();
app.use(express.json({ limit: "1mb" }));
const logger = pino({ level: "warn" });

// Temporary logins never outlive the process
fs.rmSync(TEMP_DIR, { recursive: true, force: true });
fs.mkdirSync(SAVED_DIR, { recursive: true });

/** @type {Map<string, {sock:any, status:string, qr:string|null, user:any, persist:boolean, stopped:boolean, idleTimer:any, qrTimer:any}>} */
const sessions = new Map();

const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
const savedPath = (id) => path.join(SAVED_DIR, id);
const tempPath = (id) => path.join(TEMP_DIR, id);
const hasSaved = (id) => fs.existsSync(path.join(savedPath(id), "creds.json"));

function publicState(id) {
  const s = sessions.get(id);
  if (!s) return { status: "disconnected", qr: null, user: null, persist: hasSaved(id) };
  return { status: s.status, qr: s.qr, user: s.user, persist: s.persist };
}

function touch(s) {
  if (s.persist) return;
  clearTimeout(s.idleTimer);
  s.idleTimer = setTimeout(() => endSession(s.id, { logout: true }), IDLE_MS);
}

function clearTimers(s) {
  clearTimeout(s.idleTimer);
  clearTimeout(s.qrTimer);
}

/** Closes a session. logout=true also unlinks the device from the phone and forgets the login. */
async function endSession(id, { logout }) {
  const s = sessions.get(id);
  if (s) {
    s.stopped = true;
    clearTimers(s);
    try {
      if (logout && s.status === "connected") await s.sock.logout();
      else s.sock?.end(undefined);
    } catch (err) {
      console.warn(`[${id}] closing session:`, err?.message || err);
    }
    sessions.delete(id);
  }
  if (logout || (s && !s.persist)) {
    fs.rmSync(tempPath(id), { recursive: true, force: true });
  }
  if (logout) {
    fs.rmSync(savedPath(id), { recursive: true, force: true });
  }
}

async function startSession(id, persist) {
  const dir = persist ? savedPath(id) : tempPath(id);
  fs.mkdirSync(dir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(dir);
  const { version } = await fetchLatestBaileysVersion();

  const s = sessions.get(id) || { id, status: "connecting", qr: null, user: null, persist, stopped: false };
  s.persist = persist;
  s.stopped = false;
  s.status = "connecting";
  sessions.set(id, s);

  const sock = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    auth: state,
    browser: ["Nexus Command Center", "Chrome", "1.0.0"],
    generateHighQualityLinkPreview: true,
    syncFullHistory: false
  });
  s.sock = sock;
  touch(s);

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
    if (s.stopped || s.sock !== sock) return;

    if (qr) {
      s.status = "connecting";
      try {
        s.qr = await QRCode.toDataURL(qr);
      } catch (err) {
        console.error(`[${id}] QR generation error:`, err);
      }
      if (!s.qrTimer) {
        s.qrTimer = setTimeout(() => {
          if (s.status !== "connected") endSession(id, { logout: false });
        }, QR_TIMEOUT_MS);
      }
    }

    if (connection === "open") {
      clearTimeout(s.qrTimer);
      s.qrTimer = null;
      s.status = "connected";
      s.qr = null;
      s.user = {
        id: sock.user?.id?.split(":")[0] || sock.user?.id,
        name: sock.user?.name || ""
      };
      touch(s);
      console.log(`[${id}] WhatsApp connected (${s.persist ? "saved" : "temporary"})`);
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      s.qr = null;
      s.user = null;
      if (code === DisconnectReason.loggedOut) {
        // Unlinked from the phone: forget the login; a new QR is made only when the user asks
        console.log(`[${id}] logged out from the phone`);
        await endSession(id, { logout: true });
      } else {
        // Temporary drop or the restart WhatsApp asks for right after pairing
        s.status = "connecting";
        setTimeout(() => {
          if (!s.stopped && sessions.get(id) === s) startSession(id, s.persist).catch((e) => fail(id, e));
        }, 2000);
      }
    }
  });
  return s;
}

function fail(id, err) {
  console.error(`[${id}] WhatsApp session failed:`, err);
  const s = sessions.get(id);
  if (s) {
    clearTimers(s);
    sessions.delete(id);
  }
}

// ---- Targets ----

function formatJid(target) {
  if (!target) return null;
  target = target.trim();
  if (target.endsWith("@s.whatsapp.net") || target.endsWith("@g.us")) return target;
  let clean = target.replace(/\D/g, "");
  if (!clean) return null;
  if (clean.startsWith("0")) clean = "972" + clean.substring(1);
  else if (!clean.startsWith("972")) clean = "972" + clean;
  return `${clean}@s.whatsapp.net`;
}

function extractInviteCode(urlOrCode) {
  if (!urlOrCode) return null;
  const match = urlOrCode.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  if (/^[A-Za-z0-9_-]{20,25}$/.test(urlOrCode.trim())) return urlOrCode.trim();
  return null;
}

async function resolveTarget(sock, target) {
  const inviteCode = extractInviteCode(target);
  if (!inviteCode) return formatJid(target);
  try {
    const info = await sock.groupGetInviteInfo(inviteCode);
    if (info?.id) return info.id;
  } catch {
    // not a member yet - join below
  }
  return sock.groupAcceptInvite(inviteCode).catch(() => null);
}

// ---- API ----

app.use((req, res, next) => {
  if (GATEWAY_TOKEN && req.get("X-Gateway-Token") !== GATEWAY_TOKEN) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  next();
});

app.param("id", (req, res, next, id) => {
  if (!validId(id)) return res.status(400).json({ success: false, error: "Invalid session id" });
  next();
});

// State of a user's session. A saved login reconnects here without a new scan.
app.get("/api/sessions/:id/status", async (req, res) => {
  const { id } = req.params;
  if (!sessions.has(id) && hasSaved(id)) {
    await startSession(id, true).catch((e) => fail(id, e));
  }
  res.json(publicState(id));
});

// Start pairing: offers a QR. persist=true keeps the login for next time.
app.post("/api/sessions/:id/connect", async (req, res) => {
  const { id } = req.params;
  const persist = Boolean(req.body?.persist);
  const current = sessions.get(id);

  if (current?.status === "connected") {
    if (current.persist !== persist) {
      return res.status(409).json({
        success: false,
        error: "WhatsApp is already connected. Disconnect first to change how it is kept."
      });
    }
    return res.json({ success: true, ...publicState(id) });
  }
  if (current) await endSession(id, { logout: false });
  // Choosing a one-time connection forgets any saved one
  if (!persist) fs.rmSync(savedPath(id), { recursive: true, force: true });

  try {
    await startSession(id, persist);
    res.json({ success: true, ...publicState(id) });
  } catch (err) {
    fail(id, err);
    res.status(500).json({ success: false, error: "Could not start WhatsApp session." });
  }
});

// Disconnect: unlinks the device from the phone and forgets the login
app.post("/api/sessions/:id/logout", async (req, res) => {
  await endSession(req.params.id, { logout: true });
  res.json({ success: true, status: "disconnected" });
});

function connectedSession(req, res) {
  const s = sessions.get(req.params.id);
  if (!s || s.status !== "connected") {
    res.status(400).json({ success: false, error: "WhatsApp is not connected. Scan the QR code first." });
    return null;
  }
  touch(s);
  return s;
}

app.post("/api/sessions/:id/send", async (req, res) => {
  const s = connectedSession(req, res);
  if (!s) return;
  const { target, message } = req.body || {};
  if (!target || !message) {
    return res.status(400).json({ success: false, error: "Target and message are required." });
  }
  try {
    const jid = await resolveTarget(s.sock, target);
    if (!jid) return res.status(400).json({ success: false, error: "Invalid target phone or group." });
    const sent = await s.sock.sendMessage(jid, { text: message });
    res.json({ success: true, messageId: sent?.key?.id, jid });
  } catch (err) {
    console.error(`[${req.params.id}] send error:`, err);
    res.status(500).json({ success: false, error: err.message || "Failed to send message." });
  }
});

app.post("/api/sessions/:id/broadcast", async (req, res) => {
  const s = connectedSession(req, res);
  if (!s) return;
  const { targets = [], message, delayMs = 400 } = req.body || {};
  if (!targets.length || !message) {
    return res.status(400).json({ success: false, error: "Targets list and message are required." });
  }
  const results = { total: targets.length, sent: 0, failed: 0, details: [] };
  for (const target of targets) {
    try {
      const jid = await resolveTarget(s.sock, target);
      if (jid) {
        await s.sock.sendMessage(jid, { text: message });
        results.sent++;
        results.details.push({ target, status: "sent", jid });
      } else {
        results.failed++;
        results.details.push({ target, status: "failed", error: "Invalid target" });
      }
    } catch (err) {
      results.failed++;
      results.details.push({ target, status: "failed", error: err.message });
    }
    touch(s);
    if (delayMs > 0) await new Promise((r) => setTimeout(r, Math.min(Number(delayMs) || 0, 5000)));
  }
  res.json({ success: true, results });
});

app.listen(PORT, () => {
  console.log(`WhatsApp Gateway Service running on http://localhost:${PORT}`);
});
