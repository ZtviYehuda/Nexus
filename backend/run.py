import os
from app import create_app
from app.config import get_settings

app = create_app()

if __name__ == "__main__":
    settings = get_settings()
    # In Docker and production, port is mapped through environment or container configuration
    port = int(os.getenv("PORT", settings.PORT))

    # Local dev: bring up the WhatsApp gateway too (once, not in the reloader's child)
    if os.environ.get("WERKZEUG_RUN_MAIN") != "true":
        from app.dev_gateway import start_whatsapp_gateway
        start_whatsapp_gateway()

    # Run the application
    app.run(host="0.0.0.0", port=port, debug=settings.DEBUG, threaded=True)
