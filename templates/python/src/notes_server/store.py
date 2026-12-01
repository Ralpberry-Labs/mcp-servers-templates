"""Business logic, kept free of MCP so it is easy to unit test."""
from __future__ import annotations

import json
import os
import threading
from dataclasses import asdict, dataclass
from pathlib import Path

MAX_TITLE = 200
MAX_BODY = 20_000


@dataclass
class Note:
    id: str
    title: str
    body: str
    tags: list[str]


class NoteStore:
    """Thread-safe note store, optionally persisted to a JSON file."""

    def __init__(self, path: str | os.PathLike | None = None):
        self._path = Path(path) if path else None
        self._lock = threading.Lock()
        self._notes: dict[str, Note] = {}
        self._next = 1
        if self._path and self._path.exists():
            data = json.loads(self._path.read_text(encoding="utf-8"))
            for raw in data.get("notes", []):
                note = Note(**raw)
                self._notes[note.id] = note
            self._next = data.get("next", len(self._notes) + 1)

    def add(self, title: str, body: str, tags: list[str] | None = None) -> Note:
        title, body = title.strip(), body.strip()
        if not title:
            raise ValueError("title must not be empty")
        if len(title) > MAX_TITLE:
            raise ValueError(f"title is longer than {MAX_TITLE} characters")
        if len(body) > MAX_BODY:
            raise ValueError(f"body is longer than {MAX_BODY} characters")
        clean_tags = sorted({t.strip().lower() for t in (tags or []) if t.strip()})
        with self._lock:
            note = Note(id=str(self._next), title=title, body=body, tags=clean_tags)
            self._notes[note.id] = note
            self._next += 1
            self._save()
        return note

    def get(self, note_id: str) -> Note | None:
        return self._notes.get(note_id)

    def search(self, query: str, limit: int = 5, tag: str | None = None) -> list[Note]:
        if limit < 1 or limit > 50:
            raise ValueError("limit must be between 1 and 50")
        words = [w for w in query.lower().split() if w]
        results = []
        for note in self._notes.values():
            if tag and tag.lower() not in note.tags:
                continue
            haystack = f"{note.title} {note.body}".lower()
            score = sum(haystack.count(w) for w in words) if words else 1
            if score:
                results.append((score, int(note.id), note))
        results.sort(key=lambda r: (-r[0], r[1]))
        return [n for _, _, n in results[:limit]]

    def delete(self, note_id: str) -> bool:
        with self._lock:
            removed = self._notes.pop(note_id, None) is not None
            if removed:
                self._save()
        return removed

    def all(self) -> list[Note]:
        return list(self._notes.values())

    def _save(self) -> None:
        if not self._path:
            return
        tmp = self._path.with_suffix(".tmp")
        payload = {"next": self._next, "notes": [asdict(n) for n in self._notes.values()]}
        tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        tmp.replace(self._path)
