"""Tests for the retrying HTTP Fetcher."""

from __future__ import annotations

import httpx
import pytest

from quranjson.http import Fetcher


def test_head_retries_transient_status(monkeypatch: pytest.MonkeyPatch) -> None:
    attempts = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(503)
        return httpx.Response(200)

    monkeypatch.setattr("time.sleep", lambda _s: None)
    client = httpx.Client(transport=httpx.MockTransport(handler))
    with Fetcher(delay=0.0, client=client) as fetcher:
        response = fetcher.head("https://example.test/probe")

    assert response.status_code == 200
    assert attempts == 2
