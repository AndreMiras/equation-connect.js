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
  query,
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

const getUpdateCalls = () =>
  vi
    .mocked(update)
    .mock.calls.map(([reference, data]) => ({
      path: (reference as { path: string }).path,
      data,
    }))
    .sort((left, right) => left.path.localeCompare(right.path));

const snapshot = (value: unknown) => ({ val: () => value }) as DataSnapshot;

const controlWrites = (asyncWork: AsyncWork, ...paths: string[]) => {
  const writes = Object.fromEntries(
    paths.map((path) => [path, asyncWork.deferred()]),
  );
  vi.mocked(update).mockImplementation((reference) => {
    const path = (reference as { path: string }).path;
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
      ["updateDevice", () => client.updateDevice("dev-1", { power: true })],
      [
        "updateZone",
        () => client.updateZone("inst-1", "zone-1", { power: true }),
      ],
      [
        "updateDeviceTemperature",
        () => client.updateDeviceTemperature("dev-1", 21),
      ],
      ["setDevicePower", () => client.setDevicePower("dev-1", true)],
      ["setDevicePowerOn", () => client.setDevicePowerOn("dev-1")],
      ["setDevicePowerOff", () => client.setDevicePowerOff("dev-1")],
      ["setDeviceBacklight", () => client.setDeviceBacklight("dev-1", 3)],
      ["setDeviceBacklightOn", () => client.setDeviceBacklightOn("dev-1", 3)],
      [
        "setDeviceNominalPower",
        () => client.setDeviceNominalPower("dev-1", 1250),
      ],
      ["setDeviceTimer", () => client.setDeviceTimer("dev-1", true, 21, 60)],
      [
        "setDeviceWindowOpenMode",
        () => client.setDeviceWindowOpenMode("dev-1", true),
      ],
      ["setDevicePIRMode", () => client.setDevicePIRMode("dev-1", true)],
      ["setDeviceIceMode", () => client.setDeviceIceMode("dev-1", true)],
      ["setDeviceBlockLocal", () => client.setDeviceBlockLocal("dev-1", true)],
      [
        "setDeviceBlockRemote",
        () => client.setDeviceBlockRemote("dev-1", true),
      ],
      ["setDeviceBuzzer", () => client.setDeviceBuzzer("dev-1", true)],
      [
        "setDeviceUserMode",
        () => client.setDeviceUserMode("dev-1", true, 10, 25, "1234"),
      ],
      ["setDevicePilotMode", () => client.setDevicePilotMode("dev-1", true)],
      ["setDeviceMode", () => client.setDeviceMode("dev-1", DeviceMode.Manual)],
      ["setZonePowerOn", () => client.setZonePowerOn("inst-1", "zone-1")],
      ["setZonePowerOff", () => client.setZonePowerOff("inst-1", "zone-1")],
    ] as const)("%s write completion", (_method, write) => {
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

    describe("updateDevice", () => {
      it("calls update with device data path and spread data", () => {
        client.updateDevice("dev-1", { temp: 20, power: true });
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "devices/dev-1/data",
        );
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          temp: 20,
          power: true,
        });
      });
    });

    describe("updateDeviceTemperature", () => {
      it("updates device with temp payload", () => {
        client.updateDeviceTemperature("dev-1", 22);
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "devices/dev-1/data",
        );
        expect(update).toHaveBeenCalledWith(expect.anything(), { temp: 22 });
      });
    });

    describe("setDevicePower", () => {
      it("updates device with power payload", () => {
        client.setDevicePower("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: true,
        });
      });

      it("updates device with power false", () => {
        client.setDevicePower("dev-1", false);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: false,
        });
      });
    });

    describe("setDevicePowerOn", () => {
      it("updates device with power true", () => {
        client.setDevicePowerOn("dev-1");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: true,
        });
      });
    });

    describe("setDevicePowerOff", () => {
      it("updates device with power false", () => {
        client.setDevicePowerOff("dev-1");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: false,
        });
      });
    });

    describe("setDeviceBacklight", () => {
      it("updates device with backlight payload", () => {
        client.setDeviceBacklight("dev-1", 5);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          backlight: 5,
        });
      });
    });

    describe("setDeviceBacklightOn", () => {
      it("updates device with backlight_on payload", () => {
        client.setDeviceBacklightOn("dev-1", 8);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          backlight_on: 8,
        });
      });
    });

    describe("setDeviceNominalPower", () => {
      it("updates device with nominal_power payload", () => {
        client.setDeviceNominalPower("dev-1", 1250);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          nominal_power: 1250,
        });
      });
    });

    describe("updateZone", () => {
      it("calls update with zone path and spread data", () => {
        client.updateZone("inst-1", "zone-1", { power: true });
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "installations2/inst-1/zones/zone-1",
        );
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: true,
        });
      });
    });

    describe("setZonePowerOn", () => {
      it("updates zone with power true", () => {
        client.setZonePowerOn("inst-1", "zone-1");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: true,
        });
      });
    });

    describe("setZonePowerOff", () => {
      it("updates zone with power false", () => {
        client.setZonePowerOff("inst-1", "zone-1");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          power: false,
        });
      });
    });

    describe.each([
      { method: "setZoneBacklight", field: "backlight" },
      { method: "setZoneBacklightOn", field: "backlight_on" },
    ] as const)("$method", ({ method, field }) => {
      const zoneSnapshot = (zone: unknown) =>
        ({ val: () => zone }) as DataSnapshot;

      it("updates every direct membership key in one brightness-only root write", async () => {
        vi.mocked(get).mockResolvedValueOnce(
          zoneSnapshot({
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
          zoneSnapshot({ devices: { "dev-1": true } }),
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
          vi.mocked(get).mockResolvedValueOnce(zoneSnapshot(zone));

          await expect(
            client[method]("inst-1", "zone-1", 3),
          ).resolves.toBeUndefined();
          expect(get).toHaveBeenCalledTimes(1);
          expect(update).not.toHaveBeenCalled();
          expect(set).not.toHaveBeenCalled();
        },
      );

      it("rejects a missing zone with an explicit not-found error", async () => {
        vi.mocked(get).mockResolvedValueOnce(zoneSnapshot(null));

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
          zoneSnapshot({ devices: { "dev-1": true } }),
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
          zoneSnapshot({ devices: { "dev-1": true, "dev-2": true } }),
        );
        vi.mocked(update).mockRejectedValueOnce(error);

        await expect(client[method]("inst-1", "zone-1", 3)).rejects.toBe(error);
        expect(update).toHaveBeenCalledTimes(1);
      });
    });

    describe("getUser", () => {
      it("returns user data for given uid", async () => {
        const mockUser = { name: "Test User", email: "test@example.com" };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockUser,
        } as any);
        const result = await client.getUser("uid-123");
        expect(child).toHaveBeenCalledWith(expect.anything(), "users/uid-123");
        expect(result).toEqual(mockUser);
      });
    });

    describe("getDevice", () => {
      it("returns device data for given id", async () => {
        const mockDevice = {
          installation: "inst-1",
          serialnumber: "SN123",
          data: { temp: 21, power: true, status: "comfort" },
        };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockDevice,
        } as any);
        const result = await client.getDevice("dev-1");
        expect(child).toHaveBeenCalledWith(expect.anything(), "devices/dev-1");
        expect(result).toEqual(mockDevice);
      });
    });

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

    describe("getZone", () => {
      it("returns zone data for given installation and zone id", async () => {
        const mockZone = {
          id: "zone-1",
          name: "Living Room",
          power: true,
          status: "comfort",
        };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        const result = await client.getZone("inst-1", "zone-1");
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "installations2/inst-1/zones/zone-1",
        );
        expect(result).toEqual(mockZone);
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
        vi.mocked(get).mockResolvedValueOnce({
          val: () => tokens,
        } as any);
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
          vi.mocked(get).mockResolvedValueOnce(snapshot(["a", "a"]));
          if (stage === "read")
            vi.mocked(get).mockReset().mockRejectedValueOnce(error);
          if (stage === "snapshot")
            vi.mocked(get)
              .mockReset()
              .mockResolvedValueOnce({
                val: () => {
                  throw error;
                },
              } as DataSnapshot);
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
        vi.mocked(get).mockResolvedValueOnce({
          val: () => tokens,
        } as any);
        await client.cleanUserTokens("uid-123");
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "users/uid-123/tokens",
        );
        expect(set).toHaveBeenCalledWith(expect.anything(), ["a", "b"]);
      });

      it("skips write when tokens are already unique", async () => {
        const tokens = ["a", "b", "c"];
        vi.mocked(get).mockResolvedValueOnce({
          val: () => tokens,
        } as any);
        await client.cleanUserTokens("uid-123");
        expect(set).not.toHaveBeenCalled();
      });

      it("skips write when no tokens exist", async () => {
        vi.mocked(get).mockResolvedValueOnce({
          val: () => null,
        } as any);
        await client.cleanUserTokens("uid-123");
        expect(set).not.toHaveBeenCalled();
      });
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
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockInstallations,
        } as any);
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
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockDevice,
        } as any);
        await client.setDevicePreset("dev-1", "comfort" as any);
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
      const zonePath = "installations2/inst-1/zones/zone-1";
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

    describe("setZonePower", () => {
      it("sets power on all devices in zone and updates zone", async () => {
        const mockZone = {
          devices: { "dev-1": true, "dev-2": true },
        };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZonePower("inst-1", "zone-1", true);
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "installations2/inst-1/zones/zone-1",
        );
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { power: true } },
          { path: "devices/dev-2/data", data: { power: true } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { power: true },
          },
        ]);
      });

      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZonePower("inst-1", "zone-1", false);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { power: false },
          },
        ]);
      });

      it("propagates a rejected zone read without writing", async () => {
        const error = new Error("zone read failed");
        vi.mocked(get).mockRejectedValueOnce(error);

        await expect(
          client.setZonePower("inst-1", "zone-1", true),
        ).rejects.toBe(error);
        expect(update).not.toHaveBeenCalled();
      });
    });

    describe("getZonePreset", () => {
      it("returns status when all devices match zone status", async () => {
        const mockZone = {
          status: "comfort",
          devices: { "dev-1": true, "dev-2": true },
        };
        const mockDevice1 = { data: { status: "comfort" } };
        const mockDevice2 = { data: { status: "comfort" } };
        vi.mocked(get)
          .mockResolvedValueOnce({ val: () => mockZone } as any)
          .mockResolvedValueOnce({ val: () => mockDevice1 } as any)
          .mockResolvedValueOnce({ val: () => mockDevice2 } as any);
        const result = await client.getZonePreset("inst-1", "zone-1");
        expect(result).toBe("comfort");
      });

      it("returns null when a device has different status", async () => {
        const mockZone = {
          status: "comfort",
          devices: { "dev-1": true, "dev-2": true },
        };
        const mockDevice1 = { data: { status: "comfort" } };
        const mockDevice2 = { data: { status: "eco" } };
        vi.mocked(get)
          .mockResolvedValueOnce({ val: () => mockZone } as any)
          .mockResolvedValueOnce({ val: () => mockDevice1 } as any)
          .mockResolvedValueOnce({ val: () => mockDevice2 } as any);
        const result = await client.getZonePreset("inst-1", "zone-1");
        expect(result).toBeNull();
      });

      it("returns status when zone has no devices", async () => {
        const mockZone = { status: "eco" };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        const result = await client.getZonePreset("inst-1", "zone-1");
        expect(result).toBe("eco");
      });
    });

    describe("setZonePreset", () => {
      it("throws when status is ice", async () => {
        const mockZone = { ice: 7 };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await expect(
          client.setZonePreset("inst-1", "zone-1", "ice" as any),
        ).rejects.toThrow();
      });

      it("handles zone with no devices", async () => {
        const mockZone = { comfort: 21 };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZonePreset("inst-1", "zone-1", "comfort" as any);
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
          .mockResolvedValueOnce({ val: () => mockZone } as any)
          .mockResolvedValueOnce({ val: () => mockDevice } as any);
        await client.setZonePreset("inst-1", "zone-1", "comfort" as any);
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

    describe("setDeviceTimer", () => {
      it("updates device with timer payload", () => {
        client.setDeviceTimer("dev-1", true, 25, 3600);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          timer_mode: true,
          timer_temp: 25,
          timer_time: 3600,
        });
      });
    });

    describe("setDeviceWindowOpenMode", () => {
      it("updates device with windows_open_mode", () => {
        client.setDeviceWindowOpenMode("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          windows_open_mode: true,
        });
      });
    });

    describe("setDevicePIRMode", () => {
      it("updates device with pir_mode", () => {
        client.setDevicePIRMode("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          pir_mode: true,
        });
      });
    });

    describe("setDeviceIceMode", () => {
      it("updates device with ice_mode", () => {
        client.setDeviceIceMode("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          ice_mode: true,
        });
      });
    });

    describe("setDeviceBlockLocal", () => {
      it("updates device with block_local", () => {
        client.setDeviceBlockLocal("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          block_local: true,
        });
      });
    });

    describe("setDeviceBlockRemote", () => {
      it("updates device with block_remote", () => {
        client.setDeviceBlockRemote("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          block_remote: true,
        });
      });
    });

    describe("setDeviceBuzzer", () => {
      it("updates device with buzzer", () => {
        client.setDeviceBuzzer("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          buzzer: true,
        });
      });
    });

    describe("setDeviceUserMode", () => {
      it("updates device with user mode payload", () => {
        client.setDeviceUserMode("dev-1", true, 15, 25, "1234");
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          user_mode: true,
          um_min_temp: 15,
          um_max_temp: 25,
          um_password: "1234",
        });
      });
    });

    describe("setDevicePilotMode", () => {
      it("updates device with pilot_mode", () => {
        client.setDevicePilotMode("dev-1", true);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          pilot_mode: true,
        });
      });
    });

    describe("setDeviceMode", () => {
      it("updates device with mode", () => {
        client.setDeviceMode("dev-1", DeviceMode.Auto);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          mode: "auto",
        });
      });

      it("sets manual mode", () => {
        client.setDeviceMode("dev-1", DeviceMode.Manual);
        expect(update).toHaveBeenCalledWith(expect.anything(), {
          mode: "manual",
        });
      });
    });

    describe("setZoneMode", () => {
      it("sets mode on all devices in zone and updates zone", async () => {
        const mockZone = { devices: { "dev-1": true, "dev-2": true } };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneMode("inst-1", "zone-1", DeviceMode.Auto);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { mode: "auto" } },
          { path: "devices/dev-2/data", data: { mode: "auto" } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { mode: "auto" },
          },
        ]);
      });

      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneMode("inst-1", "zone-1", DeviceMode.Auto);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { mode: "auto" },
          },
        ]);
      });
    });

    describe("setZoneIceMode", () => {
      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneIceMode("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { ice_mode: true },
          },
        ]);
      });

      it("sets ice_mode on all devices and updates zone", async () => {
        const mockZone = { devices: { "dev-1": true } };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneIceMode("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { ice_mode: true } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { ice_mode: true },
          },
        ]);
      });
    });

    describe("setZoneBlockLocal", () => {
      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBlockLocal("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { block_local: true },
          },
        ]);
      });

      it("sets block_local on all devices and updates zone", async () => {
        const mockZone = { devices: { "dev-1": true, "dev-2": true } };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBlockLocal("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { block_local: true } },
          { path: "devices/dev-2/data", data: { block_local: true } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { block_local: true },
          },
        ]);
      });
    });

    describe("setZoneBlockRemote", () => {
      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBlockRemote("inst-1", "zone-1", false);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { block_remote: false },
          },
        ]);
      });

      it("sets block_remote on all devices and updates zone", async () => {
        const mockZone = { devices: { "dev-1": true } };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBlockRemote("inst-1", "zone-1", false);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { block_remote: false } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { block_remote: false },
          },
        ]);
      });
    });

    describe("setZoneBuzzer", () => {
      it("handles zone with no devices", async () => {
        const mockZone = {};
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBuzzer("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { buzzer: true },
          },
        ]);
      });

      it("sets buzzer on all devices and updates zone", async () => {
        const mockZone = { devices: { "dev-1": true } };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockZone,
        } as any);
        await client.setZoneBuzzer("inst-1", "zone-1", true);
        expect(getUpdateCalls()).toEqual([
          { path: "devices/dev-1/data", data: { buzzer: true } },
          {
            path: "installations2/inst-1/zones/zone-1",
            data: { buzzer: true },
          },
        ]);
      });
    });

    describe("getInstallation", () => {
      it("returns installation data for given id", async () => {
        const mockInstallation = {
          name: "Home",
          power: true,
          zones: {},
        };
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockInstallation,
        } as any);
        const result = await client.getInstallation("inst-1");
        expect(child).toHaveBeenCalledWith(
          expect.anything(),
          "installations2/inst-1",
        );
        expect(result).toEqual(mockInstallation);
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
        // getInstallation
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockInstallation,
        } as any);
        // setZonePower reads zone for each zone
        vi.mocked(get).mockResolvedValueOnce({
          val: () => ({ devices: { "dev-1": true } }),
        } as any);
        vi.mocked(get).mockResolvedValueOnce({
          val: () => ({ devices: { "dev-2": true } }),
        } as any);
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
        vi.mocked(get).mockResolvedValueOnce({
          val: () => mockInstallation,
        } as any);
        await client.setInstallationPower("inst-1", false);
        expect(getUpdateCalls()).toEqual([
          { path: "installations2/inst-1", data: { power: false } },
        ]);
      });
    });
  });
});
