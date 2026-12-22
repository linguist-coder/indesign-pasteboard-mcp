"""MCP server: list InDesign pasteboard objects and save a copy without the chosen ones. Windows, stdio.

Each tool runs tools.jsx in the InDesign that is already running, over COM.
"""
import json
import os
from pathlib import Path
from typing import Annotated

import pythoncom
import win32com.client
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

TOOLS = (Path(__file__).resolve().parent / "tools.jsx").read_text(encoding="ascii")
JAVASCRIPT = 1246973031
PROGID = os.environ.get("INDESIGN_PROGID", "InDesign.Application")

READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)
# Writes one new file. It never edits the original and never overwrites a file.
NEW_FILE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False)

Document = Annotated[str, Field(description=(
    "Name of an open document, or the full path of an .indd file. Leave empty when only one document "
    "is open. A file that is not open is opened without a window and closed without saving."))]

server = MCPServer("indesign-pasteboard-mcp")


def execute(source):
    """Run ExtendScript in InDesign and return its string result."""
    pythoncom.CoInitialize()
    try:
        return win32com.client.Dispatch(PROGID).DoScript(source, JAVASCRIPT)
    except pythoncom.com_error as e:
        raise ToolError(f"InDesign did not answer. Start InDesign, close any open dialog and try again. ({e})") from e
    finally:
        pythoncom.CoUninitialize()


def run(action, **args):
    args["action"] = action
    reply = json.loads(execute("var ARGS = " + json.dumps(args, ensure_ascii=True) + ";\n" + TOOLS))
    if not reply["ok"]:
        raise ToolError(reply["error"])
    return reply["data"]


@server.tool(title="List open InDesign documents", annotations=READ_ONLY)
def list_open_documents() -> list:
    """Documents open in InDesign: name, path, whether they have unsaved changes, page count."""
    return run("list_documents")


@server.tool(title="List pasteboard objects", annotations=READ_ONLY)
def list_pasteboard_objects(document: Document = "") -> dict:
    """List the objects that lie on the pasteboard, off every page: id, type, position, layer, text
    excerpt, linked files. can_delete is false for objects that save_cleaned_copy refuses, with the
    reason in kept_because. Also returns list_code, which save_cleaned_copy needs. Changes nothing."""
    return run("list", document=document)


@server.tool(title="Save a copy without the chosen pasteboard objects", annotations=NEW_FILE)
def save_cleaned_copy(
    object_ids: Annotated[list[int], Field(min_length=1, description="ids from list_pasteboard_objects that the user agreed to delete. All must have can_delete true.")],
    list_code: Annotated[str, Field(description="list_code from the list the user saw. The call is refused if the pasteboard changed since.")],
    document: Document = "",
    output_path: Annotated[str, Field(description="Full path of the new .indd. Empty writes <name>-pasteboard-cleaned.indd next to the original.")] = "",
) -> dict:
    """Save a copy of the document and delete the given pasteboard objects from the copy. Call it only
    after the user has seen the list and agreed to the objects. The original is not edited, and an
    existing file is never overwritten. The copy includes unsaved changes of an open document. If
    anything else in the copy moves or disappears, the copy is discarded and the call fails."""
    return run("clean_copy", document=document, object_ids=object_ids, list_code=list_code, output_path=output_path)


if __name__ == "__main__":
    server.run("stdio")
