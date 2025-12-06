import axios, { AxiosInstance } from 'axios';
import { Mutex } from 'async-mutex';
import { IT600Encryptor } from './encryptor';
import {
  GatewayDevice,
  ClimateDevice,
  BinarySensorDevice,
  SwitchDevice,
  CoverDevice,
  SensorDevice
} from './models';
import {
  TEMP_CELSIUS,
  HVAC_MODE_OFF,
  HVAC_MODE_HEAT,
  HVAC_MODE_COOL,
  HVAC_MODE_AUTO,
  CURRENT_HVAC_OFF,
  CURRENT_HVAC_IDLE,
  CURRENT_HVAC_HEAT,
  CURRENT_HVAC_HEAT_IDLE,
  CURRENT_HVAC_COOL,
  CURRENT_HVAC_COOL_IDLE,
  PRESET_OFF,
  PRESET_PERMANENT_HOLD,
  PRESET_FOLLOW_SCHEDULE,
  PRESET_ECO,
  PRESET_TEMPORARY_HOLD,
  FAN_MODE_OFF,
  FAN_MODE_HIGH,
  FAN_MODE_MEDIUM,
  FAN_MODE_LOW,
  FAN_MODE_AUTO,
  SUPPORT_TARGET_TEMPERATURE,
  SUPPORT_PRESET_MODE,
  SUPPORT_FAN_MODE,
  SUPPORT_OPEN,
  SUPPORT_CLOSE,
  SUPPORT_SET_POSITION
} from './const';

// Simple logger shim
const _LOGGER = {
  debug: (msg: string, ...args: any[]) => console.debug(`[DEBUG] ${msg}`, ...args),
  error: (msg: string, ...args: any[]) => console.error(`[ERROR] ${msg}`, ...args),
  info: (msg: string, ...args: any[]) => console.info(`[INFO] ${msg}`, ...args),
};

export class IT600Gateway {
  private _encryptor: IT600Encryptor;
  private _host: string;
  private _port: number;
  private _request_timeout: number;
  private _debug: boolean;
  private _lock: Mutex;
  private _axios: AxiosInstance;

  private _gateway_device: GatewayDevice | null = null;
  private _climate_devices: Record<string, ClimateDevice> = {};
  private _binary_sensor_devices: Record<string, BinarySensorDevice> = {};
  private _switch_devices: Record<string, SwitchDevice> = {};
  private _cover_devices: Record<string, CoverDevice> = {};
  private _sensor_devices: Record<string, SensorDevice> = {};

  private _climate_update_callbacks: Array<(deviceId: string) => Promise<void>> = [];
  private _binary_sensor_update_callbacks: Array<(deviceId: string) => Promise<void>> = [];
  private _switch_update_callbacks: Array<(deviceId: string) => Promise<void>> = [];
  private _cover_update_callbacks: Array<(deviceId: string) => Promise<void>> = [];
  private _sensor_update_callbacks: Array<(deviceId: string) => Promise<void>> = [];

  constructor(
    euid: string,
    host: string,
    port: number = 80,
    request_timeout: number = 5000, // ms
    debug: boolean = false
  ) {
    this._encryptor = new IT600Encryptor(euid);
    this._host = host;
    this._port = port;
    this._request_timeout = request_timeout;
    this._debug = debug;
    this._lock = new Mutex();
    this._axios = axios.create({
      timeout: this._request_timeout,
      headers: { 'Content-Type': 'application/json' },
      responseType: 'arraybuffer' // Important for decryption
    });
  }

