"""The same settings the Node.js server uses, read from the same files, so a rule is only ever changed in one place."""
import json
import os
from collections.abc import Mapping
from pathlib import Path

FOLDER = Path(__file__).resolve().parent.parent / "config"


def merge(base: dict, over: dict) -> dict:
    """Put one set of settings on top of another."""
    out = dict(base)
    for name, value in over.items():
        both = isinstance(value, dict) and isinstance(out.get(name), dict)
        out[name] = merge(out[name], value) if both else value
    return out


def parse(text: str):
    """Read an environment value as a number, true, false or JSON when it looks like one."""
    try:
        return json.loads(text)
    except ValueError:
        return text


def load(env: Mapping[str, str] = os.environ, folder: Path = FOLDER) -> dict:
    """config/default.json, then the shop's own file, then variables such as STOKZO__insights__show=5."""
    settings = json.loads((folder / "default.json").read_text(encoding="utf8"))
    own = Path(env.get("CONFIG_FILE") or folder / "local.json")
    if own.exists():
        settings = merge(settings, json.loads(own.read_text(encoding="utf8")))
    for name, text in env.items():
        if name.startswith("STOKZO__"):
            value = parse(text)
            for key in reversed(name.split("__")[1:]):
                value = {key: value}
            settings = merge(settings, value)
    return settings
