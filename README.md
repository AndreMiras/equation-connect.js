# Equation Connect

[![Tests](https://github.com/AndreMiras/equation-connect.js/workflows/Tests/badge.svg)](https://github.com/AndreMiras/equation-connect.js/actions/workflows/tests.yml)
[![codecov](https://codecov.io/gh/AndreMiras/equation-connect.js/branch/main/graph/badge.svg?token=CHH2UI51KI)](https://codecov.io/gh/AndreMiras/equation-connect.js)
[![Documentation](https://github.com/AndreMiras/equation-connect.js/workflows/Documentation/badge.svg)](https://github.com/AndreMiras/equation-connect.js/actions/workflows/documentation.yml)
[![npm version](https://badge.fury.io/js/equation-connect.svg)](https://badge.fury.io/js/equation-connect)

This is a library for the [Reverse Engineered](docs/ReverseEngineering.md)
Equation & Rointe Connect Firebase API.

The [Equation Connect](https://play.google.com/store/apps/details?id=com.equation.connect)
is an app for controlling wifi radiators, like the
[Emisor fluido EQUATION Adagio 1250w](https://www.leroymerlin.es/fp/83406849/emisor-fluido-equation-adagio-1250w)
from Leroy Merlin.
The library is also compatible with
[Rointe Connect](https://play.google.com/store/apps/details?id=com.droiders.android.rointeconnect)
since it uses the same infrastructure, but different connection paramters.

## Motivations

- providing an [open source web alternative](https://github.com/AndreMiras/equation-connect)
  to the proprietary mobile app
- remote backlight setup
- access to temperature sensors
- improving the interoperability (Nest, HomeAssistant...)

## Install

```sh
yarn add equation-connect
```

## Usage

Here's a basic example for logging and retrieving installations information.

```js
import { createClient } from "equation-connect";

const showInstallations = async (email, password) => {
  const client = createClient();
  const user = await client.login(email, password);
  const installations = await client.getInstallations(user.uid);
  console.log(installations);
};
showInstallations(process.env.EMAIL, process.env.PASSWORD);
```

Read historical energy consumption after logging in:

```js
const history = await client.getDeviceMonthlyEnergy(deviceId, 2026, 12);
console.log(history?.["10"]?.kw_h); // kWh consumed on December 10
```

Explore the documentation for more:
<https://andremiras.github.io/equation-connect.js>

## CLI

The library includes a CLI tool that is useful for debugging.

```sh
yarn cli login --email $EMAIL --password $PASSWORD
yarn cli getInstallations --email $EMAIL --password $PASSWORD
yarn cli getDevice --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID
yarn cli setDevicePower --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID --value true
yarn cli setDevicePreset --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID --value comfort
yarn cli setDeviceTemperature --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID --value 20
yarn cli setDeviceMode --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID --value manual
```

Or with `npx` once the library is installed:

```sh
npx equation-connect getDevice --email $EMAIL --password $PASSWORD --device-id $DEVICE_ID
```

Use `--config rointe` to connect to Rointe instead of Equation:

```sh
yarn cli login --email $EMAIL --password $PASSWORD --config rointe
```
