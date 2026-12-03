# Developer one-off scripts

Ad-hoc inspection / maintenance scripts. They talk to the real database configured in `.env`.
Run them from the `backend/` directory so `app` is importable:

```
cd backend
PYTHONPATH=. venv/Scripts/python scripts/dev/check_user.py
```

`recreate_ravit_admin.py` DELETES and recreates a user; it requires `RAVIT_ADMIN_PASSWORD` to be set.
