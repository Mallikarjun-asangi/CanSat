"""Minimal, self-contained MicroPython driver for Ra-02 (SX1278) 433 MHz LoRa on RP2040.

Radio settings (matching both CanSat and ground station):
  - Frequency     : 433 MHz
  - Spreading     : SF7
  - Bandwidth     : 125 kHz
  - Coding rate   : 4/5
  - Sync word     : 0x12
  - CRC           : ON
"""

import time
from machine import Pin, SPI

# SX1278 Register map
_REG_FIFO = 0x00
_REG_OP_MODE = 0x01
_REG_FRF_MSB = 0x06
_REG_FRF_MID = 0x07
_REG_FRF_LSB = 0x08
_REG_PA_CONFIG = 0x09
_REG_OCP = 0x0B
_REG_LNA = 0x0C
_REG_FIFO_ADDR_PTR = 0x0D
_REG_FIFO_TX_BASE_ADDR = 0x0E
_REG_FIFO_RX_BASE_ADDR = 0x0F
_REG_FIFO_RX_CURRENT_ADDR = 0x10
_REG_IRQ_FLAGS = 0x12
_REG_RX_NB_BYTES = 0x13
_REG_PKT_SNR_VALUE = 0x19
_REG_PKT_RSSI_VALUE = 0x1A
_REG_MODEM_CONFIG_1 = 0x1D
_REG_MODEM_CONFIG_2 = 0x1E
_REG_PREAMBLE_MSB = 0x20
_REG_PREAMBLE_LSB = 0x21
_REG_PAYLOAD_LENGTH = 0x22
_REG_MODEM_CONFIG_3 = 0x26
_REG_SYNC_WORD = 0x39
_REG_DIO_MAPPING_1 = 0x40
_REG_VERSION = 0x42
_REG_PA_DAC = 0x4D

# Operating modes (LoRa bit 7 = 0x80)
_MODE_LONG_RANGE = 0x80
_MODE_SLEEP = 0x00
_MODE_STDBY = 0x01
_MODE_TX = 0x03
_MODE_RX_CONTINUOUS = 0x05

# IRQ flags
_IRQ_TX_DONE = 0x08
_IRQ_PAYLOAD_CRC_ERROR = 0x20
_IRQ_RX_DONE = 0x40


