from fastapi import APIRouter, Depends
from database import get_db, query

router = APIRouter(prefix="/races", tags=["races"])


@router.get("")
def list_races(year: int = None, db=Depends(get_db)):
    sql = """
        SELECT id, year, round, name, circuit_name, circuit_key, race_date,
               air_temp_c, track_temp_c, humidity_pct, wind_speed_kmh, wind_dir, rainfall
        FROM races
        WHERE (:year IS NULL OR year = :year)
        ORDER BY year DESC, round ASC
    """
    return query(db, sql, {"year": year})


@router.get("/seasons")
def list_seasons(db=Depends(get_db)):
    rows = query(db, "SELECT DISTINCT year FROM races ORDER BY year DESC")
    return [r["year"] for r in rows]


@router.get("/{race_id}")
def get_race(race_id: int, db=Depends(get_db)):
    rows = query(db, "SELECT * FROM races WHERE id = :id", {"id": race_id})
    if not rows:
        from fastapi import HTTPException
        raise HTTPException(404, "Race not found")
    return rows[0]
