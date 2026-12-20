import { describe, expect, vi, beforeEach } from "vitest";
import { flushPromises, it, type AsyncWork } from "../test/fixtures";
import {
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
  createClient,
} from "./library";
import { DeviceMode, DeviceStatus, type EnergyStatsType } from "./types";
import {
  update,
  child,
  get,
  set,
  ref,
  orderByChild,
  equalTo,
  type DataSnapshot,
} from "firebase/database";
import { deleteApp } from "firebase/app";
import { signInWithEmailAndPassword, signOut } from "firebase/auth";

// Vitest hoists these to top of file
vi.mock("firebase/app", () => ({
  initializeApp: vi.fn(() => ({})),
  deleteApp: vi.fn(),
}));

vi.mock("firebase/auth", () => ({
  getAuth: vi.fn(() => ({})),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("firebase/database", () => {
  const mockRef = {};
  const mockChild = vi.fn((_ref, path) => ({ path }));
  return {
    getDatabase: vi.fn(() => ({})),
    ref: vi.fn(() => mockRef),
    child: mockChild,
    update: vi.fn(),
    get: vi.fn(),
    set: vi.fn(),
    query: vi.fn(),
    orderByChild: vi.fn(),
    equalTo: vi.fn(),
  };
});

// The mock child reference above stores its Firebase path directly.
const referencePath = (reference: unknown) =>
  (reference as { path: string }).path;

const getUpdateCalls = () =>
  vi
    .mocked(update)
    .mock.calls.map(([reference, data]) => ({
      path: referencePath(reference),
      data,
    }))
    .sort((left, right) => left.path.localeCompare(right.path));

const snapshot = (value: unknown) => ({ val: () => value }) as DataSnapshot;

const controlWrites = (asyncWork: AsyncWork, ...paths: string[]) => {
  const writes = Object.fromEntries(
    paths.map((path) => [path, asyncWork.deferred()]),
  );
  vi.mocked(update).mockImplementation((reference) => {
    const path = referencePath(reference);
    const write = writes[path];
    if (!write) throw new Error(`Unexpected write: ${path}`);
    return write.promise;
  });
  return writes;
};

describe("library", () => {
  describe("userByUidPath", () => {
    it("returns user path for given uid", () => {
      expect(userByUidPath("abc123")).toBe("users/abc123");
    });
  });

  describe("installationsPath", () => {
    it("is the installations2 constant", () => {
      expect(installationsPath).toBe("installations2");
    });
  });

  describe("installationByIdPath", () => {
    it("returns installation path for given id", () => {
      expect(installationByIdPath("inst-1")).toBe("installations2/inst-1");
    });
  });

  describe("installationZonesPath", () => {
    it("returns zones path for given installation id", () => {
      expect(installationZonesPath("inst-1")).toBe(
        "installations2/inst-1/zones",
      );
    });
  });

  describe("deviceByIdPath", () => {
    it("returns device path for given id", () => {
      expect(deviceByIdPath("dev-1")).toBe("devices/dev-1");
    });
  });

  describe("deviceDataByIdPath", () => {
    it("returns device data path for given id", () => {
      expect(deviceDataByIdPath("dev-1")).toBe("devices/dev-1/data");
    });
  });

  describe("energy history paths", () => {
    it("pads one-based months and days and preserves leap days", () => {
      expect(deviceDailyEnergyPath("dev-1", 2024, 2, 29)).toBe(
        "history_statistics/dev-1/daily/2024/02/29/energy",
      );
      expect(deviceDailyEnergyPath("dev-1", 2026, 1, 2)).toBe(
        "history_statistics/dev-1/daily/2026/01/02/energy",
      );
      expect(deviceMonthlyEnergyPath("dev-1", 2026, 1)).toBe(
        "history_statistics/dev-1/totals/energy/2026/01",
      );
      expect(deviceYearlyEnergyPath("dev-1", 2026)).toBe(
        "history_statistics/dev-1/totals/energy/2026",
      );
    });

    it.each([0, -1, 10000, 2026.5, NaN, Infinity])(
      "rejects invalid year %s for every period",
      (year) => {
        expect(() => deviceYearlyEnergyPath("dev-1", year)).toThrow(RangeError);
        expect(() => deviceMonthlyEnergyPath("dev-1", year, 1)).toThrow(
          RangeError,
        );
        expect(() => deviceDailyEnergyPath("dev-1", year, 1, 1)).toThrow(
          RangeError,
        );
      },
    );

    it.each([0, -1, 13, 1.5, NaN, Infinity])(
      "rejects invalid month %s for day and month paths",
      (month) => {
        expect(() => deviceMonthlyEnergyPath("dev-1", 2026, month)).toThrow(
          RangeError,
        );
        expect(() => deviceDailyEnergyPath("dev-1", 2026, month, 1)).toThrow(
          RangeError,
        );
      },
    );

    it.each([
      [2026, 1, 0],
      [2026, 1, 32],
      [2026, 1, 1.5],
      [2026, 1, NaN],
      [2026, 1, Infinity],
      [2026, 4, 31],
      [2026, 2, 29],
      [1900, 2, 29],
    ])("rejects invalid date %s-%s-%s", (year, month, day) => {
      expect(() => deviceDailyEnergyPath("dev-1", year, month, day)).toThrow(
        RangeError,
      );
    });

    it("handles leap centuries and years below 100 without Date's 1900 offset", () => {
      expect(deviceDailyEnergyPath("dev-1", 2000, 2, 29)).toBe(
        "history_statistics/dev-1/daily/2000/02/29/energy",
      );
      expect(deviceDailyEnergyPath("dev-1", 4, 2, 29)).toBe(
        "history_statistics/dev-1/daily/4/02/29/energy",
      );
    });
  });

  describe("zoneByIdPath", () => {
    it("returns zone path for given installation and zone id", () => {
      expect(zoneByIdPath("inst-1", "zone-1")).toBe(
        "installations2/inst-1/zones/zone-1",
      );
    });
  });

  describe("DeviceMode", () => {
    it("has Manual and Auto values", () => {
      expect(DeviceMode.Manual).toBe("manual");
      expect(DeviceMode.Auto).toBe("auto");
    });
  });

  describe("DeviceStatus", () => {
    it("has all five status values", () => {
      expect(DeviceStatus.Ice).toBe("ice");
      expect(DeviceStatus.Eco).toBe("eco");
      expect(DeviceStatus.Comfort).toBe("comfort");
      expect(DeviceStatus.Sleep).toBe("off");
      expect(DeviceStatus.NoStatus).toBe("none");
    });
  });

  describe("createClient", () => {
    let client: ReturnType<typeof createClient>;
    const devicePath = "devices/dev-1/data";
    const zonePath = "installations2/inst-1/zones/zone-1";

    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(get).mockReset();
      vi.mocked(update).mockReset().mockResolvedValue(undefined);
      vi.mocked(set).mockReset().mockResolvedValue(undefined);
      vi.mocked(signOut).mockReset().mockResolvedValue(undefined);
      vi.mocked(deleteApp).mockReset().mockResolvedValue(undefined);
      client = createClient();
    });

    describe.each([
      [
        "updateDevice",
        devicePath,
        { temp: 20, power: true },
        () => client.updateDevice("dev-1", { temp: 20, power: true }),
      ],
      [
        "updateZone",
        zonePath,
        { power: true },
        () => client.updateZone("inst-1", "zone-1", { power: true }),
      ],
      [
        "updateDeviceTemperature",
        devicePath,
        { temp: 22 },
        () => client.updateDeviceTemperature("dev-1", 22),
      ],
      [
        "setDevicePower",
        devicePath,
        { power: true },
        () => client.setDevicePower("dev-1", true),
      ],
      [
        "setDevicePowerOn",
        devicePath,
        { power: true },
        () => client.setDevicePowerOn("dev-1"),
      ],
      [
        "setDevicePowerOff",
        devicePath,
        { power: false },
        () => client.setDevicePowerOff("dev-1"),
      ],
      [
        "setDeviceBacklight",
        devicePath,
        { backlight: 5 },
        () => client.setDeviceBacklight("dev-1", 5),
      ],
      [
        "setDeviceBacklightOn",
        devicePath,
        { backlight_on: 8 },
        () => client.setDeviceBacklightOn("dev-1", 8),
      ],
      [
        "setDeviceNominalPower",
        devicePath,
        { nominal_power: 1250 },
        () => client.setDeviceNominalPower("dev-1", 1250),
      ],
      [
        "setDeviceTimer",
        devicePath,
        { timer_mode: true, timer_temp: 25, timer_time: 3600 },
        () => client.setDeviceTimer("dev-1", true, 25, 3600),
      ],
      [
        "setDeviceWindowOpenMode",
        devicePath,
        { windows_open_mode: true },
        () => client.setDeviceWindowOpenMode("dev-1", true),
      ],
      [
        "setDevicePIRMode",
        devicePath,
        { pir_mode: true },
        () => client.setDevicePIRMode("dev-1", true),
      ],
      [
        "setDeviceIceMode",
        devicePath,
        { ice_mode: true },
        () => client.setDeviceIceMode("dev-1", true),
      ],
      [
        "setDeviceBlockLocal",
        devicePath,
        { block_local: true },
        () => client.setDeviceBlockLocal("dev-1", true),
      ],
      [
        "setDeviceBlockRemote",
        devicePath,
        { block_remote: true },
        () => client.setDeviceBlockRemote("dev-1", true),
      ],
      [
        "setDeviceBuzzer",
        devicePath,
        { buzzer: true },
        () => client.setDeviceBuzzer("dev-1", true),
      ],
      [
        "setDeviceUserMode",
        devicePath,
        {
          user_mode: true,
          um_min_temp: 15,
          um_max_temp: 25,
          um_password: "1234",
        },
        () => client.setDeviceUserMode("dev-1", true, 15, 25, "1234"),
      ],
      [
        "setDevicePilotMode",
        devicePath,
        { pilot_mode: true },
        () => client.setDevicePilotMode("dev-1", true),
      ],
      [
        "setDeviceMode",
        devicePath,
        { mode: "manual" },
        () => client.setDeviceMode("dev-1", DeviceMode.Manual),
      ],
      [
        "setZonePowerOn",
        zonePath,
        { power: true },
        () => client.setZonePowerOn("inst-1", "zone-1"),
      ],
      [
        "setZonePowerOff",
        zonePath,
        { power: false },
        () => client.setZonePowerOff("inst-1", "zone-1"),
      ],
    ] as const)("%s", (_method, path, data, write) => {
      it("writes the exact patch at the expected path", async () => {
        await write();
        expect(update).toHaveBeenCalledExactlyOnceWith({ path }, data);
      });

      it("stays pending until Firebase confirms the write", async ({
        asyncWork,
      }) => {
        const pending = asyncWork.deferred();
        vi.mocked(update).mockReturnValueOnce(pending.promise);
        const resolved = vi.fn();
        const operation = asyncWork.track(write().then(resolved));

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(1);
        expect(get).not.toHaveBeenCalled();
        expect(resolved).not.toHaveBeenCalled();

        pending.resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it("propagates the original Firebase write rejection", async () => {
        const error = new Error("Permission denied");
        vi.mocked(update).mockRejectedValueOnce(error);

        await expect(write()).rejects.toBe(error);
        expect(update).toHaveBeenCalledTimes(1);
      });
    });

    it("setDevicePower writes false when switching off", async () => {
      await client.setDevicePower("dev-1", false);
      expect(update).toHaveBeenCalledExactlyOnceWith(
        { path: devicePath },
        { power: false },
      );
    });

    it("setDeviceMode writes auto when switching to automatic mode", async () => {
      await client.setDeviceMode("dev-1", DeviceMode.Auto);
      expect(update).toHaveBeenCalledExactlyOnceWith(
        { path: devicePath },
        { mode: "auto" },
      );
    });

    describe.each([
      { method: "setZoneBacklight", field: "backlight" },
      { method: "setZoneBacklightOn", field: "backlight_on" },
    ] as const)("$method", ({ method, field }) => {
      it("updates every direct membership key in one brightness-only root write", async () => {
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({
            devices: { "dev-1": true, "dev-2": false },
            zones: { nested: { devices: { "dev-3": true } } },
          }),
        );

        await client[method]("inst-1", "zone-1", 3);

        expect(get).toHaveBeenCalledExactlyOnceWith({
          path: "installations2/inst-1/zones/zone-1",
        });
        expect(update).toHaveBeenCalledExactlyOnceWith(ref(client.database), {
          [`devices/dev-1/data/${field}`]: 3,
          [`devices/dev-2/data/${field}`]: 3,
        });
        expect(set).not.toHaveBeenCalled();
      });

      it.each([0, 6])("accepts boundary level %s", async (level) => {
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ devices: { "dev-1": true } }),
        );

        await client[method]("inst-1", "zone-1", level);

        expect(update).toHaveBeenCalledExactlyOnceWith(ref(client.database), {
          [`devices/dev-1/data/${field}`]: level,
        });
      });

      it.each([
        -1,
        7,
        0.5,
        NaN,
        Infinity,
        -Infinity,
        "3",
        null,
        undefined,
        true,
      ])("rejects invalid level %s before Firebase I/O", async (level) => {
        await expect(
          client[method]("inst-1", "zone-1", level as number),
        ).rejects.toThrow(RangeError);

        expect(get).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
      });

      it.each([
        {},
        { devices: {} },
        { zones: { nested: { devices: { "dev-1": true } } } },
      ])(
        "resolves without writes for an empty direct target set: %j",
        async (zone) => {
          vi.mocked(get).mockResolvedValueOnce(snapshot(zone));

          await expect(
            client[method]("inst-1", "zone-1", 3),
          ).resolves.toBeUndefined();
          expect(get).toHaveBeenCalledTimes(1);
          expect(update).not.toHaveBeenCalled();
          expect(set).not.toHaveBeenCalled();
        },
      );

      it("rejects a missing zone with an explicit not-found error", async () => {
        vi.mocked(get).mockResolvedValueOnce(snapshot(null));

        await expect(client[method]("inst-1", "zone-1", 3)).rejects.toThrow(
          'Zone "zone-1" not found in installation "inst-1"',
        );
        expect(update).not.toHaveBeenCalled();
      });

      it("propagates a rejected zone read without writing", async () => {
        const error = new Error("zone read failed");
        vi.mocked(get).mockRejectedValueOnce(error);

        await expect(client[method]("inst-1", "zone-1", 3)).rejects.toBe(error);
        expect(update).not.toHaveBeenCalled();
      });

      it("waits for Firebase write confirmation before resolving", async ({
        asyncWork,
      }) => {
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ devices: { "dev-1": true } }),
        );
        const write = asyncWork.deferred();
        vi.mocked(update).mockReturnValueOnce(write.promise);
        const resolved = vi.fn();
        const operation = asyncWork.track(
          client[method]("inst-1", "zone-1", 3).then(resolved),
        );

        await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
        expect(resolved).not.toHaveBeenCalled();

        write.resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it("propagates a rejected atomic write", async () => {
        const error = new Error("Permission denied");
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ devices: { "dev-1": true, "dev-2": true } }),
        );
        vi.mocked(update).mockRejectedValueOnce(error);

        await expect(client[method]("inst-1", "zone-1", 3)).rejects.toBe(error);
        expect(update).toHaveBeenCalledTimes(1);
      });
    });

    it.each([
      {
        method: "getUser",
        read: () => client.getUser("uid-123"),
        path: "users/uid-123",
        value: { name: "Test User", email: "test@example.com" },
      },
      {
        method: "getDevice",
        read: () => client.getDevice("dev-1"),
        path: "devices/dev-1",
        value: {
          installation: "inst-1",
          serialnumber: "SN123",
          data: { temp: 21, power: true, status: "comfort" },
        },
      },
      {
        method: "getZone",
        read: () => client.getZone("inst-1", "zone-1"),
        path: zonePath,
        value: {
          id: "zone-1",
          name: "Living Room",
          power: true,
          status: "comfort",
        },
      },
      {
        method: "getInstallation",
        read: () => client.getInstallation("inst-1"),
        path: "installations2/inst-1",
        value: { name: "Home", power: true, zones: {} },
      },
    ])(
      "$method returns the snapshot value at $path",
      async ({ read, path, value }) => {
        vi.mocked(get).mockResolvedValueOnce(snapshot(value));

        expect(await read()).toEqual(value);
        expect(get).toHaveBeenCalledExactlyOnceWith({ path });
      },
    );

    describe("energy history", () => {
      const historySnapshot = (
        value: unknown,
        key: string | null = null,
      ): DataSnapshot =>
        ({
          key,
          val: () => value,
          exists: () => value !== null,
          forEach: (action: (snapshot: DataSnapshot) => boolean | void) =>
            Object.entries(value ?? {}).some(
              ([key, childValue]) =>
                action(historySnapshot(childValue, key)) === true,
            ),
        }) as DataSnapshot;
      const energy: EnergyStatsType = {
        cost: 0.3,
        effective_power: 750,
        kw_h: 1.25,
        nominal_power: 1250,
        saving: 0.1,
        total_time: 3600,
        total_working_time: 1800,
      };
      const month = { "01": energy, "04": { kw_h: 0 } };
      const periods = [
        {
          period: "day",
          read: () => client.getDeviceDailyEnergy("dev-1", 2026, 1, 2),
          invalidRead: () => client.getDeviceDailyEnergy("dev-1", 2026, 2, 29),
          path: "history_statistics/dev-1/daily/2026/01/02/energy",
          history: {
            "00:00": energy,
            "00:30": { kw_h: 0.5 },
            "04": { kw_h: 0 },
          },
        },
        {
          period: "month",
          read: () => client.getDeviceMonthlyEnergy("dev-1", 2026, 1),
          invalidRead: () => client.getDeviceMonthlyEnergy("dev-1", 2026, 13),
          path: "history_statistics/dev-1/totals/energy/2026/01",
          history: month,
        },
        {
          period: "year",
          read: () => client.getDeviceYearlyEnergy("dev-1", 2026),
          invalidRead: () => client.getDeviceYearlyEnergy("dev-1", NaN),
          path: "history_statistics/dev-1/totals/energy/2026",
          history: { "01": month, "12": { "10": { kw_h: 2 } } },
        },
      ];

      describe.each(periods)(
        "$period",
        ({ read, invalidRead, path, history }) => {
          it("preserves raw records, bucket keys, gaps, and recorded zeros", async () => {
            vi.mocked(get).mockResolvedValueOnce(historySnapshot(history));

            expect(await read()).toEqual(history);
            expect(get).toHaveBeenCalledExactlyOnceWith({ path });
            expect(update).not.toHaveBeenCalled();
            expect(set).not.toHaveBeenCalled();
          });

          it("returns null for unavailable history", async () => {
            vi.mocked(get).mockResolvedValueOnce(historySnapshot(null));

            expect(await read()).toBeNull();
          });

          it("propagates Firebase read errors", async () => {
            const error = new Error("Permission denied");
            vi.mocked(get).mockRejectedValueOnce(error);

            await expect(read()).rejects.toBe(error);
          });

          it("rejects invalid dates before reading Firebase", async () => {
            await expect(invalidRead()).rejects.toThrow(RangeError);
            expect(get).not.toHaveBeenCalled();
          });
        },
      );

      it("returns numeric hour keys as a dictionary without serialized null slots", async () => {
        const history = Object.fromEntries(
          Array.from({ length: 14 }, (_, index) => [
            String(index + 10),
            index === 0 ? energy : { kw_h: 0 },
          ]),
        );
        vi.mocked(get).mockResolvedValueOnce(
          historySnapshot(Object.assign([], history)),
        );

        const result = await client.getDeviceDailyEnergy("dev-1", 2026, 1, 2);

        expect(result).toStrictEqual(history);
        expect(JSON.parse(JSON.stringify(result))).toStrictEqual(history);
      });
    });

    describe("login", () => {
      it("calls signInWithEmailAndPassword and returns user", async () => {
        const mockUser = { uid: "uid-123", email: "test@example.com" };
        vi.mocked(signInWithEmailAndPassword).mockResolvedValueOnce({
          user: mockUser,
        } as any);
        const result = await client.login("test@example.com", "password123");
        expect(signInWithEmailAndPassword).toHaveBeenCalledWith(
          expect.anything(),
          "test@example.com",
          "password123",
        );
        expect(result).toEqual(mockUser);
      });

      it("preserves authentication failure without disposing a caller-owned client", async () => {
        const error = new Error("Login failed");
        vi.mocked(signInWithEmailAndPassword).mockRejectedValueOnce(error);

        await expect(
          client.login("test@example.com", "password123"),
        ).rejects.toBe(error);

        expect(signOut).not.toHaveBeenCalled();
        expect(deleteApp).not.toHaveBeenCalled();
      });
    });

    describe("logout", () => {
      it("signs out before deleting the Firebase app", async () => {
        vi.mocked(signOut).mockResolvedValueOnce(undefined);
        await client.logout();
        expect(signOut).toHaveBeenCalledWith(expect.anything());
        expect(deleteApp).toHaveBeenCalledWith(expect.anything());
        expect(vi.mocked(signOut).mock.invocationCallOrder[0]).toBeLessThan(
          vi.mocked(deleteApp).mock.invocationCallOrder[0],
        );
      });

      it("cleans tokens when uid is provided", async () => {
        const tokens = ["token-a", "token-b", "token-a"];
        vi.mocked(get).mockResolvedValueOnce(snapshot(tokens));
        vi.mocked(signOut).mockResolvedValueOnce(undefined);
        await client.logout("uid-123");
        expect(set).toHaveBeenCalledWith({ path: "users/uid-123/tokens" }, [
          "token-a",
          "token-b",
        ]);
        expect(signOut).toHaveBeenCalledWith(expect.anything());
        expect(deleteApp).toHaveBeenCalledWith(expect.anything());
        expect(vi.mocked(set).mock.invocationCallOrder[0]).toBeLessThan(
          vi.mocked(signOut).mock.invocationCallOrder[0],
        );
        expect(vi.mocked(signOut).mock.invocationCallOrder[0]).toBeLessThan(
          vi.mocked(deleteApp).mock.invocationCallOrder[0],
        );
      });

      it.each([undefined, ""])(
        "skips token maintenance for UID %j",
        async (uid) => {
          await client.logout(uid);

          expect(get).not.toHaveBeenCalled();
          expect(set).not.toHaveBeenCalled();
          expect(signOut).toHaveBeenCalledTimes(1);
          expect(deleteApp).toHaveBeenCalledTimes(1);
        },
      );

      it.each(["read", "snapshot", "write", "signOut", "deleteApp"] as const)(
        "continues remaining teardown after %s fails, preserving the failure",
        async (stage) => {
          const error = new Error(`${stage} failed`);
          const tokens = snapshot(["a", "a"]);
          if (stage === "snapshot") {
            tokens.val = () => {
              throw error;
            };
          }
          if (stage === "read") vi.mocked(get).mockRejectedValueOnce(error);
          else vi.mocked(get).mockResolvedValueOnce(tokens);
          if (stage === "write") vi.mocked(set).mockRejectedValueOnce(error);
          if (stage === "signOut")
            vi.mocked(signOut).mockRejectedValueOnce(error);
          if (stage === "deleteApp")
            vi.mocked(deleteApp).mockRejectedValueOnce(error);

          await expect(client.logout("uid-123")).rejects.toBe(error);

          expect(get).toHaveBeenCalledTimes(1);
          expect(set).toHaveBeenCalledTimes(
            stage === "read" || stage === "snapshot" ? 0 : 1,
          );
          expect(signOut).toHaveBeenCalledTimes(1);
          expect(deleteApp).toHaveBeenCalledTimes(1);
          expect(vi.mocked(signOut).mock.invocationCallOrder[0]).toBeLessThan(
            vi.mocked(deleteApp).mock.invocationCallOrder[0],
          );
        },
      );

      it.each([undefined, null, false, 0, "", new Error("Token failure")])(
        "retains the first reason %# even when every teardown stage rejects",
        async (reason) => {
          vi.mocked(get).mockRejectedValueOnce(reason);
          vi.mocked(signOut).mockRejectedValueOnce(
            new Error("Sign-out failed"),
          );
          vi.mocked(deleteApp).mockRejectedValueOnce(
            new Error("Deletion failed"),
          );

          await expect(client.logout("uid-123")).rejects.toBe(reason);

          expect(signOut).toHaveBeenCalledTimes(1);
          expect(deleteApp).toHaveBeenCalledTimes(1);
        },
      );

      it("preserves sign-out failure over deletion failure, including a synchronous throw", async () => {
        const error = new Error("Sign-out failed");
        vi.mocked(signOut).mockImplementationOnce(() => {
          throw error;
        });
        vi.mocked(deleteApp).mockRejectedValueOnce(
          new Error("Deletion failed"),
        );

        await expect(client.logout()).rejects.toBe(error);

        expect(deleteApp).toHaveBeenCalledTimes(1);
      });

      it.for(["read", "write", "signOut", "deleteApp"] as const)(
        "awaits pending %s before later teardown and completion",
        async (stage, { asyncWork }) => {
          const pending = asyncWork.deferred();
          vi.mocked(get).mockResolvedValue(snapshot(["a", "a"]));
          if (stage === "read")
            vi.mocked(get).mockReturnValueOnce(
              pending.promise.then(() => snapshot(["a", "a"])),
            );
          if (stage === "write")
            vi.mocked(set).mockReturnValueOnce(pending.promise);
          if (stage === "signOut")
            vi.mocked(signOut).mockReturnValueOnce(pending.promise);
          if (stage === "deleteApp")
            vi.mocked(deleteApp).mockReturnValueOnce(pending.promise);
          const resolved = vi.fn();
          const operation = asyncWork.track(
            client.logout("uid-123").then(resolved),
          );

          await flushPromises();
          expect(resolved).not.toHaveBeenCalled();
          expect(set).toHaveBeenCalledTimes(stage === "read" ? 0 : 1);
          expect(signOut).toHaveBeenCalledTimes(
            stage === "read" || stage === "write" ? 0 : 1,
          );
          expect(deleteApp).toHaveBeenCalledTimes(
            stage === "deleteApp" ? 1 : 0,
          );

          pending.resolve();
          await operation;
          expect(signOut).toHaveBeenCalledTimes(1);
          expect(deleteApp).toHaveBeenCalledTimes(1);
          expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
        },
      );
    });

    describe("cleanUserTokens", () => {
      it("deduplicates tokens in Firebase", async () => {
        const tokens = ["a", "b", "a", "b", "b"];
        vi.mocked(get).mockResolvedValueOnce(snapshot(tokens));
        await client.cleanUserTokens("uid-123");
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "users/uid-123/tokens",
        );
        expect(set).toHaveBeenCalledWith(expect.anything(), ["a", "b"]);
      });

      it.each([{ tokens: ["a", "b", "c"] }, { tokens: null }])(
        "skips the write for $tokens",
        async ({ tokens }) => {
          vi.mocked(get).mockResolvedValueOnce(snapshot(tokens));
          await client.cleanUserTokens("uid-123");
          expect(set).not.toHaveBeenCalled();
        },
      );
    });

    describe("getInstallations", () => {
      it("queries installations filtered by user id", async () => {
        const mockInstallations = {
          "inst-1": {
            name: "Home",
            power: true,
            userid: "uid-123",
            zones: {},
          },
        };
        vi.mocked(get).mockResolvedValueOnce(snapshot(mockInstallations));
        const result = await client.getInstallations("uid-123");
        expect(orderByChild).toHaveBeenCalledWith("userid");
        expect(equalTo).toHaveBeenCalledWith("uid-123");
        expect(result).toEqual(mockInstallations);
      });
    });

    describe("setDevicePreset", () => {
      it("waits for the preset write after reading the device", async ({
        asyncWork,
      }) => {
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ data: { comfort: 21 } }),
        );
        const pending = asyncWork.deferred();
        vi.mocked(update).mockReturnValueOnce(pending.promise);
        const resolved = vi.fn();
        const operation = asyncWork.track(
          client.setDevicePreset("dev-1", DeviceStatus.Comfort).then(resolved),
        );

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(1);
        expect(resolved).not.toHaveBeenCalled();

        pending.resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it("propagates a device-read rejection without writing", async () => {
        const error = new Error("Device read failed");
        vi.mocked(get).mockRejectedValueOnce(error);

        await expect(
          client.setDevicePreset("dev-1", DeviceStatus.Comfort),
        ).rejects.toBe(error);
        expect(update).not.toHaveBeenCalled();
      });

      it("propagates a preset-write rejection", async () => {
        const error = new Error("Preset write failed");
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ data: { comfort: 21 } }),
        );
        vi.mocked(update).mockRejectedValueOnce(error);

        await expect(
          client.setDevicePreset("dev-1", DeviceStatus.Comfort),
        ).rejects.toBe(error);
      });

      it("reads device and updates with preset temperature", async () => {
        const mockDevice = {
          data: { comfort: 21, eco: 18, ice: 7, status: "eco" },
        };
        vi.mocked(get).mockResolvedValueOnce(snapshot(mockDevice));
        await client.setDevicePreset("dev-1", DeviceStatus.Comfort);
        expect(child).toHaveBeenCalledWith(expect.anything(), "devices/dev-1");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: true,
          mode: "manual",
          temp: 21,
          status: "comfort",
        });
      });
    });

    describe.each([
      ["setZonePower", () => client.setZonePower("inst-1", "zone-1", true)],
      [
        "setZonePreset",
        () => client.setZonePreset("inst-1", "zone-1", DeviceStatus.Comfort),
      ],
      [
        "setZoneMode",
        () => client.setZoneMode("inst-1", "zone-1", DeviceMode.Auto),
      ],
      ["setZoneIceMode", () => client.setZoneIceMode("inst-1", "zone-1", true)],
      [
        "setZoneBlockLocal",
        () => client.setZoneBlockLocal("inst-1", "zone-1", true),
      ],
      [
        "setZoneBlockRemote",
        () => client.setZoneBlockRemote("inst-1", "zone-1", true),
      ],
      ["setZoneBuzzer", () => client.setZoneBuzzer("inst-1", "zone-1", true)],
    ] as const)("%s compound completion", (method, write) => {
      const device1Path = "devices/dev-1/data";
      const device2Path = "devices/dev-2/data";

      beforeEach(() => {
        vi.mocked(get)
          .mockResolvedValueOnce(
            snapshot({
              comfort: 20,
              devices: { "dev-1": true, "dev-2": false },
              zones: { nested: { devices: { "dev-3": true } } },
            }),
          )
          .mockResolvedValueOnce(snapshot({ data: { comfort: 21 } }))
          .mockResolvedValueOnce(snapshot({ data: { comfort: 22 } }));
      });

      it("waits for every device, then waits for zone metadata", async ({
        asyncWork,
      }) => {
        const writes = controlWrites(
          asyncWork,
          device1Path,
          device2Path,
          zonePath,
        );
        const resolved = vi.fn();
        const operation = asyncWork.track(write().then(resolved));

        await flushPromises();
        expect(getUpdateCalls().map(({ path }) => path)).toEqual([
          device1Path,
          device2Path,
        ]);
        writes[device2Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(2);
        expect(resolved).not.toHaveBeenCalled();

        writes[device1Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(3);
        expect(resolved).not.toHaveBeenCalled();
        if (method === "setZonePreset") {
          expect(getUpdateCalls()).toEqual([
            {
              path: device1Path,
              data: {
                power: true,
                mode: "manual",
                temp: 21,
                status: "comfort",
              },
            },
            {
              path: device2Path,
              data: {
                power: true,
                mode: "manual",
                temp: 22,
                status: "comfort",
              },
            },
            {
              path: zonePath,
              data: {
                power: true,
                mode: "manual",
                temp: 20,
                status: "comfort",
              },
            },
          ]);
        }

        writes[zonePath].resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it("rejects before a pending sibling finishes and skips the zone patch", async ({
        asyncWork,
      }) => {
        const writes = controlWrites(
          asyncWork,
          device1Path,
          device2Path,
          zonePath,
        );
        const error = new Error("Device write failed");
        const operation = asyncWork.track(write());

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(2);
        writes[device1Path].reject(error);
        await expect(operation).rejects.toBe(error);
        expect(update).toHaveBeenCalledTimes(2);

        // A later sibling rejection is observed by Promise.all as well.
        writes[device2Path].reject(new Error("Sibling write failed"));
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(2);
      });

      it("propagates a final zone-write rejection after successful devices", async ({
        asyncWork,
      }) => {
        const writes = controlWrites(
          asyncWork,
          device1Path,
          device2Path,
          zonePath,
        );
        const error = new Error("Zone write failed");
        const operation = asyncWork.track(write());

        writes[device1Path].resolve();
        writes[device2Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(3);
        writes[zonePath].reject(error);
        await expect(operation).rejects.toBe(error);
      });

      it("still awaits the zone patch with no member devices", async ({
        asyncWork,
      }) => {
        vi.mocked(get)
          .mockReset()
          .mockResolvedValueOnce(snapshot({ comfort: 20 }));
        const writes = controlWrites(asyncWork, zonePath);
        const resolved = vi.fn();
        const operation = asyncWork.track(write().then(resolved));

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(1);
        expect(resolved).not.toHaveBeenCalled();

        writes[zonePath].resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });
    });

    const oneDevice = { devices: { "dev-1": true }, paths: [devicePath] };
    const twoDevices = {
      devices: { "dev-1": true, "dev-2": true },
      paths: [devicePath, "devices/dev-2/data"],
    };
    const zoneControls = [
      {
        method: "setZoneMode",
        data: { mode: "auto" },
        write: () => client.setZoneMode("inst-1", "zone-1", DeviceMode.Auto),
        members: twoDevices,
      },
      {
        method: "setZoneIceMode",
        data: { ice_mode: true },
        write: () => client.setZoneIceMode("inst-1", "zone-1", true),
        members: oneDevice,
      },
      {
        method: "setZoneBlockLocal",
        data: { block_local: true },
        write: () => client.setZoneBlockLocal("inst-1", "zone-1", true),
        members: twoDevices,
      },
      {
        method: "setZoneBlockRemote",
        data: { block_remote: false },
        write: () => client.setZoneBlockRemote("inst-1", "zone-1", false),
        members: oneDevice,
      },
      {
        method: "setZoneBuzzer",
        data: { buzzer: true },
        write: () => client.setZoneBuzzer("inst-1", "zone-1", true),
        members: oneDevice,
      },
    ];

    it.each([
      {
        method: "setZonePower",
        data: { power: true },
        write: () => client.setZonePower("inst-1", "zone-1", true),
        members: twoDevices,
      },
      ...zoneControls,
    ])(
      "$method writes $data to every member and the zone",
      async ({ data, write, members }) => {
        vi.mocked(get).mockResolvedValueOnce(
          snapshot({ devices: members.devices }),
        );

        await write();

        expect(get).toHaveBeenCalledExactlyOnceWith({ path: zonePath });
        expect(getUpdateCalls()).toEqual([
          ...members.paths.map((path) => ({ path, data })),
          { path: zonePath, data },
        ]);
      },
    );

    it.each([
      {
        method: "setZonePower",
        data: { power: false },
        write: () => client.setZonePower("inst-1", "zone-1", false),
      },
      ...zoneControls,
    ])(
      "$method writes only $data to an empty zone",
      async ({ data, write }) => {
        vi.mocked(get).mockResolvedValueOnce(snapshot({}));

        await write();

        expect(get).toHaveBeenCalledExactlyOnceWith({ path: zonePath });
        expect(getUpdateCalls()).toEqual([{ path: zonePath, data }]);
      },
    );

    it("setZonePower propagates a rejected zone read without writing", async () => {
      const error = new Error("zone read failed");
      vi.mocked(get).mockRejectedValueOnce(error);

      await expect(client.setZonePower("inst-1", "zone-1", true)).rejects.toBe(
        error,
      );
      expect(update).not.toHaveBeenCalled();
    });

    describe("getZonePreset", () => {
      it.each([
        { secondStatus: "comfort", expected: "comfort" },
        { secondStatus: "eco", expected: null },
      ])(
        "returns $expected when the zone and first device use comfort and the second uses $secondStatus",
        async ({ secondStatus, expected }) => {
          vi.mocked(get)
            .mockResolvedValueOnce(
              snapshot({ status: "comfort", devices: twoDevices.devices }),
            )
            .mockResolvedValueOnce(snapshot({ data: { status: "comfort" } }))
            .mockResolvedValueOnce(
              snapshot({ data: { status: secondStatus } }),
            );

          expect(await client.getZonePreset("inst-1", "zone-1")).toBe(expected);
        },
      );

      it("returns status when zone has no devices", async () => {
        vi.mocked(get).mockResolvedValueOnce(snapshot({ status: "eco" }));
        const result = await client.getZonePreset("inst-1", "zone-1");
        expect(result).toBe("eco");
      });
    });

    describe("setZonePreset", () => {
      it("throws when status is ice", async () => {
        vi.mocked(get).mockResolvedValueOnce(snapshot({ ice: 7 }));
        await expect(
          client.setZonePreset("inst-1", "zone-1", DeviceStatus.Ice),
        ).rejects.toThrow();
      });

      it("handles zone with no devices", async () => {
        vi.mocked(get).mockResolvedValueOnce(snapshot({ comfort: 21 }));
        await client.setZonePreset("inst-1", "zone-1", DeviceStatus.Comfort);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: {
              power: true,
              mode: "manual",
              temp: 21,
              status: "comfort",
            },
          },
        ]);
      });

      it("sets preset on all devices and updates zone", async () => {
        const mockZone = {
          comfort: 21,
          devices: { "dev-1": true },
        };
        const mockDevice = {
          data: { comfort: 21, eco: 18 },
        };
        vi.mocked(get)
          .mockResolvedValueOnce(snapshot(mockZone))
          .mockResolvedValueOnce(snapshot(mockDevice));
        await client.setZonePreset("inst-1", "zone-1", DeviceStatus.Comfort);
        expect(getUpdateCalls()).toEqual([
          {
            path: "devices/dev-1/data",
            data: {
              power: true,
              mode: "manual",
              temp: 21,
              status: "comfort",
            },
          },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: {
              power: true,
              mode: "manual",
              temp: 21,
              status: "comfort",
            },
          },
        ]);
      });
    });

    describe("setInstallationPower", () => {
      const installationPath = "installations2/inst-1";
      const zone1Path = `${installationPath}/zones/zone-1`;
      const zone2Path = `${installationPath}/zones/zone-2`;
      const device1Path = "devices/dev-1/data";
      const device2Path = "devices/dev-2/data";

      const prepareWrites = (asyncWork: AsyncWork) => {
        vi.mocked(get)
          .mockResolvedValueOnce(
            snapshot({ zones: { "zone-1": {}, "zone-2": {} } }),
          )
          .mockResolvedValueOnce(snapshot({ devices: { "dev-1": true } }))
          .mockResolvedValueOnce(snapshot({ devices: { "dev-2": false } }));
        return controlWrites(
          asyncWork,
          device1Path,
          device2Path,
          zone1Path,
          zone2Path,
          installationPath,
        );
      };

      it("awaits both complete zone chains and the final installation write", async ({
        asyncWork,
      }) => {
        const writes = prepareWrites(asyncWork);
        const resolved = vi.fn();
        const operation = asyncWork.track(
          client.setInstallationPower("inst-1", true).then(resolved),
        );

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(2);
        writes[device1Path].resolve();
        await flushPromises();
        expect(getUpdateCalls().map(({ path }) => path)).toEqual([
          device1Path,
          device2Path,
          zone1Path,
        ]);
        writes[zone1Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(3);

        writes[device2Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(4);
        expect(resolved).not.toHaveBeenCalled();
        writes[zone2Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenLastCalledWith(
          { path: installationPath },
          { power: true },
        );
        expect(update).toHaveBeenCalledTimes(5);
        expect(resolved).not.toHaveBeenCalled();

        writes[installationPath].resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it.for(["device", "zone"])(
        "propagates a %s failure while another zone continues",
        async (stage, { asyncWork }) => {
          const writes = prepareWrites(asyncWork);
          const error = new Error("Zone operation failed");
          const operation = asyncWork.track(
            client.setInstallationPower("inst-1", true),
          );

          await flushPromises();
          if (stage === "zone") {
            writes[device1Path].resolve();
            await flushPromises();
          }
          writes[stage === "device" ? device1Path : zone1Path].reject(error);
          await expect(operation).rejects.toBe(error);

          // The other zone still completes its own devices and metadata.
          writes[device2Path].resolve();
          await flushPromises();
          writes[zone2Path].resolve();
          await flushPromises();
          expect(getUpdateCalls().map(({ path }) => path)).toEqual([
            device1Path,
            device2Path,
            ...(stage === "zone" ? [zone1Path] : []),
            zone2Path,
          ]);
        },
      );

      it("propagates the final installation-write rejection", async ({
        asyncWork,
      }) => {
        const writes = prepareWrites(asyncWork);
        const error = new Error("Installation write failed");
        const operation = asyncWork.track(
          client.setInstallationPower("inst-1", true),
        );

        writes[device1Path].resolve();
        writes[device2Path].resolve();
        writes[zone1Path].resolve();
        writes[zone2Path].resolve();
        await flushPromises();
        expect(update).toHaveBeenCalledTimes(5);
        writes[installationPath].reject(error);
        await expect(operation).rejects.toBe(error);
      });

      it("awaits the installation patch when there are no zones", async ({
        asyncWork,
      }) => {
        vi.mocked(get).mockResolvedValueOnce(snapshot({}));
        const writes = controlWrites(asyncWork, installationPath);
        const resolved = vi.fn();
        const operation = asyncWork.track(
          client.setInstallationPower("inst-1", false).then(resolved),
        );

        await flushPromises();
        expect(update).toHaveBeenCalledTimes(1);
        expect(resolved).not.toHaveBeenCalled();

        writes[installationPath].resolve();
        await operation;
        expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
      });

      it("fans out power to all zones and devices then updates installation", async () => {
        const mockInstallation = {
          name: "Home",
          power: true,
          zones: {
            "zone-1": { devices: { "dev-1": true } },
            "zone-2": { devices: { "dev-2": true } },
          },
        };
        vi.mocked(get)
          .mockResolvedValueOnce(snapshot(mockInstallation))
          .mockResolvedValueOnce(snapshot(mockInstallation.zones["zone-1"]))
          .mockResolvedValueOnce(snapshot(mockInstallation.zones["zone-2"]));
        await client.setInstallationPower("inst-1", false);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { power: false } },
          { path: "devices/dev-2/data", data: { power: false } },
          { path: "installations2/inst-1", data: { power: false } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { power: false },
          },
          {
            path: "installations2/inst-1/zones/zone-2",
            data: { power: false },
          },
        ]);
      });

      it("handles installation with no zones", async () => {
        const mockInstallation = { name: "Empty", power: true };
        vi.mocked(get).mockResolvedValueOnce(snapshot(mockInstallation));
        await client.setInstallationPower("inst-1", false);
        expect(getUpdateCalls()).toEqual([
          { path: "installations2/inst-1", data: { power: false } },
        ]);
      });
    });
  });
});
