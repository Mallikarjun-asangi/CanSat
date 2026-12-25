"""CanSat telemetry packet parsing, flight state tracking, and CSV logging."""

from __future__ import annotations

import csv
import math
import queue
import random
import re
import threading
import time
from collections import deque
from dataclasses import asdict, dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

# Matches: <body>*<decimal_checksum>|<signed_integer_rssi>
_PACKET_LINE_RE = re.compile(r"^([^*|]+)\*(\d+)\|(-?\d+)$")

CSV_COLUMNS = [
    "received_at",
    "pid",
    "t",
    "alt",
    "temp",
    "pres",
    "hum",
    "lat",
    "lon",
    "sats",
    "roll",
    "pitch",
    "batt",
    "rssi",
]

NO_SIGNAL_TIMEOUT_S = 3.0
BATTERY_WARN_V = 3.5
DESCENT_SMOOTH_WINDOW = 5
LANDED_PEAK_ALT_M = 20.0
LANDED_MAX_ALT_M = 5.0
LANDED_STILL_SECONDS = 10.0
LANDED_ALT_SPREAD_M = 1.0
LANDED_MAX_RATE_MPS = 0.5
MOTION_THRESHOLD_MPS = 0.5
MAX_HISTORY_POINTS = 3600  # 1 hour at 1 Hz


@dataclass(frozen=True)
class TelemetryPacket:
    pid: int
    t: float
    alt: float
    temp: float
    pres: float
    hum: float
    lat: float
    lon: float
    sats: int
    roll: float
    pitch: float
    batt: float
    rssi: int
    received_at: str
    rx_mono: float


def compute_checksum(body: str) -> int:
    """Compute XOR of every character in body, returned as an integer."""
    checksum = 0
    for ch in body:
        checksum ^= ord(ch)
    return checksum


def format_packet_line(
    pid: int,
    t: float,
    alt: float,
    temp: float,
    pres: float,
    hum: float,
    lat: float,
    lon: float,
    sats: int,
    roll: float,
    pitch: float,
    batt: float,
    rssi: int,
) -> str:
    """Format telemetry fields into the exact wire format: body*CHECKSUM|RSSI."""
    body = (
        f"{pid},{t:.1f},{alt:.1f},{temp:.1f},{pres:.1f},{hum:.0f},"
        f"{lat:.6f},{lon:.6f},{sats},{roll:.1f},{pitch:.1f},{batt:.2f}"
    )
    cs = compute_checksum(body)
    return f"{body}*{cs}|{rssi}"


def parse_packet_line(
    raw_line: str,
    *,
    received_at: str | None = None,
    rx_mono: float | None = None,
) -> tuple[str, TelemetryPacket | None]:
    """Parse one serial line.

    Returns:
        ("ok", TelemetryPacket) - valid packet
        ("bad", None)           - packet line with invalid checksum or corrupt fields
        ("ignore", None)        - blank line, '#' comment, or non-packet line
    """
    line = raw_line.strip()
    if not line or line.startswith("#"):
        return ("ignore", None)

    match = _PACKET_LINE_RE.match(line)
    if not match:
        return ("ignore", None)

    body, checksum_str, rssi_str = match.groups()
    expected_cs = compute_checksum(body)
    try:
        given_cs = int(checksum_str)
        rssi = int(rssi_str)
    except ValueError:
        return ("bad", None)

    if given_cs != expected_cs:
        return ("bad", None)

    parts = body.split(",")
    if len(parts) != 12:
        return ("bad", None)

    try:
        pid = int(parts[0])
        t = float(parts[1])
        alt = float(parts[2])
        temp = float(parts[3])
        pres = float(parts[4])
        hum = float(parts[5])
        lat = float(parts[6])
        lon = float(parts[7])
        sats = int(float(parts[8]))
        roll = float(parts[9])
        pitch = float(parts[10])
        batt = float(parts[11])
    except ValueError:
        return ("bad", None)

    floats = (t, alt, temp, pres, hum, lat, lon, roll, pitch, batt)
    if any(not math.isfinite(v) for v in floats):
        return ("bad", None)

    now_iso = received_at if received_at is not None else datetime.now().isoformat(timespec="milliseconds")
    now_mono = rx_mono if rx_mono is not None else time.monotonic()

    packet = TelemetryPacket(
        pid=pid,
        t=t,
        alt=alt,
        temp=temp,
        pres=pres,
        hum=hum,
        lat=lat,
        lon=lon,
        sats=sats,
        roll=roll,
        pitch=pitch,
        batt=batt,
        rssi=rssi,
        received_at=now_iso,
        rx_mono=now_mono,
    )
    return ("ok", packet)


