'use strict';

const Homey = require('homey');
const net = require('net');
const os = require('os');

class FourHeatDriver extends Homey.Driver {

  async onInit() {
    this.log('4HEAT Driver has been initialized');
  }

  /**
   * Controleert via TCP poort 80 of een IP-adres een 4HEAT / PinKEY module is
   */
  async probeFourHeatDevice(ip, port = 80, timeoutMs = 1500) {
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
   * Bepaalt het lokale /24 subnet van Homey (bijv. 192.168.3)
   */
  getLocalSubnetPrefix() {
    const interfaces = os.networkInterfaces();
    for (const ifaceList of Object.values(interfaces)) {
      for (const iface of ifaceList || []) {
        if (iface.family === 'IPv4' && !iface.internal && iface.address) {
          const parts = iface.address.split('.');
          if (parts.length === 4) {
            return `${parts[0]}.${parts[1]}.${parts[2]}`;
          }
        }
      }
    }
    return null;
  }

  /**
   * Scant parallel het lokale /24 subnet op 4HEAT modules (poort 80)
   */
  async scanSubnetForFourHeat(excludeIps = new Set()) {
    const prefix = this.getLocalSubnetPrefix();
    if (!prefix) return [];

    const ipsToScan = [];
    for (let i = 1; i <= 254; i++) {
      const ip = `${prefix}.${i}`;
      if (!excludeIps.has(ip)) ipsToScan.push(ip);
    }

    const found = [];
    const batchSize = 32;

    for (let i = 0; i < ipsToScan.length; i += batchSize) {
      const batch = ipsToScan.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (ip) => {
          const ok = await this.probeFourHeatDevice(ip, 80, 1200);
          return ok ? ip : null;
        })
      );
      for (const ip of results) {
        if (ip) found.push(ip);
      }
    }

    return found;
  }

  /**
   * Pairing flow: ManagerDiscovery (mDNS) + automatische poort-80 subnet-scan + handmatig IP fallback
   */
  async onPair(session) {
    let manualDevice = null;

    session.setHandler('list_devices', async () => {
      if (manualDevice) {
        const dev = manualDevice;
        manualDevice = null;
        return [dev];
      }

      const devices = [];
      const seenIps = new Set();

      // 1. Eerst Homey ManagerDiscovery (mDNS) uitlezen
      const discoveryStrategy = this.getDiscoveryStrategy();
      const discoveryResults = discoveryStrategy.getDiscoveryResults();

      for (const result of Object.values(discoveryResults)) {
        const ip = result.address;
        if (!ip || seenIps.has(ip)) continue;

        const nameHint = (result.name || result.host || '').toLowerCase();
        const isLikelyName =
          nameHint.includes('4heat') ||
          nameHint.includes('pinkey') ||
          nameHint.includes('wikey') ||
          nameHint.includes('tiemme') ||
          nameHint.includes('esp');

        const is4Heat = await this.probeFourHeatDevice(ip, 80, 1200);
        if (!is4Heat && !isLikelyName) continue;

        seenIps.add(ip);
        devices.push({
          name: result.name ? `4HEAT (${result.name})` : `4HEAT Pellet Stove (${ip})`,
          data: { id: result.id || `4heat-${ip.replace(/\./g, '-')}` },
          store: { address: ip, port: 80 },
          settings: { ip: ip, ip_address: ip, host: ip, address: ip, port: 80 },
        });
      }

      // 2. Fallback: als mDNS geen 4HEAT-module vond, scan het lokale /24 subnet op poort 80
      if (devices.length === 0) {
        const scannedIps = await this.scanSubnetForFourHeat(seenIps);
        for (const ip of scannedIps) {
          seenIps.add(ip);
          devices.push({
            name: `4HEAT Pellet Stove (${ip})`,
            data: { id: `4heat-${ip.replace(/\./g, '-')}` },
            store: { address: ip, port: 80 },
            settings: { ip: ip, ip_address: ip, host: ip, address: ip, port: 80 },
          });
        }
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
        data: { id: `4heat-${ip.replace(/\./g, '-')}` },
        store: { address: ip, port },
        settings: { ip_address: ip, port },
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