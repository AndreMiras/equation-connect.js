import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  vi,
} from "vitest";
import { flushPromises, it } from "../test/fixtures";

const { client, createClient, getApps, deleteApp } = vi.hoisted(() => {
  const client = {
    login: vi.fn(),
    logout: vi.fn(),
    getUser: vi.fn(),
    getInstallations: vi.fn(),
    getDevice: vi.fn(),
    getDeviceDailyEnergy: vi.fn(),
    getZone: vi.fn(),
    getZonePreset: vi.fn(),
    setDevicePower: vi.fn(),
    setDevicePreset: vi.fn(),
    updateDeviceTemperature: vi.fn(),
    setDeviceMode: vi.fn(),
  };

  return {
    client,
    createClient: vi.fn(() => client),
    getApps: vi.fn(),
    deleteApp: vi.fn(),
  };
});

vi.mock("./library", () => ({ createClient }));
vi.mock("firebase/app", () => ({ getApps, deleteApp }));

import { version } from "../package.json";
import { createProgram, main, reportError } from "./cli";
import { DeviceMode, DeviceStatus, FirebaseConfig } from "./types";

const run = (...args: string[]) =>
  createProgram().parseAsync(["node", "equation-connect", ...args]);

beforeEach(() => {
  // Fixture teardown must drain paused CLI work before restoring console spies.
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  vi.clearAllMocks();
  createClient.mockReset().mockReturnValue(client);
  getApps.mockReset().mockReturnValue([]);
  deleteApp.mockReset().mockResolvedValue(undefined);
  for (const method of Object.values(client)) method.mockReset();
  client.login.mockResolvedValue({ uid: "uid-123" });
  client.logout.mockResolvedValue(undefined);
  client.getDeviceDailyEnergy.mockResolvedValue(null);
});

describe("CLI program", () => {
  it("defines the published program metadata and commands", () => {
    const program = createProgram();

    expect(program.name()).toBe("equation-connect");
    expect(program.description()).toBe(
      "CLI tool for controlling Equation/Rointe WiFi radiators",
    );
    expect(program.version()).toBe(version);
    expect(program.commands.map((command) => command.name())).toEqual([
      "login",
      "getInstallations",
      "getDevice",
      "getDeviceEnergy",
      "getZone",
      "getZonePreset",
      "setDevicePower",
      "setDevicePreset",
      "setDeviceTemperature",
      "setDeviceMode",
    ]);
  });

  it("renders help for the executable and representative commands", () => {
    const help = createProgram().helpInformation();

    expect(help).toContain("Usage: equation-connect");
    expect(help).toContain("login");
    expect(help).toContain("getDevice");
    expect(help).toContain("getDeviceEnergy");
    expect(help).toContain("setDeviceTemperature");
  });

  it("validates required options before creating a client", async () => {
    const program = createProgram();
    const command = program.commands.find(
      (command) => command.name() === "getDevice",
    )!;
    const writeErr = vi.fn();
    command.exitOverride();
    command.configureOutput({ writeErr });

    await expect(
      program.parseAsync(["node", "equation-connect", "getDevice"]),
    ).rejects.toMatchObject({
      code: "commander.missingMandatoryOptionValue",
    });
    expect(writeErr).toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("CLI actions", () => {
  it("gets installations using the default Equation config", async () => {
    const installations = {
      "installation-1": { name: "Home" },
    };
    client.getInstallations.mockResolvedValue(installations);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "getInstallations",
      "--email",
      "user@example.com",
      "--password",
      "secret",
    );

    expect(createClient).toHaveBeenCalledWith(FirebaseConfig.EquationConnect);
    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.getInstallations).toHaveBeenCalledWith("uid-123");
    expect(log).toHaveBeenCalledWith(JSON.stringify(installations, null, 2));
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });

  it.each([
    ["equation", FirebaseConfig.EquationConnect],
    ["rointe", FirebaseConfig.RointeConnect],
  ])("gets a device using the explicit %s config", async (config, expected) => {
    const device = { serialnumber: "serial-1" };
    client.getDevice.mockResolvedValue(device);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "getDevice",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--config",
      config,
      "--device-id",
      "device-1",
    );

    expect(createClient).toHaveBeenCalledWith(expected);
    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.getDevice).toHaveBeenCalledWith("device-1");
    expect(log).toHaveBeenCalledWith(JSON.stringify(device, null, 2));
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });

  it("maps a false power value to a boolean", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "setDevicePower",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
      "--value",
      "false",
    );

    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.setDevicePower).toHaveBeenCalledWith("device-1", false);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ power: false }, null, 2));
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });

  it("parses a temperature value as a number", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "setDeviceTemperature",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
      "--value",
      "21.5",
    );

    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.updateDeviceTemperature).toHaveBeenCalledWith(
      "device-1",
      21.5,
    );
    expect(log).toHaveBeenCalledWith(JSON.stringify({ temp: 21.5 }, null, 2));
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });

  it("maps an eco preset to DeviceStatus", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "setDevicePreset",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
      "--value",
      "eco",
    );

    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.setDevicePreset).toHaveBeenCalledWith(
      "device-1",
      DeviceStatus.Eco,
    );
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ status: "eco" }, null, 2),
    );
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });

  it("maps auto mode to DeviceMode", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await run(
      "setDeviceMode",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
      "--value",
      "auto",
    );

    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.setDeviceMode).toHaveBeenCalledWith(
      "device-1",
      DeviceMode.Auto,
    );
    expect(log).toHaveBeenCalledWith(JSON.stringify({ mode: "auto" }, null, 2));
    expect(client.logout).toHaveBeenCalledWith("uid-123");
  });
});

