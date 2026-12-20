#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";
import { deleteApp, getApps } from "firebase/app";

import { createClient } from "./library";
import type { Client } from "./library";
import type { DailyEnergyHistoryType } from "./types";
import { DeviceMode, DeviceStatus, FirebaseConfig } from "./types";

const { version } = require("../package.json") as { version: string };

const parseConfig = (config: string): FirebaseConfig =>
  config === "rointe"
    ? FirebaseConfig.RointeConnect
    : FirebaseConfig.EquationConnect;

const parseTemperature = (value: string): number => {
  const temperature = Number(value);
  // Compare the entire match because "$" also matches before a final newline.
  if (
    /^[+-]?\d+(?:\.\d+)?$/.exec(value)?.[0] !== value ||
    !Number.isFinite(temperature)
  ) {
    throw new InvalidArgumentError(
      "Expected a finite temperature in plain decimal format (for example 20 or -21.5)",
    );
  }
  return temperature;
};

const parseCalendarDate = (value: string): Date => {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() < 1 ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new InvalidArgumentError(
      "Expected a valid calendar date in YYYY-MM-DD format (year 0001-9999)",
    );
  }
  return date;
};

const runCommand = async (
  options: { email: string; password: string; config: string },
  action: (
    client: Client,
    user: Awaited<ReturnType<Client["login"]>>,
  ) => Promise<unknown>,
): Promise<void> => {
  const existingApps = new Set(getApps());
  let client: Client;
  try {
    client = createClient(parseConfig(options.config));
  } catch (error) {
    // The synchronous factory can throw after registering its default app.
    const app = getApps().find(
      (app) => app.name === "[DEFAULT]" && !existingApps.has(app),
    );
    if (app) {
      try {
        await deleteApp(app);
      } catch {
        // Preserve the acquisition failure if rollback also fails.
      }
    }
    throw error;
  }

  let uid: string;
  try {
    const user = await client.login(options.email, options.password);
    uid = user.uid;
    const result = await action(client, user);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    try {
      // Failed work skips database-dependent push-token maintenance.
      await client.logout();
    } catch {
      // Login, operation, and output failures take precedence over cleanup.
    }
    throw error;
  }
  await client.logout(uid);
};

