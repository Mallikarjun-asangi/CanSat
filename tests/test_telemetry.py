"""Unit tests for CanSat telemetry parser, state machine, CSV logging, and demo mode."""

from __future__ import annotations

import csv
import tempfile
import time
import unittest
from pathlib import Path

from sources import DemoSource
from telemetry import (
    CSV_COLUMNS,
    CsvTelemetryLogger,
    TelemetryState,
    compute_checksum,
    format_packet_line,
    parse_packet_line,
)


class TelemetryParserTests(unittest.TestCase):
    def test_prompt_example_packet(self) -> None:
        line = "5,5.0,455.0,27.1,953.2,60,12.910100,74.860150,8,3.2,-1.4,3.92*35|-81"
        status, pkt = parse_packet_line(line)
        self.assertEqual(status, "ok")
        self.assertIsNotNone(pkt)
        assert pkt is not None
        self.assertEqual(pkt.pid, 5)
        self.assertAlmostEqual(pkt.t, 5.0)
        self.assertAlmostEqual(pkt.alt, 455.0)
        self.assertAlmostEqual(pkt.temp, 27.1)
        self.assertAlmostEqual(pkt.pres, 953.2)
        self.assertAlmostEqual(pkt.hum, 60.0)
        self.assertAlmostEqual(pkt.lat, 12.910100)
        self.assertAlmostEqual(pkt.lon, 74.860150)
        self.assertEqual(pkt.sats, 8)
        self.assertAlmostEqual(pkt.roll, 3.2)
        self.assertAlmostEqual(pkt.pitch, -1.4)
        self.assertAlmostEqual(pkt.batt, 3.92)
        self.assertEqual(pkt.rssi, -81)

    def test_bad_checksum_is_counted_bad(self) -> None:
        line = "5,5.0,455.0,27.1,953.2,60,12.910100,74.860150,8,3.2,-1.4,3.92*99|-81"
        status, pkt = parse_packet_line(line)
        self.assertEqual(status, "bad")
        self.assertIsNone(pkt)

    def test_comments_and_non_packet_lines_are_ignored(self) -> None:
        for line in [
            "",
            "   ",
            "# ground station receiver ready",
            "# debug info *12|-80",
            "random boot text",
            "1,2,3,4,5",
        ]:
            status, pkt = parse_packet_line(line)
            self.assertEqual(status, "ignore", f"Expected ignore for: {line!r}")
            self.assertIsNone(pkt)

    def test_wrong_field_count_with_valid_checksum_is_bad(self) -> None:
        body = "1,1.0,100.0"
        cs = compute_checksum(body)
        status, pkt = parse_packet_line(f"{body}*{cs}|-75")
        self.assertEqual(status, "bad")
        self.assertIsNone(pkt)

    def test_bme280_unplugged_all_zeros(self) -> None:
        line = format_packet_line(1, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0, 1.5, -2.0, 3.85, -80)
        status, pkt = parse_packet_line(line)
        self.assertEqual(status, "ok")
        assert pkt is not None
        self.assertEqual(pkt.alt, 0.0)
        self.assertEqual(pkt.temp, 0.0)
        self.assertEqual(pkt.pres, 0.0)
        self.assertEqual(pkt.hum, 0.0)


