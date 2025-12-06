export interface GatewayDevice {
  name: string;
  unique_id: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}

export interface ClimateDevice {
  available: boolean;
  name: string;
  unique_id: string;
  temperature_unit: string;
  precision: number;
  current_temperature: number;
  target_temperature: number;
  max_temp: number;
  min_temp: number;
  current_humidity?: number;
  hvac_mode: string;
  hvac_action: string;
  hvac_modes: string[];
  preset_mode: string;
  preset_modes: string[];
  fan_mode?: string;
  fan_modes?: string[];
  locked?: boolean;
  supported_features: number;
  device_class: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}

export interface BinarySensorDevice {
  available: boolean;
  name: string;
  unique_id: string;
  is_on: boolean;
  device_class: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}

export interface SwitchDevice {
  available: boolean;
  name: string;
  unique_id: string;
  is_on: boolean;
  device_class: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}

export interface CoverDevice {
  available: boolean;
  name: string;
  unique_id: string;
  current_cover_position?: number;
  is_opening?: boolean;
  is_closing?: boolean;
  is_closed: boolean;
  supported_features: number;
  device_class?: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}

export interface SensorDevice {
  available: boolean;
  name: string;
  unique_id: string;
  state: any;
  unit_of_measurement: string;
  device_class: string;
  data: Record<string, any>;
  manufacturer: string;
  model?: string;
  sw_version?: string;
}