const createProgram = (): Command => {
  const program = new Command();
  program
    .name("equation-connect")
    .description("CLI tool for controlling Equation/Rointe WiFi radiators")
    .version(version);

  const addCommand = (
    name: string,
    description: string,
    ...requiredOptions: Option[]
  ): Command => {
    const command = program
      .command(name)
      .description(description)
      .requiredOption("-e, --email <email>", "Account email")
      .requiredOption("-p, --password <password>", "Account password");

    // Commander uses registration order for help and missing-option errors.
    for (const option of requiredOptions) {
      command.addOption(option.makeOptionMandatory());
    }

    return command.addOption(
      new Option(
        "-c, --config <config>",
        "Firebase config (equation or rointe)",
      )
        .choices(["equation", "rointe"])
        .default("equation"),
    );
  };

  const addDeviceCommand = (
    name: string,
    description: string,
    ...requiredOptions: Option[]
  ): Command =>
    addCommand(
      name,
      description,
      ...requiredOptions,
      new Option("-d, --device-id <deviceId>", "Device ID"),
    );

  const addZoneCommand = (name: string, description: string): Command =>
    addCommand(
      name,
      description,
      new Option("-i, --installation-id <installationId>", "Installation ID"),
      new Option("-z, --zone-id <zoneId>", "Zone ID"),
    );

  addCommand("login", "Sign in and retrieve user info").action((options) =>
    runCommand(options, async (client, user) => {
      const userInfo = await client.getUser(user.uid);
      return { uid: user.uid, ...userInfo };
    }),
  );

  addCommand(
    "getInstallations",
    "List all installations for the authenticated user",
  ).action((options) =>
    runCommand(options, (client, user) => client.getInstallations(user.uid)),
  );

  addDeviceCommand("getDevice", "Retrieve device information").action(
    (options) =>
      runCommand(options, (client) => client.getDevice(options.deviceId)),
  );

  addDeviceCommand(
    "getDeviceEnergy",
    "Retrieve detailed energy history for an inclusive calendar date range",
    new Option("--from <date>", "First date, inclusive (YYYY-MM-DD)").argParser(
      parseCalendarDate,
    ),
    new Option("--to <date>", "Last date, inclusive (YYYY-MM-DD)").argParser(
      parseCalendarDate,
    ),
  ).action((options, command: Command) => {
    if (options.from > options.to) {
      command.error("--from must be on or before --to", {
        code: "commander.invalidArgument",
      });
    }

    return runCommand(options, async (client) => {
      const history: Record<string, DailyEnergyHistoryType | null> = {};
      for (
        const date = new Date(options.from.getTime());
        date <= options.to;
        date.setUTCDate(date.getUTCDate() + 1)
      ) {
        history[date.toISOString().slice(0, 10)] =
          await client.getDeviceDailyEnergy(
            options.deviceId,
            date.getUTCFullYear(),
            date.getUTCMonth() + 1,
            date.getUTCDate(),
          );
      }
      return history;
    });
  });

  addZoneCommand("getZone", "Retrieve zone information").action((options) =>
    runCommand(options, (client) =>
      client.getZone(options.installationId, options.zoneId),
    ),
  );

  addZoneCommand("getZonePreset", "Retrieve the current zone preset").action(
    (options) =>
      runCommand(options, (client) =>
        client.getZonePreset(options.installationId, options.zoneId),
      ),
  );

  addDeviceCommand(
    "setDevicePower",
    "Turn device on or off",
    new Option("-v, --value <boolean>", "Power state (true or false)").choices([
      "true",
      "false",
    ]),
  ).action((options) =>
    runCommand(options, async (client) => {
      const power = options.value === "true";
      await client.setDevicePower(options.deviceId, power);
      return { power };
    }),
  );

  addDeviceCommand(
    "setDevicePreset",
    "Set device preset (comfort, eco, ice)",
    new Option("-v, --value <preset>", "Preset (comfort, eco, ice)").choices([
      DeviceStatus.Comfort,
      DeviceStatus.Eco,
      DeviceStatus.Ice,
    ]),
  ).action((options) =>
    runCommand(options, async (client) => {
      const status = options.value as DeviceStatus;
      await client.setDevicePreset(options.deviceId, status);
      return { status };
    }),
  );

  addDeviceCommand(
    "setDeviceTemperature",
    "Set device target temperature",
    new Option(
      "-v, --value <number>",
      "Temperature in degrees (finite plain decimal, e.g. 20 or -21.5)",
    ).argParser(parseTemperature),
  ).action((options) =>
    runCommand(options, async (client) => {
      await client.updateDeviceTemperature(options.deviceId, options.value);
      return { temp: options.value };
    }),
  );

  addDeviceCommand(
    "setDeviceMode",
    "Set device mode (manual or auto)",
    new Option("-v, --value <mode>", "Mode (manual or auto)").choices([
      DeviceMode.Manual,
      DeviceMode.Auto,
    ]),
  ).action((options) =>
    runCommand(options, async (client) => {
      const mode = options.value as DeviceMode;
      await client.setDeviceMode(options.deviceId, mode);
      return { mode };
    }),
  );

  return program;
};

const main = async (): Promise<void> => {
  const program = createProgram();
  await program.parseAsync(process.argv);
};

const describeError = (error: unknown): string => {
  try {
    const description = String(error instanceof Error ? error.message : error);
    return description || "Unknown error";
  } catch {
    return "Unknown error";
  }
};

const reportError = (error: unknown): void => {
  process.exitCode = 1;
  console.error(`error: ${describeError(error)}`);
};

if (require.main === module) {
  main().catch(reportError);
}

export { createProgram, main, reportError };
