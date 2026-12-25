"""Starts the service: python3 -m advice. Settings: ADVICE_DATABASE_URL, ADVICE_KEY, and optionally ADVICE_PORT and ADVICE_HOST."""
import os

import uvicorn

from advice.app import create_app
from advice.settings import load

if __name__ == "__main__":
    advice = load()["advice"]
    uvicorn.run(
        create_app(),
        host=os.environ.get("ADVICE_HOST", advice["host"]),
        port=int(os.environ.get("ADVICE_PORT", advice["port"])),
        log_config=None,
        access_log=False,
        server_header=False,
    )
