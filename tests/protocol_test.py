"""Start the server over stdio and check the tool list and annotations. No InDesign needed:
no tool that reaches InDesign is called. Usage: uv run python tests/protocol_test.py"""
import asyncio
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

SERVER = Path(__file__).resolve().parent.parent / "server" / "server.py"
EXPECTED = {"list_open_documents": True, "list_pasteboard_objects": True, "save_cleaned_copy": False}


async def main():
    async with stdio_client(StdioServerParameters(command=sys.executable, args=[str(SERVER)])) as (r, w):
        async with ClientSession(r, w) as session:
            await session.initialize()
            tools = {t.name: t for t in (await session.list_tools()).tools}
            assert tools.keys() == EXPECTED.keys(), tools.keys()
            for name, read_only in EXPECTED.items():
                d = tools[name].model_dump(by_alias=True)
                a = d["annotations"]
                assert d["title"] or a["title"], name
                assert a["readOnlyHint"] is read_only and a["destructiveHint"] is False and a["openWorldHint"] is False, (name, a)
            schema = tools["save_cleaned_copy"].model_dump(by_alias=True)["inputSchema"]
            assert set(schema["required"]) == {"object_ids", "list_code"}, schema["required"]
            # Bad arguments must be refused before InDesign is reached.
            for bad in ({}, {"object_ids": [], "list_code": "x"}, {"object_ids": [1]}):
                res = (await session.call_tool("save_cleaned_copy", bad)).model_dump(by_alias=True)
                assert res["isError"], (bad, res)
    print("protocol ok:", ", ".join(EXPECTED))


asyncio.run(main())
