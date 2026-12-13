import { deleteApp, initializeApp } from "firebase/app";
import {
  child,
  equalTo,
  get,
  getDatabase,
  query,
  orderByChild,
  ref,
  set,
  update,
  Database,
  DataSnapshot,
} from "firebase/database";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  Auth,
} from "firebase/auth";
import {
  DailyEnergyHistoryType,
  DeviceMode,
  DeviceStatus,
  DeviceType,
  EnergyStatsType,
  FirebaseConfig,
  InstallationsType,
  InstallationType,
  MonthlyEnergyHistoryType,
  YearlyEnergyHistoryType,
  ZoneOverviewType,
} from "./types";
import { strict as assert } from "assert";

const equationConnectConfig = {
  apiKey: "AIzaSyDfqBq3AfIg1wPjuHse3eiXqeDIxnhvp6U",
  authDomain: "oem1-elife-cloud-prod.firebaseapp.com",
  databaseURL: "https://oem2-elife-cloud-prod-default-rtdb.firebaseio.com",
  projectId: "oem2-elife-cloud-prod",
  storageBucket: "oem2-elife-cloud-prod.appspot.com",
  appId: "1:150904115315:android:03aeef2c831bbda0061a06",
};
const rointeConnectConfig = {
  apiKey: "AIzaSyCoysJDGK-U6EchAqPZcN1lw4itRkXXcTw",
  databaseURL: "https://elife-prod.firebaseio.com",
  projectId: "elife-prod",
  storageBucket: "firebase-elife-prod.appspot.com",
  appId: "1:150904115315:android:03aeef2c831bbda0061a06",
};
const firebaseConfigs = {
  [FirebaseConfig.EquationConnect]: equationConnectConfig,
  [FirebaseConfig.RointeConnect]: rointeConnectConfig,
};

interface FirebaseContext {
  app: ReturnType<typeof initializeApp>;
  auth: Auth;
  database: Database;
}

// Path helpers (pure functions, no deps needed)

const userByUidPath = (uid: string) => `users/${uid}`;
const userTokensPath = (uid: string) => `${userByUidPath(uid)}/tokens`;
const installationsPath = "installations2";
const installationByIdPath = (id: string) => `${installationsPath}/${id}`;
const deviceByIdPath = (id: string) => `devices/${id}`;
const deviceDataByIdPath = (id: string) => `${deviceByIdPath(id)}/data`;
const zoneByIdPath = (installationId: string, id: string) =>
  `${installationByIdPath(installationId)}/zones/${id}`;
const installationZonesPath = (installationId: string) =>
  `${installationByIdPath(installationId)}/zones`;

const validateEnergyHistoryDate = (
  year: number,
  month: number,
  day: number,
) => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    !Number.isInteger(year) ||
    year < 1 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError(
      "Expected a valid calendar date with year 1-9999 and month 1-12",
    );
  }
};

/** Path to a day's hourly energy records; month and day are one-based. */
const deviceDailyEnergyPath = (
  id: string,
  year: number,
  month: number,
  day: number,
) => {
  validateEnergyHistoryDate(year, month, day);
  return `history_statistics/${id}/daily/${year}/${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")}/energy`;
};

/** Path to a month's daily energy records; month is one-based. */
const deviceMonthlyEnergyPath = (id: string, year: number, month: number) => {
  validateEnergyHistoryDate(year, month, 1);
  return `history_statistics/${id}/totals/energy/${year}/${String(month).padStart(2, "0")}`;
};

/** Path to a year's month subtrees, each containing daily energy records. */
const deviceYearlyEnergyPath = (id: string, year: number) => {
  validateEnergyHistoryDate(year, 1, 1);
  return `history_statistics/${id}/totals/energy/${year}`;
};

// Firebase-dependent functions

const login = async (
  deps: FirebaseContext,
  email: string,
  password: string,
) => {
  const { user } = await signInWithEmailAndPassword(deps.auth, email, password);
  return user;
};

