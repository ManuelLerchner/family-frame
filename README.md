# Family Frame

Turns an old tablet into a family photo frame. It plays photos and videos from a shared Google Drive folder, and in between shows a map of where everyone was in the last 24 hours.

**[Try the demo](https://frame.manuellerchner.de)**: drawn pictures and made-up people, no login needed.

![A photo in the slideshow](docs/photos.jpg)

| Map of the last 24 hours | Menu |
|---|---|
| ![Map with the path of one person](docs/map.jpg) | ![Menu with modes and folders](docs/menu.jpg) |

- New photos appear by themselves after someone adds them to the Drive folder
- Positions come from the [OwnTracks](https://owntracks.org) app and are deleted after 24 hours
- Runs in any browser, including old Android tablets

## Run it

```sh
brew install ffmpeg   # converts videos
npm install
npm start
```

Open <http://localhost:3000>. Without any settings it shows the demo.

Tap a photo to skip it, or its left third to go back. Tap a name on the map to follow that person. A long press or the button in the top-left corner opens the menu: choose mixed, only photos or only the map, pick a folder, and change the settings. Choices are saved on that device. After 15 minutes without a touch it goes back to mixing everything.

## Connect Google Drive

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Under **IAM & Admin → Service Accounts**, create an account. It needs no project roles.
3. Open it, then **Keys → Add key → Create new key → JSON**. Save the file as `secrets/service-account.json`.
4. Share the Drive folder with the service account's email address as **Viewer**.
5. Copy `.env.example` to `.env`, set `DRIVE_FOLDER_ID`, and restart.

The key grants access to everything shared with that account. `secrets/` and `.env` are ignored by git.

Subfolders appear in the menu. A folder includes everything below it. Pictures in a top-level folder called `Icons` become map icons: `Anna.jpg` is used for Anna. Videos play muted, and only their first minute. Originals in Drive are never changed.

The map loads its tiles from OpenStreetMap, which therefore sees which areas are shown.

## Login

Set `FAMILY_PASSWORD` in `.env` (at least 8 characters, longer is better; `openssl rand -hex 16` makes one). Visitors see the demo and a link to log in; only after that does the frame show your photos and locations. A device stays logged in for a year. Changing the password logs every device out. With a Drive folder but no password, the server only starts on `127.0.0.1`.

Put the server behind HTTPS before using it outside your home: passwords and locations would otherwise travel readable. The proxy must set `X-Forwarded-For` and `X-Forwarded-Proto`, as Caddy does.

## Connect phones with OwnTracks

1. List the phones in `.env`, each with its own password, as in `PHONES=anna:<password>, ben:<password>`, and restart.
2. Install OwnTracks on the phone and allow location access **always**. On Android, also exempt it from battery optimization.
3. In its connection settings choose mode **HTTP**, URL `https://<your address>/owntracks`, username `anna` and that password. Leave the encryption key empty.

A phone can only report its own position, not see anything. Positions live in `data/tracks.json` and are deleted after 24 hours. Removing a phone from the list deletes its path at the next save.

## Deployment

Pushing to `main` builds an arm64 image. `manuellerchner.de-deploy` runs it on the Raspberry Pi and holds the settings, encrypted with SOPS, in `secrets/family-frame.env`. Photos and positions are stored in `STORAGE_DIR`; nothing there needs a backup.

Logs are one JSON object per line, for example `{"level":"info","event":"sync_finished","total":9}`. They never contain coordinates. The Grafana dashboard lives in the deploy repo and depends on the event names.

`npm run demo` redraws the demo pictures.
