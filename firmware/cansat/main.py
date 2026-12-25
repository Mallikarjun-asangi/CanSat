"""CanSat Transmitter Firmware — Raspberry Pi Pico (RP2040, MicroPython).

Upload this file together with sx1278.py and sensors.py to the CanSat Pico root.
Sends one LoRa telemetry packet per second in the exact format:
    pid,t,alt,temp,pres,hum,lat,lon,sats,roll,pitch,batt*CHECKSUM

Wiring:
  - Ra-02 LoRa (SPI0): MISO=GP16, NSS=GP17, SCK=GP18, MOSI=GP19, RST=GP20, DIO0=GP21
  - MPU6050 + BME280 (I2C0): SDA=GP4, SCL=GP5
  - NEO-6M GPS (UART0, 9600): TX=GP0 -> GPS RX, RX=GP1 <- GPS TX
  - LED: GP14 (via 330 ohm resistor)
  - Passive Buzzer (PWM): GP15
  - Battery -> TP4056 -> switch -> Schottky diode -> VSYS (read via internal ADC29)
"""

import time
from machine import I2C, PWM, Pin, UART

from sensors import BME280, BatteryMonitor, GPSReader, MPU6050
from sx1278 import SX1278

# Hardware pin definitions
PIN_GPS_TX = 0
PIN_GPS_RX = 1
PIN_I2C_SDA = 4
PIN_I2C_SCL = 5
PIN_LED = 14
PIN_BUZZER = 15

# Packet cadence & recovery beacon thresholds (matching ground-station dashboard)
# 300 ms (~3.3 Hz) keeps readings & 3D tilt responsive while staying well within SF7 airtime (~110 ms)
TX_INTERVAL_MS = 300
LANDED_PEAK_ALT_M = 20.0
LANDED_MAX_ALT_M = 5.0
LANDED_STILL_MS = 10000
LANDED_ALT_SPREAD_M = 1.0


def compute_checksum(body):
    cs = 0
    for ch in body:
        cs ^= ord(ch)
    return cs


def build_packet(pid, t_s, alt, temp, pres, hum, lat, lon, sats, roll, pitch, batt):
    body = "{},{:.1f},{:.1f},{:.1f},{:.1f},{:.0f},{:.6f},{:.6f},{},{:.1f},{:.1f},{:.2f}".format(
        pid, t_s, alt, temp, pres, hum, lat, lon, sats, roll, pitch, batt
    )
    return "{}*{}".format(body, compute_checksum(body))


class Beacon:
    """Controls GP14 finder LED and GP15 passive buzzer (PWM tone)."""

    def __init__(self, led_pin=PIN_LED, buzzer_pin=PIN_BUZZER):
        self.led = Pin(led_pin, Pin.OUT, value=0)
        self.buzzer = PWM(Pin(buzzer_pin))
        self.buzzer.duty_u16(0)

    def tone(self, freq_hz=2700, duration_ms=120):
        self.buzzer.freq(freq_hz)
        self.buzzer.duty_u16(32768)  # 50% duty cycle for loudest passive buzzer tone
        time.sleep_ms(duration_ms)
        self.buzzer.duty_u16(0)

    def startup_chime(self):
        self.led.value(1)
        self.tone(2200, 90)
        time.sleep_ms(50)
        self.tone(2800, 120)
        self.led.value(0)

    def pulse_tx(self, landed=False):
        self.led.value(1)
        if landed:
            # Loud recovery beacon beep + flash after landing
            self.tone(2700, 140)
        else:
            time.sleep_ms(20)
        self.led.value(0)

    def error_blink(self):
        for _ in range(3):
            self.led.value(1)
            time.sleep_ms(100)
            self.led.value(0)
            time.sleep_ms(100)


def init_radio_with_retry(beacon):
    while True:
        try:
            radio = SX1278(
                spi_id=0,
                sck=18,
                mosi=19,
                miso=16,
                nss=17,
                rst=20,
                dio0=21,
                freq_hz=433_000_000,
                tx_power=14,
                sync_word=0x12,
            )
            print("# LoRa SX1278 ready (433 MHz, SF7, BW125, CR4/5, sync 0x12)")
            return radio
        except Exception as exc:
            print("# LoRa init failed:", exc)
            beacon.error_blink()
            time.sleep_ms(1000)


