#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";

import { createClient } from "./library";
import type { DailyEnergyHistoryType } from "./types";
import { DeviceMode, DeviceStatus, FirebaseConfig } from "./types";

const { version } = require("../package.json") as { version: string };

const addAuthOptions = (command: Command): Command =>
  command
    .requiredOption("-e, --email <email>", "Account email")
    .requiredOption("-p, --password <password>", "Account password");

const addConfigOption = (command: Command): Command =>
  command.addOption(
    new Option("-c, --config <config>", "Firebase config (equation or rointe)")
      .choices(["equation", "rointe"])
      .default("equation"),
  );

const addDeviceIdOption = (command: Command): Command =>
  command.requiredOption("-d, --device-id <deviceId>", "Device ID");

const addInstallationIdOption = (command: Command): Command =>
  command.requiredOption(
    "-i, --installation-id <installationId>",
    "Installation ID",
  );

const addZoneIdOption = (command: Command): Command =>
  command.requiredOption("-z, --zone-id <zoneId>", "Zone ID");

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

const initializeCommand = async (options: {
  email: string;
  password: string;
  config: string;
}) => {
  const client = createClient(parseConfig(options.config));
  const user = await client.login(options.email, options.password);
  return { client, user };
};

const createProgram = (): Command => {
  const program = new Command();
  program
    .name("equation-connect")
    .description("CLI tool for controlling Equation/Rointe WiFi radiators")
    .version(version);

  // Command: login
  addConfigOption(
    addAuthOptions(
      program.command("login").description("Sign in and retrieve user info"),
    ),
  ).action(async (options) => {
    const { client, user } = await initializeCommand(options);
    const userInfo = await client.getUser(user.uid);
    console.log(JSON.stringify({ uid: user.uid, ...userInfo }, null, 2));
    await client.logout(user.uid);
  });

  // Getter commands that only need auth
  [
    {
      commandName: "getInstallations",
      description: "List all installations for the authenticated user",
      getter: async (client: ReturnType<typeof createClient>, uid: string) =>
        client.getInstallations(uid),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addAuthOptions(program.command(commandName).description(description)),
    ).action(async (options) => {
      const { client, user } = await initializeCommand(options);
      const result = await getter(client, user.uid);
      console.log(JSON.stringify(result, null, 2));
      await client.logout(user.uid);
    });
  });

  // Getter commands that need a device ID
  [
    {
      commandName: "getDevice",
      description: "Retrieve device information",
      getter: (client: ReturnType<typeof createClient>, deviceId: string) =>
        client.getDevice(deviceId),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addDeviceIdOption(
        addAuthOptions(program.command(commandName).description(description)),
      ),
    ).action(async (options) => {
      const { client, user } = await initializeCommand(options);
      const result = await getter(client, options.deviceId);
      console.log(JSON.stringify(result, null, 2));
      await client.logout(user.uid);
    });
  });

  // Command: getDeviceEnergy
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("getDeviceEnergy")
          .description(
            "Retrieve detailed energy history for an inclusive calendar date range",
          ),
      )
        .requiredOption(
          "--from <date>",
          "First date, inclusive (YYYY-MM-DD)",
          parseCalendarDate,
        )
        .requiredOption(
          "--to <date>",
          "Last date, inclusive (YYYY-MM-DD)",
          parseCalendarDate,
        ),
    ),
  ).action(async (options, command: Command) => {
    if (options.from > options.to) {
      command.error("--from must be on or before --to", {
        code: "commander.invalidArgument",
      });
    }

    const { client, user } = await initializeCommand(options);
    try {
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
      console.log(JSON.stringify(history, null, 2));
    } catch (error) {
      // Avoid database-dependent token cleanup and preserve the original error.
      await client.logout().catch(() => undefined);
      throw error;
    }
    await client.logout(user.uid);
  });

  // Getter commands that need installation + zone IDs
  [
    {
      commandName: "getZone",
      description: "Retrieve zone information",
      getter: (
        client: ReturnType<typeof createClient>,
        installationId: string,
        zoneId: string,
      ) => client.getZone(installationId, zoneId),
    },
    {
      commandName: "getZonePreset",
      description: "Retrieve the current zone preset",
      getter: (
        client: ReturnType<typeof createClient>,
        installationId: string,
        zoneId: string,
      ) => client.getZonePreset(installationId, zoneId),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addZoneIdOption(
        addInstallationIdOption(
          addAuthOptions(program.command(commandName).description(description)),
        ),
      ),
    ).action(async (options) => {
      const { client, user } = await initializeCommand(options);
      const result = await getter(
        client,
        options.installationId,
        options.zoneId,
      );
      console.log(JSON.stringify(result, null, 2));
      await client.logout(user.uid);
    });
  });

  // Command: setDevicePower
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program.command("setDevicePower").description("Turn device on or off"),
      ).addOption(
        new Option("-v, --value <boolean>", "Power state (true or false)")
          .choices(["true", "false"])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    const { client, user } = await initializeCommand(options);
    const power = options.value === "true";
    await client.setDevicePower(options.deviceId, power);
    console.log(JSON.stringify({ power }, null, 2));
    await client.logout(user.uid);
  });

  // Command: setDevicePreset
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDevicePreset")
          .description("Set device preset (comfort, eco, ice)"),
      ).addOption(
        new Option("-v, --value <preset>", "Preset (comfort, eco, ice)")
          .choices([DeviceStatus.Comfort, DeviceStatus.Eco, DeviceStatus.Ice])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    const { client, user } = await initializeCommand(options);
    const status = options.value as DeviceStatus;
    await client.setDevicePreset(options.deviceId, status);
    console.log(JSON.stringify({ status }, null, 2));
    await client.logout(user.uid);
  });

  // Command: setDeviceTemperature
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDeviceTemperature")
          .description("Set device target temperature"),
      ).requiredOption(
        "-v, --value <number>",
        "Temperature in degrees (finite plain decimal, e.g. 20 or -21.5)",
        parseTemperature,
      ),
    ),
  ).action(async (options) => {
    const { client, user } = await initializeCommand(options);
    await client.updateDeviceTemperature(options.deviceId, options.value);
    console.log(JSON.stringify({ temp: options.value }, null, 2));
    await client.logout(user.uid);
  });

  // Command: setDeviceMode
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDeviceMode")
          .description("Set device mode (manual or auto)"),
      ).addOption(
        new Option("-v, --value <mode>", "Mode (manual or auto)")
          .choices([DeviceMode.Manual, DeviceMode.Auto])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    const { client, user } = await initializeCommand(options);
    const mode = options.value as DeviceMode;
    await client.setDeviceMode(options.deviceId, mode);
    console.log(JSON.stringify({ mode }, null, 2));
    await client.logout(user.uid);
  });

  return program;
};

const main = (): void => {
  const program = createProgram();
  program.parse(process.argv);
};

if (require.main === module) {
  main();
}

export { createProgram, main };
