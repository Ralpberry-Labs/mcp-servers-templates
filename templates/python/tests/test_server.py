"""In-process tests: the Client talks to the MCPServer instance directly."""
import json
import os
import sys
from pathlib import Path

import pytest
from mcp import Client, StdioServerParameters

from notes_server import server as srv
from notes_server.store import NoteStore

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture(autouse=True)
def fresh_store(monkeypatch):
    monkeypatch.setattr(srv, "store", NoteStore())


def text_of(result) -> str:
    return "".join(block.text for block in result.content if block.type == "text")


async def test_lists_tools_with_schemas_and_annotations():
    async with Client(srv.mcp) as client:
        tools = {t.name: t for t in (await client.list_tools()).tools}
    assert set(tools) == {"add_note", "search_notes", "delete_note"}
    schema = tools["add_note"].input_schema
    assert schema["required"] == ["title", "body"]
    assert tools["search_notes"].annotations.read_only_hint is True
    assert tools["delete_note"].annotations.destructive_hint is True


async def test_add_then_search():
    async with Client(srv.mcp) as client:
        created = await client.call_tool("add_note", {"title": "Deploy", "body": "Deploy on Tuesdays", "tags": ["Ops"]})
        assert not created.is_error
        assert created.structured_content["tags"] == ["ops"]
        found = await client.call_tool("search_notes", {"query": "tuesdays"})
    items = found.structured_content["result"]  # list returns are wrapped in {"result": [...]}
    assert [n["title"] for n in items] == ["Deploy"]


async def test_validation_errors_are_tool_errors():
    async with Client(srv.mcp) as client:
        result = await client.call_tool("add_note", {"title": "  ", "body": "x"})
        assert result.is_error
        assert "title must not be empty" in text_of(result)
        missing = await client.call_tool("delete_note", {"note_id": "999"})
        assert missing.is_error


async def test_resources_and_template():
    srv.store.add("First", "hello", ["a"])
    async with Client(srv.mcp) as client:
        index = await client.read_resource("notes://index")
        assert "[1] First" in index.contents[0].text
        templates = (await client.list_resource_templates()).resource_templates
        assert any(t.uri_template == "notes://{note_id}" for t in templates)
        note = await client.read_resource("notes://1")
        assert note.contents[0].text.startswith("# First")


async def test_prompt():
    async with Client(srv.mcp) as client:
        prompts = (await client.list_prompts()).prompts
        assert [p.name for p in prompts] == ["summarize_notes"]
        got = await client.get_prompt("summarize_notes", {"topic": "deploys"})
    assert "deploys" in got.messages[0].content.text


def test_store_persistence(tmp_path):
    path = tmp_path / "notes.json"
    s = NoteStore(path)
    s.add("One", "body")
    s2 = NoteStore(path)
    assert s2.get("1").title == "One"
    assert s2.add("Two", "b").id == "2"
    assert json.loads(path.read_text())["next"] == 3


def test_store_limits():
    s = NoteStore()
    with pytest.raises(ValueError):
        s.search("x", limit=0)
    with pytest.raises(ValueError):
        s.add("t" * 201, "b")


async def test_stdio_end_to_end():
    """Launch the real server as a subprocess over stdio, like a desktop client would."""
    src = str(Path(__file__).resolve().parent.parent / "src")
    params = StdioServerParameters(
        command=sys.executable, args=["-m", "notes_server.server"],
        env={**os.environ, "PYTHONPATH": src, "LOG_LEVEL": "WARNING"},
    )
    async with Client(params) as client:
        result = await client.call_tool("add_note", {"title": "Over stdio", "body": "works"})
        assert result.structured_content["id"] == "1"