const logout = async (deps: FirebaseContext, uid?: string) => {
  let failed = false;
  let firstError: unknown;
  for (const step of [
    () => (uid ? cleanUserTokens(deps, uid) : undefined),
    () => signOut(deps.auth),
    () => deleteApp(deps.app),
  ]) {
    try {
      await step();
    } catch (error) {
      if (!failed) {
        failed = true;
        firstError = error;
      }
    }
  }
  if (failed) throw firstError;
};

const getUser = async (deps: FirebaseContext, uid: string) => {
  const path = userByUidPath(uid);
  const snapshot = await get(child(ref(deps.database), path));
  const user = snapshot.val();
  return user;
};

/** Deduplicates the user's push notification tokens in Firebase. */
const cleanUserTokens = async (deps: FirebaseContext, uid: string) => {
  const path = userTokensPath(uid);
  const snapshot = await get(child(ref(deps.database), path));
  const tokens: string[] | null = snapshot.val();
  if (!tokens) return;
  const unique = [...new Set(tokens)];
  if (unique.length === tokens.length) return;
  await set(child(ref(deps.database), path), unique);
};

const getInstallations = async (
  deps: FirebaseContext,
  uid: string,
): Promise<InstallationsType> => {
  const path = installationsPath;
  const snapshot = await get(
    query(ref(deps.database, path), orderByChild("userid"), equalTo(uid)),
  );
  const installations = snapshot.val();
  return installations;
};

const getDevice = async (
  deps: FirebaseContext,
  id: string,
): Promise<DeviceType> => {
  const path = deviceByIdPath(id);
  const snapshot = await get(child(ref(deps.database), path));
  const device = snapshot.val();
  return device;
};

const energyHistoryFromSnapshot = (
  snapshot: DataSnapshot,
): Record<string, EnergyStatsType | undefined> => {
  const history: Record<string, EnergyStatsType | undefined> = {};
  // val() can turn numeric bucket keys into sparse arrays; iterate to keep a dictionary.
  snapshot.forEach((bucket) => {
    history[bucket.key] = bucket.val();
  });
  return history;
};

/**
 * Reads a day's raw hourly energy records. `kw_h` is in kWh.
 * Uses calendar components without timezone conversion; month/day are one-based.
 * Preserves stored hour keys and missing buckets. Returns null when absent.
 * Rejects invalid calendar dates with RangeError and propagates Firebase errors.
 */
const getDeviceDailyEnergy = async (
  deps: FirebaseContext,
  id: string,
  year: number,
  month: number,
  day: number,
): Promise<DailyEnergyHistoryType | null> => {
  const path = deviceDailyEnergyPath(id, year, month, day);
  const snapshot = await get(child(ref(deps.database), path));
  return snapshot.exists() ? energyHistoryFromSnapshot(snapshot) : null;
};

/**
 * Reads a month's raw daily energy records, keyed by zero-padded day.
 * `kw_h` is in kWh. Month is one-based; missing buckets are preserved.
 * Returns null when absent. Rejects invalid dates and propagates Firebase errors.
 */
const getDeviceMonthlyEnergy = async (
  deps: FirebaseContext,
  id: string,
  year: number,
  month: number,
): Promise<MonthlyEnergyHistoryType | null> => {
  const path = deviceMonthlyEnergyPath(id, year, month);
  const snapshot = await get(child(ref(deps.database), path));
  return snapshot.exists() ? energyHistoryFromSnapshot(snapshot) : null;
};

/**
 * Reads a year's raw daily energy records grouped by month.
 * `kw_h` is in kWh. Missing months/days are preserved; returns null when absent.
 * Rejects invalid years and propagates Firebase errors.
 */
