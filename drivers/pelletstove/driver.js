'use strict';

const Homey = require('homey');
const net = require('net');

class FourHeatDriver extends Homey.Driver {

  async onInit() {
    this.log('4HEAT Driver has been initialized');
  }

  /**
   * Controleert via TCP poort 80 of een IP-adres een 4HEAT / PinKEY module is
   */
  async probeFourHeatDevice(ip, port = 80, timeoutMs = 2000) {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let responseData = '';
      let settled = false;

      const finish = (isValid) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(isValid);
      };

      socket.setTimeout(timeoutMs);

      socket.connect(port, ip, () => {
        socket.write('["SEL","0"]\r\n');
      });

      socket.on('data', (chunk) => {
        responseData += chunk.toString('utf8');
        if (responseData.includes('J30') || responseData.includes('B20') || responseData.includes('SEL')) {
          finish(true);
        }
      });

      socket.on('timeout', () => finish(false));
      socket.on('error', () => finish(false));
      socket.on('close', () => {
        const looksLike4Heat = responseData.includes('J30') || responseData.includes('B20') || responseData.includes('SEL');
        finish(looksLike4Heat);
      });
    });
  }

  /**
   * Pairing flow met ManagerDiscovery (primair) + handmatige IP fallback
   */
  async onPair(session) {
    let manualDevice = null;

    session.setHandler('list_devices', async () => {
      if (manualDevice) {
        const dev = manualDevice;
        manualDevice = null;
        return [dev];
      }

      const discoveryStrategy = this.getDiscoveryStrategy();
      const discoveryResults = discoveryStrategy.getDiscoveryResults();
      const devices = [];

      for (const result of Object.values(discoveryResults)) {
        const ip = result.address;
        if (!ip) continue;

        const nameHint = (result.name || result.host || '').toLowerCase();
        const isLikelyName =
          nameHint.includes('4heat') ||
          nameHint.includes('pinkey') ||
          nameHint.includes('wikey') ||
          nameHint.includes('tiemme') ||
          nameHint.includes('esp');

        const is4Heat = await this.probeFourHeatDevice(ip, 80, 1500);
        if (!is4Heat && !isLikelyName) continue;

        const cleanId = result.id || `4heat-${ip.replace(/\./g, '-')}`;
        devices.push({
          name: result.name ? `4HEAT (${result.name})` : `4HEAT Pellet Stove (${ip})`,
          data: {
            id: cleanId,
          },
          store: {
            address: ip,
            port: 80,
          },
          settings: {
            ip: ip,
            port: 80,
          },
        });
      }

      return devices;
    });

    session.setHandler('manual_ip', async (data) => {
      const ip = (data && data.ip ? data.ip : '').trim();
      const port = Number(data && data.port ? data.port : 80);

      if (!ip) {
        throw new Error(this.homey.__('pair.error_invalid_ip') || 'Voer een geldig IP-adres in.');
      }

      const reachable = await this.probeFourHeatDevice(ip, port, 3000);
      if (!reachable) {
        throw new Error(
          this.homey.__('pair.error_unreachable') ||
          `Geen 4HEAT-module gevonden op ${ip}:${port}. Controleer het IP-adres en of de module op hetzelfde Wi-Fi-netwerk zit.`
        );
      }

      manualDevice = {
        name: `4HEAT Pellet Stove (${ip})`,
        data: {
          id: `4heat-${ip.replace(/\./g, '-')}`,
        },
        store: {
          address: ip,
          port: port,
        },
        settings: {
          ip: ip,
          port: port,
        },
      };

      return manualDevice;
    });
  }

  onRepair(session, device) {
    session.setHandler('manual_ip', async (data) => {
      const ip = (data && data.ip ? data.ip : '').trim();
      const port = Number(data && data.port ? data.port : 80);

      const reachable = await this.probeFourHeatDevice(ip, port, 3000);
      if (!reachable) {
        throw new Error(`Geen 4HEAT-module bereikbaar op ${ip}:${port}.`);
      }

      await device.setStoreValue('address', ip);
      await device.setStoreValue('port', port);
      await device.setSettings({ ip, port });
      await session.done();
      return true;
    });
  }

}

module.exports = FourHeatDriver;