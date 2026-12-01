'use strict';

const Homey = require('homey');
const net = require('net');

const STATE_MAP_NL = {
  0: 'Uit',
  1: 'Opstarten (controle)',
  2: 'Pellets laden',
  3: 'Ontsteken',
  4: 'Stabiliseren',
  5: 'Branden',
  6: 'Eco / Stand-by',
  7: 'Blussen',
  8: 'Blussen',
  9: 'Blussen',
  10: 'Alarm / Storing',
  11: 'Eco / Temperatuur bereikt',
  12: 'Stand-by (Eco-stop)',
  13: 'Herstart / Wachtstand',
};

const STATE_MAP_EN = {
  0: 'Off',
  1: 'Starting (check)',
  2: 'Loading pellets',
  3: 'Igniting',
  4: 'Stabilizing',
  5: 'Burning',
  6: 'Eco / Stand-by',
  7: 'Extinguishing',
  8: 'Extinguishing',
  9: 'Extinguishing',
  10: 'Alarm / Error',
  11: 'Eco / Target reached',
  12: 'Stand-by (Eco-stop)',
  13: 'Restart / Standby',
};

const ERROR_MAP_NL = {
  1: 'E01 - Veiligheidsthermostaat / Rookgas',
  2: 'E02 - Drukschakelaar / Luchtstroom',
  3: 'E03 - Ontsteking mislukt',
  4: 'E04 - Vlam uitgevallen / Pellets op',
  5: 'E05 - Rookgassensor defect',
  6: 'E06 - Kamertemperatuursensor defect',
  7: 'Blussen',
  8: 'Blussen',
  9: 'Blussen',
  10: 'E10 - Elektronische storing',
};

const ERROR_MAP_EN = {
  1: 'E01 - Safety thermostat / Exhaust',
  2: 'E02 - Pressure switch / Airflow',
  3: 'E03 - Ignition failed',
  4: 'E04 - Flame lost / Out of pellets',
  5: 'E05 - Exhaust sensor fault',
  6: 'E06 - Room sensor fault',
  7: 'Blussen',
  8: 'Blussen',
  9: 'Blussen',
  10: 'E10 - Electronic board fault',
};

class PelletStoveDevice extends Homey.Device {
  async onInit() {
    this.log(`4HEAT PelletStoveDevice v3.0.0 gestart (${this.getName()})`);
    this.tcpQueue = Promise.resolve();
    this.debugBuffer = [];

    const requiredCaps = [
      'stove_power',
      'stove_state',
      'stove_power_sensor',
      'stove_error',
      'measure_temperature.room',
      'measure_temperature.setpoint',
      'measure_temperature.exhaust',
    ];

    for (const cap of requiredCaps) {
      if (!this.hasCapability(cap)) {
        await this.addCapability(cap);
      }
    }

    await this.updatePowerCapabilityOptions();

    this.registerCapabilityListener('onoff', async (value) => {
      await this.setPower(value);
    });

    this.registerCapabilityListener('target_temperature', async (value) => {
      await this._syncTargetTempLog(value);
      await this.setTargetTemperature(value);
      await this.setCapabilityValue('measure_temperature.setpoint', Math.round(value));
    });

    this.registerCapabilityListener('stove_power', async (value) => {
      await this.setStovePower(value);
      await this.setCapabilityValue('stove_power_sensor', this.getPowerLabel(value));
    });

    this.errorTrigger = this.homey.flow.getDeviceTriggerCard('stove_error_triggered');

    const errorCondition = this.homey.flow.getConditionCard('has_stove_error');
    errorCondition.registerRunListener(async (args) => {
      const errVal = args.device.getCapabilityValue('stove_error');
      return Boolean(errVal && errVal !== 'Geen fout' && errVal !== 'No error');
    });

    const powerAction = this.homey.flow.getActionCard('set_stove_power');
    powerAction.registerRunListener(async (args) => {
      await args.device.setStovePower(args.power);
      await args.device.setCapabilityValue('stove_power', args.power);
      await args.device.setCapabilityValue('stove_power_sensor', args.device.getPowerLabel(args.power));
    });

    await this.pollStove();
    this.startPolling();
  }

