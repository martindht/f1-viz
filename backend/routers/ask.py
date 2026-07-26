import os
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from database import get_db, query

router = APIRouter(prefix="/races/{race_id}", tags=["ask"])

# ── Schema context fed to Claude ───────────────────────────────────────────────

SCHEMA_CONTEXT = """You are analyzing F1 race telemetry. The following tables are available for this race:

Table: laps  (one row per driver per lap)
  lap_number        integer  (1 to ~60)
  lap_time_s        float    (seconds; null if lap not timed normally)
  sector1_s         float    (sector 1 time in seconds)
  sector2_s         float    (sector 2 time in seconds)
  sector3_s         float    (sector 3 time in seconds)
  compound          text     (SOFT, MEDIUM, HARD, INTERMEDIATE, WET)
  tyre_life         integer  (total laps on this tyre set, including pre-race qualifying laps)
  position          integer  (race position; 1 = leader, higher = further back)
  gap_to_leader_s   float    (seconds behind the leader; 0 for the leader)
  is_pit_out_lap    boolean  (true = first lap after a pit stop; pace unrepresentative)
  track_status      text     ('1'=green, '2'=yellow, '4'=safety car, '5'=red flag, '6'=virtual SC)
  abbreviation      text     (3-letter driver code, e.g. HAM, VER, LEC)
  team_name         text     (constructor name)

Table: pit_stops  (one row per pit stop)
  lap_number        integer  (lap the driver pitted on)
  stop_duration_s   float    (time in pit box in seconds; excludes pit lane travel)
  abbreviation      text     (driver code)

Rules:
- For pace/time questions, always exclude SC laps and pit-out laps unless asked otherwise
- position 1 = first (leader). A driver GAINS positions when their position number DECREASES
- stddev of lap times = consistency metric (lower stddev = more consistent)
- gap_to_leader_s is 0 for the leader and grows for cars behind
"""

# ── Tool definition ────────────────────────────────────────────────────────────

QUERY_TOOL = {
    "name": "query_race",
    "description": (
        "Translate the user's question into a structured query against race data. "
        "Use clarification_needed if the question is ambiguous or unanswerable with available columns."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "metric": {
                "type": "string",
                "enum": [
                    "lap_time_s", "gap_to_leader_s",
                    "sector1_s", "sector2_s", "sector3_s",
                    "tyre_life", "position",
                    "pit_stop_duration_s", "pit_count",
                    "position_change",
                ],
                "description": (
                    "Primary metric. "
                    "position_change = net positions gained from lap 1 to finish (positive = improved). "
                    "pit_count = number of stops per driver/team."
                ),
            },
            "aggregation": {
                "type": "string",
                "enum": ["min", "max", "avg", "sum", "stddev"],
                "description": (
                    "How to aggregate. "
                    "Use stddev for consistency questions. "
                    "Ignored for position_change and pit_count."
                ),
            },
            "group_by": {
                "type": "string",
                "enum": ["driver", "team", "compound", "lap_number"],
                "description": "How to group results. Default: driver.",
            },
            "filters": {
                "type": "object",
                "properties": {
                    "driver_abbr":        {"type": "string",  "description": "Restrict to one driver (3-letter code)"},
                    "compound":           {"type": "string",  "enum": ["SOFT","MEDIUM","HARD","INTERMEDIATE","WET"]},
                    "lap_min":            {"type": "integer", "description": "First lap to include (inclusive)"},
                    "lap_max":            {"type": "integer", "description": "Last lap to include (inclusive)"},
                    "exclude_sc_laps":    {"type": "boolean", "description": "Exclude SC/VSC/red-flag laps (default true for pace queries)"},
                    "exclude_pit_out_laps": {"type": "boolean", "description": "Exclude pit-out laps (default true for pace queries)"},
                    "position_max":       {"type": "integer", "description": "Only include drivers running in top-N positions"},
                },
            },
            "order": {
                "type": "string",
                "enum": ["asc", "desc"],
                "description": (
                    "asc = smallest first (fastest times, most consistent). "
                    "desc = largest first (most positions gained, longest stints)."
                ),
            },
            "limit": {
                "type": "integer",
                "description": "Number of results to return (max 20, default 10).",
            },
            "clarification_needed": {
                "type": "string",
                "description": (
                    "If the question cannot be confidently translated — ambiguous, unanswerable, "
                    "or outside the schema — explain briefly what clarification would help. "
                    "Set this INSTEAD of other fields."
                ),
            },
        },
        "required": [],
    },
}

# ── Query builder ──────────────────────────────────────────────────────────────

_LAP_METRICS = {
    "lap_time_s", "gap_to_leader_s", "sector1_s", "sector2_s",
    "sector3_s", "tyre_life", "position",
}
_PIT_METRICS = {"pit_stop_duration_s", "pit_count"}

