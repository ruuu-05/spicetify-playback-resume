# Playlist & Album Resume (1.4 Beta)

Spicetify remembers where you stopped in each playlist, album, podcast or episode. Bookmarks stay on this device.

![Playlist and album bookmarks](preview.png)

## Use

Play for a few seconds, then switch to something else. Right-click the original item and choose **Resume Playlist**, **Resume Album**, **Resume Podcast** or **Resume Episode**. **Show Saved Position** displays the last track or episode and time. Normal Play can overwrite a bookmark. Resume requests the saved time when starting playback, checks the result and retries if Spotify resets playback.

If Spotify omits the show ID, use **Resume Episode**. If automatic resume fails, manually start the saved item within three minutes to retry seeking. Some playback controls require Premium.

## Install

Search for **Playlist & Album Resume** in Marketplace → Extensions once indexed. For manual installation, copy `playlist-resume.js` into your Spicetify Extensions folder and run

```sh
spicetify config extensions playlist-resume.js
spicetify apply
```

Use only one installation method. The extension uses Spotify’s playback API as a fallback. It has no analytics.

## Tests

Run `node --check playlist-resume.js` and `node --test tests/resume.test.cjs`. Tests use mocks. Live compatibility remains unverified.

[MIT License](LICENSE)