const getDeviceYearlyEnergy = async (
  deps: FirebaseContext,
  id: string,
  year: number,
): Promise<YearlyEnergyHistoryType | null> => {
  const path = deviceYearlyEnergyPath(id, year);
  const snapshot = await get(child(ref(deps.database), path));
  if (!snapshot.exists()) return null;

  const history: YearlyEnergyHistoryType = {};
  snapshot.forEach((month) => {
    history[month.key] = energyHistoryFromSnapshot(month);
  });
  return history;
};

const getZone = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
): Promise<ZoneOverviewType> => {
  const path = zoneByIdPath(installationId, id);
  const snapshot = await get(child(ref(deps.database), path));
  const zone = snapshot.val();
  return zone;
};

const getInstallation = async (
  deps: FirebaseContext,
  id: string,
): Promise<InstallationType> => {
  const path = installationByIdPath(id);
  const snapshot = await get(child(ref(deps.database), path));
  return snapshot.val();
};

/**
 * Updates device raw `data` property.
 *
 * ```ts
 * const id = '504DC27CB994706DC56BB993';
 * const temp = 20;
 * await client.updateDevice(id, { temp });
 * const power = false;
 * await client.updateDevice(id, { power });
 * ```
 */
const updateDevice = (
  deps: FirebaseContext,
  id: string,
  data: any,
): Promise<void> => {
  const path = deviceDataByIdPath(id);
  const reference = child(ref(deps.database), path);
  return update(reference, { ...data });
};

const updateZone = (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  data: any,
): Promise<void> => {
  const path = zoneByIdPath(installationId, id);
  const reference = child(ref(deps.database), path);
  return update(reference, { ...data });
};

const updateDeviceTemperature = (
  deps: FirebaseContext,
  id: string,
  temp: number,
): Promise<void> => {
  return updateDevice(deps, id, { temp });
};

const setDevicePreset = async (
  deps: FirebaseContext,
  id: string,
  status: DeviceStatus,
): Promise<void> => {
  const device = await getDevice(deps, id);
  const temp = device.data[status as keyof typeof device.data];
  const data = {
    power: true,
    mode: DeviceMode.Manual,
    temp,
    status,
  };
  return updateDevice(deps, id, { ...data });
};

/**
 * Turns radiator on or off.
 *
 * @param power set `true` to turn on and `false` to turn off.
 */
const setDevicePower = (
  deps: FirebaseContext,
  id: string,
  power: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { power });
};

/**
 * Turns radiator on.
 */
const setDevicePowerOn = (deps: FirebaseContext, id: string): Promise<void> => {
  return updateDevice(deps, id, { power: true });
};

/**
 * Turns radiator off.
 */
const setDevicePowerOff = (
  deps: FirebaseContext,
  id: string,
): Promise<void> => {
  return updateDevice(deps, id, { power: false });
};

/**
 * Sets device backlight value, the higher the brighter.
 * This backlight also applies when the device is off.
 */
const setDeviceBacklight = (
  deps: FirebaseContext,
  id: string,
  backlight: number,
): Promise<void> => {
  return updateDevice(deps, id, { backlight });
};

/**
 * Sets device backlight value, the higher the brighter.
 * This backlight only applies when the device is on.
 */
const setDeviceBacklightOn = (
  deps: FirebaseContext,
  id: string,
  backlight: number,
): Promise<void> => {
  return updateDevice(deps, id, { backlight_on: backlight });
};

/**
 * Change radiator nominal power.
 *
 * @param nominal power in watts, e.g. 750, 1250.
 */
const setDeviceNominalPower = (
  deps: FirebaseContext,
  id: string,
  nominal_power: number,
): Promise<void> => {
  return updateDevice(deps, id, { nominal_power });
};

/**
 * Returns the preset that's currently matching with the zone data as well as
 * with the devices part of the zone otherwise returns null.
 * This means if the zone has a `DeviceStatus.Comfort`, but only one of the
 * device from the zone has a different value, the function would return null.
 * Note that this would then query every single device of the zone.
 */
