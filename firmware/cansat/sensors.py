"""Self-contained MicroPython sensor drivers for the CanSat Raspberry Pi Pico.

Hardware wiring:
  - MPU6050 & BME280 share I2C0: SDA = GP4 (pin 6), SCL = GP5 (pin 7)
  - NEO-6M GPS on UART0: TX = GP0 (pin 1) -> GPS RX, RX = GP1 (pin 2) <- GPS TX, 9600 baud
  - Battery voltage: plain Pico internal VSYS divider on ADC(29)
"""

import math
import struct
import time

try:
    from machine import ADC, Pin
except ImportError:  # Allows syntax & unit-testing pure helper functions on desktop Python
    ADC = None
    Pin = None


# ---------------------------------------------------------------------------
# MPU6050 (Roll & Pitch via complementary filter)
# ---------------------------------------------------------------------------
class MPU6050:
    def __init__(self, i2c, addr=None):
        self.i2c = i2c
        self.addr = addr
        self.roll = 0.0
        self.pitch = 0.0
        self._initialized = False
        self._last_ms = None
        self._next_retry_ms = 0
        self.try_init()

    def try_init(self):
        # Probe ONLY 0x68/0x69 directly (never i2c.scan(), which blocks 5+ s if bus is loose!)
        candidates = [self.addr] if self.addr is not None else [0x68, 0x69]
        for cand in candidates:
            try:
                # Wake up MPU6050 (clear sleep bit in PWR_MGMT_1)
                self.i2c.writeto_mem(cand, 0x6B, b"\x00")
                time.sleep_ms(5)
                # DLPF ~44 Hz (CONFIG = 0x03)
                self.i2c.writeto_mem(cand, 0x1A, b"\x03")
                # Accel full scale +/-2g (0x00), Gyro +/-250 deg/s (0x00)
                self.i2c.writeto_mem(cand, 0x1C, b"\x00")
                self.i2c.writeto_mem(cand, 0x1B, b"\x00")
                self.addr = cand
                self._initialized = True
                self._last_ms = None
                return True
            except OSError:
                continue
        self._initialized = False
        self._next_retry_ms = time.ticks_add(time.ticks_ms(), 5000)
        return False

    def update(self):
        """Sample MPU6050 and update (roll, pitch) in degrees. Never blocks if disconnected."""
        if not self._initialized:
            if time.ticks_diff(time.ticks_ms(), self._next_retry_ms) < 0:
                return (0.0, 0.0)
            if not self.try_init():
                return (0.0, 0.0)

        try:
            raw = self.i2c.readfrom_mem(self.addr, 0x3B, 6)
            ax_r, ay_r, az_r = struct.unpack(">hhh", raw)
        except OSError:
            self._initialized = False
            self._next_retry_ms = time.ticks_add(time.ticks_ms(), 5000)
            return (0.0, 0.0)

        ax = ax_r / 16384.0
        ay = ay_r / 16384.0
        az = az_r / 16384.0

        acc_roll = math.degrees(math.atan2(ay, az))
        acc_pitch = math.degrees(math.atan2(-ax, math.sqrt(ay * ay + az * az)))

        if self._last_ms is None:
            self.roll = acc_roll
            self.pitch = acc_pitch
            self._last_ms = time.ticks_ms()
        else:
            # Fast low-pass filter on accelerometer tilt: zero gyro drift, instant response
            beta = 0.55
            self.roll = self.roll + beta * (acc_roll - self.roll)
            self.pitch = self.pitch + beta * (acc_pitch - self.pitch)

        return (self.roll, self.pitch)