class CsvTelemetryLogger:
    """Logs every valid packet immediately to a timestamped CSV file."""

    def __init__(self, log_dir: Path, prefix: str = "cansat") -> None:
        log_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.path = log_dir / f"{prefix}_{stamp}.csv"
        self._file = self.path.open("w", newline="", encoding="utf-8")
        self._writer = csv.DictWriter(self._file, fieldnames=CSV_COLUMNS)
        self._writer.writeheader()
        self._file.flush()

    def write(self, packet: TelemetryPacket) -> None:
        self._writer.writerow(
            {
                "received_at": packet.received_at,
                "pid": packet.pid,
                "t": packet.t,
                "alt": packet.alt,
                "temp": packet.temp,
                "pres": packet.pres,
                "hum": packet.hum,
                "lat": packet.lat,
                "lon": packet.lon,
                "sats": packet.sats,
                "roll": packet.roll,
                "pitch": packet.pitch,
                "batt": packet.batt,
                "rssi": packet.rssi,
            }
        )
        self._file.flush()

    def close(self) -> None:
        if not self._file.closed:
            self._file.close()


class TelemetryState:
    """Thread-safe container for live telemetry, derived metrics, history, and SSE subscribers."""

    def __init__(self, logger: CsvTelemetryLogger | None = None, source_label: str = "") -> None:
        self._lock = threading.Lock()
        self._logger = logger
        self._source_label = source_label
        self._source_status = "CONNECTING"
        self._source_detail = ""

        self._latest: TelemetryPacket | None = None
        self._last_rx_mono: float | None = None
        self._last_pid: int | None = None

        self._packets_received = 0
        self._packets_lost = 0
        self._bad_packets = 0
        self._max_alt: float | None = None
        self._reached_20m = False
        self._descent_rate = 0.0
        self._flight_status = "WAITING FOR DATA"

        # Simulated Belagavi, Karnataka ambient CO2 random-walk state (~438 ppm urban baseline)
        self._co2_rng = random.Random()
        self._co2_drift = 0.0
        self._co2_ppm = 438.0
        self._first_fix: tuple[float, float] | None = None
        self._rx_times: deque[float] = deque(maxlen=15)

        # Recent (t, alt, rx_mono) samples for smoothed descent rate and landed stillness check
        self._rate_window: deque[tuple[float, float]] = deque(maxlen=DESCENT_SMOOTH_WINDOW)
        self._still_window: deque[tuple[float, float]] = deque()

        # History for charts and GPS track
        self._history: deque[dict[str, Any]] = deque(maxlen=MAX_HISTORY_POINTS)
        self._gps_track: deque[dict[str, float]] = deque(maxlen=MAX_HISTORY_POINTS)

        self._subscribers: set[queue.Queue[str]] = set()

    @property
    def log_path(self) -> str:
        return str(self._logger.path) if self._logger else ""

    def set_source_status(self, status: str, detail: str = "") -> None:
        with self._lock:
            changed = (status != self._source_status) or (detail != self._source_detail)
            self._source_status = status
            self._source_detail = detail
            if changed:
                self._notify_locked({"type": "status", "source_status": status, "source_detail": detail})

    def process_line(
        self,
        raw_line: str,
        *,
        received_at: str | None = None,
        rx_mono: float | None = None,
    ) -> str:
        """Process one raw line from serial or demo generator. Returns 'ok', 'bad', or 'ignore'."""
        status, packet = parse_packet_line(raw_line, received_at=received_at, rx_mono=rx_mono)
        if status == "ignore":
            return "ignore"

        with self._lock:
            if status == "bad" or packet is None:
                self._bad_packets += 1
                self._notify_locked({"type": "bad_packet", "summary": self._build_summary_locked()})
                return "bad"

            self._packets_received += 1
            if self._last_pid is not None and packet.pid > self._last_pid + 1:
                self._packets_lost += packet.pid - self._last_pid - 1
            self._last_pid = packet.pid

            self._latest = packet
            self._last_rx_mono = packet.rx_mono
            self._rx_times.append(packet.rx_mono)

            if self._max_alt is None or packet.alt > self._max_alt:
                self._max_alt = packet.alt
            if self._max_alt > LANDED_PEAK_ALT_M:
                self._reached_20m = True

            # Smoothed descent rate over last ~5 packets (positive = descending)
            if self._rate_window and packet.t < self._rate_window[-1][0]:
                self._rate_window.clear()
            self._rate_window.append((packet.t, packet.alt))
            self._descent_rate = self._compute_descent_rate_locked()

            # Track stillness window for landing detection
            self._update_flight_status_locked(packet)

            # Derived atmospheric metrics from real BME280 (temp, pres, hum)
            dew_point = self._compute_dew_point(packet.temp, packet.hum)
            air_density = self._compute_air_density(packet.temp, packet.pres, packet.hum)

            # Realistic simulated CO2 for Belagavi, Karnataka (~432-455 ppm ground, gently lower with alt)
            co2_ppm = self._step_belagavi_co2_locked(packet.t, packet.alt)

            point = {
                "pid": packet.pid,
                "t": packet.t,
                "alt": packet.alt,
                "descent_rate": round(self._descent_rate, 2),
                "temp": packet.temp,
                "dew_point": round(dew_point, 1) if dew_point is not None else None,
                "pres": packet.pres,
                "hum": packet.hum,
                "air_density": round(air_density, 3) if air_density is not None else None,
                "co2": round(co2_ppm, 1),
                "roll": packet.roll,
                "pitch": packet.pitch,
                "batt": packet.batt,
                "rssi": packet.rssi,
            }
            self._history.append(point)

            gps_point: dict[str, float] | None = None
            if not (packet.lat == 0.0 and packet.lon == 0.0):
                if self._first_fix is None:
                    self._first_fix = (packet.lat, packet.lon)
                gps_point = {"lat": packet.lat, "lon": packet.lon, "alt": packet.alt, "t": packet.t}
                self._gps_track.append(gps_point)

            if self._logger is not None:
                self._logger.write(packet)

            self._notify_locked(
                {
                    "type": "packet",
                    "summary": self._build_summary_locked(now_mono=packet.rx_mono),
                    "point": point,
                    "gps_point": gps_point,
                }
            )
            return "ok"

    def _compute_descent_rate_locked(self) -> float:
        """Compute smoothed descent rate (m/s, positive when descending) via least-squares slope."""
        n = len(self._rate_window)
        if n < 2:
            return 0.0

        ts = [p[0] for p in self._rate_window]
        alts = [p[1] for p in self._rate_window]
        # Guard against non-monotonic timestamps (e.g., CanSat reboot)
        if ts[-1] <= ts[0]:
            return 0.0

        mean_t = sum(ts) / n
        mean_a = sum(alts) / n
        num = sum((t - mean_t) * (a - mean_a) for t, a in zip(ts, alts))
        den = sum((t - mean_t) ** 2 for t in ts)
        if den <= 1e-9:
            return 0.0
        slope = num / den  # d(alt)/dt (positive when ascending)
        return -slope  # positive when descending

    def _update_flight_status_locked(self, packet: TelemetryPacket) -> None:
        # Maintain recent altitude samples while below 5 m to check 10 s stillness
        if packet.alt < LANDED_MAX_ALT_M:
            # Handle CanSat timestamp reset cleanly
            if self._still_window and packet.t < self._still_window[-1][0]:
                self._still_window.clear()
            self._still_window.append((packet.t, packet.alt))
            # Keep slightly more than 10s so we know when span >= 10s
            while len(self._still_window) > 2 and (packet.t - self._still_window[1][0]) >= LANDED_STILL_SECONDS:
                self._still_window.popleft()
        else:
            self._still_window.clear()

        is_landed = False
        if self._reached_20m and packet.alt < LANDED_MAX_ALT_M and len(self._still_window) >= 2:
            span = self._still_window[-1][0] - self._still_window[0][0]
            if span >= LANDED_STILL_SECONDS:
                alts = [a for _, a in self._still_window]
                if (max(alts) - min(alts)) <= LANDED_ALT_SPREAD_M and abs(self._descent_rate) <= LANDED_MAX_RATE_MPS:
                    is_landed = True

        if is_landed:
            self._flight_status = "LANDED"
            return

        if self._flight_status == "LANDED":
            # Remain LANDED unless it clearly climbs above 5 m again
            if packet.alt >= LANDED_MAX_ALT_M and self._descent_rate < -MOTION_THRESHOLD_MPS:
                self._flight_status = "ASCENDING"
            return

        if self._descent_rate < -MOTION_THRESHOLD_MPS:
            self._flight_status = "ASCENDING"
        elif self._descent_rate > MOTION_THRESHOLD_MPS:
            self._flight_status = "DESCENDING"
        # Otherwise (nearly still prior to launch or momentarily at apogee), keep existing status.

    @staticmethod
    def _compute_dew_point(temp_c: float, hum_pct: float) -> float | None:
        """Magnus-Tetens dew point (°C) from real BME280 temperature & humidity."""
        if hum_pct <= 0.1 or (temp_c == 0.0 and hum_pct == 0.0):
            return None
        a, b = 17.625, 243.04
        gamma = math.log(max(0.01, min(100.0, hum_pct)) / 100.0) + (a * temp_c) / (b + temp_c)
        return (b * gamma) / (a - gamma)

    @staticmethod
    def _compute_air_density(temp_c: float, pres_hpa: float, hum_pct: float) -> float | None:
        """Humid air density (kg/m³) from real BME280 pressure, temp, and humidity."""
        if pres_hpa < 100.0:
            return None
        t_k = temp_c + 273.15
        if t_k <= 50.0:
            return None
        # Saturation vapor pressure (Tetens, Pa)
        p_sat = 610.78 * math.exp((17.27 * temp_c) / (temp_c + 237.3))
        pv = max(0.0, min(100.0, hum_pct)) / 100.0 * p_sat
        pd = max(0.0, pres_hpa * 100.0 - pv)
        return (pd / (287.058 * t_k)) + (pv / (461.495 * t_k))

    @staticmethod
    def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        r = 6371000.0
        p1, p2 = math.radians(lat1), math.radians(lat2)
        dp = math.radians(lat2 - lat1)
        dl = math.radians(lon2 - lon1)
        a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
        return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))

    def _step_belagavi_co2_locked(self, t_s: float, alt_m: float) -> float:
        """Simulated live CO2 (ppm) tailored to Belagavi, Karnataka (~436-454 ppm ground, ~418 ppm at 500 m)."""
        # Urban boundary-layer baseline for Belagavi (~760 m ASL): ~442 ppm at ground, declining ~24 ppm by 500 m
        alt_factor = max(0.0, min(1.0, max(0.0, alt_m) / 500.0))
        base = 442.0 - 24.0 * alt_factor
        # Smooth organic micro-oscillation + mean-reverting random walk
        wave = 4.2 * math.sin(t_s * 0.11) + 2.1 * math.cos(t_s * 0.27)
        self._co2_drift = self._co2_drift * 0.88 + self._co2_rng.uniform(-1.6, 1.6)
        self._co2_drift = max(-10.0, min(12.0, self._co2_drift))
        self._co2_ppm = max(395.0, min(560.0, base + wave + self._co2_drift))
        return self._co2_ppm

    def _build_summary_locked(self, now_mono: float | None = None) -> dict[str, Any]:
        now = now_mono if now_mono is not None else time.monotonic()
        age_s: float | None = None
        signal_live = False
        if self._last_rx_mono is not None:
            age_s = max(0.0, now - self._last_rx_mono)
            signal_live = age_s < NO_SIGNAL_TIMEOUT_S

        total_expected = self._packets_received + self._packets_lost
        loss_pct = (self._packets_lost / total_expected * 100.0) if total_expected > 0 else 0.0

        latest_dict = asdict(self._latest) if self._latest is not None else None
        has_gps_fix = len(self._gps_track) > 0
        latest_fix = self._gps_track[-1] if has_gps_fix else None

        # Packet rate (Hz) over recent arrivals
        pkt_rate_hz = 0.0
        if signal_live and len(self._rx_times) >= 2:
            dt = self._rx_times[-1] - self._rx_times[0]
            if dt > 0.05:
                pkt_rate_hz = (len(self._rx_times) - 1) / dt

        # Derived real-sensor metrics
        dew_point: float | None = None
        air_density: float | None = None
        baro_asl_m: float | None = None
        batt_pct: int | None = None
        batt_usb = False
        if self._latest is not None:
            dew_point = self._compute_dew_point(self._latest.temp, self._latest.hum)
            air_density = self._compute_air_density(self._latest.temp, self._latest.pres, self._latest.hum)
            if self._latest.pres >= 300.0:
                baro_asl_m = 44330.0 * (1.0 - (self._latest.pres / 1013.25) ** 0.1903)
            if self._latest.batt > 4.4:
                batt_usb = True
                batt_pct = 100
            else:
                batt_pct = int(max(0, min(100, round((self._latest.batt - 3.3) / (4.2 - 3.3) * 100.0))))

        gps_dist_m = 0.0
        if self._first_fix is not None and latest_fix is not None:
            gps_dist_m = self._haversine_m(
                self._first_fix[0], self._first_fix[1], latest_fix["lat"], latest_fix["lon"]
            )

        co2_val = round(self._co2_ppm, 1) if self._latest is not None else None
        co2_status = "GOOD" if (co2_val is not None and co2_val < 460.0) else ("MODERATE" if co2_val is not None else "—")

        return {
            "source_label": self._source_label,
            "source_status": self._source_status,
            "source_detail": self._source_detail,
            "log_path": self.log_path,
            "signal_live": signal_live,
            "signal_age_s": round(age_s, 2) if age_s is not None else None,
            "flight_status": self._flight_status,
            "latest": latest_dict,
            "descent_rate": round(self._descent_rate, 2),
            "max_alt": round(self._max_alt, 1) if self._max_alt is not None else None,
            "packets_received": self._packets_received,
            "packets_lost": self._packets_lost,
            "loss_pct": round(loss_pct, 1),
            "bad_packets": self._bad_packets,
            "battery_low": (self._latest is not None and self._latest.batt < BATTERY_WARN_V),
            "batt_pct": batt_pct,
            "batt_usb": batt_usb,
            "has_gps_fix": has_gps_fix,
            "latest_fix": latest_fix,
            "gps_dist_m": round(gps_dist_m, 1),
            "pkt_rate_hz": round(pkt_rate_hz, 1),
            "dew_point": round(dew_point, 1) if dew_point is not None else None,
            "air_density": round(air_density, 3) if air_density is not None else None,
            "baro_asl_m": round(baro_asl_m, 0) if baro_asl_m is not None else None,
            "co2_ppm": co2_val,
            "co2_status": co2_status,
            "co2_city": "Belagavi, KA",
        }

    def snapshot(self) -> dict[str, Any]:
        """Full initial snapshot sent to newly connected dashboard browsers."""
        with self._lock:
            return {
                "summary": self._build_summary_locked(),
                "history": list(self._history),
                "gps_track": list(self._gps_track),
            }

    def heartbeat_payload(self) -> dict[str, Any]:
        """Lightweight periodic update so LIVE / NO SIGNAL updates accurately."""
        with self._lock:
            return {
                "type": "heartbeat",
                "summary": self._build_summary_locked(),
            }

    def subscribe(self) -> queue.Queue[str]:
        q: queue.Queue[str] = queue.Queue(maxsize=256)
        with self._lock:
            self._subscribers.add(q)
        return q

    def unsubscribe(self, q: queue.Queue[str]) -> None:
        with self._lock:
            self._subscribers.discard(q)

    def _notify_locked(self, payload: dict[str, Any]) -> None:
        import json

        encoded = json.dumps(payload, separators=(",", ":"))
        dead: list[queue.Queue[str]] = []
        for q in self._subscribers:
            try:
                q.put_nowait(encoded)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(encoded)
                except Exception:
                    dead.append(q)
        for q in dead:
            self._subscribers.discard(q)
