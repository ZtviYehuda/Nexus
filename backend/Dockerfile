# ====================================================================
# Production Dockerfile for Nexus Backend Service
# Designed for Google Cloud Run (Serverless) / Cloud Build
# ====================================================================
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    FLASK_ENV=production

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /app/
RUN pip install --no-cache-dir -r requirements.txt

COPY . /app/

# Run as an unprivileged user. It owns only the folders the app writes to:
# feedback screenshots (app/uploads), the terms log (data) and local reports (/storage).
RUN useradd --system --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin app \
    && mkdir -p /app/app/uploads/screenshots /app/data /storage \
    && chown -R app:app /app/app/uploads /app/data /storage
USER 10001

EXPOSE 8080

CMD exec gunicorn --bind 0.0.0.0:${PORT:-8080} \
    --workers ${GUNICORN_WORKERS:-2} \
    --threads ${GUNICORN_THREADS:-8} \
    --timeout 120 \
    --access-logfile - \
    --error-logfile - \
    run:app
