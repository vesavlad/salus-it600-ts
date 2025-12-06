#!/usr/bin/env node
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { IT600Gateway } from './gateway';

const argv = yargs(hideBin(process.argv))
  .option('host', {
    type: 'string',
    description: 'Network address of your Salus UG600 universal gateway',
    demandOption: true
  })
  .option('euid', {
    type: 'string',
    description: 'EUID which is specified on the bottom of your gateway',
    demandOption: true
  })
  .option('debug', {
    type: 'boolean',
    description: 'Debug mode which prints requests/responses',
    default: false
  })
  .help()
  .parseSync();

async function main() {
  const gateway = new IT600Gateway(argv.euid, argv.host, 80, 5000, argv.debug);

  try {
    await gateway.connect();
  } catch (e: any) {
    console.error(e.message);
    process.exit(1);
  }

  gateway.addClimateUpdateCallback(async (deviceId) => console.log(`Got callback for climate device id: ${deviceId}`));
  gateway.addBinarySensorUpdateCallback(async (deviceId) => console.log(`Got callback for sensor device id: ${deviceId}`));
  gateway.addSwitchUpdateCallback(async (deviceId) => console.log(`Got callback for switch device id: ${deviceId}`));
  gateway.addCoverUpdateCallback(async (deviceId) => console.log(`Got callback for cover device id: ${deviceId}`));

  await gateway.pollStatus(true);

  const climateDevices = gateway.getClimateDevices();
  if (Object.keys(climateDevices).length === 0) {
    console.log("Warning: no climate devices found.");
  } else {
    console.log("All climate devices:");
    console.log(JSON.stringify(climateDevices, null, 2));

    for (const id in climateDevices) {
      console.log(`Climate device ${id} status:`);
      console.log(JSON.stringify(climateDevices[id], null, 2));
      console.log(`Setting heating device ${id} temperature to 21 degrees celsius`);
      await gateway.setClimateDeviceTemperature(id, 21);
    }
  }

  const binarySensors = gateway.getBinarySensorDevices();
  if (Object.keys(binarySensors).length === 0) {
    console.log("Warning: no binary sensor devices found.");
  } else {
    console.log("All binary sensor devices:");
    console.log(JSON.stringify(binarySensors, null, 2));
    for (const id in binarySensors) {
      const device = binarySensors[id];
      console.log(`'${device.name}' is on: ${device.is_on}`);
    }
  }

  const switches = gateway.getSwitchDevices();
  if (Object.keys(switches).length === 0) {
    console.log("Warning: no switch devices found.");
  } else {
    console.log("All switch devices:");
    console.log(JSON.stringify(switches, null, 2));
    for (const id in switches) {
      const device = switches[id];
      console.log(`Toggling device ${id}`);
      if (device.is_on) {
        await gateway.turnOffSwitchDevice(id);
      } else {
        await gateway.turnOnSwitchDevice(id);
      }
    }
  }

  const covers = gateway.getCoverDevices();
  if (Object.keys(covers).length === 0) {
    console.log("Warning: no cover devices found.");
  } else {
    console.log("All cover devices:");
    console.log(JSON.stringify(covers, null, 2));
    for (const id in covers) {
      console.log(`Setting ${id} to 25%`);
      await gateway.setCoverPosition(id, 25);
    }
  }

  const sensors = gateway.getSensorDevices();
  if (Object.keys(sensors).length === 0) {
    console.log("Warning: no sensor devices found.");
  } else {
    console.log("All sensor devices:");
    console.log(JSON.stringify(sensors, null, 2));
  }
}

main().catch(console.error);
