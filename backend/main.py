from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from routers import races, laps, ask

app = FastAPI(title="F1 Viz API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(races.router)
app.include_router(laps.router)
app.include_router(ask.router)


@app.get("/health")
def health():
    return {"status": "ok"}
