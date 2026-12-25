"""Background telemetry data sources: USB serial (with auto-retry) and demo simulator."""

from __future__ import annotations

import math
import os
import random
import threading
import time
from typing import Callable

from telemetry import TelemetryState, format_packet_line

try:
    import serial  # type: ignore[import-untyped]
except ImportError:  # pragma: no cover - handled cleanly at runtime if pyserial is missing
    serial = None


class SerialSource:
    """Reads telemetry lines from a USB serial port in a daemon thread with auto-reconnect."""

    def __init__(
        self,
        state: TelemetryState,
        port: str = "/dev/ttyACM0",
        baudrate: int = 115200,
        retry_interval_s: float = 1.0,
    ) -> None:
        self._state = state
        self._port = port
        self._baudrate = baudrate
        self._retry_interval_s = retry_interval_s
        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._run, name="serial-reader", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread.is_alive():
            self._thread.join(timeout=2.0)

    def _run(self) -> None:
        if serial is None:
            self._state.set_source_status("ERROR", "pyserial is not installed (run: sudo apt install python3-serial)")
            return

        while not self._stop_event.is_set():
            ser = None
            try:
                self._state.set_source_status("CONNECTING", f"Opening {self._port} @ {self._baudrate}")
                ser = serial.Serial(
                    port=self._port,
                    baudrate=self._baudrate,
                    timeout=0.5,
                )
                self._state.set_source_status("CONNECTED", f"{self._port} @ {self._baudrate}")

                while not self._stop_event.is_set():
                    raw = ser.readline()
                    if raw:
                        line = raw.decode("utf-8", errors="replace")
                        stripped = line.strip()
                        if stripped.startswith("#"):
                            if stripped.startswith("# TX:"):
                                self._state.set_source_status(
                                    "CONNECTED",
                                    f"{self._port}: CanSat TX plugged in (plug Ground Station Pico instead)",
                                )
                            else:
                                self._state.set_source_status(
                                    "CONNECTED",
                                    f"{self._port}: {stripped.lstrip('#').strip()[:60]}",
                                )
                        self._state.process_line(line)
                    elif not os.path.exists(self._port):
                        # USB ACM device disappeared without raising immediately
                        raise OSError(f"Device disconnected: {self._port}")
            except Exception as exc:
                if self._stop_event.is_set():
                    break
                self._state.set_source_status("RECONNECTING", f"{self._port}: {exc}")
                self._stop_event.wait(self._retry_interval_s)
            finally:
                if ser is not None:
                    try:
                        ser.close()
                    except Exception:
                        pass


class DemoSource:
    """Simulates a 500 m CanSat drop at ~9 m/s with ~8% lost packets through the real parser."""

    def __init__(
        self,
        state: TelemetryState,
        *,
        interval_s: float = 1.0,
        loss_rate: float = 0.08,
        seed: int | None = None,
        on_line: Callable[[str], None] | None = None,
    ) -> None:
        self._state = state
        self._interval_s = interval_s
        self._loss_rate = loss_rate
        self._rng = random.Random(seed)
        self._on_line = on_line
        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._run, name="demo-simulator", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread.is_alive():
            self._thread.join(timeout=2.0)

    def _emit(self, line: str) -> None:
        if self._on_line is not None:
            self._on_line(line)
        self._state.process_line(line)

    def _run(self) -> None:
        self._state.set_source_status("DEMO", "Simulated 500 m drop (~9 m/s, ~8% packet loss)")
        self._emit("# ground station receiver ready (demo mode)")

        pid = 0
        t = 0.0
        alt = 500.0
        # Belagavi, Karnataka, India (15.8497° N, 74.4977° E, ~760 m ASL)
        base_lat = 15.849700
        base_lon = 74.497700
        lat = base_lat
        lon = base_lon
        batt = 3.94
        landed_time = 0.0
        rest_roll = 64.0
        rest_pitch = -18.0

        while not self._stop_event.is_set():
            tick_start = time.monotonic()
            pid += 1
            t += 1.0

            if alt > 0.4:
                # Parachute descent around 9 m/s with gentle gust variation
                drop_step = 9.0 + self._rng.uniform(-0.45, 0.45)
                alt = max(0.3 + self._rng.uniform(-0.1, 0.1), alt - drop_step)
                # Wind drift NE during descent
                lat += 0.000018 + self._rng.uniform(-0.000003, 0.000003)
                lon += 0.000024 + self._rng.uniform(-0.000003, 0.000003)
                # Pendulum sway under parachute
                roll = 18.0 * math.sin(t * 0.55) + self._rng.uniform(-2.5, 2.5)
                pitch = 14.0 * math.cos(t * 0.42 + 0.5) + self._rng.uniform(-2.0, 2.0)
                rssi = int(round(-74 - (500.0 - alt) * 0.032 + self._rng.uniform(-2.0, 2.0)))
            else:
                landed_time += 1.0
                alt = 0.3 + self._rng.uniform(-0.08, 0.08)
                # Settle onto side after touchdown
                blend = min(1.0, landed_time / 2.5)
                roll = rest_roll * blend + self._rng.uniform(-0.4, 0.4)
                pitch = rest_pitch * blend + self._rng.uniform(-0.4, 0.4)
                rssi = int(round(-91 + self._rng.uniform(-2.0, 2.0)))

            # Realistic atmosphere along 500 m profile
            temp = 27.6 - (alt / 500.0) * 3.3 + self._rng.uniform(-0.1, 0.1)
            pres = 1013.25 * ((1.0 - 2.25577e-5 * max(0.0, alt)) ** 5.25588) + self._rng.uniform(-0.15, 0.15)
            hum = max(0.0, min(100.0, 61.0 - (alt / 500.0) * 5.0 + self._rng.uniform(-0.8, 0.8)))

            # First 3 packets simulate no GPS fix yet (0.0, 0.0) so map stays empty until real fix
            if pid <= 3:
                pkt_lat, pkt_lon, sats = 0.0, 0.0, 2
            else:
                pkt_lat = lat + self._rng.uniform(-0.000004, 0.000004)
                pkt_lon = lon + self._rng.uniform(-0.000004, 0.000004)
                sats = 8 if alt > 15.0 else 7

            batt = max(3.65, batt - 0.0008 + self._rng.uniform(-0.003, 0.003))

            # Simulate ~8% lost packets (always send the first packet so UI wakes immediately)
            if pid > 1 and self._rng.random() < self._loss_rate:
                pass  # Packet dropped -> next received packet reveals pid gap
            else:
                line = format_packet_line(
                    pid=pid,
                    t=t,
                    alt=alt,
                    temp=temp,
                    pres=pres,
                    hum=hum,
                    lat=pkt_lat,
                    lon=pkt_lon,
                    sats=sats,
                    roll=roll,
                    pitch=pitch,
                    batt=batt,
                    rssi=rssi,
                )
                self._emit(line)

            elapsed = time.monotonic() - tick_start
            wait_s = max(0.0, self._interval_s - elapsed)
            if wait_s > 0:
                self._stop_event.wait(wait_s)