  public async connect(): Promise<string> {
    _LOGGER.debug(`Trying to connect to gateway at ${this._host}`);

    try {
      const allDevices = await this._makeEncryptedRequest('read', {
        requestAttr: 'readall'
      });

      const gateway = allDevices.id.find((x: any) => 
        x.sGateway && x.sGateway.NetworkLANMAC && x.sGateway.NetworkLANMAC.length > 0
      );

      if (!gateway) {
        throw new Error("Error occurred while communicating with iT600 gateway: response did not contain gateway information");
      }

      return gateway.sGateway.NetworkLANMAC;
    } catch (e: any) {
      try {
        await this._axios.get(`http://${this._host}:${this._port}/`, { timeout: this._request_timeout });
      } catch (ex) {
        throw new Error("Error occurred while communicating with iT600 gateway: check if you have specified host/IP address correctly");
      }
      throw new Error("Error occurred while communicating with iT600 gateway: check if you have specified EUID correctly");
    }
  }

  public async pollStatus(sendCallback: boolean = false): Promise<void> {
    let allDevices: any;
    try {
      allDevices = await this._makeEncryptedRequest('read', {
        requestAttr: 'readall'
      });
    } catch (e) {
      _LOGGER.error("Failed to poll status", e);
      return;
    }

    try {
      const gatewayDevices = allDevices.id.filter((x: any) => "sGateway" in x);
      await this._refreshGatewayDevice(gatewayDevices, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll gateway device", e);
    }

    try {
      const climateDevices = allDevices.id.filter((x: any) => "sIT600TH" in x || "sTherS" in x);
      await this._refreshClimateDevices(climateDevices, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll climate devices", e);
    }

    try {
      const binarySensors = allDevices.id.filter((x: any) => 
        "sIASZS" in x || 
        ("sBasicS" in x && x.sBasicS.ModelIdentifier && ["it600MINITRV", "it600Receiver", "SmokeSensor-EM"].includes(x.sBasicS.ModelIdentifier))
      );
      await this._refreshBinarySensorDevices(binarySensors, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll binary sensors", e);
    }

    try {
      const sensors = allDevices.id.filter((x: any) => "sTempS" in x);
      await this._refreshSensorDevices(sensors, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll sensors", e);
    }

    try {
      const switches = allDevices.id.filter((x: any) => "sOnOffS" in x);
      await this._refreshSwitchDevices(switches, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll switches", e);
    }

    try {
      const covers = allDevices.id.filter((x: any) => "sLevelS" in x);
      await this._refreshCoverDevices(covers, sendCallback);
    } catch (e) {
      _LOGGER.error("Failed to poll covers", e);
    }
  }

  private async _refreshGatewayDevice(devices: any[], sendCallback: boolean): Promise<void> {
    if (!devices || devices.length === 0) return;

    const status = await this._makeEncryptedRequest('read', {
      requestAttr: 'deviceid',
      id: devices.map(d => ({ data: d.data }))
    });

    for (const deviceStatus of status.id) {
      const uniqueId = deviceStatus.sGateway?.NetworkLANMAC;
      if (!uniqueId) continue;

      const model = deviceStatus.sGateway?.ModelIdentifier;

      try {
        this._gateway_device = {
          name: model,
          unique_id: uniqueId,
          data: deviceStatus.data,
          manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
          model: model,
          sw_version: deviceStatus.sOTA?.OTAFirmwareVersion_d
        };
      } catch (e) {
        _LOGGER.error(`Failed to poll gateway ${uniqueId}`, e);
      }
    }
    _LOGGER.debug("Refreshed gateway device");
  }

  private async _refreshClimateDevices(devices: any[], sendCallback: boolean): Promise<void> {
    const localDevices: Record<string, ClimateDevice> = {};

    if (devices && devices.length > 0) {
      const status = await this._makeEncryptedRequest('read', {
        requestAttr: 'deviceid',
        id: devices.map(d => ({ data: d.data }))
      });

      for (const deviceStatus of status.id) {
        const uniqueId = deviceStatus.data?.UniID;
        if (!uniqueId) continue;

        try {
          const model = deviceStatus.DeviceL?.ModelIdentifier_i;
          const th = deviceStatus.sIT600TH;
          const ther = deviceStatus.sTherS;
          const scomm = deviceStatus.sComm;
          const sfans = deviceStatus.sFanS;

          const globalArgs = {
            available: deviceStatus.sZDOInfo?.OnlineStatus_i === 1,
            name: JSON.parse(deviceStatus.sZDO?.DeviceName || '{"deviceName": "Unknown"}').deviceName,
            unique_id: uniqueId,
            temperature_unit: TEMP_CELSIUS,
            precision: 0.1,
            device_class: "temperature",
            data: deviceStatus.data,
            manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
            model: model,
            sw_version: deviceStatus.sZDO?.FirmwareVersion
          };

          let device: ClimateDevice | null = null;

          if (th) {
            let currentHumidity: number | undefined;
            if (model && model.includes("SQ610")) {
              currentHumidity = th.SunnySetpoint_x100;
            }

            device = {
              ...globalArgs,
              current_humidity: currentHumidity,
              current_temperature: th.LocalTemperature_x100 / 100,
              target_temperature: th.HeatingSetpoint_x100 / 100,
              max_temp: (th.MaxHeatSetpoint_x100 || 3500) / 100,
              min_temp: (th.MinHeatSetpoint_x100 || 500) / 100,
              hvac_mode: th.HoldType === 7 ? HVAC_MODE_OFF : th.HoldType === 2 ? HVAC_MODE_HEAT : HVAC_MODE_AUTO,
              hvac_action: th.HoldType === 7 ? CURRENT_HVAC_OFF : (th.RunningState % 2 === 0 ? CURRENT_HVAC_IDLE : CURRENT_HVAC_HEAT),
              hvac_modes: [HVAC_MODE_OFF, HVAC_MODE_HEAT, HVAC_MODE_AUTO],
              preset_mode: th.HoldType === 7 ? PRESET_OFF : th.HoldType === 2 ? PRESET_PERMANENT_HOLD : PRESET_FOLLOW_SCHEDULE,
              preset_modes: [PRESET_FOLLOW_SCHEDULE, PRESET_PERMANENT_HOLD, PRESET_OFF],
              supported_features: SUPPORT_TARGET_TEMPERATURE | SUPPORT_PRESET_MODE,
            };
          } else if (ther && scomm && sfans) {
            const isHeating = ther.SystemMode === 4;
            const fanMode = sfans.FanMode !== undefined ? sfans.FanMode : 5;

            device = {
              ...globalArgs,
              current_humidity: undefined,
              current_temperature: ther.LocalTemperature_x100 / 100,
              target_temperature: isHeating ? (ther.HeatingSetpoint_x100 / 100) : (ther.CoolingSetpoint_x100 / 100),
              max_temp: isHeating ? ((ther.MaxHeatSetpoint_x100 || 4000) / 100) : ((ther.MaxCoolSetpoint_x100 || 4000) / 100),
              min_temp: isHeating ? ((ther.MinHeatSetpoint_x100 || 500) / 100) : ((ther.MinCoolSetpoint_x100 || 500) / 100),
              hvac_mode: ther.SystemMode === 4 ? HVAC_MODE_HEAT : ther.SystemMode === 3 ? HVAC_MODE_COOL : HVAC_MODE_AUTO,
              hvac_action: scomm.HoldType === 7 ? CURRENT_HVAC_OFF :
                           ther.RunningState === 0 ? CURRENT_HVAC_IDLE :
                           (isHeating && ther.RunningState === 33) ? CURRENT_HVAC_HEAT :
                           isHeating ? CURRENT_HVAC_HEAT_IDLE :
                           ther.RunningState === 66 ? CURRENT_HVAC_COOL : CURRENT_HVAC_COOL_IDLE,
              hvac_modes: [HVAC_MODE_HEAT, HVAC_MODE_COOL, HVAC_MODE_AUTO],
              preset_mode: scomm.HoldType === 7 ? PRESET_OFF :
                           scomm.HoldType === 2 ? PRESET_PERMANENT_HOLD :
                           scomm.HoldType === 10 ? PRESET_ECO :
                           scomm.HoldType === 1 ? PRESET_TEMPORARY_HOLD : PRESET_FOLLOW_SCHEDULE,
              preset_modes: [PRESET_OFF, PRESET_PERMANENT_HOLD, PRESET_ECO, PRESET_TEMPORARY_HOLD, PRESET_FOLLOW_SCHEDULE],
              fan_mode: fanMode === 0 ? FAN_MODE_OFF :
                        fanMode === 3 ? FAN_MODE_HIGH :
                        fanMode === 2 ? FAN_MODE_MEDIUM :
                        fanMode === 1 ? FAN_MODE_LOW : FAN_MODE_AUTO,
              fan_modes: [FAN_MODE_AUTO, FAN_MODE_HIGH, FAN_MODE_MEDIUM, FAN_MODE_LOW, FAN_MODE_OFF],
              locked: deviceStatus.sTherUIS?.LockKey === 1,
              supported_features: SUPPORT_TARGET_TEMPERATURE | SUPPORT_PRESET_MODE | SUPPORT_FAN_MODE,
            };
          }

          if (device) {
            localDevices[device.unique_id] = device;
            if (sendCallback) {
              this._climate_devices[device.unique_id] = device;
              await this._sendClimateUpdateCallback(device.unique_id);
            }
          }
        } catch (e) {
          _LOGGER.error(`Failed to poll device ${uniqueId}`, e);
        }
      }
    }
    this._climate_devices = localDevices;
    _LOGGER.debug(`Refreshed ${Object.keys(this._climate_devices).length} climate devices`);
  }

  private async _refreshBinarySensorDevices(devices: any[], sendCallback: boolean): Promise<void> {
    const localDevices: Record<string, BinarySensorDevice> = {};
    
    if (devices && devices.length > 0) {
      const status = await this._makeEncryptedRequest('read', {
        requestAttr: 'deviceid',
        id: devices.map(d => ({ data: d.data }))
      });

      for (const deviceStatus of status.id) {
        const uniqueId = deviceStatus.data?.UniID;
        if (!uniqueId) continue;

        try {
          const model = deviceStatus.DeviceL?.ModelIdentifier_i;
          let isOn: boolean | undefined;

          if (["it600MINITRV", "it600Receiver"].includes(model)) {
            isOn = deviceStatus.sIT600I?.RelayStatus;
          } else if (model === "SmokeSensor-EM") {
            isOn = deviceStatus.sIASZS?.ErrorIASZSAlarmed1;
            if (isOn === undefined) isOn = false; // Default to 0
          } else {
            isOn = deviceStatus.sIASZS?.ErrorIASZSAlarmed1;
          }

          if (isOn === undefined) continue;
          if (model === "SB600") continue;

          const device: BinarySensorDevice = {
            available: deviceStatus.sZDOInfo?.OnlineStatus_i === 1,
            name: JSON.parse(deviceStatus.sZDO?.DeviceName || '{"deviceName": "Unknown"}').deviceName,
            unique_id: uniqueId,
            is_on: isOn === true || (isOn as any) === 1,
            device_class: (model === "SW600" || model === "OS600") ? "window" :
                          model === "WLS600" ? "moisture" :
                          model === "SmokeSensor-EM" ? "smoke" :
                          model === "it600MINITRV" ? "valve" :
                          model === "it600Receiver" ? "receiver" : "unknown",
            data: deviceStatus.data,
            manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
            model: model,
            sw_version: deviceStatus.sZDO?.FirmwareVersion
          };

          localDevices[device.unique_id] = device;
          if (sendCallback) {
            this._binary_sensor_devices[device.unique_id] = device;
            await this._sendBinarySensorUpdateCallback(device.unique_id);
          }
        } catch (e) {
          _LOGGER.error(`Failed to poll device ${uniqueId}`, e);
        }
      }
    }
    this._binary_sensor_devices = localDevices;
    _LOGGER.debug(`Refreshed ${Object.keys(this._binary_sensor_devices).length} binary sensor devices`);
  }

  private async _refreshSwitchDevices(devices: any[], sendCallback: boolean): Promise<void> {
    const localDevices: Record<string, SwitchDevice> = {};

    if (devices && devices.length > 0) {
      const status = await this._makeEncryptedRequest('read', {
        requestAttr: 'deviceid',
        id: devices.map(d => ({ data: d.data }))
      });

      for (const deviceStatus of status.id) {
        let uniqueId = deviceStatus.data?.UniID;
        if (!uniqueId) continue;
        uniqueId = uniqueId + "_" + deviceStatus.data.Endpoint;

        try {
          if (deviceStatus.sLevelS) continue; // Skip roller shutter

          const isOn = deviceStatus.sOnOffS?.OnOff;
          if (isOn === undefined) continue;

          const model = deviceStatus.DeviceL?.ModelIdentifier_i;

          const device: SwitchDevice = {
            available: deviceStatus.sZDOInfo?.OnlineStatus_i === 1,
            name: JSON.parse(deviceStatus.sZDO?.DeviceName || `{"deviceName": ${JSON.stringify(uniqueId)}}`).deviceName,
            unique_id: uniqueId,
            is_on: isOn === 1,
            device_class: (model === "SP600" || model === "SPE600") ? "outlet" : "switch",
            data: deviceStatus.data,
            manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
            model: model,
            sw_version: deviceStatus.sZDO?.FirmwareVersion
          };

          localDevices[device.unique_id] = device;
          if (sendCallback) {
            this._switch_devices[device.unique_id] = device;
            await this._sendSwitchUpdateCallback(device.unique_id);
          }
        } catch (e) {
          _LOGGER.error(`Failed to poll device ${uniqueId}`, e);
        }
      }
    }
    this._switch_devices = localDevices;
    _LOGGER.debug(`Refreshed ${Object.keys(this._switch_devices).length} switch devices`);
  }

  private async _refreshCoverDevices(devices: any[], sendCallback: boolean): Promise<void> {
    const localDevices: Record<string, CoverDevice> = {};

    if (devices && devices.length > 0) {
      const status = await this._makeEncryptedRequest('read', {
        requestAttr: 'deviceid',
        id: devices.map(d => ({ data: d.data }))
      });

      for (const deviceStatus of status.id) {
        const uniqueId = deviceStatus.data?.UniID;
        if (!uniqueId) continue;

        try {
          if (deviceStatus.sButtonS?.Mode === 0) continue;

          const model = deviceStatus.DeviceL?.ModelIdentifier_i;
          const currentPosition = deviceStatus.sLevelS?.CurrentLevel;
          const moveToLevelF = deviceStatus.sLevelS?.MoveToLevel_f;

          let setPosition: number | null = null;
          if (moveToLevelF && moveToLevelF.length >= 2) {
            setPosition = parseInt(moveToLevelF.substring(0, 2), 16);
          }

          const device: CoverDevice = {
            available: deviceStatus.sZDOInfo?.OnlineStatus_i === 1,
            name: JSON.parse(deviceStatus.sZDO?.DeviceName || '{"deviceName": "Unknown"}').deviceName,
            unique_id: uniqueId,
            current_cover_position: currentPosition,
            is_opening: setPosition !== null && currentPosition < setPosition,
            is_closing: setPosition !== null && currentPosition > setPosition,
            is_closed: currentPosition === 0,
            supported_features: SUPPORT_OPEN | SUPPORT_CLOSE | SUPPORT_SET_POSITION,
            device_class: undefined,
            data: deviceStatus.data,
            manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
            model: model,
            sw_version: deviceStatus.sZDO?.FirmwareVersion
          };

          localDevices[device.unique_id] = device;
          if (sendCallback) {
            this._cover_devices[device.unique_id] = device;
            await this._sendCoverUpdateCallback(device.unique_id);
          }
        } catch (e) {
          _LOGGER.error(`Failed to poll device ${uniqueId}`, e);
        }
      }
    }
    this._cover_devices = localDevices;
    _LOGGER.debug(`Refreshed ${Object.keys(this._cover_devices).length} cover devices`);
  }

  private async _refreshSensorDevices(devices: any[], sendCallback: boolean): Promise<void> {
    const localDevices: Record<string, SensorDevice> = {};

    if (devices && devices.length > 0) {
      const status = await this._makeEncryptedRequest('read', {
        requestAttr: 'deviceid',
        id: devices.map(d => ({ data: d.data }))
      });

      for (const deviceStatus of status.id) {
        let uniqueId = deviceStatus.data?.UniID;
        if (!uniqueId) continue;

        try {
          const temperature = deviceStatus.sTempS?.MeasuredValue_x100;
          if (temperature === undefined) continue;

          uniqueId = uniqueId + "_temp";
          const model = deviceStatus.DeviceL?.ModelIdentifier_i;

          const device: SensorDevice = {
            available: deviceStatus.sZDOInfo?.OnlineStatus_i === 1,
            name: JSON.parse(deviceStatus.sZDO?.DeviceName || '{"deviceName": "Unknown"}').deviceName,
            unique_id: uniqueId,
            state: temperature / 100,
            unit_of_measurement: TEMP_CELSIUS,
            device_class: "temperature",
            data: deviceStatus.data,
            manufacturer: deviceStatus.sBasicS?.ManufactureName || "SALUS",
            model: model,
            sw_version: deviceStatus.sZDO?.FirmwareVersion
          };

          localDevices[device.unique_id] = device;
          if (sendCallback) {
            this._sensor_devices[device.unique_id] = device;
            await this._sendSensorUpdateCallback(device.unique_id);
          }
        } catch (e) {
          _LOGGER.error(`Failed to poll device ${uniqueId}`, e);
        }
      }
    }
    this._sensor_devices = localDevices;
    _LOGGER.debug(`Refreshed ${Object.keys(this._sensor_devices).length} sensor devices`);
  }

  // Callbacks
  private async _sendClimateUpdateCallback(deviceId: string): Promise<void> {
    for (const cb of this._climate_update_callbacks) await cb(deviceId);
  }
  private async _sendBinarySensorUpdateCallback(deviceId: string): Promise<void> {
    for (const cb of this._binary_sensor_update_callbacks) await cb(deviceId);
  }
  private async _sendSwitchUpdateCallback(deviceId: string): Promise<void> {
    for (const cb of this._switch_update_callbacks) await cb(deviceId);
  }
  private async _sendCoverUpdateCallback(deviceId: string): Promise<void> {
    for (const cb of this._cover_update_callbacks) await cb(deviceId);
  }
  private async _sendSensorUpdateCallback(deviceId: string): Promise<void> {
    for (const cb of this._sensor_update_callbacks) await cb(deviceId);
  }

  // Getters
  public getGatewayDevice(): GatewayDevice | null { return this._gateway_device; }
  public getClimateDevices(): Record<string, ClimateDevice> { return this._climate_devices; }
  public getClimateDevice(deviceId: string): ClimateDevice | undefined { return this._climate_devices[deviceId]; }
  public getBinarySensorDevices(): Record<string, BinarySensorDevice> { return this._binary_sensor_devices; }
  public getBinarySensorDevice(deviceId: string): BinarySensorDevice | undefined { return this._binary_sensor_devices[deviceId]; }
  public getSwitchDevices(): Record<string, SwitchDevice> { return this._switch_devices; }
  public getSwitchDevice(deviceId: string): SwitchDevice | undefined { return this._switch_devices[deviceId]; }
  public getCoverDevices(): Record<string, CoverDevice> { return this._cover_devices; }
  public getCoverDevice(deviceId: string): CoverDevice | undefined { return this._cover_devices[deviceId]; }
  public getSensorDevices(): Record<string, SensorDevice> { return this._sensor_devices; }
  public getSensorDevice(deviceId: string): SensorDevice | undefined { return this._sensor_devices[deviceId]; }

  // Setters
  public async setCoverPosition(deviceId: string, position: number): Promise<void> {
    if (position < 0 || position > 100) throw new Error("position must be between 0 and 100");
    const device = this.getCoverDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set cover position: device not found ${deviceId}`);
      return;
    }
    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{
        data: device.data,
        sLevelS: { SetMoveToLevel: `${position.toString(16).padStart(2, '0')}FFFF` }
      }]
    });
  }

  public async openCover(deviceId: string): Promise<void> { await this.setCoverPosition(deviceId, 100); }
  public async closeCover(deviceId: string): Promise<void> { await this.setCoverPosition(deviceId, 0); }

  public async turnOnSwitchDevice(deviceId: string): Promise<void> {
    const device = this.getSwitchDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot turn on: device not found ${deviceId}`);
      return;
    }
    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, sOnOffS: { SetOnOff: 1 } }]
    });
  }

  public async turnOffSwitchDevice(deviceId: string): Promise<void> {
    const device = this.getSwitchDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot turn off: device not found ${deviceId}`);
      return;
    }
    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, sOnOffS: { SetOnOff: 0 } }]
    });
  }

  public async setClimateDevicePreset(deviceId: string, preset: string): Promise<void> {
    const device = this.getClimateDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set preset: device not found ${deviceId}`);
      return;
    }

    let requestData: any;
    if (device.model === 'FC600') {
      const val = preset === PRESET_OFF ? 7 : preset === PRESET_ECO ? 10 : preset === PRESET_PERMANENT_HOLD ? 2 : preset === PRESET_TEMPORARY_HOLD ? 1 : 0;
      requestData = { sComm: { SetHoldType: val } };
    } else {
      const val = preset === PRESET_OFF ? 7 : preset === PRESET_PERMANENT_HOLD ? 2 : 0;
      requestData = { sIT600TH: { SetHoldType: val } };
    }

    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, ...requestData }]
    });
  }

  public async setClimateDeviceMode(deviceId: string, mode: string): Promise<void> {
    const device = this.getClimateDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set mode: device not found ${deviceId}`);
      return;
    }

    let requestData: any;
    if (device.model === 'FC600') {
      const val = mode === HVAC_MODE_HEAT ? 4 : mode === HVAC_MODE_COOL ? 3 : 0; // Auto is 0? Original code says HVAC_MODE_AUTO -> else 0? No, original: 4 if HEAT else 3 if COOL else HVAC_MODE_AUTO (which is "auto"). Wait.
      // Original: 4 if mode == HVAC_MODE_HEAT else 3 if mode == HVAC_MODE_COOL else HVAC_MODE_AUTO
      // But SetSystemMode expects an integer. HVAC_MODE_AUTO is "auto".
      // Let's check original code again.
      // `4 if mode == HVAC_MODE_HEAT else 3 if mode == HVAC_MODE_COOL else HVAC_MODE_AUTO`
      // If HVAC_MODE_AUTO is "auto", then it sends "auto" as SetSystemMode? That seems wrong for a binary/hex protocol.
      // However, looking at `sTherS` in `_refresh_climate_devices`: `is_heating: bool = (ther["SystemMode"] == 4)`.
      // So 4 is Heat, 3 is Cool.
      // If it sends "auto", maybe the gateway handles it? Or maybe I should send 0 or 1?
      // The original code sends `HVAC_MODE_AUTO` string if it's not heat or cool.
      // I will replicate that behavior, although it looks suspicious.
      requestData = { sTherS: { SetSystemMode: mode === HVAC_MODE_HEAT ? 4 : mode === HVAC_MODE_COOL ? 3 : HVAC_MODE_AUTO } };
    } else {
      requestData = { sIT600TH: { SetHoldType: mode === HVAC_MODE_OFF ? 7 : 0 } };
    }

    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, ...requestData }]
    });
  }

  public async setClimateDeviceFanMode(deviceId: string, mode: string): Promise<void> {
    const device = this.getClimateDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set fan mode: device not found ${deviceId}`);
      return;
    }

    const val = mode === FAN_MODE_AUTO ? 5 : mode === FAN_MODE_HIGH ? 3 : mode === FAN_MODE_MEDIUM ? 2 : mode === FAN_MODE_LOW ? 1 : 0;
    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, sFanS: { FanMode: val } }]
    });
  }

  public async setClimateDeviceLocked(deviceId: string, locked: boolean): Promise<void> {
    const device = this.getClimateDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set locked: device not found ${deviceId}`);
      return;
    }
    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, sTherUIS: { LockKey: locked ? 1 : 0 } }]
    });
  }

  public async setClimateDeviceTemperature(deviceId: string, setpointCelsius: number): Promise<void> {
    const device = this.getClimateDevice(deviceId);
    if (!device) {
      _LOGGER.error(`Cannot set temp: device not found ${deviceId}`);
      return;
    }

    const temp = Math.round(IT600Gateway.roundToHalf(setpointCelsius) * 100);
    let requestData: any;

    if (device.model === 'FC600') {
      if (device.hvac_mode === HVAC_MODE_COOL) {
        requestData = { sTherS: { SetCoolingSetpoint_x100: temp } };
      } else {
        requestData = { sTherS: { SetHeatingSetpoint_x100: temp } };
      }
    } else {
      requestData = { sIT600TH: { SetHeatingSetpoint_x100: temp } };
    }

    await this._makeEncryptedRequest('write', {
      requestAttr: 'write',
      id: [{ data: device.data, ...requestData }]
    });
  }

  public static roundToHalf(num: number): number {
    return Math.round(num * 2) / 2;
  }

  public addClimateUpdateCallback(cb: (deviceId: string) => Promise<void>): void { this._climate_update_callbacks.push(cb); }
  public addBinarySensorUpdateCallback(cb: (deviceId: string) => Promise<void>): void { this._binary_sensor_update_callbacks.push(cb); }
  public addSwitchUpdateCallback(cb: (deviceId: string) => Promise<void>): void { this._switch_update_callbacks.push(cb); }
  public addCoverUpdateCallback(cb: (deviceId: string) => Promise<void>): void { this._cover_update_callbacks.push(cb); }
  public addSensorUpdateCallback(cb: (deviceId: string) => Promise<void>): void { this._sensor_update_callbacks.push(cb); }

  private async _makeEncryptedRequest(command: string, requestBody: any): Promise<any> {
    return await this._lock.runExclusive(async () => {
      const requestUrl = `http://${this._host}:${this._port}/deviceid/${command}`;
      const requestBodyJson = JSON.stringify(requestBody);

      if (this._debug) {
        _LOGGER.debug(`Gateway request: POST ${requestUrl}\n${requestBodyJson}\n`);
      }

      try {
        const encrypted = this._encryptor.encrypt(requestBodyJson);
        const response = await this._axios.post(requestUrl, encrypted);
        
        const responseBytes = Buffer.from(response.data);
        const responseJsonString = this._encryptor.decrypt(responseBytes);

        if (this._debug) {
          try {
            const responseJson = JSON.parse(responseJsonString);
            _LOGGER.debug(`Gateway response:\n${JSON.stringify(responseJson, null, 4)}\n`);
          } catch (e) {
            _LOGGER.error(`Failed to decode JSON response: ${e}`);
            _LOGGER.debug(`Raw Gateway response:\n${responseJsonString}\n`);
          }
        }

        const responseJson = JSON.parse(responseJsonString);

        if (responseJson.status !== "success") {
          _LOGGER.error(`${command} failed: ${JSON.stringify(requestBody)}`);
          throw new Error(`iT600 gateway rejected '${command}' command`);
        }

        return responseJson;
      } catch (e: any) {
        _LOGGER.error(`Exception: ${e.message}`);
        throw e;
      }
    });
  }
}
