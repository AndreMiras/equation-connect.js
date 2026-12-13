import { randomUUID } from "node:crypto";
import { getApps } from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  connectDatabaseEmulator,
  get,
  ref,
  set,
  update,
} from "firebase/database";
import { expect, it } from "vitest";
import { createClient, FirebaseConfig } from "../../src";

const requireEmulatorHost = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} must be set by Firebase Emulator Suite; refusing to run against a remote service`,
    );
  }

  const separator = value.lastIndexOf(":");
  const rawHostname = value.slice(0, separator);
  const port = Number(value.slice(separator + 1));
  if (
    separator < 1 ||
    !rawHostname ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    throw new Error(
      `${name} must use a valid host:port value; received ${value}`,
    );
  }

  return {
    hostname: rawHostname.replace(/^\[(.*)\]$/, "$1"),
    port,
  };
};

const authHost = requireEmulatorHost("FIREBASE_AUTH_EMULATOR_HOST");
const databaseHost = requireEmulatorHost("FIREBASE_DATABASE_EMULATOR_HOST");

it("authenticates, reads energy history, and controls devices and zones through Firebase emulators", async () => {
  const client = createClient(FirebaseConfig.EquationConnect);
  const app = client.auth.app;
  const authHostname = authHost.hostname.includes(":")
    ? `[${authHost.hostname}]`
    : authHost.hostname;

  connectAuthEmulator(client.auth, `http://${authHostname}:${authHost.port}`, {
    disableWarnings: true,
  });
  connectDatabaseEmulator(
    client.database,
    databaseHost.hostname,
    databaseHost.port,
  );

  try {
    const email = `equation-connect-${randomUUID()}@example.com`;
    const password = `emulator-${randomUUID()}`;
    const credential = await createUserWithEmailAndPassword(
      client.auth,
      email,
      password,
    );
    const uid = credential.user.uid;

    await signOut(client.auth);
    const dailyEnergy = {
      "00:00": { kw_h: 0.25, total_working_time: 900 },
      "03:00": { kw_h: 0 },
    };
    const numericHourEnergy = Object.fromEntries(
      Array.from({ length: 14 }, (_, index) => [
        String(index + 10),
        { kw_h: index === 0 ? 0 : 0.25, total_working_time: index * 60 },
      ]),
    );
    const monthlyEnergy = Object.fromEntries(
      Array.from({ length: 22 }, (_, index) => [
        String(index + 10),
        { kw_h: index === 0 ? 0 : 1.25, total_working_time: index * 60 },
      ]),
    );
    const yearlyEnergy = {
      "01": { "01": { kw_h: 0.75 } },
      "12": monthlyEnergy,
    };
    await set(ref(client.database), null);
    await set(ref(client.database), {
      installations2: {
        "installation-1": {
          userid: uid,
          name: "Emulator Home",
          power: false,
          zones: {
            "zone-1": {
              id: "zone-1",
              name: "Living Room",
              power: false,
              devices: { "device-1": true, "device-2": false },
            },
          },
        },
        "installation-unrelated": {
          userid: "another-user",
          name: "Unrelated Home",
        },
      },
      devices: {
        "device-1": {
          installation: "installation-1",
          serialnumber: "emulator-device-1",
          data: {
            power: false,
            status: "eco",
            temp: 18,
            mode: "manual",
            backlight: 2,
            backlight_on: 5,
            backlight_time: 30,
          },
        },
        "device-2": {
          installation: "installation-1",
          serialnumber: "emulator-device-2",
          data: {
            power: false,
            status: "eco",
            temp: 18,
            mode: "auto",
            backlight: 4,
            backlight_on: 3,
            backlight_time: 15,
          },
        },
        "device-unrelated": {
          installation: "installation-unrelated",
          serialnumber: "emulator-device-unrelated",
          data: { power: false, backlight: 5, backlight_on: 2 },
        },
      },
      history_statistics: {
        "device-1": {
          daily: {
            "2026": {
              "12": {
                "10": { energy: dailyEnergy },
                "11": { energy: numericHourEnergy },
              },
            },
          },
          totals: { energy: { "2026": yearlyEnergy } },
        },
      },
    });

    const user = await client.login(email, password);
    expect(user.uid).toBe(uid);

    const installations = await client.getInstallations(uid);
    expect(Object.keys(installations)).toEqual(["installation-1"]);
    expect(installations["installation-1"]).toMatchObject({
      name: "Emulator Home",
      userid: uid,
    });

    const device = await client.getDevice("device-1");
    expect(device).toMatchObject({
      serialnumber: "emulator-device-1",
      data: { power: false, temp: 18 },
    });

    expect(await client.getDeviceDailyEnergy("device-1", 2026, 12, 10)).toEqual(
      dailyEnergy,
    );
    const rawDay = await get(
      ref(
        client.database,
        "history_statistics/device-1/daily/2026/12/11/energy",
      ),
    );
    expect(Array.isArray(rawDay.val())).toBe(true);
    const numericDay = await client.getDeviceDailyEnergy(
      "device-1",
      2026,
      12,
      11,
    );
    expect(numericDay).toStrictEqual(numericHourEnergy);
    expect(JSON.parse(JSON.stringify(numericDay))).toStrictEqual(
      numericHourEnergy,
    );
    const rawMonth = await get(
      ref(client.database, "history_statistics/device-1/totals/energy/2026/12"),
    );
    expect(Array.isArray(rawMonth.val())).toBe(true);
    expect(
      await client.getDeviceMonthlyEnergy("device-1", 2026, 12),
    ).toStrictEqual(monthlyEnergy);
    expect(await client.getDeviceYearlyEnergy("device-1", 2026)).toStrictEqual(
      yearlyEnergy,
    );
    expect(
      await client.getDeviceDailyEnergy("device-2", 2026, 12, 10),
    ).toBeNull();
    expect(
      await client.getDeviceMonthlyEnergy("device-1", 2026, 11),
    ).toBeNull();
    expect(await client.getDeviceYearlyEnergy("device-1", 2025)).toBeNull();

    await client.setDevicePower("device-1", true);
    expect(
      (await get(ref(client.database, "devices/device-1/data/power"))).val(),
    ).toBe(true);

    await update(ref(client.database, "devices/device-1/data"), {
      power: false,
    });
    await client.setZonePower("installation-1", "zone-1", true);

    const poweredState = (await get(ref(client.database))).val();
    expect({
      device1: poweredState.devices["device-1"].data.power,
      device2: poweredState.devices["device-2"].data.power,
      zone: poweredState.installations2["installation-1"].zones["zone-1"].power,
    }).toEqual({ device1: true, device2: true, zone: true });

    const expectedState = (await get(ref(client.database))).val();
    await client.setZoneBacklight("installation-1", "zone-1", 0);
    expectedState.devices["device-1"].data.backlight = 0;
    expectedState.devices["device-2"].data.backlight = 0;
    expect((await get(ref(client.database))).val()).toEqual(expectedState);

    await client.setInstallationPower("installation-1", false);
    expectedState.devices["device-1"].data.power = false;
    expectedState.devices["device-2"].data.power = false;
    expectedState.installations2["installation-1"].zones["zone-1"].power =
      false;
    expectedState.installations2["installation-1"].power = false;
    expect((await get(ref(client.database))).val()).toEqual(expectedState);

    await client.setZoneBacklightOn("installation-1", "zone-1", 6);
    expectedState.devices["device-1"].data.backlight_on = 6;
    expectedState.devices["device-2"].data.backlight_on = 6;
    expect((await get(ref(client.database))).val()).toEqual(expectedState);
  } finally {
    await client.logout();
  }

  expect(getApps()).not.toContain(app);
});