# ---------------------------------------------------------------------------
# BME280 (Optional — returns 0, 0, 0, 0 if unplugged)
# ---------------------------------------------------------------------------
class BME280:
    def __init__(self, i2c, addr=None):
        self.i2c = i2c
        self.addr = addr
        self.available = False
        self.has_humidity = False
        self.base_pressure_hpa = None
        self._calib = {}
        self._t_fine = 0
        self.try_init()

    def try_init(self):
        # Probe ONLY 0x76/0x77 directly (never i2c.scan(), which blocks 5+ s if bus is loose!)
        candidates = [self.addr] if self.addr is not None else [0x76, 0x77]
        found = None
        chip_id = 0
        for cand in candidates:
            try:
                cid = self.i2c.readfrom_mem(cand, 0xD0, 1)[0]
                if cid in (0x60, 0x58):  # 0x60 = BME280, 0x58 = BMP280
                    found = cand
                    chip_id = cid
                    break
            except OSError:
                continue
        if found is None:
            self.available = False
            return False

        try:
            self.addr = found
            self.has_humidity = (chip_id == 0x60)

            # Read Bosch calibration registers
            c1 = self.i2c.readfrom_mem(self.addr, 0x88, 26)
            t1, t2, t3, p1, p2, p3, p4, p5, p6, p7, p8, p9 = struct.unpack("<HhhHhhhhhhhh", c1[:24])
            self._calib = {
                "T1": t1, "T2": t2, "T3": t3,
                "P1": p1, "P2": p2, "P3": p3, "P4": p4, "P5": p5,
                "P6": p6, "P7": p7, "P8": p8, "P9": p9,
            }
            if self.has_humidity:
                h1 = c1[25]
                c2 = self.i2c.readfrom_mem(self.addr, 0xE1, 7)
                h2, h3 = struct.unpack("<hB", c2[0:3])
                h4 = (c2[3] << 4) | (c2[4] & 0x0F)
                h5 = (c2[5] << 4) | ((c2[4] >> 4) & 0x0F)
                if h4 > 2047:
                    h4 -= 4096
                if h5 > 2047:
                    h5 -= 4096
                h6 = struct.unpack("<b", c2[6:7])[0]
                self._calib.update({"H1": h1, "H2": h2, "H3": h3, "H4": h4, "H5": h5, "H6": h6})
                # ctrl_hum: oversampling x1
                self.i2c.writeto_mem(self.addr, 0xF2, b"\x01")

            # config: IIR filter off (clean per-sample forced readings while LoRa is silent)
            self.i2c.writeto_mem(self.addr, 0xF5, b"\x00")
            # Sleep mode initially; read() triggers forced mode while LoRa is in standby
            self.i2c.writeto_mem(self.addr, 0xF4, b"\x4C")
            time.sleep_ms(10)

            self.available = True
            self._capture_launch_baseline()
            return True
        except OSError:
            self.available = False
            return False

    def _capture_launch_baseline(self):
        """Average a few settled pressure samples at power-on as 0 m launch reference."""
        if self.base_pressure_hpa is not None:
            return
        # Discard first warm-up sample
        self.read()
        samples = []
        for _ in range(5):
            _, _, pres, _ = self.read()
            if pres > 300.0:
                samples.append(pres)
        if samples:
            self.base_pressure_hpa = sum(samples) / len(samples)

    def _compensate(self, adc_t, adc_p, adc_h):
        c = self._calib
        # Temperature (Bosch float formula)
        v1 = (adc_t / 16384.0 - c["T1"] / 1024.0) * c["T2"]
        v2 = ((adc_t / 131072.0 - c["T1"] / 8192.0) ** 2) * c["T3"]
        self._t_fine = v1 + v2
        temp_c = self._t_fine / 5120.0

        # Pressure (Pa -> hPa)
        v1 = self._t_fine / 2.0 - 64000.0
        v2 = v1 * v1 * c["P6"] / 32768.0
        v2 = v2 + v1 * c["P5"] * 2.0
        v2 = v2 / 4.0 + c["P4"] * 65536.0
        v1 = (c["P3"] * v1 * v1 / 524288.0 + c["P2"] * v1) / 524288.0
        v1 = (1.0 + v1 / 32768.0) * c["P1"]
        if v1 == 0.0:
            pres_hpa = 0.0
        else:
            p = 1048576.0 - adc_p
            p = ((p - v2 / 4096.0) * 6250.0) / v1
            v1 = c["P9"] * p * p / 2147483648.0
            v2 = p * c["P8"] / 32768.0
            pres_hpa = (p + (v1 + v2 + c["P7"]) / 16.0) / 100.0

        # Humidity (%)
        hum_pct = 0.0
        if self.has_humidity:
            h = self._t_fine - 76800.0
            h = (adc_h - (c["H4"] * 64.0 + c["H5"] / 16384.0 * h)) * (
                c["H2"] / 65536.0 * (1.0 + c["H6"] / 67108864.0 * h * (1.0 + c["H3"] / 67108864.0 * h))
            )
            h = h * (1.0 - c["H1"] * h / 524288.0)
            hum_pct = max(0.0, min(100.0, h))

        return (temp_c, pres_hpa, hum_pct)

    def read(self):
        """Return (alt_m, temp_c, pres_hpa, hum_pct). Returns (0, 0, 0, 0) if unplugged.

        Uses BME280 Forced Mode so conversion happens cleanly while LoRa is in standby
        (zero RF / 3.3 V sag contamination from LoRa TX).
        """
        if not self.available:
            return (0.0, 0.0, 0.0, 0.0)

        try:
            # Trigger single forced measurement: temp x2 (010), pres x4 (011), mode=forced (01) -> 0x4D
            self.i2c.writeto_mem(self.addr, 0xF4, b"\x4D")
            time.sleep_ms(22)
            data = self.i2c.readfrom_mem(self.addr, 0xF7, 8 if self.has_humidity else 6)
        except OSError:
            self.available = False
            return (0.0, 0.0, 0.0, 0.0)

        adc_p = (data[0] << 12) | (data[1] << 4) | (data[2] >> 4)
        adc_t = (data[3] << 12) | (data[4] << 4) | (data[5] >> 4)
        adc_h = ((data[6] << 8) | data[7]) if self.has_humidity else 0

        # Detect BME280 brown-out reset (factory default raw ADC = 0x80000) and re-configure immediately
        if adc_p == 0x80000 and adc_t == 0x80000:
            self.try_init()
            return (0.0, 0.0, 0.0, 0.0)

        temp_c, pres_hpa, hum_pct = self._compensate(adc_t, adc_p, adc_h)
        if self.base_pressure_hpa and pres_hpa > 0.0:
            alt_m = 44330.0 * (1.0 - (pres_hpa / self.base_pressure_hpa) ** 0.1903)
        else:
            alt_m = 0.0

        return (alt_m, temp_c, pres_hpa, hum_pct)


