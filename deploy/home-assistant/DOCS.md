# Digarr for Home Assistant

Runs Digarr as a Home Assistant app (formerly add-on), with its database included. It needs Home Assistant OS or a supervised install, a 64-bit machine, and about 1 GB of free memory.

This is new and marked experimental. Please [report problems](https://github.com/iuliandita/digarr/issues).

## Install

1. In Home Assistant, open the app store, then the menu at the top right, then **Repositories**.
2. Add `https://github.com/iuliandita/digarr`.
3. Install **Digarr**, start it, and choose **Open web UI**.
4. Create your account right away. Until the first account exists, anyone on your network can create it.

Digarr opens in its own tab at port 3000, not inside the Home Assistant sidebar.

To reach another app such as Lidarr or Music Assistant, use an address on your network, for example `http://192.168.1.10:8686`.

## Voice assistant

Digarr can offer its tools to Home Assistant, so you can ask what is pending, start a scan, or approve an artist.

1. In Digarr, open Settings > Account > API tokens and create a token. **Read** can only look things up. **Write** can also approve, reject and scan.
2. Paste it into **MCP token** on the app's Configuration tab, and restart the app.
3. Home Assistant finds a new Model Context Protocol server under Settings > Devices & services. Add it.
4. Open your voice assistant's settings and turn on Digarr there.

The token acts as the account that created it. Your assistant's AI provider sees the results of the tools it uses. To disconnect, revoke the token in Digarr and remove the integration. If adding it fails with an unknown error, check that the token is complete and not revoked.

For a dashboard sensor and phone approvals, see [Home Assistant and dashboards](https://github.com/iuliandita/digarr/blob/main/docs/guides/home-assistant-and-dashboards.md).

## Public address

Leave it empty when you open Digarr by IP address or `homeassistant.local`. Set it when you use a reverse proxy, or to connect Last.fm, TIDAL or single sign-on. It must match the address in your browser exactly, and logins from any other address then stop working.

Without HTTPS, your password and session cross your network unencrypted. Do not open port 3000 to the internet.

## Backups and updates

Home Assistant backups include the database and the key that protects your saved passwords and tokens. Digarr stops for a moment while the backup runs. Keep backups private, because they hold both.

Take a backup before updating. To go back to an older version, restore that backup.