const getZonePreset = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
): Promise<DeviceStatus | null> => {
  const zone = await getZone(deps, installationId, id);
  const status = zone.status;
  const deviceIds = zone.devices || {};
  const devices: DeviceType[] = await Promise.all(
    Object.keys(deviceIds).map((deviceId) => getDevice(deps, deviceId)),
  );
  const statusList = devices.map((device) => device.data.status);
  const allEqual = statusList.every((val) => val === status);
  return allEqual ? status : null;
};

const setZonePreset = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  status: DeviceStatus,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  // for some reason `zone.ice` isn't defined in the `installation2` response
  assert(
    status !== DeviceStatus.Ice,
    `The ${DeviceStatus.Ice} isn't available for zones`,
  );
  const temp = zone[status as keyof typeof zone];
  const data = {
    power: true,
    mode: DeviceMode.Manual,
    temp,
    status,
  };
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDevicePreset(deps, deviceId, status),
    ),
  );
  return updateZone(deps, installationId, id, { ...data });
};

/**
 * Turns zone on or off.
 *
 * @param power set `true` to turn on and `false` to turn off.
 */
const setZonePower = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  power: boolean,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDevicePower(deps, deviceId, power),
    ),
  );
  return updateZone(deps, installationId, id, { power });
};

/**
 * Turns zone metadata on without device fan-out.
 */
const setZonePowerOn = (
  deps: FirebaseContext,
  installationId: string,
  id: string,
): Promise<void> => {
  return updateZone(deps, installationId, id, { power: true });
};

/**
 * Turns zone metadata off without device fan-out.
 */
const setZonePowerOff = (
  deps: FirebaseContext,
  installationId: string,
  id: string,
): Promise<void> => {
  return updateZone(deps, installationId, id, { power: false });
};

const setZoneBacklightField = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  field: "backlight" | "backlight_on",
  backlight: number,
): Promise<void> => {
  if (!Number.isInteger(backlight) || backlight < 0 || backlight > 6) {
    throw new RangeError("Expected an integer backlight level from 0 to 6");
  }

  const zone = await getZone(deps, installationId, id);
  if (!zone) {
    throw new Error(
      `Zone "${id}" not found in installation "${installationId}"`,
    );
  }

  const deviceIds = Object.keys(zone.devices || {});
  if (deviceIds.length === 0) return;

  const updates: Record<string, number> = {};
  for (const deviceId of deviceIds) {
    updates[`${deviceDataByIdPath(deviceId)}/${field}`] = backlight;
  }
  await update(ref(deps.database), updates);
};

const setZoneBacklight = (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  backlight: number,
): Promise<void> =>
  setZoneBacklightField(deps, installationId, id, "backlight", backlight);

const setZoneBacklightOn = (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  backlight: number,
): Promise<void> =>
  setZoneBacklightField(deps, installationId, id, "backlight_on", backlight);

/** Sets device timer/boost mode. */
const setDeviceTimer = (
  deps: FirebaseContext,
  id: string,
  timerMode: boolean,
  timerTemp: number,
  timerTime: number,
): Promise<void> => {
  return updateDevice(deps, id, {
    timer_mode: timerMode,
    timer_temp: timerTemp,
    timer_time: timerTime,
  });
};

/** Enables or disables window open detection mode. */
const setDeviceWindowOpenMode = (
  deps: FirebaseContext,
  id: string,
  enabled: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { windows_open_mode: enabled });
};

/** Enables or disables PIR (presence detection) mode. */
const setDevicePIRMode = (
  deps: FirebaseContext,
  id: string,
  enabled: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { pir_mode: enabled });
};

/** Enables or disables ice (anti-frost) mode. */
const setDeviceIceMode = (
  deps: FirebaseContext,
  id: string,
  enabled: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { ice_mode: enabled });
};

/** Blocks or unblocks physical button control on the device. */
const setDeviceBlockLocal = (
  deps: FirebaseContext,
  id: string,
  blocked: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { block_local: blocked });
};

