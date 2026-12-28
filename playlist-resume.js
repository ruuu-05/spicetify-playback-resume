// Playlist & Album Resume for Spicetify — local progress per Spotify playlist or album.
// Version 1.1; preserves saved positions from version 1.0.
// No credentials, third-party server or playlist modification.
(() => {
  "use strict";
  const KEY = "playlist-resume:v1";
  const PLAYLIST = /^spotify:playlist:[A-Za-z0-9]+$/;
  const ALBUM = /^spotify:album:[A-Za-z0-9]+$/;
  const supportedContext = uri => PLAYLIST.test(uri || "") || ALBUM.test(uri || "");
  const contextName = uri => ALBUM.test(uri) ? "album" : "playlist";
  const TRACK = /^spotify:track:[A-Za-z0-9]+$/;
  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let initialized = false;
  let busy = false;
  let pending = null;
  let lastWrite = "";
  let records = {};
  let S;

  function notify(message, error = false, ms = 5000) {
    S.showNotification(escapeHtml(message), error, ms);
  }

  function load() {
    try {
      const value = JSON.parse(S.LocalStorage.get(KEY) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }

  function persist() {
    try {
      const json = JSON.stringify(records);
      if (json !== lastWrite) {
        S.LocalStorage.set(KEY, json);
        lastWrite = json;
      }
    } catch (error) {
      console.warn("[Playlist Resume] Storage failed:", error);
    }
  }

  function snapshot() {
    const d = S.Player.data;
    if (!d) return null;
    const state = d.state || d;
    const item = d.item || state.track || d.track;
    const context = state.context_uri || d.context_uri || d.context?.uri || state.context?.uri;
    const track = item?.uri;
    if (!supportedContext(context) || !TRACK.test(track || "")) return null;
    // Exclude manually queued or autoplay tracks when the client identifies them.
    const provider = item.provider || state.track?.provider || "";
    if (/queue|autoplay/i.test(provider)) return null;
    let position = Number(S.Player.getProgress());
    if (!Number.isFinite(position) || position < 0) return null;
    const duration = Number(S.Player.getDuration());
    if (Number.isFinite(duration) && duration > 0) {
      position = Math.min(position, Math.max(0, duration - 1000));
    }
    return {
      playlist: context,
      track,
      title: String(item.name || item.metadata?.title || item.metadata?.name || track),
      artist: String(item.artists?.map?.(a => a.name).filter(Boolean).join(", ") ||
        item.metadata?.artist_name || ""),
      position: Math.round(position)
    };
  }

  function label(record) {
    const time = S.Player.formatTime(Math.max(0, record.position));
    return record.title + (record.artist ? " — " + record.artist : "") + " at " + time;
  }

  function matches(s, r) {
    return s && s.playlist === r.playlist && s.track === r.track;
  }

  async function seekAndUnshuffle(record) {
    if (!matches(snapshot(), record)) throw new Error("Saved track has not loaded in its original context.");
    if (S.Player.getShuffle?.() && S.Player.setShuffle) await S.Player.setShuffle(false);
    if (record.position > 0) {
      // seekTo uses milliseconds; seek() treats values between 0 and 1 as fractions.
      if (S.Platform.PlayerAPI?.seekTo) {
        await S.Platform.PlayerAPI.seekTo(record.position);
      } else await S.Player.seek(Math.max(2, record.position));
    }
  }

  function save() {
    if (busy) return;
    try {
      const s = snapshot();
      if (!s) return;
      if (pending && Date.now() > pending.expires) pending = null;
      if (pending && pending.record.playlist === s.playlist) {
        if (matches(s, pending.record)) {
          const target = pending.record;
          pending = null;
          busy = true;
          seekAndUnshuffle(target).then(() => {
            notify("Resumed " + label(target));
          }).catch(() => {
            notify("Saved position: " + label(target) + ". Seek to that time manually.", true, 10000);
          }).finally(() => { busy = false; });
        }
        // Preserve the saved bookmark until the manually selected track arrives.
        return;
      }
      const old = records[s.playlist];
      if (old?.track === s.track && old?.position === s.position) return;
      records[s.playlist] = { ...s, updatedAt: Date.now() };
      persist();
    } catch (error) {
      console.warn("[Playlist Resume] Unable to read playback:", error);
    }
  }

  function validRecord(uri) {
    const r = records[uri];
    return r && r.playlist === uri && TRACK.test(r.track) &&
      Number.isFinite(r.position) && r.position >= 0 ? r : null;
  }

  async function waitForTrack(target, timeout = 7000) {
    const deadline = Date.now() + timeout;
    do {
      if (matches(snapshot(), target)) return true;
      await sleep(250);
    } while (Date.now() < deadline);
    return false;
  }

  async function resume(uri) {
    if (busy) return;
    const record = validRecord(uri);
    if (!record) {
      notify("No saved playback yet. Start this " + contextName(uri) + " with shuffle off.");
      return;
    }
    // Capture a different playlist's final position before switching.
    let current;
    try { current = snapshot(); } catch { current = null; }
    pending = null;
    if (current && current.playlist !== uri) save();
    busy = true;
    try {
      if (matches(current, record)) {
        await seekAndUnshuffle(record);
        await S.Player.play();
      } else {
        // First use the desktop client's native playback controls, preserving
        // the playlist context. Verify the result rather than assuming that the
        // client's internal context shape is supported in every version.
        let started = false;
        try {
          await S.Player.playUri(record.track, { uri: record.playlist }, {});
          started = await waitForTrack(record, 4000);
        } catch (error) {
          console.debug("[Playlist Resume] Native playback unavailable:", error);
        }
        if (!started) {
          // Official playback endpoint; Spotify may require Premium.
          if (!S.CosmosAsync?.put) throw new Error("Playback API unavailable.");
          await S.CosmosAsync.put("https://api.spotify.com/v1/me/player/play", {
            context_uri: record.playlist,
            offset: { uri: record.track },
            position_ms: record.position
          });
          started = await waitForTrack(record);
        }
        if (!started) throw new Error("Playback did not start in the saved " + contextName(uri) + ".");
        await seekAndUnshuffle(record);
      }
      notify("Resumed " + label(record));
    } catch (error) {
      console.warn("[Playlist Resume] Automatic resume unavailable:", error);
      // Never play a lone track: navigate to its playlist so the user can
      // select the correct track in the official app, including on Free.
      pending = {record, expires: Date.now() + 180000};
      // If the native attempt loaded the saved track on its own, stop it
      // rather than letting Spotify continue outside the playlist context.
      const d = S.Player.data;
      const currentTrack = d?.item?.uri || d?.track?.uri || d?.state?.track?.uri;
      if (currentTrack === record.track) {
        try { if (!matches(snapshot(), record)) await S.Player.pause(); } catch {}
      }
      try {
        S.Platform.History?.push("/" + contextName(uri) + "/" + uri.split(":").pop());
      } catch {}
      notify("Select this track in the " + contextName(uri) + ": " + label(record) +
        ". Its saved time will be restored when it starts.", false, 15000);
    } finally {
      busy = false;
    }
  }

  function init() {
    S = globalThis.Spicetify;
    if (!S?.Player || !S?.Platform || !S?.ContextMenu?.Item ||
        !S?.LocalStorage || !S?.showNotification) {
      setTimeout(init, 300);
      return;
    }
    if (initialized) return;
    initialized = true;
    records = load();
    lastWrite = JSON.stringify(records);
    const isPlaylist = uris => uris?.length === 1 && PLAYLIST.test(uris[0]);
    const isAlbum = uris => uris?.length === 1 && ALBUM.test(uris[0]);
    const isSupported = uris => isPlaylist(uris) || isAlbum(uris);
    new S.ContextMenu.Item("Resume Playlist", uris => resume(uris[0]), isPlaylist).register();
    new S.ContextMenu.Item("Resume Album", uris => resume(uris[0]), isAlbum).register();
    new S.ContextMenu.Item("Show Saved Position", uris => {
      const r = validRecord(uris[0]);
      notify(r ? label(r) : "No saved position yet.", false, 12000);
    }, isSupported).register();
    S.Player.addEventListener("songchange", () => setTimeout(save, 300));
    S.Player.addEventListener("onplaypause", save);
    setInterval(save, 1000);
    window.addEventListener("beforeunload", save);
    save();
    console.info("[Playlist Resume] 1.1 ready (playlists and albums).");
  }

  init();
})();
