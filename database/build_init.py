"""
Builds docker/postgres.init.sql from database/schema/*.sql.

Edit the files in database/schema, then run:  python database/build_init.py
`backend/tests/test_chat.py` fails when the two are out of sync.
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "docker" / "postgres.init.sql"
HEADER = (
    "-- GENERATED FILE. Do not edit: change database/schema/*.sql and run\n"
    "-- python database/build_init.py\n"
)


def build() -> str:
    parts = [HEADER]
    for path in sorted((ROOT / "database" / "schema").glob("*.sql")):
        text = path.read_text(encoding="utf-8").replace("\r\n", "\n").strip("\n")
        parts.append(f"\n-- >>> {path.name}\n{text}\n")
    return "".join(parts)


if __name__ == "__main__":
    OUTPUT.write_text(build(), encoding="utf-8", newline="\n")
    print(f"Wrote {OUTPUT}")
