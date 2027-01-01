# Family Frame

Turns an old tablet into a family photo frame that plays photos and videos from a shared Google Drive folder.

**[Try the demo](https://frame.manuellerchner.de)**

![A photo in the slideshow](docs/photos.jpg)

- New photos appear by themselves after someone adds them to the folder
- Subfolders become albums in the menu
- Sleeps at night if you like
- Turns scans that lie on their side, if `models/orientation.onnx` holds [this model](https://github.com/duartebarbosadev/deep-image-orientation-detection/releases/tag/v2) (the Docker image includes it)
- Visitors see a demo, and only devices with the family password see your photos
- Runs in the browser, and is written with old Android tablets in mind

![The menu with its folders](docs/menu.jpg)

## Run it

You need Node.js 22.9 or newer and ffmpeg, which converts the videos.

```sh
npm install
npm start
```

Open <http://localhost:3000>. Without any settings it shows the demo.

Tap a photo to skip it, or its left third to go back. A long press opens the menu.

## Show your own photos

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Under **IAM & Admin → Service Accounts**, create an account. It needs no roles.
3. Open it, then **Keys → Add key → Create new key → JSON**. Save the file as `secrets/service-account.json`.
4. Share your Drive folder with the service account's email address as **Viewer**.
5. Copy `.env.example` to `.env`, set `DRIVE_FOLDER_ID` and `FAMILY_PASSWORD`, and restart.

The server keeps up to 5,000 photos and videos ready, which takes about 2.5 GB. In a larger folder they take turns, and 10 are replaced every hour. New uploads and the folder you open come first. Both numbers can be changed in `.env`.

Videos play muted, and only their first minute. Your originals in Drive are never changed.

Use HTTPS if the frame is reachable from outside your home. Otherwise others could read the password along the way.