/** Blocks or unblocks remote control of the device. */
const setDeviceBlockRemote = (
  deps: FirebaseContext,
  id: string,
  blocked: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { block_remote: blocked });
};

/** Enables or disables the device buzzer. */
const setDeviceBuzzer = (
  deps: FirebaseContext,
  id: string,
  enabled: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { buzzer: enabled });
};

/** Configures user mode (child lock with temperature limits). */
const setDeviceUserMode = (
  deps: FirebaseContext,
  id: string,
  userMode: boolean,
  umMinTemp: number,
  umMaxTemp: number,
  umPassword: string,
): Promise<void> => {
  return updateDevice(deps, id, {
    user_mode: userMode,
    um_min_temp: umMinTemp,
    um_max_temp: umMaxTemp,
    um_password: umPassword,
  });
};

/** Enables or disables pilot wire mode. */
const setDevicePilotMode = (
  deps: FirebaseContext,
  id: string,
  enabled: boolean,
): Promise<void> => {
  return updateDevice(deps, id, { pilot_mode: enabled });
};

/** Sets the device mode (manual or auto). */
const setDeviceMode = (
  deps: FirebaseContext,
  id: string,
  mode: DeviceMode,
): Promise<void> => {
  return updateDevice(deps, id, { mode });
};

/** Sets mode on all devices in zone and updates zone. */
const setZoneMode = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  mode: DeviceMode,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) => setDeviceMode(deps, deviceId, mode)),
  );
  return updateZone(deps, installationId, id, { mode });
};

/** Sets ice mode on all devices in zone and updates zone. */
const setZoneIceMode = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  enabled: boolean,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDeviceIceMode(deps, deviceId, enabled),
    ),
  );
  return updateZone(deps, installationId, id, { ice_mode: enabled });
};

/** Sets block_local on all devices in zone and updates zone. */
const setZoneBlockLocal = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  blocked: boolean,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDeviceBlockLocal(deps, deviceId, blocked),
    ),
  );
  return updateZone(deps, installationId, id, { block_local: blocked });
};

/** Sets block_remote on all devices in zone and updates zone. */
const setZoneBlockRemote = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  blocked: boolean,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDeviceBlockRemote(deps, deviceId, blocked),
    ),
  );
  return updateZone(deps, installationId, id, { block_remote: blocked });
};

/** Sets buzzer on all devices in zone and updates zone. */
const setZoneBuzzer = async (
  deps: FirebaseContext,
  installationId: string,
  id: string,
  enabled: boolean,
): Promise<void> => {
  const zone = await getZone(deps, installationId, id);
  const devices = zone.devices || {};
  await Promise.all(
    Object.keys(devices).map((deviceId) =>
      setDeviceBuzzer(deps, deviceId, enabled),
    ),
  );
  return updateZone(deps, installationId, id, { buzzer: enabled });
};

/**
 * Turns an entire installation on or off.
 * Fans out to all zones and all devices within those zones.
 */
const setInstallationPower = async (
  deps: FirebaseContext,
  installationId: string,
  power: boolean,
): Promise<void> => {
  const installation = await getInstallation(deps, installationId);
  const zones = installation.zones || {};
  await Promise.all(
    Object.keys(zones).map((zoneId) =>
      setZonePower(deps, installationId, zoneId, power),
    ),
  );
  const path = installationByIdPath(installationId);
  const reference = child(ref(deps.database), path);
  return update(reference, { power });
};

// Client factory

/**
 * Creates a Firebase client. Control writes return promises that resolve after
 * Firebase confirms persistence, rather than physical radiator application.
 * Compound controls await child writes before updating parent metadata. They
 * reject on the first failure; already-started siblings can continue and no
 * cross-write rollback is performed. Offline writes can remain pending.
 */