# ---------------------------------------------------------------------------
# NEO-6M GPS NMEA Parser (UART0, 9600 baud)
# ---------------------------------------------------------------------------
def _verify_nmea_checksum(sentence):
    if not sentence.startswith("$") or "*" not in sentence:
        return False
    body, cs_hex = sentence[1:].split("*", 1)
    if len(cs_hex) < 2:
        return False
    calc = 0
    for ch in body:
        calc ^= ord(ch)
    try:
        return calc == int(cs_hex[:2], 16)
    except ValueError:
        return False


def _nmea_to_decimal(coord_str, hemi):
    if not coord_str or not hemi:
        return None
    try:
        dot = coord_str.index(".")
        deg_len = dot - 2
        if deg_len <= 0:
            return None
        deg = float(coord_str[:deg_len])
        minutes = float(coord_str[deg_len:])
        val = deg + minutes / 60.0
        if hemi in ("S", "W"):
            val = -val
        return val
    except ValueError:
        return None


class GPSReader:
    """Non-blocking NMEA parser for NEO-6M GPS on UART0."""

    def __init__(self, uart):
        self.uart = uart
        self.lat = 0.0
        self.lon = 0.0
        self.sats = 0
        self.has_fix = False
        self._buf = bytearray()

    def poll(self):
        """Drain available UART bytes and parse any complete NMEA sentences."""
        if self.uart is None:
            return
        avail = self.uart.any()
        if not avail:
            return
        chunk = self.uart.read(avail)
        if not chunk:
            return

        for b in chunk:
            if b == 10:  # '\n'
                try:
                    line = self._buf.decode("ascii", "ignore").strip()
                except Exception:
                    line = ""
                self._buf = bytearray()
                if line:
                    self.feed_sentence(line)
            elif b != 13:  # ignore '\r'
                if len(self._buf) < 128:
                    self._buf.append(b)
                else:
                    self._buf = bytearray()

    def feed_sentence(self, sentence):
        """Parse one NMEA sentence ($GPGGA/$GNGGA or $GPRMC/$GNRMC)."""
        if not _verify_nmea_checksum(sentence):
            return
        body = sentence[1:].split("*", 1)[0]
        fields = body.split(",")
        msg = fields[0]

        if msg.endswith("GGA") and len(fields) >= 8:
            # $xxGGA,time,lat,N/S,lon,E/W,fix_quality,num_sats,...
            try:
                fix_q = int(fields[6]) if fields[6] else 0
            except ValueError:
                fix_q = 0
            try:
                self.sats = int(fields[7]) if fields[7] else 0
            except ValueError:
                pass

            if fix_q > 0:
                lat = _nmea_to_decimal(fields[2], fields[3])
                lon = _nmea_to_decimal(fields[4], fields[5])
                if lat is not None and lon is not None:
                    self.lat = lat
                    self.lon = lon
                    self.has_fix = True
            else:
                self.lat = 0.0
                self.lon = 0.0
                self.has_fix = False

        elif msg.endswith("RMC") and len(fields) >= 7:
            # $xxRMC,time,status(A/V),lat,N/S,lon,E/W,...
            if fields[2] == "A":
                lat = _nmea_to_decimal(fields[3], fields[4])
                lon = _nmea_to_decimal(fields[5], fields[6])
                if lat is not None and lon is not None:
                    self.lat = lat
                    self.lon = lon
                    self.has_fix = True
            else:
                self.lat = 0.0
                self.lon = 0.0
                self.has_fix = False

    def read(self):
        """Return (lat, lon, sats) — lat/lon are 0.0 when there is no GPS fix."""
        if not self.has_fix:
            return (0.0, 0.0, self.sats)
        return (self.lat, self.lon, self.sats)


# ---------------------------------------------------------------------------
# Battery Voltage Reader (Plain RP2040 Pico internal VSYS ADC on GP29)
# ---------------------------------------------------------------------------
class BatteryMonitor:
    """Reads battery voltage through plain Raspberry Pi Pico's internal VSYS 3:1 divider.

    Because the battery feeds VSYS through a Schottky diode, DIODE_DROP_V adds back the
    typical forward drop (~0.25 V). Set diode_drop_v=0.0 if you want raw VSYS.
    """

    def __init__(self, diode_drop_v=0.25):
        self.adc = ADC(29)
        self.diode_drop_v = diode_drop_v

    def read_voltage(self, samples=16):
        total = 0
        for _ in range(samples):
            total += self.adc.read_u16()
        avg = total / samples
        vsys = avg * (3.3 / 65535.0) * 3.0
        return vsys + self.diode_drop_v
