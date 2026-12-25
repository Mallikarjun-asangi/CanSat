#!/usr/bin/env python3
"""CanSat Ground Station Dashboard — local web server + serial/demo reader."""

from __future__ import annotations

import argparse
import json
import mimetypes
import queue
import signal
import socket
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from sources import DemoSource, SerialSource
from telemetry import CsvTelemetryLogger, TelemetryState

STATIC_DIR = Path(__file__).resolve().parent / "static"


class DashboardHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        state: TelemetryState,
        shutdown_event: threading.Event,
    ) -> None:
        self.telemetry_state = state
        self.shutdown_event = shutdown_event
        super().__init__(server_address, DashboardRequestHandler)


class DashboardRequestHandler(BaseHTTPRequestHandler):
    server: DashboardHTTPServer  # type: ignore[assignment]

    def log_message(self, format: str, *args: object) -> None:
        # Keep terminal output focused on telemetry/startup info
        return

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]

        if path == "/events":
            self._handle_sse()
            return

        if path == "/api/snapshot":
            self._send_json(self.server.telemetry_state.snapshot())
            return

        if path == "/":
            self._serve_static("index.html")
            return

        rel = path.lstrip("/")
        if rel in {"styles.css", "app.js", "index.html", "cansat_model.json", "earth_texture.jpg"}:
            self._serve_static(rel)
            return

        self.send_error(HTTPStatus.NOT_FOUND, "Not Found")

    def _serve_static(self, filename: str) -> None:
        target = (STATIC_DIR / filename).resolve()
        if not target.is_file() or target.parent != STATIC_DIR.resolve():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        data = target.read_bytes()
        ctype, _ = mimetypes.guess_type(str(target))
        if ctype is None:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype = f"{ctype}; charset=utf-8"

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_json(self, payload: dict[str, object]) -> None:
        data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _handle_sse(self) -> None:
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        state = self.server.telemetry_state
        sub_queue = state.subscribe()
        try:
            # Send full initial snapshot immediately
            snap_json = json.dumps(state.snapshot(), separators=(",", ":"))
            self._write_sse("snapshot", snap_json)

            while not self.server.shutdown_event.is_set():
                try:
                    msg = sub_queue.get(timeout=0.5)
                    self._write_sse("message", msg)
                except queue.Empty:
                    hb = json.dumps(state.heartbeat_payload(), separators=(",", ":"))
                    self._write_sse("message", hb)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            state.unsubscribe(sub_queue)

    def _write_sse(self, event_name: str, data: str) -> None:
        chunk = f"event: {event_name}\ndata: {data}\n\n".encode("utf-8")
        self.wfile.write(chunk)
        self.wfile.flush()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="CanSat Ground Station Live Telemetry Dashboard",
    )
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Run simulated 500 m drop (~9 m/s, ~8%% lost packets) with no hardware",
    )
    parser.add_argument(
        "--port",
        default="/dev/ttyACM0",
        help="USB serial device path (default: /dev/ttyACM0)",
    )
    parser.add_argument(
        "--baud",
        type=int,
        default=115200,
        help="Serial baud rate (default: 115200)",
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="HTTP server bind address (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--http-port",
        type=int,
        default=8080,
        help="HTTP server port (default: 8080)",
    )
    parser.add_argument(
        "--log-dir",
        default="logs",
        help="Directory for timestamped CSV logs (default: logs)",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not open the dashboard automatically in a browser",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    log_dir = Path(args.log_dir)
    prefix = "cansat_demo" if args.demo else "cansat"
    logger = CsvTelemetryLogger(log_dir=log_dir, prefix=prefix)

    source_label = "DEMO MODE" if args.demo else f"SERIAL {args.port}"
    state = TelemetryState(logger=logger, source_label=source_label)

    source: SerialSource | DemoSource
    if args.demo:
        source = DemoSource(state)
    else:
        source = SerialSource(state, port=args.port, baudrate=args.baud)

    shutdown_event = threading.Event()
    server = DashboardHTTPServer((args.host, args.http_port), state, shutdown_event)
    url = f"http://{args.host}:{args.http_port}"

    def _request_shutdown(signum: int, _frame: object) -> None:
        shutdown_event.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _request_shutdown)
    signal.signal(signal.SIGTERM, _request_shutdown)

    source.start()

    print("==========================================")
    print("  CanSat Ground Station Dashboard")
    print("==========================================")
    print(f"  Mode      : {source_label}")
    print(f"  Dashboard : {url}")
    print(f"  CSV Log   : {logger.path.resolve()}")
    print("  Press Ctrl+C to stop.")
    print("==========================================", flush=True)

    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        shutdown_event.set()
        source.stop()
        server.server_close()
        logger.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
