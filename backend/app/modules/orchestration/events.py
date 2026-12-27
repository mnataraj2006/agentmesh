"""In-memory async WebSocket event broker for live workflow progress streaming."""

import asyncio
from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class WorkflowEventBroker:
    """Broadcasts ExecutionEvent dicts to WebSocket subscribers per workflow_id."""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, workflow_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._subscribers[workflow_id].add(websocket)

    async def disconnect(self, workflow_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            self._subscribers[workflow_id].discard(websocket)
            if not self._subscribers[workflow_id]:
                self._subscribers.pop(workflow_id, None)

    async def broadcast(self, workflow_id: str, event: dict[str, Any]) -> None:
        async with self._lock:
            targets = list(self._subscribers.get(workflow_id, ()))
        dead: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    self._subscribers[workflow_id].discard(ws)


event_broker = WorkflowEventBroker()