class TelemetryStateTests(unittest.TestCase):
    def test_packet_loss_bad_count_battery_warn_and_gps_filter(self) -> None:
        state = TelemetryState()
        # Comment ignored, does not increment bad packets
        self.assertEqual(state.process_line("# receiver ready"), "ignore")
        # Bad checksum increments bad_packets
        self.assertEqual(
            state.process_line("1,1.0,10.0,25.0,1010.0,50,0.0,0.0,0,0.0,0.0,3.80*0|-80"),
            "bad",
        )
        # Valid packet pid=1 with no GPS fix (0.0, 0.0) and healthy battery
        p1 = format_packet_line(1, 1.0, 10.0, 25.0, 1010.0, 50.0, 0.0, 0.0, 2, 1.0, 2.0, 3.80, -80)
        self.assertEqual(state.process_line(p1, rx_mono=100.0), "ok")
        snap = state.snapshot()
        self.assertFalse(snap["summary"]["has_gps_fix"])
        self.assertEqual(len(snap["gps_track"]), 0)
        self.assertFalse(snap["summary"]["battery_low"])

        # Valid packet pid=4 (pids 2 & 3 lost -> 2 lost), real GPS fix, low battery < 3.5 V
        p4 = format_packet_line(4, 4.0, 12.0, 25.0, 1010.0, 50.0, 12.91, 74.86, 8, 1.0, 2.0, 3.42, -82)
        self.assertEqual(state.process_line(p4, rx_mono=103.0), "ok")
        snap = state.snapshot()
        s = snap["summary"]
        self.assertEqual(s["packets_received"], 2)
        self.assertEqual(s["packets_lost"], 2)
        self.assertAlmostEqual(s["loss_pct"], 50.0)
        self.assertEqual(s["bad_packets"], 1)
        self.assertTrue(s["battery_low"])
        self.assertTrue(s["has_gps_fix"])
        self.assertEqual(len(snap["gps_track"]), 1)

    def test_flight_status_ascent_descent_landed_and_smoothed_rate(self) -> None:
        state = TelemetryState()
        self.assertEqual(state.snapshot()["summary"]["flight_status"], "WAITING FOR DATA")

        pid = 0
        t = 0.0
        # Ascend from 0 m to 50 m at 10 m/s
        for alt in [0.0, 10.0, 20.0, 30.0, 40.0, 50.0]:
            pid += 1
            t += 1.0
            line = format_packet_line(pid, t, alt, 25.0, 1000.0, 55.0, 0.0, 0.0, 0, 0.0, 0.0, 3.90, -78)
            state.process_line(line, rx_mono=t)

        s = state.snapshot()["summary"]
        self.assertEqual(s["flight_status"], "ASCENDING")
        self.assertAlmostEqual(s["descent_rate"], -10.0, places=1)
        self.assertAlmostEqual(s["max_alt"], 50.0, places=1)

        # Descend from 50 m to 1 m at 9 m/s
        for alt in [41.0, 32.0, 23.0, 14.0, 5.0, 1.0]:
            pid += 1
            t += 1.0
            line = format_packet_line(pid, t, alt, 25.0, 1005.0, 55.0, 0.0, 0.0, 0, 5.0, -3.0, 3.88, -82)
            state.process_line(line, rx_mono=t)

        s = state.snapshot()["summary"]
        self.assertEqual(s["flight_status"], "DESCENDING")
        self.assertGreater(s["descent_rate"], 6.0)

        # Remain under 5 m and nearly still for 11 seconds -> LANDED
        for i in range(11):
            pid += 1
            t += 1.0
            alt = 1.0 + (0.1 if i % 2 == 0 else -0.1)
            line = format_packet_line(pid, t, alt, 26.0, 1012.0, 60.0, 0.0, 0.0, 0, 60.0, -10.0, 3.87, -90)
            state.process_line(line, rx_mono=t)

        s = state.snapshot()["summary"]
        self.assertEqual(s["flight_status"], "LANDED")

    def test_no_signal_after_three_seconds(self) -> None:
        state = TelemetryState()
        now = time.monotonic()
        p1 = format_packet_line(1, 1.0, 10.0, 25.0, 1010.0, 50.0, 0.0, 0.0, 0, 0.0, 0.0, 3.90, -80)
        state.process_line(p1, rx_mono=now)
        self.assertTrue(state.snapshot()["summary"]["signal_live"])

        # Simulate stale packet older than 3 seconds
        state.process_line(p1, rx_mono=now - 3.5)
        self.assertFalse(state.snapshot()["summary"]["signal_live"])

    def test_csv_logging(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            logger = CsvTelemetryLogger(Path(tmp), prefix="test_cansat")
            state = TelemetryState(logger=logger)
            line = "5,5.0,455.0,27.1,953.2,60,12.910100,74.860150,8,3.2,-1.4,3.92*35|-81"
            state.process_line(line)
            logger.close()

            with logger.path.open("r", encoding="utf-8") as fh:
                rows = list(csv.DictReader(fh))
            self.assertEqual(len(rows), 1)
            self.assertEqual(list(rows[0].keys()), CSV_COLUMNS)
            self.assertEqual(rows[0]["pid"], "5")
            self.assertEqual(rows[0]["alt"], "455.0")
            self.assertEqual(rows[0]["rssi"], "-81")
            self.assertTrue(len(rows[0]["received_at"]) > 10)

    def test_demo_source_runs_through_real_parser(self) -> None:
        state = TelemetryState()
        seen_lines: list[str] = []
        demo = DemoSource(state, interval_s=0.005, loss_rate=0.08, seed=42, on_line=seen_lines.append)
        demo.start()
        try:
            deadline = time.monotonic() + 5.0
            while time.monotonic() < deadline:
                if state.snapshot()["summary"]["flight_status"] == "LANDED":
                    break
                time.sleep(0.02)
        finally:
            demo.stop()

        snap = state.snapshot()
        s = snap["summary"]
        self.assertGreater(len(seen_lines), 50)
        self.assertTrue(seen_lines[0].startswith("#"))
        self.assertEqual(s["bad_packets"], 0)
        self.assertAlmostEqual(s["max_alt"], 500.0, delta=15.0)
        self.assertGreater(s["packets_lost"], 0)
        self.assertEqual(s["flight_status"], "LANDED")
        self.assertTrue(s["has_gps_fix"])

    def test_derived_atmosphere_and_belagavi_co2(self) -> None:
        state = TelemetryState()
        # Real Belagavi BME280 reading (~928 hPa at ~750 m ASL, 26.8 C, 36% RH)
        p1 = format_packet_line(1, 1.0, 0.0, 26.8, 928.0, 36.0, 15.8497, 74.4977, 8, 0.0, 0.0, 3.92, -72)
        state.process_line(p1, rx_mono=10.0)
        snap = state.snapshot()
        s = snap["summary"]
        self.assertIsNotNone(s["dew_point"])
        self.assertAlmostEqual(s["dew_point"], 10.5, delta=1.5)
        self.assertIsNotNone(s["air_density"])
        self.assertAlmostEqual(s["air_density"], 1.07, delta=0.05)
        self.assertAlmostEqual(s["baro_asl_m"], 730.0, delta=60.0)
        self.assertIsNotNone(s["co2_ppm"])
        self.assertTrue(395.0 <= s["co2_ppm"] <= 560.0)
        self.assertEqual(s["co2_city"], "Belagavi, KA")
        self.assertIn("co2", snap["history"][0])
        self.assertIn("dew_point", snap["history"][0])


if __name__ == "__main__":
    unittest.main()
