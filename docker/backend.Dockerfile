# ====================================================================
# Production-ready Dockerfile for Nexus Backend (Flask + Gunicorn)
# Compliant with Google Cloud Run, GKE & Local Docker Compose
# ====================================================================
FROM python:3.11-slim

# Prevent Python from writing .pyc files and enable unbuffered standard I/O
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    FLASK_ENV=production

WORKDIR /app

# Patch the base image's Debian packages. No compiler, libpq headers or curl are installed:
# psycopg2-binary, bcrypt and cryptography ship prebuilt wheels, and health checks use Python.
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

# The setuptools bundled with the image vendors vulnerable jaraco.context and wheel copies.
# ensurepip keeps its own setuptools 70.3.0 wheel (CVE-2025-47273); nothing uses it at runtime.
RUN pip install --no-cache-dir --upgrade pip "setuptools>=84.2" \
    && rm -f /usr/local/lib/python3.11/ensurepip/_bundled/setuptools-*.whl

# Install python dependencies
COPY backend/requirements.txt /app/
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source code
COPY backend/ /app/

# Schema loaded into an empty database on first start (DB_AUTO_INIT=true)
COPY docker/postgres.init.sql /app/schema/init.sql
# Applied to an existing database on start, each file once (DB_AUTO_INIT=true)
COPY database/migrations/ /app/schema/migrations/

# Run as an unprivileged user. It owns only the folders the app writes to:
# feedback screenshots (app/uploads), the terms log (data) and local reports (/storage).
RUN useradd --system --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin app \
    && mkdir -p /app/app/uploads/screenshots /app/data /storage \
    && chown -R app:app /app/app/uploads /app/data /storage
USER 10001

# Expose default container port
EXPOSE 8080

# Run with Gunicorn WSGI server as PID 1 (using exec for clean signal handling)
CMD exec gunicorn --bind 0.0.0.0:${PORT:-8080} \
    --workers ${GUNICORN_WORKERS:-2} \
    --threads ${GUNICORN_THREADS:-8} \
    --timeout 120 \
    --access-logfile - \
    --error-logfile - \
    run:app
