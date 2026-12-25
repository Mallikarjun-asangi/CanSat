# CanSat Ground Station Dashboard

Live dark mission-control web dashboard for a Raspberry Pi Pico + Ra-02 LoRa CanSat ground station on Ubuntu.

## Install on Ubuntu

Only Python 3 (built into Ubuntu) and `pyserial` are required:

```bash
sudo apt update
sudo apt install -y python3-serial
```

If you get a permission error opening `/dev/ttyACM0`, add your user to the `dialout` group once and log out/back in:

```bash
sudo usermod -aG dialout "$USER"
```

## Run

### Live mode (USB Pico on `/dev/ttyACM0`)

```bash
python3 dashboard.py
```

Custom serial port or HTTP port (optional):

```bash
python3 dashboard.py --port /dev/ttyACM0 --baud 115200 --http-port 8080
```

### Demo mode (no hardware required)

Simulates a 500 m drop at ~9 m/s with ~8% lost packets through the same packet parser:

```bash
python3 dashboard.py --demo
```

The dashboard opens automatically at `http://127.0.0.1:8080` (pass `--no-browser` to skip auto-opening).
Valid packets are logged automatically to timestamped CSV files in `logs/`.

## Run Tests

```bash
python3 -m unittest discover -s tests -v
```