def main():
    beacon = Beacon()
    print("# CanSat booting...")

    # Shared I2C0 for MPU6050 and BME280 (short 10 ms timeout avoids hangs if a wire comes loose)
    try:
        i2c = I2C(0, sda=Pin(PIN_I2C_SDA), scl=Pin(PIN_I2C_SCL), freq=100_000, timeout=10_000)
    except TypeError:
        i2c = I2C(0, sda=Pin(PIN_I2C_SDA), scl=Pin(PIN_I2C_SCL), freq=100_000)

    mpu = MPU6050(i2c)
    bme = BME280(i2c)
    print("# MPU6050:", "OK" if mpu._initialized else "NOT FOUND (will retry every 5s)")
    print("# BME280 :", "OK" if bme.available else "NOT FOUND (sending 0s)")

    uart = UART(0, baudrate=9600, tx=Pin(PIN_GPS_TX), rx=Pin(PIN_GPS_RX), rxbuf=512)
    gps = GPSReader(uart)
    battery = BatteryMonitor(diode_drop_v=0.25)

    radio = init_radio_with_retry(beacon)
    beacon.startup_chime()

    boot_ms = time.ticks_ms()
    next_tx_ms = time.ticks_add(boot_ms, TX_INTERVAL_MS)
    pid = 0

    # Landing detection for post-landing buzzer/LED finder beacon
    max_alt = 0.0
    reached_20m = False
    still_samples = []  # list of (ticks_ms, alt)
    landed = False
    last_beep_ms = boot_ms

    while True:
        # Poll GPS and update MPU6050 smoothly while waiting for the next TX tick
        while time.ticks_diff(next_tx_ms, time.ticks_ms()) > 0:
            gps.poll()
            mpu.update()
            remaining = time.ticks_diff(next_tx_ms, time.ticks_ms())
            if remaining > 25:
                time.sleep_ms(25)
            elif remaining > 0:
                time.sleep_ms(remaining)

        next_tx_ms = time.ticks_add(next_tx_ms, TX_INTERVAL_MS)
        # Prevent drift backlog if a transmission took unusually long
        now_ms = time.ticks_ms()
        if time.ticks_diff(now_ms, next_tx_ms) > TX_INTERVAL_MS:
            next_tx_ms = time.ticks_add(now_ms, TX_INTERVAL_MS)

        pid += 1
        t_s = time.ticks_diff(now_ms, boot_ms) / 1000.0

        # Periodically check if BME280 was plugged in later
        if not bme.available and (pid % 20 == 0):
            bme.try_init()

        gps.poll()
        roll, pitch = mpu.update()
        alt, temp, pres, hum = bme.read()
        lat, lon, sats = gps.read()
        batt = battery.read_voltage()

        # Update landing detector (time-based 10 s window)
        if alt > max_alt:
            max_alt = alt
        if max_alt > LANDED_PEAK_ALT_M:
            reached_20m = True

        if reached_20m and alt < LANDED_MAX_ALT_M:
            still_samples.append((now_ms, alt))
            while len(still_samples) > 2 and time.ticks_diff(now_ms, still_samples[1][0]) >= LANDED_STILL_MS:
                still_samples.pop(0)
            if len(still_samples) >= 2 and time.ticks_diff(now_ms, still_samples[0][0]) >= LANDED_STILL_MS:
                alts = [a for _, a in still_samples]
                if (max(alts) - min(alts)) <= LANDED_ALT_SPREAD_M:
                    landed = True
        elif not landed:
            still_samples.clear()

        packet = build_packet(pid, t_s, alt, temp, pres, hum, lat, lon, sats, roll, pitch, batt)

        try:
            ok = radio.send(packet)
            if ok:
                print("# TX:", packet)
                should_beep = landed and time.ticks_diff(now_ms, last_beep_ms) >= 1000
                if should_beep:
                    last_beep_ms = now_ms
                beacon.pulse_tx(landed=should_beep)
            else:
                print("# TX timeout:", packet)
                beacon.error_blink()
        except Exception as exc:
            print("# TX error:", exc)
            beacon.error_blink()


if __name__ == "__main__":
    main()