_GROUP_SELECT = {
    "driver":     "d.abbreviation, d.team_name, d.team_color",
    "team":       "d.team_name",
    "compound":   "l.compound",
    "lap_number": "l.lap_number",
}
_GROUP_SELECT_PIT = {
    "driver": "d.abbreviation, d.team_name, d.team_color",
    "team":   "d.team_name",
}


def _build_laps_query(metric: str, agg: str, group_by: str,
                      filters: dict, order: str, limit: int, race_id: int):
    params: dict = {"race_id": race_id}
    conds = [
        "l.race_id = :race_id",
        f"l.{metric} IS NOT NULL",
    ]

    if filters.get("exclude_sc_laps", True):
        conds.append("(l.track_status IS NULL OR l.track_status NOT IN ('4','5','6','7'))")
    if filters.get("exclude_pit_out_laps", True):
        conds.append("l.is_pit_out_lap = FALSE")
    if "driver_abbr" in filters:
        conds.append("d.abbreviation = :abbr")
        params["abbr"] = str(filters["driver_abbr"]).upper()
    if "compound" in filters:
        conds.append("l.compound = :compound")
        params["compound"] = str(filters["compound"]).upper()
    if "lap_min" in filters:
        conds.append("l.lap_number >= :lap_min")
        params["lap_min"] = int(filters["lap_min"])
    if "lap_max" in filters:
        conds.append("l.lap_number <= :lap_max")
        params["lap_max"] = int(filters["lap_max"])
    if "position_max" in filters:
        conds.append("l.position <= :pos_max")
        params["pos_max"] = int(filters["position_max"])

    where  = " AND ".join(conds)
    gcols  = _GROUP_SELECT.get(group_by, _GROUP_SELECT["driver"])
    val    = f"ROUND(CAST({agg.upper()}(l.{metric}) AS NUMERIC), 3)"

    sql = f"""
        SELECT {gcols}, {val} AS value
        FROM laps l
        JOIN drivers d ON d.id = l.driver_id
        WHERE {where}
        GROUP BY {gcols}
        ORDER BY value {order.upper()} NULLS LAST
        LIMIT {limit}
    """
    return sql.strip(), params


def _build_pit_query(metric: str, group_by: str, order: str, limit: int, race_id: int):
    gcols = _GROUP_SELECT_PIT.get(group_by, _GROUP_SELECT_PIT["driver"])
    if metric == "pit_count":
        val      = "COUNT(*)"
        duration = ""
    else:
        val      = "ROUND(CAST(AVG(p.stop_duration_s) AS NUMERIC), 3)"
        duration = "AND p.stop_duration_s IS NOT NULL"

    sql = f"""
        SELECT {gcols}, {val} AS value
        FROM pit_stops p
        JOIN drivers d ON d.id = p.driver_id
        WHERE p.race_id = :race_id {duration}
        GROUP BY {gcols}
        ORDER BY value {order.upper()}
        LIMIT {limit}
    """
    return sql.strip(), {"race_id": race_id}


def _build_position_change_query(order: str, limit: int, race_id: int):
    sql = f"""
        WITH start_pos AS (
            SELECT driver_id, position AS p
            FROM laps
            WHERE race_id = :race_id AND lap_number = 1 AND position IS NOT NULL
        ),
        end_pos AS (
            SELECT driver_id, position AS p
            FROM laps
            WHERE race_id = :race_id
              AND lap_number = (SELECT MAX(lap_number) FROM laps WHERE race_id = :race_id)
              AND position IS NOT NULL
        )
        SELECT d.abbreviation, d.team_name, d.team_color,
               s.p AS start_position, e.p AS end_position,
               (s.p - e.p) AS value
        FROM start_pos s
        JOIN end_pos   e ON e.driver_id = s.driver_id
        JOIN drivers   d ON d.id = s.driver_id
        ORDER BY value {order.upper()} NULLS LAST
        LIMIT {limit}
    """
    return sql.strip(), {"race_id": race_id}


def build_query(intent: dict, race_id: int) -> tuple[str, dict]:
    metric   = intent.get("metric", "lap_time_s")
    agg      = intent.get("aggregation", "avg")
    group_by = intent.get("group_by", "driver")
    filters  = intent.get("filters") or {}
    order    = intent.get("order", "asc")
    limit    = min(int(intent.get("limit") or 10), 20)

    if metric == "position_change":
        return _build_position_change_query(order, limit, race_id)
    if metric in _PIT_METRICS:
        return _build_pit_query(metric, group_by, order, limit, race_id)
    return _build_laps_query(metric, agg, group_by, filters, order, limit, race_id)


# ── Human-readable query description (transparency layer) ─────────────────────

