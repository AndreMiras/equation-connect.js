import {
  createClient,
  deviceDataByIdPath,
  deviceDailyEnergyPath,
  deviceMonthlyEnergyPath,
  deviceYearlyEnergyPath,
  DeviceMode,
  DeviceStatus,
  FirebaseConfig,
  type Client,
  type DeviceType,
  type EnergyStatsType,
  type DailyEnergyHistoryType,
  type MonthlyEnergyHistoryType,
  type YearlyEnergyHistoryType,
} from "equation-connect";
import { main } from "equation-connect/dist/cli";

const factory: (config?: FirebaseConfig) => Client = createClient;
const execute: () => Promise<void> = main;
const devicePath: string = deviceDataByIdPath("device-1");
const mode: DeviceMode = DeviceMode.Auto;
const status: DeviceStatus = DeviceStatus.Comfort;
declare const client: Client;
type WriteMethod = Extract<keyof Client, `set${string}` | `update${string}`>;
const controls: {
  [Method in WriteMethod]: (
    ...args: Parameters<Client[Method]>
  ) => Promise<void>;
} = client;
const device: Promise<DeviceType> = client.getDevice("device-1");
const dailyEnergy: Promise<DailyEnergyHistoryType | null> =
  client.getDeviceDailyEnergy("device-1", 2026, 12, 10);
const monthlyEnergy: Promise<MonthlyEnergyHistoryType | null> =
  client.getDeviceMonthlyEnergy("device-1", 2026, 12);
const yearlyEnergy: Promise<YearlyEnergyHistoryType | null> =
  client.getDeviceYearlyEnergy("device-1", 2026);
const dailyEnergyPath: string = deviceDailyEnergyPath("device-1", 2026, 12, 10);
const monthlyEnergyPath: string = deviceMonthlyEnergyPath("device-1", 2026, 12);
const yearlyEnergyPath: string = deviceYearlyEnergyPath("device-1", 2026);
declare const history: YearlyEnergyHistoryType | null;
const energyStats: EnergyStatsType | undefined = history?.["12"]?.["10"];
const kWh: number | undefined = energyStats?.kw_h;

void [
  factory,
  execute,
  controls,
  devicePath,
  mode,
  status,
  device,
  dailyEnergy,
  monthlyEnergy,
  yearlyEnergy,
  dailyEnergyPath,
  monthlyEnergyPath,
  yearlyEnergyPath,
  kWh,
];
