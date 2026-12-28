# Playlist & Album Resume (1.2 Beta)

A small Spicetify extension that remembers the last track or episode and timestamp for each Spotify playlist, album and podcast.

![Illustration of playlist and album playback bookmarks](preview.png)

## Podcasts

Right-click a podcast show and choose **Resume Podcast** to return to the last episode and time saved for that show. Right-click an individual episode and choose **Resume Episode** to use its own timestamp. **Show Saved Position** works for both.

Play an episode while the extension is running to create a bookmark. Show bookmarks require a Spotify show URI in the playback context or metadata. When that information is missing, use the individual episode menu. Episodes played in a playlist also update the playlist bookmark. Podcast playback leaves shuffle unchanged. If automatic playback fails, start the saved episode manually within three minutes.

## Features

- Automatically saves playback progress once per second while the desktop client is running, and when playback changes.
- Remembers independent bookmarks for playlists and albums across app restarts.
- Adds **Resume Playlist**, **Resume Album**, and **Show Saved Position** to their right-click menus.
- Attempts to restore the correct playback context and timestamp with shuffle disabled.
- Stores bookmarks locally; no external server, separate account, or manual API key is needed.

## Installation

### Marketplace

Once the repository has been published and indexed by Spicetify Marketplace, search for **Playlist & Album Resume** in the Extensions tab and choose Install.

If you previously installed the file manually, disable the manual copy first to avoid duplicate menu items:

```sh
spicetify config extensions playlist-resume.js-
spicetify apply
```

### Manual installation

1. Install [Spicetify](https://spicetify.app/) and ensure it is applied to a supported Spotify desktop installation.
2. Copy `playlist-resume.js` to your Spicetify Extensions folder.
3. Run:

```sh
spicetify config extensions playlist-resume.js
spicetify apply
```

On Linux/macOS the extension directory is usually `~/.config/spicetify/Extensions/`; on Windows it is usually `%appdata%\spicetify\Extensions\`.

To update a manually installed extension, replace the JS file in the same directory and run `spicetify apply` again.

## Usage

1. Play a regular playlist or album with shuffle disabled.
2. Listen for a few seconds, then switch to a different playlist or album.
3. Right-click the original playlist or album in your library.
4. Use **Show Saved Position** to check the bookmark, and use **Resume Playlist** or **Resume Album** to restore it.

Use the custom resume action instead of the normal Play button. Starting a context normally can overwrite its previous bookmark.

If automatic resume is unsupported, the extension displays the saved track and timestamp and opens the original context. Select that track within three minutes and it will attempt to restore the timestamp. If seeking is also unsupported, seek manually to the displayed time.

## Data and privacy

The extension persists the playback context URI, show URI when available, track or episode URI, track title, artist, timestamp, and most recent update time in Spicetify's local storage under the key `playlist-resume:v1`.

It does not collect analytics, include credentials, upload bookmarks to a third-party server, or modify playlist contents. It uses the authenticated Spotify client's playback controls and may call Spotify's own playback endpoint as a fallback.

## Compatibility and limitations

This is a community-maintained, unofficial **beta** extension. Compatibility with all Spotify desktop versions, operating systems, and account types has not been established.

- The desktop app must support Spicetify. Snap installations are not supported by Spicetify.
- The original context and track must still exist and be playable.
- Official API playback control may require Spotify Premium; some clients may reject the automatic action or seeking.
- Playback positions are local to the desktop client and are not synchronized to Android or iOS.
- Restoring a track URI may be ambiguous when the same track appears more than once in one playlist.
- Manually queued tracks and autoplay tracks are skipped when the client identifies them.
- Progress is sampled about once a second, so it is approximate. The saved timestamp is capped one second before the track's end.
- Spotify and Spicetify updates may change the internal APIs. If playback controls stop working, report the version information and error, without sharing account credentials or private playback data.

## Development and tests

No external dependencies are required to run the mocked tests:

```sh
node --check playlist-resume.js
node --test tests/resume.test.cjs
```

These tests simulate the Spicetify API, independent playlist and album records, existing bookmarks, native resume, the official playback API fallback, unsupported playback, and podcast playback and long timestamps. They do **not** prove that the real Spotify player supports the same API behavior.

Before publishing a stable version, validate the menus, saved positions, track restoration, long timestamp restoration, switching and app restarts on real clients. Test both Premium and Free where available. The preview is an illustration, not a screenshot.

## License

MIT. See [LICENSE](LICENSE).

This project is not affiliated with Spotify or Spicetify.