_METRIC_NAMES = {
    "lap_time_s":         "lap time",
    "gap_to_leader_s":    "gap to leader",
    "sector1_s":          "sector 1 time",
    "sector2_s":          "sector 2 time",
    "sector3_s":          "sector 3 time",
    "tyre_life":          "tyre age",
    "position":           "race position",
    "pit_stop_duration_s":"pit stop duration",
    "pit_count":          "pit stop count",
    "position_change":    "positions gained from start to finish",
}
_AGG_NAMES = {
    "min": "Best", "max": "Highest", "avg": "Average",
    "sum": "Total", "stddev": "Consistency (std dev) of",
}
_GROUP_NAMES = {
    "driver": "per driver", "team": "per team",
    "compound": "per compound", "lap_number": "per lap",
}


def describe_intent(intent: dict) -> str:
    metric   = intent.get("metric", "lap_time_s")
    agg      = intent.get("aggregation", "avg")
    group_by = intent.get("group_by", "driver")
    filters  = intent.get("filters") or {}

    if metric == "position_change":
        return "Positions gained (start → finish), per driver"
    if metric == "pit_count":
        return f"Total pit stops {_GROUP_NAMES.get(group_by, '')}"

    parts = [
        _AGG_NAMES.get(agg, agg.capitalize()),
        _METRIC_NAMES.get(metric, metric),
        _GROUP_NAMES.get(group_by, ""),
    ]
    desc = " ".join(p for p in parts if p)

    notes = []
    if filters.get("compound"):
        notes.append(f"{filters['compound'].capitalize()} tyres only")
    if filters.get("driver_abbr"):
        notes.append(f"driver: {filters['driver_abbr'].upper()}")
    if filters.get("lap_min") or filters.get("lap_max"):
        notes.append(f"laps {filters.get('lap_min', 1)}–{filters.get('lap_max', '?')}")
    if filters.get("exclude_sc_laps", True):
        notes.append("SC laps excluded")
    if filters.get("exclude_pit_out_laps", True):
        notes.append("pit-out laps excluded")

    return desc + (" · " + ", ".join(notes) if notes else "")


# ── Answer formatter (second Claude call) ─────────────────────────────────────

def format_answer(question: str, query_desc: str, rows: list[dict],
                  client) -> str:
    if not rows:
        return "No data found — this compound or lap range may not have enough clean laps in this race."

    row_lines = []
    for i, row in enumerate(rows[:10]):
        parts = []
        for k, v in row.items():
            if v is None or k == "team_color":
                continue
            parts.append(f"{k}: {v}")
        row_lines.append(f"  {i+1}. " + ", ".join(parts))

    resp = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=180,
        messages=[{
            "role": "user",
            "content": (
                f"Question: {question}\n\n"
                f"Query ({query_desc}):\n"
                + "\n".join(row_lines)
                + "\n\nAnswer in 1-2 sentences using only these numbers. Be direct and specific."
            ),
        }],
    )
    return resp.content[0].text.strip()


# ── Endpoint ───────────────────────────────────────────────────────────────────

class AskRequest(BaseModel):
    question: str


@router.post("/ask")
def ask_race(race_id: int, body: AskRequest, db=Depends(get_db)):
    try:
        import anthropic
    except ImportError:
        raise HTTPException(503, "anthropic package not installed — run: pip install 'anthropic>=0.40.0'")

    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY not configured")

    question = body.question.strip()
    if not question:
        raise HTTPException(400, "Question is empty")

    client = anthropic.Anthropic(api_key=api_key)

    # ── Step 1: parse intent via tool use ─────────────────────────────────────
    try:
        resp = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=512,
            system=SCHEMA_CONTEXT,
            tools=[QUERY_TOOL],
            tool_choice={"type": "any"},
            messages=[{"role": "user", "content": question}],
        )
    except anthropic.APIError as e:
        raise HTTPException(502, f"Claude API error: {e}")

    # Extract tool use block
    tool_block = next((b for b in resp.content if b.type == "tool_use"), None)
    if not tool_block:
        raise HTTPException(502, "Claude did not return a structured query")

    intent: dict = tool_block.input  # type: ignore

    # Clarification path — no DB query needed
    if intent.get("clarification_needed"):
        return {
            "answer": None,
            "query_description": None,
            "rows": [],
            "clarification": intent["clarification_needed"],
        }

    # ── Step 2: validate + execute query ──────────────────────────────────────
    try:
        sql, params = build_query(intent, race_id)
    except Exception as e:
        raise HTTPException(500, f"Query build error: {e}")

    try:
        rows = query(db, sql, params)
    except Exception as e:
        raise HTTPException(500, f"Database error: {e}")

    query_desc = describe_intent(intent)

    # ── Step 3: format natural language answer ────────────────────────────────
    try:
        answer = format_answer(question, query_desc, rows, client)
    except Exception:
        # Non-fatal — fall back to showing raw rows without prose
        answer = f"Found {len(rows)} result(s). See data below."

    return {
        "answer": answer,
        "query_description": query_desc,
        "rows": rows,
        "clarification": None,
    }