class SX1278:
    """Driver for Ra-02 SX1278 wired to Raspberry Pi Pico SPI0."""

    def __init__(
        self,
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
    ):
        self.spi = SPI(
            spi_id,
            baudrate=1_000_000,
            polarity=0,
            phase=0,
            bits=8,
            firstbit=SPI.MSB,
            sck=Pin(sck),
            mosi=Pin(mosi),
            miso=Pin(miso),
        )
        self.nss = Pin(nss, Pin.OUT, value=1)
        self.rst = Pin(rst, Pin.OUT, value=1)
        self.dio0 = Pin(dio0, Pin.IN)

        self.reset()

        version = self._read_reg(_REG_VERSION)
        if version != 0x12:
            raise RuntimeError("SX1278 not found (REG_VERSION=0x{:02X}, expected 0x12)".format(version))

        # Enter sleep mode before switching to LoRa mode
        self._write_reg(_REG_OP_MODE, _MODE_LONG_RANGE | _MODE_SLEEP)
        time.sleep_ms(10)

        # Frequency: FRF = freq_hz / (32e6 / 2^19)
        frf = int((freq_hz << 19) // 32_000_000)
        self._write_reg(_REG_FRF_MSB, (frf >> 16) & 0xFF)
        self._write_reg(_REG_FRF_MID, (frf >> 8) & 0xFF)
        self._write_reg(_REG_FRF_LSB, frf & 0xFF)

        # FIFO base addresses (full 256-byte FIFO for TX and RX)
        self._write_reg(_REG_FIFO_TX_BASE_ADDR, 0x00)
        self._write_reg(_REG_FIFO_RX_BASE_ADDR, 0x00)

        # LNA boost & AGC auto on
        self._write_reg(_REG_LNA, self._read_reg(_REG_LNA) | 0x03)
        self._write_reg(_REG_MODEM_CONFIG_3, 0x04)

        # Modem config:
        #   BW = 125 kHz (0x70), CR = 4/5 (0x02), Explicit Header (0x00) -> 0x72
        #   SF = 7 (0x70), CRC ON (0x04) -> 0x74
        self._write_reg(_REG_MODEM_CONFIG_1, 0x72)
        self._write_reg(_REG_MODEM_CONFIG_2, 0x74)

        # Preamble length = 8 symbols
        self._write_reg(_REG_PREAMBLE_MSB, 0x00)
        self._write_reg(_REG_PREAMBLE_LSB, 0x08)

        # Sync word = 0x12
        self._write_reg(_REG_SYNC_WORD, sync_word & 0xFF)

        # TX power via PA_BOOST (2..17 dBm)
        power = max(2, min(17, int(tx_power)))
        self._write_reg(_REG_PA_DAC, 0x84)
        self._write_reg(_REG_OCP, 0x2B)  # 100 mA over-current protection
        self._write_reg(_REG_PA_CONFIG, 0x80 | (power - 2))

        self.standby()

    def reset(self):
        self.rst.value(0)
        time.sleep_ms(10)
        self.rst.value(1)
        time.sleep_ms(10)

    def _read_reg(self, addr):
        self.nss.value(0)
        self.spi.write(bytes([addr & 0x7F]))
        val = self.spi.read(1)[0]
        self.nss.value(1)
        return val

    def _write_reg(self, addr, val):
        self.nss.value(0)
        self.spi.write(bytes([addr | 0x80, val & 0xFF]))
        self.nss.value(1)

    def _read_fifo(self, length):
        self.nss.value(0)
        self.spi.write(bytes([_REG_FIFO & 0x7F]))
        data = self.spi.read(length)
        self.nss.value(1)
        return data

    def _write_fifo(self, data):
        self.nss.value(0)
        self.spi.write(bytes([_REG_FIFO | 0x80]))
        self.spi.write(data)
        self.nss.value(1)

    def standby(self):
        self._write_reg(_REG_OP_MODE, _MODE_LONG_RANGE | _MODE_STDBY)

    def send(self, payload, timeout_ms=2000):
        """Transmit bytes or str and wait until TX_DONE. Returns True on success."""
        if isinstance(payload, str):
            payload = payload.encode("utf-8")
        if len(payload) > 255:
            raise ValueError("LoRa payload exceeds 255 bytes")

        self.standby()
        self._write_reg(_REG_DIO_MAPPING_1, 0x40)  # DIO0 = TxDone
        self._write_reg(_REG_IRQ_FLAGS, 0xFF)
        self._write_reg(_REG_FIFO_ADDR_PTR, 0x00)
        self._write_fifo(payload)
        self._write_reg(_REG_PAYLOAD_LENGTH, len(payload))
        self._write_reg(_REG_OP_MODE, _MODE_LONG_RANGE | _MODE_TX)

        start = time.ticks_ms()
        while True:
            irq = self._read_reg(_REG_IRQ_FLAGS)
            if irq != 0xFF and (irq & _IRQ_TX_DONE):
                self._write_reg(_REG_IRQ_FLAGS, _IRQ_TX_DONE)
                self.standby()
                return True
            if time.ticks_diff(time.ticks_ms(), start) > timeout_ms:
                self.standby()
                return False
            time.sleep_ms(2)

    def start_receive(self):
        """Put radio into continuous RX mode."""
        self.standby()
        self._write_reg(_REG_DIO_MAPPING_1, 0x00)  # DIO0 = RxDone
        self._write_reg(_REG_IRQ_FLAGS, 0xFF)
        self._write_reg(_REG_FIFO_ADDR_PTR, 0x00)
        self._write_reg(_REG_OP_MODE, _MODE_LONG_RANGE | _MODE_RX_CONTINUOUS)

    def receive_packet(self):
        """Non-blocking check for a received packet.

        Returns (payload_bytes, rssi_dbm) or None if no valid packet is ready.
        """
        irq = self._read_reg(_REG_IRQ_FLAGS)
        if not (irq & _IRQ_RX_DONE):
            return None

        # Clear all IRQ flags
        self._write_reg(_REG_IRQ_FLAGS, 0xFF)

        if irq & _IRQ_PAYLOAD_CRC_ERROR:
            return None

        length = self._read_reg(_REG_RX_NB_BYTES)
        rx_addr = self._read_reg(_REG_FIFO_RX_CURRENT_ADDR)
        self._write_reg(_REG_FIFO_ADDR_PTR, rx_addr)
        payload = self._read_fifo(length)

        # SX1278 LF port (433 MHz) RSSI offset is -164 dBm
        pkt_rssi = self._read_reg(_REG_PKT_RSSI_VALUE)
        raw_snr = self._read_reg(_REG_PKT_SNR_VALUE)
        snr = (raw_snr - 256) / 4.0 if raw_snr > 127 else raw_snr / 4.0
        if snr < 0:
            rssi = int(round(-164 + pkt_rssi + snr))
        else:
            rssi = int(-164 + pkt_rssi)

        return (payload, rssi)
