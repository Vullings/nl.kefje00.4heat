# 4HEAT Pellet Stove for Homey Pro (
l.kefje00.4heat)

Local TCP control and monitoring for pellet stoves equipped with **4HEAT**, **4HEAT Lite**, **PinKEY**, or **WiKEY** Wi-Fi modules (TiEmme elettronica) — no cloud connection required.

- **Homey Community Forum:** [4HEAT Pellet Stove Topic](https://community.homey.app/t/app-pro-4heat-pellet-stove-4heat-pinkey-wikey/162929)
- **Bug Reports & Feature Requests:** [GitHub Issues](https://github.com/Vullings/nl.kefje00.4heat/issues)

---

## Features

- **100% Local TCP Communication:** Connects directly to your module on TCP port 80 (["SEL","0"] / ["SEC","1",...]).
- **Validated Setup:** Enter the local IP address and TCP port during pairing; Homey validates the connection live before adding the device.
- **Full Stove Control:**
  - Power the pellet stove **on** or **off**.
  - Set **target temperature** (7 °C – 40 °C).
  - Switch between **Automatic** and manual **power levels (P1–P4 or P1–P5)**.
- **Real-Time Sensors & Statuses:**
  - Room temperature, target temperature, and exhaust gas temperature.
  - Human-readable operational states (including *Starting*, *Igniting*, *Burning*, *Eco / Target reached*, *Eco-stop standby*, *Cooling down*, and *Alarm / Error*).
  - Stove error reporting (E01 – E10).
- **Homey Flows:**
  - **Trigger:** A stove error occurred (error_code token).
  - **Condition:** The stove has / does not have an error.
  - **Action:** Set power level.
- **Diagnostics & Customization:**
  - Configurable polling interval (10 – 300 seconds).
  - Customizable write registers (B21700 for target temperature, B20816 for power level).
  - Built-in verbose debug logging for Homey Diagnostic Reports.

## Installation

1. Ensure your 4HEAT / PinKEY module is connected to your local Wi-Fi network (a static IP via DHCP reservation is recommended).
2. Open Homey and go to **Devices → + → 4HEAT Pellet Stove**.
3. Enter the local **IP address** and **TCP port** (80), then click **Connect & add**.

## Support & Contributing

Questions or stove compatibility feedback are welcome in the [Homey Community Forum topic](https://community.homey.app/t/app-pro-4heat-pellet-stove-4heat-pinkey-wikey/162929) or via [GitHub Issues](https://github.com/Vullings/nl.kefje00.4heat/issues).