<p align="center"><img src="source/icon.svg" width="96" alt="OEB Open World icon"></p>

# OEB — Open Exam Browser

**2.5.2** · Open `.seb` files and SEB launch links in Firefox or compatible Chromium browsers, with optional AI-powered Moodle autofill.

Based on [UmmItKin/SebBypass](https://github.com/UmmItKin/SebBypass) and the archived [cycyrild/SebBypass](https://github.com/cycyrild/SebBypass).

## Features

- Detect extensionless exam files and replace the previously loaded configuration.
- Automatic BEK calculation from updatable build profiles, with an Off option. Bundled profile: **SEB 3.10.2.920 Windows x64**.
- Customizable startup animation and exam toolbar; optional tab closing on quit.
- AI autofill with multiple providers, models, and optional instructions.

## Install

Download and extract your browser's ZIP from [GitHub Releases](https://github.com/63kitsune/OEB/releases), or build it below.

- **Firefox 140+:** open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select the extracted `manifest.json`. Temporary installations disappear when Firefox closes.
- **Chromium:** requires a browser supporting **Manifest V2** and blocking webRequest. Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the extracted folder.

After updating, reload the extension **and refresh the quiz page**.

## Use

Choose **Open exam file** in the popup, or click **Launch SEB** on your quiz. Automatic detection and closing the tab on quit are on by default; settings save immediately. Some downloads may need manual import.

For AI, add a service/API key, save it, enable the current website, then choose **Fill with AI**. Shortcuts: **Ctrl+Shift+Y** for autofill; **Ctrl+Shift+X** for the next Moodle page. Image support depends on the model.

API keys stay in local browser storage. Autofill sends question content and instructions to your selected provider. File passwords are not saved. OEB does not enforce operating-system kiosk restrictions.

## BEK profile updates

[`bek.json`](bek.json) is the single profile source. Once committed and pushed to
`main`, the add-on reads it from [GitHub](https://raw.githubusercontent.com/63kitsune/OEB/refs/heads/main/bek.json)
on startup and checks for changes every six hours. **Check for updates** refreshes
it immediately. A bundled/cached copy works offline; invalid updates are ignored.
Current exam headers stay unchanged until another configuration is loaded.

To support a new build, add its verified `profiles` entry and optionally change
`defaultVersion`. Each entry needs `buildVersion`, `platform`, `algorithm`,
`prefixBase64`, `prefixSha256`, `integritySalt`, and an optional `label`. The
supported algorithm is `seb-windows-native-v1` for `windows-x64`. This is build
data used to calculate each configuration's BEK, not a universal quiz key. An
algorithm change still needs an add-on update. The build bundles the same JSON.

## Preview

<table>
  <tr>
    <td align="center">
      <img src="./preview/startup.gif" width="360" alt="Startup animation" />
      <br />Startup flow
    </td>
    <td align="center">
      <img src="./preview/shutdown.gif" width="360" alt="Shutdown flow" />
      <br />Shutdown dialog
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="./preview/autofill.gif" width="520" alt="AI autofill flow" />
      <br />AI question autofill
    </td>
  </tr>
</table>

## Build

```sh
npm ci
npm run build
```

The full build creates Chrome and Firefox release ZIPs plus `release/OEB-<version>-firefox-source.zip`.
Run `npm run build:firefox-source` to create only the unminified Firefox ZIP.
It preserves the original files from `source/`, uses `firefox.manifest.json` as the root `manifest.json`, omits the Chrome manifest, and includes the original `bek.json`.

Editable code is in `source/`. Builds and ZIPs are generated in `release/`, with the correct browser manifests. Dependencies and generated builds are ignored by Git.

Use only where permitted. Provided as is, without warranty; users are responsible for their use.

for questions join our discord server https://discord.com/invite/WzNxMShdC4

**Cheating during exams does not make you smarter; it makes you a cheater.**

## Support OEB

If you find OEB useful, you can support development on [PayPal](https://paypal.me/63kitsune) or [Ko-fi](https://ko-fi.com/63kitsune).
