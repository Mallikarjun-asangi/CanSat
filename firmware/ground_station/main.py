"""Ground Station Receiver Firmware — Raspberry Pi Pico (RP2040, MicroPython).

Upload this file together with sx1278.py to the ground-station Pico root.
Listens on 433 MHz LoRa and prints each received packet over USB serial as:
    body*CHECKSUM|RSSI

Wiring (Ra-02 LoRa on SPI0):
  MISO=GP16, NSS=GP17, SCK=GP18, MOSI=GP19, RST=GP20, DIO0=GP21
"""

import time
from machine import Pin

from sx1278 import SX1278


def main():
    led = Pin(25, Pin.OUT, value=0)  # Onboard LED on plain Raspberry Pi Pico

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
                tx_power=17,
                sync_word=0x12,
            )
            break
        except Exception as exc:
            print("# ground station LoRa init failed:", exc)
            for _ in range(3):
                led.toggle()
                time.sleep_ms(120)
            time.sleep_ms(1000)

    radio.start_receive()
    print("# ground station receiver ready")

    while True:
        pkt = radio.receive_packet()
        if pkt is not None:
            payload, rssi = pkt
            try:
                text = payload.decode("utf-8", "ignore").strip()
            except Exception:
                text = ""
            if text:
                print("{}|{}".format(text, rssi))
                led.value(1)
                time.sleep_ms(30)
                led.value(0)
        else:
            time.sleep_ms(5)


if __name__ == "__main__":
    main()