  isDutch() {
    return (this.homey.i18n.getLanguage() || 'en').startsWith('nl');
  }

  debugLog(...args) {
    const line = `[${new Date().toISOString()}] ${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')}`;
    this.debugBuffer.push(line);
    if (this.debugBuffer.length > 50) {
      this.debugBuffer.shift();
    }
    if (this.getSetting('debug_enabled')) {
      this.log('[DEBUG]', ...args);
    }
  }

  getMaxPowerLevels() {
    return Number(this.getSetting('power_levels_count') || 4);
  }

  getAutoRegisterValue() {
    return this.getMaxPowerLevels() === 5 ? 6 : 5;
  }

  getPowerLabel(powerId) {
    if (powerId === 'auto') {
      return this.isDutch() ? 'Automatisch' : 'Automatic';
    }
    return `P${powerId}`;
  }

  async updatePowerCapabilityOptions() {
    const maxLevels = this.getMaxPowerLevels();
    const values = [
      { id: 'auto', title: { en: 'Automatic', nl: 'Automatisch' } },
      { id: '1', title: { en: 'P1', nl: 'P1' } },
      { id: '2', title: { en: 'P2', nl: 'P2' } },
      { id: '3', title: { en: 'P3', nl: 'P3' } },
      { id: '4', title: { en: 'P4', nl: 'P4' } },
    ];
    if (maxLevels === 5) {
      values.push({ id: '5', title: { en: 'P5', nl: 'P5' } });
    }
    await this.setCapabilityOptions('stove_power', { values });
  }

