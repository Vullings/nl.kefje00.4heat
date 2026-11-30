'use strict';

const Homey = require('homey');

class FourHeatApp extends Homey.App {
  async onInit() {
    this.log('4HEAT Pellet Stove app v3.0.0 (nl.kefje00.4heat) gestart');

    process.on('unhandledRejection', (reason) => {
      this.error('[DIAGNOSTIC] Unhandled Rejection:', reason);
    });

    process.on('uncaughtException', (err) => {
      this.error('[DIAGNOSTIC] Uncaught Exception:', err);
    });
  }
}

module.exports = FourHeatApp;