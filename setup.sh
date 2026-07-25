#!/usr/bin/env bash
# One-shot setup. Run from the f1-viz root.
set -e

echo "=== 1. Starting Postgres ==="
docker compose up -d postgres
echo "Waiting for Postgres to be ready..."
until docker compose exec -T postgres pg_isready -U f1user -d f1viz; do sleep 1; done

echo ""
echo "=== 2. Setting up Python ingestion environment ==="
cd ingestion
python3 -m venv .venv
source .venv/bin/activate
pip install -q -r requirements.txt

echo ""
echo "=== 3. Applying database schema ==="
DATABASE_URL=postgresql://f1user:f1pass@localhost:5432/f1viz python3 - <<'EOF'
import psycopg2, os
conn = psycopg2.connect(os.environ["DATABASE_URL"])
with open("schema.sql") as f:
    conn.cursor().execute(f.read())
conn.commit()
conn.close()
print("Schema applied.")
EOF

echo ""
echo "=== 4. Ingesting 2024 Round 1 (Bahrain) as a smoke test ==="
DATABASE_URL=postgresql://f1user:f1pass@localhost:5432/f1viz python3 ingest.py --year 2024 --round 1

cd ..

echo ""
echo "=== 5. Installing frontend dependencies ==="
cd frontend && npm install && cd ..

echo ""
echo "=== Setup complete! ==="
echo ""
echo "Start the backend:  cd backend && uvicorn main:app --reload"
echo "Start the frontend: cd frontend && npm run dev"
echo ""
echo "To ingest more races:"
echo "  cd ingestion && source .venv/bin/activate"
echo "  python ingest.py --year 2024 --all          # full 2024 season"
echo "  python ingest.py --seasons 2023 2024 --all  # both seasons"
