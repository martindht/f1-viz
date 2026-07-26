import { useState, useRef } from "react";
import { api } from "../api/client";
import type { AskResult } from "../types";

interface Props {
  raceId: number;
  raceName: string;
}

const EXAMPLES = [
  "Who had the fastest lap?",
  "Which driver was most consistent on mediums?",
  "Who gained the most positions?",
  "Who had the shortest pit stop?",
  "Which team had the best average pace?",
  "Who pitted the most times?",
  "What was the average gap to the leader in the final 10 laps?",
  "Who had the best sector 2 time?",
];

function RowTable({ rows }: { rows: Record<string, string | number | null>[] }) {
  if (!rows.length) return null;
  const keys = Object.keys(rows[0]).filter(k => k !== "team_color");
  return (
    <div style={{ overflowX: "auto", marginTop: 12 }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
        <thead>
          <tr>
            {keys.map(k => (
              <th key={k} style={{
                textAlign: "left", padding: "5px 10px",
                color: "var(--text-muted)", fontWeight: 700,
                letterSpacing: "0.06em", fontSize: 9,
                borderBottom: "1px solid var(--border)",
              }}>
                {k.replace(/_/g, " ").toUpperCase()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const color = row.team_color as string | null;
            return (
              <tr key={i} style={{ background: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.02)" }}>
                {keys.map(k => (
                  <td key={k} style={{
                    padding: "5px 10px",
                    borderBottom: "1px solid var(--border-sub)",
                    fontVariantNumeric: "tabular-nums",
                    color: k === "abbreviation" && color ? color : "var(--text)",
                    fontWeight: k === "abbreviation" ? 700 : 400,
                  }}>
                    {row[k] ?? "—"}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function AskRace({ raceId, raceName }: Props) {
  const [question,  setQuestion]  = useState("");
  const [loading,   setLoading]   = useState(false);
  const [result,    setResult]    = useState<AskResult | null>(null);
  const [error,     setError]     = useState<string | null>(null);
  const [showData,  setShowData]  = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setResult(null);
    setError(null);
    setShowData(false);
    try {
      const res = await api.ask(raceId, trimmed);
      setResult(res);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const handleExample = (ex: string) => {
    setQuestion(ex);
    submit(ex);
    inputRef.current?.focus();
  };

  return (
    <div style={{ maxWidth: 760, margin: "0 auto" }}>

      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <h2 style={{ fontSize: 20, marginBottom: 6 }}>Ask the Race</h2>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6 }}>
          Ask anything about {raceName}. Every answer is grounded in actual lap data — no hallucinated stats.
        </p>
      </div>

      {/* Input */}
      <div style={{
        display: "flex", gap: 8,
        background: "var(--surface2)",
        border: "1px solid var(--border)",
        borderRadius: 10, padding: "4px 4px 4px 14px",
        transition: "border-color 0.15s",
      }}>
        <input
          ref={inputRef}
          value={question}
          onChange={e => setQuestion(e.target.value)}
          onKeyDown={e => e.key === "Enter" && submit(question)}
          placeholder="Who had the fastest lap? Which driver was most consistent on softs?"
          style={{
            flex: 1, background: "none", border: "none", outline: "none",
            color: "var(--text)", fontSize: 14, padding: "8px 0",
            fontFamily: "inherit",
          }}
        />
        <button
          onClick={() => submit(question)}
          disabled={!question.trim() || loading}
          style={{ padding: "8px 18px", fontSize: 13, flexShrink: 0 }}
        >
          {loading ? "…" : "Ask"}
        </button>
      </div>

      {/* Example chips */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
        {EXAMPLES.map(ex => (
          <button
            key={ex}
            onClick={() => handleExample(ex)}
            disabled={loading}
            style={{
              background: "var(--surface2)", color: "var(--text-muted)",
              border: "1px solid var(--border)", borderRadius: 20,
              padding: "4px 12px", fontSize: 11, fontWeight: 400,
            }}
          >
            {ex}
          </button>
        ))}
      </div>

      {/* Loading skeleton */}
      {loading && (
        <div style={{
          marginTop: 28, padding: "24px 20px",
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: 10,
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--text-muted)", fontSize: 13 }}>
            <div style={{
              width: 16, height: 16, borderRadius: "50%",
              border: "2px solid var(--accent)", borderTopColor: "transparent",
              animation: "spin 0.8s linear infinite",
            }} />
            Querying race data…
          </div>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div style={{
          marginTop: 28, padding: "16px 20px",
          background: "rgba(232,0,45,0.06)", border: "1px solid rgba(232,0,45,0.2)",
          borderRadius: 10, fontSize: 13, color: "var(--accent)",
        }}>
          {error}
        </div>
      )}

      {/* Clarification needed */}
      {result?.clarification && !loading && (
        <div style={{
          marginTop: 28, padding: "20px 24px",
          background: "rgba(255,135,0,0.05)", border: "1px solid rgba(255,135,0,0.2)",
          borderRadius: 10,
        }}>
          <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", color: "#ff8700", marginBottom: 8 }}>
            NEEDS CLARIFICATION
          </div>
          <div style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.6 }}>
            {result.clarification}
          </div>
        </div>
      )}

      {/* Answer */}
      {result?.answer && !loading && (
        <div style={{
          marginTop: 28,
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: 10, overflow: "hidden",
        }}>
          {/* Answer text */}
          <div style={{ padding: "22px 24px 16px" }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", color: "var(--text-muted)", marginBottom: 10 }}>
              ANSWER
            </div>
            <p style={{ fontSize: 16, lineHeight: 1.65, color: "var(--text)", margin: 0 }}>
              {result.answer}
            </p>
          </div>

          {/* Query description (transparency) */}
          {result.query_description && (
            <div style={{
              padding: "10px 24px",
              borderTop: "1px solid var(--border-sub)",
              background: "rgba(255,255,255,0.015)",
              display: "flex", alignItems: "center", gap: 8,
            }}>
              <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", color: "var(--text-dim)", flexShrink: 0 }}>
                QUERY
              </span>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {result.query_description}
              </span>
            </div>
          )}

          {/* Raw data toggle */}
          {result.rows.length > 0 && (
            <div style={{ borderTop: "1px solid var(--border-sub)" }}>
              <button
                onClick={() => setShowData(s => !s)}
                style={{
                  width: "100%", background: "none", border: "none",
                  color: "var(--text-muted)", fontSize: 11, padding: "10px 24px",
                  textAlign: "left", cursor: "pointer", display: "flex",
                  alignItems: "center", gap: 6,
                }}
              >
                <span style={{ fontSize: 10 }}>{showData ? "▼" : "▶"}</span>
                Raw data ({result.rows.length} row{result.rows.length !== 1 ? "s" : ""})
              </button>
              {showData && (
                <div style={{ padding: "0 24px 16px" }}>
                  <RowTable rows={result.rows} />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Spin keyframe injected inline */}
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