const createClient = (
  config: FirebaseConfig = FirebaseConfig.EquationConnect,
) => {
  const firebaseConfig = firebaseConfigs[config];
  const app = initializeApp(firebaseConfig);
  const deps: FirebaseContext = {
    app,
    auth: getAuth(app),
    database: getDatabase(app),
  };

  return {
    auth: deps.auth,
    database: deps.database,
    login: (email: string, password: string) => login(deps, email, password),
    /**
     * Optionally deduplicates push tokens, then signs out and deletes the app.
     * Later teardown stages are attempted even if an earlier stage rejects;
     * rejects with the first failure unchanged. Pending stages are awaited
     * without a deadline. Omit the UID to skip token maintenance.
     */
    logout: (uid?: string) => logout(deps, uid),
    cleanUserTokens: (uid: string) => cleanUserTokens(deps, uid),
    getUser: (uid: string) => getUser(deps, uid),
    getInstallations: (uid: string) => getInstallations(deps, uid),
    getDevice: (id: string) => getDevice(deps, id),
    getDeviceDailyEnergy: (
      id: string,
      year: number,
      month: number,
      day: number,
    ) => getDeviceDailyEnergy(deps, id, year, month, day),
    getDeviceMonthlyEnergy: (id: string, year: number, month: number) =>
      getDeviceMonthlyEnergy(deps, id, year, month),
    getDeviceYearlyEnergy: (id: string, year: number) =>
      getDeviceYearlyEnergy(deps, id, year),
    getInstallation: (id: string) => getInstallation(deps, id),
    getZone: (installationId: string, id: string) =>
      getZone(deps, installationId, id),
    getZonePreset: (installationId: string, id: string) =>
      getZonePreset(deps, installationId, id),
    setDeviceBacklight: (id: string, backlight: number) =>
      setDeviceBacklight(deps, id, backlight),
    setDeviceBacklightOn: (id: string, backlight: number) =>
      setDeviceBacklightOn(deps, id, backlight),
    setDeviceNominalPower: (id: string, nominal_power: number) =>
      setDeviceNominalPower(deps, id, nominal_power),
    setDevicePower: (id: string, power: boolean) =>
      setDevicePower(deps, id, power),
    setDevicePowerOff: (id: string) => setDevicePowerOff(deps, id),
    setDevicePowerOn: (id: string) => setDevicePowerOn(deps, id),
    setDevicePreset: (id: string, status: DeviceStatus) =>
      setDevicePreset(deps, id, status),
    setZonePreset: (installationId: string, id: string, status: DeviceStatus) =>
      setZonePreset(deps, installationId, id, status),
    setZonePower: (installationId: string, id: string, power: boolean) =>
      setZonePower(deps, installationId, id, power),
    setZonePowerOff: (installationId: string, id: string) =>
      setZonePowerOff(deps, installationId, id),
    setZonePowerOn: (installationId: string, id: string) =>
      setZonePowerOn(deps, installationId, id),
    /**
     * Sets `backlight` (normally standby brightness) on a zone's direct devices.
     *
     * Uses every direct membership key (including false-valued entries) from one
     * zone read. Targets the stored IDs without device-existence or capability
     * checks. Preserves all other device and zone fields.
     *
     * Accepts raw integer levels 0..6, matching the app's scale.
     * Zero is the lowest selectable level.
     *
     * Resolves when Firebase confirms one atomic update. An existing
     * zone with no direct devices is a successful no-op. Offline writes can remain
     * pending until reconnection; completion describes database persistence
     * rather than physical radiator application.
     *
     * @throws RangeError for invalid levels, before database access.
     * @throws Error if the zone is missing. Firebase read/write failures propagate.
     *
     * @example
     * ```ts
     * await client.setZoneBacklight(installationId, zoneId, 0);
     * ```
     */
    setZoneBacklight: (installationId: string, id: string, backlight: number) =>
      setZoneBacklight(deps, installationId, id, backlight),
    /**
     * Sets `backlight_on` (product-on brightness) on a zone's direct devices.
     *
     * Uses every direct membership key (including false-valued entries) from one
     * zone read. Targets the stored IDs without device-existence or capability
     * checks. Preserves all other device and zone fields.
     *
     * Accepts raw integer levels 0..6, matching the app's scale.
     * Zero is the lowest selectable level.
     *
     * Resolves when Firebase confirms one atomic update. An existing
     * zone with no direct devices is a successful no-op. Offline writes can remain
     * pending until reconnection; completion describes database persistence
     * rather than physical radiator application.
     *
     * @throws RangeError for invalid levels, before database access.
     * @throws Error if the zone is missing. Firebase read/write failures propagate.
     *
     * @example
     * ```ts
     * await client.setZoneBacklightOn(installationId, zoneId, 6);
     * ```
     */
    setZoneBacklightOn: (
      installationId: string,
      id: string,
      backlight: number,
    ) => setZoneBacklightOn(deps, installationId, id, backlight),
    setDeviceTimer: (
      id: string,
      timerMode: boolean,
      timerTemp: number,
      timerTime: number,
    ) => setDeviceTimer(deps, id, timerMode, timerTemp, timerTime),
    setDeviceWindowOpenMode: (id: string, enabled: boolean) =>
      setDeviceWindowOpenMode(deps, id, enabled),
    setDevicePIRMode: (id: string, enabled: boolean) =>
      setDevicePIRMode(deps, id, enabled),
    setDeviceIceMode: (id: string, enabled: boolean) =>
      setDeviceIceMode(deps, id, enabled),
    setDeviceBlockLocal: (id: string, blocked: boolean) =>
      setDeviceBlockLocal(deps, id, blocked),
    setDeviceBlockRemote: (id: string, blocked: boolean) =>
      setDeviceBlockRemote(deps, id, blocked),
    setDeviceBuzzer: (id: string, enabled: boolean) =>
      setDeviceBuzzer(deps, id, enabled),
    setDeviceUserMode: (
      id: string,
      userMode: boolean,
      umMinTemp: number,
      umMaxTemp: number,
      umPassword: string,
    ) =>
      setDeviceUserMode(deps, id, userMode, umMinTemp, umMaxTemp, umPassword),
    setDevicePilotMode: (id: string, enabled: boolean) =>
      setDevicePilotMode(deps, id, enabled),
    setDeviceMode: (id: string, mode: DeviceMode) =>
      setDeviceMode(deps, id, mode),
    setZoneMode: (installationId: string, id: string, mode: DeviceMode) =>
      setZoneMode(deps, installationId, id, mode),
    setZoneIceMode: (installationId: string, id: string, enabled: boolean) =>
      setZoneIceMode(deps, installationId, id, enabled),
    setZoneBlockLocal: (installationId: string, id: string, blocked: boolean) =>
      setZoneBlockLocal(deps, installationId, id, blocked),
    setZoneBlockRemote: (
      installationId: string,
      id: string,
      blocked: boolean,
    ) => setZoneBlockRemote(deps, installationId, id, blocked),
    setZoneBuzzer: (installationId: string, id: string, enabled: boolean) =>
      setZoneBuzzer(deps, installationId, id, enabled),
    setInstallationPower: (installationId: string, power: boolean) =>
      setInstallationPower(deps, installationId, power),
    updateDevice: (id: string, data: any) => updateDevice(deps, id, data),
    updateDeviceTemperature: (id: string, temp: number) =>
      updateDeviceTemperature(deps, id, temp),
    updateZone: (installationId: string, id: string, data: any) =>
      updateZone(deps, installationId, id, data),
  };
};

type Client = ReturnType<typeof createClient>;

export {
  createClient,
  userByUidPath,
  installationsPath,
  installationByIdPath,
  installationZonesPath,
  deviceByIdPath,
  deviceDataByIdPath,
  deviceDailyEnergyPath,
  deviceMonthlyEnergyPath,
  deviceYearlyEnergyPath,
  zoneByIdPath,
};
export type { Client };