describe.each([
  ["login", [], "getUser"],
  ["getInstallations", [], "getInstallations"],
  ["getDevice", ["--device-id", "device-1"], "getDevice"],
  [
    "getDeviceEnergy",
    ["--device-id", "device-1", "--from", "2026-12-10", "--to", "2026-12-10"],
    "getDeviceDailyEnergy",
  ],
  [
    "getZone",
    ["--installation-id", "inst-1", "--zone-id", "zone-1"],
    "getZone",
  ],
  [
    "getZonePreset",
    ["--installation-id", "inst-1", "--zone-id", "zone-1"],
    "getZonePreset",
  ],
  [
    "setDevicePower",
    ["--device-id", "device-1", "--value", "true"],
    "setDevicePower",
  ],
  [
    "setDevicePreset",
    ["--device-id", "device-1", "--value", "eco"],
    "setDevicePreset",
  ],
  [
    "setDeviceTemperature",
    ["--device-id", "device-1", "--value", "21.5"],
    "updateDeviceTemperature",
  ],
  [
    "setDeviceMode",
    ["--device-id", "device-1", "--value", "auto"],
    "setDeviceMode",
  ],
] as const)("%s session lifecycle", (command, args, method) => {
  const runAction = () =>
    run(
      command,
      "--email",
      "user@example.com",
      "--password",
      "secret",
      ...args,
    );

  it("prints the operation result before one UID-aware logout", async () => {
    client[method].mockResolvedValueOnce({ result: "complete" });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runAction();

    expect(client[method]).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toBeTypeOf("object");
    expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
    expect(log.mock.invocationCallOrder[0]).toBeLessThan(
      client.logout.mock.invocationCallOrder[0],
    );
  });

  it("disposes after failed login and preserves that error over cleanup", async () => {
    const error = new Error("Login failed");
    client.login.mockRejectedValueOnce(error);
    client.logout.mockRejectedValueOnce(new Error("Cleanup failed"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(runAction()).rejects.toBe(error);

    expect(client[method]).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
  });

  it("disposes after failed work and preserves that error over cleanup", async () => {
    const error = new Error("Operation failed");
    client[method].mockRejectedValueOnce(error);
    client.logout.mockRejectedValueOnce(new Error("Cleanup failed"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(runAction()).rejects.toBe(error);

    expect(log).not.toHaveBeenCalled();
    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
  });

  it("propagates successful-path cleanup failure without retrying logout", async () => {
    const error = new Error("Cleanup failed");
    client.logout.mockRejectedValueOnce(error);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(runAction()).rejects.toBe(error);

    expect(log).toHaveBeenCalledTimes(1);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
  });
});

describe("CLI failure boundaries", () => {
  const args = [
    "getDevice",
    "--email",
    "user@example.com",
    "--password",
    "secret",
    "--device-id",
    "device-1",
  ];

  it.each([
    undefined,
    null,
    false,
    0,
    "",
    "failure",
    Symbol("failure"),
    Object.create(null),
  ])(
    "preserves the original rejection reason %# when cleanup also fails",
    async (reason) => {
      client.getDevice.mockRejectedValueOnce(reason);
      client.logout.mockImplementationOnce(() => {
        throw new Error("Cleanup failed");
      });
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

      await expect(run(...args)).rejects.toBe(reason);

      expect(log).not.toHaveBeenCalled();
      expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    },
  );

  it.each(["serialization", "logging"])(
    "disposes after a synchronous %s failure",
    async (stage) => {
      const error = new Error("Output failed");
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      if (stage === "serialization") {
        client.getDevice.mockResolvedValueOnce({
          toJSON() {
            throw error;
          },
        });
      } else {
        log.mockImplementationOnce(() => {
          throw error;
        });
      }
      client.logout.mockRejectedValueOnce(new Error("Cleanup failed"));

      await expect(run(...args)).rejects.toBe(error);

      expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    },
  );

  it("awaits failed-work cleanup before rejecting with the original error", async ({
    asyncWork,
  }) => {
    const error = new Error("Operation failed");
    client.getDevice.mockRejectedValueOnce(error);
    const cleanup = asyncWork.deferred();
    client.logout.mockReturnValueOnce(cleanup.promise);
    const rejected = vi.fn();
    const operation = asyncWork.track(run(...args).catch(rejected));

    await flushPromises();
    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    expect(rejected).not.toHaveBeenCalled();

    cleanup.resolve();
    await operation;
    expect(rejected).toHaveBeenCalledExactlyOnceWith(error);
  });

  it("awaits rollback of a newly registered default app after factory failure", async ({
    asyncWork,
  }) => {
    const existing = { name: "other" };
    const introduced = { name: "[DEFAULT]" };
    const error = new Error("Service initialization failed");
    getApps
      .mockReturnValueOnce([existing])
      .mockReturnValueOnce([existing, introduced]);
    createClient.mockImplementationOnce(() => {
      throw error;
    });
    const rollback = asyncWork.deferred();
    deleteApp.mockReturnValueOnce(rollback.promise);
    const rejected = vi.fn();
    const operation = asyncWork.track(run(...args).catch(rejected));

    await flushPromises();
    expect(deleteApp).toHaveBeenCalledExactlyOnceWith(introduced);
    expect(rejected).not.toHaveBeenCalled();
    expect(client.login).not.toHaveBeenCalled();
    expect(client.logout).not.toHaveBeenCalled();

    rollback.reject(new Error("Rollback failed"));
    await operation;
    expect(rejected).toHaveBeenCalledExactlyOnceWith(error);
  });

  it.each([{ apps: [] }, { apps: [{ name: "[DEFAULT]" }] }])(
    "preserves preexisting apps after factory failure ($apps)",
    async ({ apps }) => {
      const error = new Error("Factory failed");
      getApps.mockReturnValue(apps);
      createClient.mockImplementationOnce(() => {
        throw error;
      });

      await expect(run(...args)).rejects.toBe(error);

      expect(deleteApp).not.toHaveBeenCalled();
      expect(client.logout).not.toHaveBeenCalled();
    },
  );
});

describe("CLI main", () => {
  let originalArgv: string[];

  beforeEach(() => {
    originalArgv = process.argv;
    process.argv = [
      "node",
      "equation-connect",
      "getDevice",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
    ];
  });

  afterEach(() => {
    process.argv = originalArgv;
  });

  it("stays pending through login and cleanup, resolving only after cleanup", async ({
    asyncWork,
  }) => {
    const login = asyncWork.deferred();
    const logout = asyncWork.deferred();
    client.login.mockReturnValueOnce(
      login.promise.then(() => ({ uid: "uid-123" })),
    );
    client.logout.mockReturnValueOnce(logout.promise);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const resolved = vi.fn();
    const operation = asyncWork.track(main().then(resolved));

    await flushPromises();
    expect(client.login).toHaveBeenCalledTimes(1);
    expect(client.getDevice).not.toHaveBeenCalled();
    expect(resolved).not.toHaveBeenCalled();

    login.resolve();
    await flushPromises();
    expect(log).toHaveBeenCalledTimes(1);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
    expect(resolved).not.toHaveBeenCalled();

    logout.resolve();
    await operation;
    expect(resolved).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("propagates runtime rejection without reporting or changing process status", async () => {
    const error = new Error("Login failed");
    const exitCode = process.exitCode;
    client.login.mockRejectedValueOnce(error);
    const report = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    await expect(main()).rejects.toBe(error);

    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    expect(report).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(exitCode);
  });
});

describe("CLI executable error reporting", () => {
  beforeEach(() => {
    const exitCode = process.exitCode;
    onTestFinished(() => {
      process.exitCode = exitCode;
    });
  });

  it.each([
    ["Error", new Error("Runtime failed"), "Runtime failed"],
    ["string", "Runtime failed", "Runtime failed"],
    ["undefined", undefined, "undefined"],
    ["null", null, "null"],
    ["false", false, "false"],
    ["zero", 0, "0"],
    ["symbol", Symbol("failure"), "Symbol(failure)"],
    ["noncoercible", Object.create(null), "Unknown error"],
    ["empty message", new Error(""), "Unknown error"],
    ["empty string", "", "Unknown error"],
  ])(
    "reports a %s rejection once and marks the process as failed",
    (_reason, error, description) => {
      const report = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      reportError(error);

      expect(report).toHaveBeenCalledExactlyOnceWith(`error: ${description}`);
      expect(process.exitCode).toBe(1);
    },
  );

  it.each(["throwing", "noncoercible"])(
    "handles an Error with a %s message without throwing",
    (kind) => {
      const error = new Error();
      Object.defineProperty(error, "message", {
        get() {
          if (kind === "throwing") throw new Error("Message extraction failed");
          return Object.create(null);
        },
      });
      const report = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);

      reportError(error);

      expect(report).toHaveBeenCalledExactlyOnceWith("error: Unknown error");
      expect(process.exitCode).toBe(1);
    },
  );
});

describe("CLI option validation", () => {
  const auth = ["--email", "user@example.com", "--password", "secret"];
  const device = ["--device-id", "device-1"];

  const expectRejectedBeforeInitialization = async (
    commandName: string,
    args: string[],
    option = "--value",
    code = "commander.invalidArgument",
  ) => {
    const program = createProgram();
    const command = program.commands.find(
      (command) => command.name() === commandName,
    )!;
    const writeErr = vi.fn();
    const writeOut = vi.fn();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    command.exitOverride();
    command.configureOutput({ writeErr, writeOut });

    await expect(
      program.parseAsync([
        "node",
        "equation-connect",
        commandName,
        ...auth,
        ...args,
      ]),
    ).rejects.toMatchObject({
      code,
      exitCode: 1,
      message: expect.stringContaining(option),
    });
    expect(writeErr).toHaveBeenCalled();
    expect(writeOut).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
    for (const method of Object.values(client)) {
      expect(method).not.toHaveBeenCalled();
    }
  };

  describe.each([
    {
      command: "setDevicePower",
      method: "setDevicePower",
      field: "power",
      accepted: [
        ["true", true],
        ["false", false],
      ],
      rejected: [
        "TRUE",
        "True",
        "FALSE",
        "1",
        "0",
        "yes",
        "off",
        "",
        " true ",
        "true\n",
        "--unrecognised",
      ],
    },
    {
      command: "setDeviceMode",
      method: "setDeviceMode",
      field: "mode",
      accepted: [
        ["manual", DeviceMode.Manual],
        ["auto", DeviceMode.Auto],
      ],
      rejected: [
        "AUTO",
        "Manual",
        "invalid-mode",
        "",
        " auto ",
        "auto\n",
        "off",
      ],
    },
    {
      command: "setDevicePreset",
      method: "setDevicePreset",
      field: "status",
      accepted: [
        ["comfort", DeviceStatus.Comfort],
        ["eco", DeviceStatus.Eco],
        ["ice", DeviceStatus.Ice],
      ],
      rejected: [
        "off",
        "none",
        "comfort_minus",
        "power",
        "invalid-preset",
        "Comfort",
        "",
        " eco ",
        "eco\n",
      ],
    },
    {
      command: "setDeviceTemperature",
      method: "updateDeviceTemperature",
      field: "temp",
      accepted: [
        ["20", 20],
        ["21.5", 21.5],
        ["-21.5", -21.5],
        ["+20", 20],
        ["+21.5", 21.5],
        ["0", 0],
        ["-0", -0],
        ["020.50", 20.5],
      ],
      rejected: [
        "",
        " ",
        " 20 ",
        "20\n",
        "20\r",
        "20\r\n",
        "20\u2028",
        "20\u2029",
        ".5",
        "21.",
        "1e2",
        "1e",
        "21.5C",
        "21,5",
        "0x10",
        "0b10",
        "0o10",
        "NaN",
        "Infinity",
        "-Infinity",
        "+Infinity",
        "-",
        "++20",
        "20.5.0",
        "9".repeat(400),
        "not-a-number",
      ],
    },
  ] as const)("$command", ({ command, method, field, accepted, rejected }) => {
    it.each(accepted)(
      "accepts %j and forwards the typed value",
      async (input, value) => {
        const log = vi
          .spyOn(console, "log")
          .mockImplementation(() => undefined);

        await run(command, ...auth, ...device, "--value", input);

        expect(createClient).toHaveBeenCalledExactlyOnceWith(
          FirebaseConfig.EquationConnect,
        );
        expect(client.login).toHaveBeenCalledExactlyOnceWith(
          "user@example.com",
          "secret",
        );
        expect(client[method]).toHaveBeenCalledExactlyOnceWith(
          "device-1",
          value,
        );
        expect(log).toHaveBeenCalledExactlyOnceWith(
          JSON.stringify({ [field]: value }, null, 2),
        );
        expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
      },
    );

    it.each(rejected)("rejects %j before initialization", async (input) => {
      await expectRejectedBeforeInitialization(command, [
        ...device,
        `--value=${input}`,
      ]);
    });

    it("rejects an invalid occurrence even when followed by a valid value", async () => {
      await expectRejectedBeforeInitialization(command, [
        ...device,
        "--value",
        rejected[0],
        "--value",
        accepted[0][0],
      ]);
    });

    it.each([
      [[], "commander.missingMandatoryOptionValue"],
      [["--value"], "commander.optionMissingArgument"],
    ])("preserves missing-value errors for %j", async (args, code) => {
      await expectRejectedBeforeInitialization(
        command,
        [...device, ...args],
        "--value",
        code,
      );
    });
  });

  it.each([
    ["login", []],
    ["getInstallations", []],
    ["getDevice", device],
    [
      "getDeviceEnergy",
      [...device, "--from", "2026-12-10", "--to", "2026-12-10"],
    ],
    ["getZone", ["--installation-id", "installation-1", "--zone-id", "zone-1"]],
    [
      "getZonePreset",
      ["--installation-id", "installation-1", "--zone-id", "zone-1"],
    ],
    ["setDevicePower", [...device, "--value", "true"]],
    ["setDevicePreset", [...device, "--value", "eco"]],
    ["setDeviceTemperature", [...device, "--value", "21.5"]],
    ["setDeviceMode", [...device, "--value", "auto"]],
  ])(
    "rejects a config typo on %s before initialization",
    async (command, args) => {
      await expectRejectedBeforeInitialization(
        command,
        [...args, "--config", "roint"],
        "--config",
      );
    },
  );

  it.each([
    "Equation",
    "Rointe",
    " equation",
    "rointe ",
    "",
    "0",
    "1",
    "rointe\n",
  ])("rejects config %j before initialization", async (config) => {
    await expectRejectedBeforeInitialization(
      "getDevice",
      [...device, `--config=${config}`],
      "--config",
    );
  });

  it("rejects an invalid config even when followed by a valid config", async () => {
    await expectRejectedBeforeInitialization(
      "getDevice",
      [...device, "--config", "roint", "--config", "rointe"],
      "--config",
    );
  });

  it("preserves the error for a config option without an argument", async () => {
    await expectRejectedBeforeInitialization(
      "getDevice",
      [...device, "--config"],
      "--config",
      "commander.optionMissingArgument",
    );
  });
});

describe.each([
  {
    command: "setDevicePower",
    method: "setDevicePower",
    value: "true",
    result: { power: true },
  },
  {
    command: "setDevicePreset",
    method: "setDevicePreset",
    value: "eco",
    result: { status: "eco" },
  },
  {
    command: "setDeviceTemperature",
    method: "updateDeviceTemperature",
    value: "21.5",
    result: { temp: 21.5 },
  },
  {
    command: "setDeviceMode",
    method: "setDeviceMode",
    value: "auto",
    result: { mode: "auto" },
  },
] as const)(
  "$command write completion",
  ({ command, method, value, result }) => {
    const runSetter = () =>
      run(
        command,
        "--email",
        "user@example.com",
        "--password",
        "secret",
        "--device-id",
        "device-1",
        "--value",
        value,
      );

    it("waits before printing success and logging out", async ({
      asyncWork,
    }) => {
      const write = asyncWork.deferred();
      client[method].mockReturnValueOnce(write.promise);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const operation = asyncWork.track(runSetter());

      await flushPromises();
      expect(client[method]).toHaveBeenCalledTimes(1);
      expect(log).not.toHaveBeenCalled();
      expect(client.logout).not.toHaveBeenCalled();

      write.resolve();
      await operation;
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify(result, null, 2),
      );
      expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
      expect(log.mock.invocationCallOrder[0]).toBeLessThan(
        client.logout.mock.invocationCallOrder[0],
      );
    });

    it("propagates a write rejection without printing success", async () => {
      const error = new Error("Write permission denied");
      client[method].mockRejectedValueOnce(error);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

      await expect(runSetter()).rejects.toBe(error);
      expect(log).not.toHaveBeenCalled();
    });
  },
);

describe("CLI energy history", () => {
  const runEnergy = (...args: string[]) => {
    const program = createProgram();
    const command = program.commands.find(
      (command) => command.name() === "getDeviceEnergy",
    )!;
    command.exitOverride();
    command.configureOutput({ writeErr: () => undefined });
    return program.parseAsync([
      "node",
      "equation-connect",
      "getDeviceEnergy",
      "--email",
      "user@example.com",
      "--password",
      "secret",
      "--device-id",
      "device-1",
      ...args,
    ]);
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("prints detailed records and missing days across an inclusive year boundary", async () => {
    const firstDay = {
      "00:30": { kw_h: 0.25, total_working_time: 900 },
      "04": { kw_h: 0 },
    };
    const lastDay = { "12:00": { kw_h: 1.5, cost: 0.3 } };
    client.getDeviceDailyEnergy
      .mockResolvedValueOnce(firstDay)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(lastDay);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runEnergy(
      "--from",
      "2026-12-31",
      "--to",
      "2027-01-02",
      "--config",
      "rointe",
    );

    expect(createClient).toHaveBeenCalledWith(FirebaseConfig.RointeConnect);
    expect(client.login).toHaveBeenCalledWith("user@example.com", "secret");
    expect(client.getDeviceDailyEnergy.mock.calls).toEqual([
      ["device-1", 2026, 12, 31],
      ["device-1", 2027, 1, 1],
      ["device-1", 2027, 1, 2],
    ]);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(
        {
          "2026-12-31": firstDay,
          "2027-01-01": null,
          "2027-01-02": lastDay,
        },
        null,
        2,
      ),
    );
    expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
  });

  it.each([
    ["0001-01-01", 1, 1, 1],
    ["0004-02-29", 4, 2, 29],
    ["2000-02-29", 2000, 2, 29],
    ["9999-12-31", 9999, 12, 31],
  ])(
    "reads one inclusive calendar day for %s",
    async (date, year, month, day) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

      await runEnergy("--from", date, "--to", date);

      expect(createClient).toHaveBeenCalledWith(FirebaseConfig.EquationConnect);
      expect(client.getDeviceDailyEnergy).toHaveBeenCalledExactlyOnceWith(
        "device-1",
        year,
        month,
        day,
      );
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({ [date]: null }, null, 2),
      );
      expect(client.logout).toHaveBeenCalledWith("uid-123");
    },
  );

  it("includes February 29 when iterating a leap-year range", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runEnergy("--from", "2024-02-28", "--to", "2024-03-01");

    expect(client.getDeviceDailyEnergy.mock.calls).toEqual([
      ["device-1", 2024, 2, 28],
      ["device-1", 2024, 2, 29],
      ["device-1", 2024, 3, 1],
    ]);
  });

  it("preserves calendar dates across local daylight-saving changes", async () => {
    vi.stubEnv("TZ", "America/New_York");
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    await runEnergy("--from", "2026-03-07", "--to", "2026-03-09");

    expect(client.getDeviceDailyEnergy.mock.calls).toEqual([
      ["device-1", 2026, 3, 7],
      ["device-1", 2026, 3, 8],
      ["device-1", 2026, 3, 9],
    ]);
  });

  it.each([
    ["2026-02-29", "2026-03-01"],
    ["2026-04-01", "2026-04-31"],
    ["2026-13-01", "2026-12-31"],
    ["0000-01-01", "2026-12-31"],
    ["0001-01-01", "10000-01-01"],
    ["2026-2-01", "2026-12-31"],
    ["2026-12-01", "2026-12-10T00:00:00Z"],
    ["not-a-date", "2026-12-31"],
  ])("rejects invalid date inputs %s to %s before login", async (from, to) => {
    await expect(runEnergy("--from", from, "--to", to)).rejects.toMatchObject({
      code: "commander.invalidArgument",
      message: expect.stringContaining("valid calendar date in YYYY-MM-DD"),
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("rejects a reversed range before login", async () => {
    await expect(
      runEnergy("--from", "2026-12-11", "--to", "2026-12-10"),
    ).rejects.toMatchObject({
      code: "commander.invalidArgument",
      message: "--from must be on or before --to",
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each(["--from", "--to"])(
    "requires both dates when only %s is provided",
    async (option) => {
      await expect(runEnergy(option, "2026-12-10")).rejects.toMatchObject({
        code: "commander.missingMandatoryOptionValue",
      });
      expect(createClient).not.toHaveBeenCalled();
    },
  );

  it("logs out and propagates a read failure without printing partial history", async () => {
    const error = new Error("Permission denied");
    client.getDeviceDailyEnergy
      .mockResolvedValueOnce({ "00:00": { kw_h: 0.25 } })
      .mockRejectedValueOnce(error);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(
      runEnergy("--from", "2026-12-10", "--to", "2026-12-12"),
    ).rejects.toBe(error);

    expect(client.getDeviceDailyEnergy).toHaveBeenCalledTimes(2);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    expect(log).not.toHaveBeenCalled();
  });

  it("preserves a read failure when logout also fails", async () => {
    const readError = new Error("History permission denied");
    client.getDeviceDailyEnergy.mockRejectedValueOnce(readError);
    client.logout.mockRejectedValueOnce(new Error("Logout failed"));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(
      runEnergy("--from", "2026-12-10", "--to", "2026-12-12"),
    ).rejects.toBe(readError);

    expect(client.getDeviceDailyEnergy).toHaveBeenCalledTimes(1);
    expect(client.logout).toHaveBeenCalledExactlyOnceWith();
    expect(log).not.toHaveBeenCalled();
  });

  it("propagates logout errors after a successful history read", async () => {
    const error = new Error("Token cleanup permission denied");
    client.logout.mockRejectedValueOnce(error);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(
      runEnergy("--from", "2026-12-10", "--to", "2026-12-10"),
    ).rejects.toBe(error);

    expect(log).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ "2026-12-10": null }, null, 2),
    );
    expect(client.logout).toHaveBeenCalledExactlyOnceWith("uid-123");
  });
});
