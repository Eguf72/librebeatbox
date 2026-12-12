#!/usr/bin/env python3
# ============================================================================
#  LibreBeatbox GPIO-Taster
#  Physische Taster (BCM-Pin ↔ GND, interne Pull-ups) lösen Aktionen des
#  Players aus. Konfiguration: data/gpio-buttons.json
#    [{ "pin": 2, "action": "standby" }, … ]
#  Der Dienst (librebeatbox-gpio.service) übernimmt Änderungen automatisch
#  (Konfiguration wird alle 2 s eingelesen). Benötigt: python3-gpiozero
# ============================================================================
import json
import time
import urllib.request

from gpiozero import Button

CONFIG = "/opt/librebeatbox/data/gpio-buttons.json"
API = "http://127.0.0.1:3000/api/gpio/press"
POLL_SECONDS = 2.0

buttons = {}
signature = None


def load_config():
    try:
        with open(CONFIG) as f:
            j = json.load(f)
        out = []
        for b in j.get("buttons", []):
            try:
                pin, action = int(b["pin"]), str(b["action"])
                if action:
                    out.append((pin, action))
            except Exception:
                continue
        return out
    except Exception as e:
        print("GPIO-Konfiguration nicht lesbar:", e)
        return []


def press(pin, action):
    try:
        req = urllib.request.Request(
            API,
            method="POST",
            data=json.dumps({"pin": pin, "action": action}).encode(),
            headers={"Content-Type": "application/json"},
        )
        urllib.request.urlopen(req, timeout=10).read()
        print(f"GPIO{pin} → {action}")
    except Exception as e:
        print("Aktion fehlgeschlagen:", e)


def apply_config(cfg):
    global buttons, signature
    sig = repr(cfg)
    if sig == signature:
        return
    for b in buttons.values():
        try:
            b.close()
        except Exception:
            pass
    buttons = {}
    for pin, action in cfg:
        try:
            btn = Button(pin, pull_up=True, bounce_time=0.08)
            btn.when_pressed = (lambda a, p: lambda: press(p, a))(action, pin)
            buttons[pin] = btn
            print(f"GPIO{pin} belegt mit: {action}")
        except Exception as e:
            print(f"GPIO{pin} nicht belegbar:", e)
    signature = sig
    print(f"Belegung aktiv: {len(buttons)} Taster")


if __name__ == "__main__":
    print("LibreBeatbox GPIO-Taster gestartet")
    while True:
        try:
            apply_config(load_config())
        except Exception as e:
            print("Fehler im GPIO-Loop:", e)
        time.sleep(POLL_SECONDS)