  startPolling() {
    if (this.pollTimer) {
      this.homey.clearInterval(this.pollTimer);
    }
    const intervalSec = this.getSetting('poll_interval') || 30;
    this.pollTimer = this.homey.setInterval(() => {
      this.pollStove().catch((err) => this.error('Poll fout:', err.message));
    }, intervalSec * 1000);
  }

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('debug_enabled')) {
      if (newSettings.debug_enabled) {
        this.log('[DIAGNOSTIC] Debug-logging ingeschakeld door gebruiker. Recente buffer:', this.debugBuffer.join(' | '));
      } else {
        this.log('[DIAGNOSTIC] Debug-logging uitgeschakeld door gebruiker.');
      }
    }
    if (changedKeys.includes('power_levels_count')) {
      setTimeout(() => {
        this.updatePowerCapabilityOptions().catch((err) => this.error('Fout bij bijwerken vermogensstanden:', err.message));
      }, 200);
    }
    if (changedKeys.includes('poll_interval')) {
      this.startPolling();
    }
    setTimeout(() => {
      this.pollStove().catch((err) => this.error('Poll fout na instellingen:', err.message));
    }, 300);
  }

  onDeleted() {
    if (this.pollTimer) {
      this.homey.clearInterval(this.pollTimer);
    }
  }

  sendTcpCommand(payloadArray) {
    const run = () => new Promise((resolve, reject) => {
      const host = this.getSetting('ip_address') || '192.168.1.100';
      const port = this.getSetting('port') || 80;
      const isWrite = payloadArray[0] === 'SEC';
      const client = new net.Socket();
      let responseData = '';
      let settled = false;

      const done = (err, res) => {
        if (settled) return;
        settled = true;
        client.destroy();
        if (err) {
          this.debugLog(`TCP fout (${host}:${port}):`, err.message);
          reject(err);
        } else {
          this.debugLog(`TCP antwoord (${host}:${port}):`, res);
          resolve(res);
        }
      };

      client.setTimeout(4000);
      this.debugLog(`TCP verzend naar ${host}:${port}:`, payloadArray);

      client.connect(port, host, () => {
        client.write(JSON.stringify(payloadArray));
        if (isWrite) {
          setTimeout(() => done(null, responseData.trim()), 600);
        }
      });

      client.on('data', (chunk) => {
        responseData += chunk.toString('utf8');
        if (isWrite || responseData.includes(']')) {
          done(null, responseData.trim());
        }
      });

      client.on('close', () => done(null, responseData.trim()));
      client.on('timeout', () => done(new Error(`TCP timeout op ${host}:${port}`)));
      client.on('error', (err) => done(err));
    });

    const next = this.tcpQueue.then(run, run);
    this.tcpQueue = next.catch(() => {});
    return next;
  }

  async pollStove() {
    try {
      const raw = await this.sendTcpCommand(['SEL', '0']);
      if (!raw) return;

      const startIdx = raw.indexOf('[');
      const endIdx = raw.lastIndexOf(']');
      if (startIdx === -1 || endIdx === -1) return;

      const registers = JSON.parse(raw.slice(startIdx, endIdx + 1));
      const regTargetTemp = (this.getSetting('reg_target_temp') || 'B21700').trim().toUpperCase();
      const regPowerLevel = (this.getSetting('reg_power_level') || 'B20816').trim().toUpperCase();

      if (this.getSetting('debug_enabled')) {
        await this.setSettings({ last_raw_registers: registers.join(', ') }).catch(() => {});
      }

      let stateCode = null;
      let errorCode = 0;
      let exhaustTemp = null;
      let roomTemp = null;
      let targetTemp = null;
      let rawPowerVal = null;

      for (const item of registers) {
        if (typeof item !== 'string' || item.length < 18) continue;
        const regCode = item.substring(0, 6).toUpperCase();
        const regVal = parseInt(item.substring(6), 10);
        if (Number.isNaN(regVal)) continue;

        if (regCode === 'J30001') {
          stateCode = regVal;
        } else if (regCode === 'J30002') {
          errorCode = regVal;
        } else if (regCode === 'J30005') {
          exhaustTemp = regVal;
        } else if (regCode === 'J30006') {
          roomTemp = regVal;
        } else if (regCode === regTargetTemp) {
          targetTemp = regVal;
        } else if (regCode === regPowerLevel) {
          rawPowerVal = regVal;
        }
      }

      const nl = this.isDutch();

      if (stateCode !== null) {
        const isOn = stateCode > 0 && stateCode !== 10;
        const stateMap = nl ? STATE_MAP_NL : STATE_MAP_EN;
        const stateText = stateMap[stateCode] || `Status ${stateCode}`;

        if (this.getCapabilityValue('onoff') !== isOn) {
          await this.setCapabilityValue('onoff', isOn);
        }
        if (this.getCapabilityValue('stove_state') !== stateText) {
          await this.setCapabilityValue('stove_state', stateText);
        }

        const hasError = stateCode === 10 || errorCode > 0;
        const noErrorText = nl ? 'Geen fout' : 'No error';
        let errorText = noErrorText;

        if (hasError) {
          const errMap = nl ? ERROR_MAP_NL : ERROR_MAP_EN;
          if (errorCode > 0) {
            errorText = errMap[errorCode] || `E${String(errorCode).padStart(2, '0')} - ${nl ? 'Kachelstoring' : 'Stove error'}`;
          } else {
            errorText = nl ? 'Alarm / Storing' : 'Alarm / Error';
          }
        }

        const prevError = this.getCapabilityValue('stove_error');
        if (prevError !== errorText) {
          await this.setCapabilityValue('stove_error', errorText);
        }

        if (hasError && (prevError === 'Geen fout' || prevError === 'No error' || !prevError) && this.errorTrigger) {
          this.log(`[DIAGNOSTIC] Storing gedetecteerd: ${errorText}`);
          await this.errorTrigger.trigger(this, { error_code: errorText });
        }
      }

      if (exhaustTemp !== null && this.getCapabilityValue('measure_temperature.exhaust') !== exhaustTemp) {
        await this.setCapabilityValue('measure_temperature.exhaust', exhaustTemp);
      }

      if (roomTemp !== null) {
        if (this.getCapabilityValue('measure_temperature') !== roomTemp) {
          await this.setCapabilityValue('measure_temperature', roomTemp);
        }
        if (this.getCapabilityValue('measure_temperature.room') !== roomTemp) {
          await this.setCapabilityValue('measure_temperature.room', roomTemp);
        }
      }

      if (targetTemp !== null) {
        if (this.getCapabilityValue('target_temperature') !== targetTemp) {
          await this.setCapabilityValue('target_temperature', targetTemp);
      await this._syncTargetTempLog(targetTemp);
        }
        if (this.getCapabilityValue('measure_temperature.setpoint') === null || this.getCapabilityValue('measure_temperature.setpoint') !== targetTemp) {
          await this.setCapabilityValue('measure_temperature.setpoint', targetTemp);
        }
      }

      if (rawPowerVal !== null) {
        const autoVal = this.getAutoRegisterValue();
        const maxLevels = this.getMaxPowerLevels();
        let mappedPowerId = null;

        if (rawPowerVal === autoVal || rawPowerVal === 0) {
          mappedPowerId = 'auto';
        } else if (rawPowerVal >= 1 && rawPowerVal <= maxLevels) {
          mappedPowerId = String(rawPowerVal);
        }

        if (mappedPowerId !== null) {
          if (this.getCapabilityValue('stove_power') !== mappedPowerId) {
            await this.setCapabilityValue('stove_power', mappedPowerId);
          }
          const powerLabel = this.getPowerLabel(mappedPowerId);
          if (this.getCapabilityValue('stove_power_sensor') !== powerLabel) {
            await this.setCapabilityValue('stove_power_sensor', powerLabel);
          }
        }
      }

      if (!this.getAvailable()) {
        await this.setAvailable();
      }
    } catch (err) {
      this.error('Fout bij uitlezen 4HEAT / PinKEY:', err.message);
    }
  }

  async setPower(turnOn) {
    const cmd = turnOn ? 'J30001000000000001' : 'J30001000000000000';
    this.log(`Stuur aan/uit commando: ${cmd}`);
    await this.sendTcpCommand(['SEC', '1', cmd]);
  }

  async setTargetTemperature(temp) {
    const regTargetTemp = (this.getSetting('reg_target_temp') || 'B21700').trim().toUpperCase();
    const rounded = Math.round(temp);
    const padded = String(rounded).padStart(12, '0');
    const cmd = `${regTargetTemp}${padded}`;
    this.log(`Stuur doeltemperatuur commando: ${cmd}`);
    await this.sendTcpCommand(['SEC', '1', cmd]);
  }

  async setStovePower(powerId) {
    const regPowerLevel = (this.getSetting('reg_power_level') || 'B20816').trim().toUpperCase();
    const maxLevels = this.getMaxPowerLevels();
    let numericLevel;

    if (powerId === 'auto') {
      numericLevel = this.getAutoRegisterValue();
    } else {
      numericLevel = Number(powerId);
      if (Number.isNaN(numericLevel) || numericLevel < 1 || numericLevel > maxLevels) {
        throw new Error(`Ongeldige vermogensstand voor dit kachelprofiel: ${powerId}`);
      }
    }

    const padded = String(numericLevel).padStart(12, '0');
    const cmd = `${regPowerLevel}${padded}`;
    this.log(`Stuur vermogensstand commando (${powerId} -> ${numericLevel}): ${cmd}`);
    await this.sendTcpCommand(['SEC', '1', cmd]);
  }

  async _syncTargetTempLog(tempValue) {
    try {
      const num = Number(tempValue);
      if (Number.isNaN(num) || num < 7 || num > 40) return;
      const enumId = (Math.round(num * 2) / 2).toFixed(1);
      if (!this.hasCapability('target_temp_log')) {
        await this.addCapability('target_temp_log').catch(() => {});
      }
      if (this.hasCapability('target_temp_log') && this.getCapabilityValue('target_temp_log') !== enumId) {
        await this.setCapabilityValue('target_temp_log', enumId);
      }
    } catch (err) {
      this.error('Failed to update target_temp_log:', err.message);
    }
  }
}

module.exports = PelletStoveDevice;