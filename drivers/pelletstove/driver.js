'use strict';

const Homey = require('homey');
const net = require('net');

class PelletStoveDriver extends Homey.Driver {
  async onInit() {
    this.log('4HEAT / PinKEY driver v3.0.5 klaar (handmatige IP-invoer bij koppelen)');
  }

  testModuleConnection(ip, port = 80, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const client = new net.Socket();
      let data = '';
      let settled = false;

      const finish = (err, res) => {
        if (settled) return;
        settled = true;
        client.destroy();
        if (err) reject(err);
        else resolve(res);
      };

      client.setTimeout(timeoutMs);

      client.connect(port, ip, () => {
        client.write('["SEL","0"]');
      });

      client.on('data', (chunk) => {
        data += chunk.toString('utf8');
        if (data.includes('J30001') || data.includes('B20') || data.includes('J30') || data.includes(']')) {
          if (data.includes('[')) {
            finish(null, data);
          } else {
            finish(new Error('Onbekend antwoord ontvangen van dit IP-adres (geen 4HEAT/PinKEY-module).'));
          }
        }
      });

      client.on('timeout', () => {
        finish(new Error(`Geen reactie (time-out) op ${ip}:${port}. Controleer het IP-adres en of de module online is.`));
      });

      client.on('error', (err) => {
        finish(new Error(`Kan geen verbinding maken met ${ip}:${port} (${err.message}).`));
      });

      client.on('close', () => {
        if (!settled) {
          finish(new Error(`Verbinding gesloten door ${ip}:${port} zonder registerdata.`));
        }
      });
    });
  }

  async onPair(session) {
    session.setHandler('validate_and_create', async (data) => {
      const ip = (data.ip || '').trim();
      const port = Number(data.port) || 80;
      const name = (data.name || `4HEAT Pelletkachel (${ip})`).trim();

      const ipRegex = /^(\d{1,3}\.){3}\d{1,3}$/;
      if (!ipRegex.test(ip)) {
        throw new Error('Voer een geldig IPv4-adres in (bijvoorbeeld 192.168.3.40).');
      }

      this.log(`Test verbinding tijdens koppelen op ${ip}:${port}...`);
      await this.testModuleConnection(ip, port, 4000);
      this.log(`Verbinding geslaagd op ${ip}:${port}!`);

      return {
        name,
        data: {
          id: `4heat_${ip.replace(/\./g, '_')}_${port}`,
        },
        settings: {
          ip_address: ip,
          port,
        },
      };
    });
  }
}

module.exports = PelletStoveDriver;