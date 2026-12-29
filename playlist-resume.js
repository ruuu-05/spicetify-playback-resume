// Playlist & Album Resume for Spicetify — local progress per Spotify playlist, album or podcast.
// Version 1.4 beta; preserves saved positions from version 1.0.
// No credentials, third-party server or playlist modification.
(() => {
  "use strict";
  const KEY = "playlist-resume:v1";
  const PLAYLIST = /^spotify:playlist:[A-Za-z0-9]+$/;
  const ALBUM = /^spotify:album:[A-Za-z0-9]+$/;
  const SHOW = /^spotify:show:[A-Za-z0-9]+$/;
  const EPISODE = /^spotify:episode:[A-Za-z0-9]+$/;
  const contextName = uri => SHOW.test(uri) ? "show" : EPISODE.test(uri) ? "episode" :
    ALBUM.test(uri) ? "album" : "playlist";
  const validPair = (uri, track) => typeof track === "string" && (
    (PLAYLIST.test(uri) && (TRACK.test(track) || EPISODE.test(track))) ||
    (ALBUM.test(uri) && TRACK.test(track)) ||
    (SHOW.test(uri) && EPISODE.test(track)) ||
    (EPISODE.test(uri) && uri === track));
  const TRACK = /^spotify:track:[A-Za-z0-9]+$/;
  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let initialized = false;
  let busy = false;
  let pending = null;
  let failedSeek = null;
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
    let context = state.context_uri || d.context_uri || d.context?.uri || state.context?.uri;
    const track = item?.uri;
    const episode = EPISODE.test(track);
    const show = episode && [context, item.show?.uri, item.metadata?.show_uri,
      item.metadata?.album_uri, state.track?.metadata?.show_uri].find(uri => SHOW.test(uri));
    if (episode && !PLAYLIST.test(context)) context = show || track;
    if (!validPair(context, track)) return null;
    // Exclude manually queued or autoplay tracks when the client identifies them.
    const provider = item.provider || state.track?.provider || "";
    if (/queue|autoplay/i.test(provider)) return null;
    let position = Number(S.Player.getProgress());
    if (!Number.isFinite(position) || position < 0) return null;
    const duration = Number(S.Player.getDuration());
    if (Number.isFinite(duration) && duration > 0) {
      position = Math.min(position, Math.max(0, duration - 1));
    }
    return {
      playlist: context, show,
      track,
      title: String(item.name || item.metadata?.title || item.metadata?.name || track),
      artist: String(item.artists?.map?.(a => a.name).filter(Boolean).join(", ") ||
        item.metadata?.artist_name || item.show?.name || item.metadata?.show_name || ""),
      position: Math.round(position)
    };
  }

  function label(record) {
    const time = S.Player.formatTime(Math.max(0, record.position));
    return record.title + (record.artist ? " — " + record.artist : "") + " at " + time;
  }

  function contexts(s) {
    return EPISODE.test(s.track) ? [...new Set([s.playlist, s.track, s.show].filter(Boolean))] : [s.playlist];
  }

  function matches(s, r) {
    return s && s.track === r.track && (contexts(s).includes(r.playlist) ||
      (SHOW.test(r.playlist) && s.playlist === s.track && !s.show));
  }

  async function restorePosition(record, startedAt = null) {
    // A track URI can be visible before the new player is ready to seek.
    const current = () => {
      const state = snapshot();
      return matches(state, record) ? state : null;
    };
    try {
      if (!current()) return;
      if (!EPISODE.test(record.track) && S.Player.getShuffle?.()) {
        try { await S.Player.setShuffle?.(false); } catch { /* Seeking still works on some clients. */ }
      }
      const target = Math.round(record.position);
      for (const delay of [150, 300, 600]) {
        await sleep(delay);
        const loaded = current();
        if (!loaded) return;
        const deltaAtLoad = loaded.position - target;
        const alreadyAtTarget = delay === 150 && startedAt !== null &&
          deltaAtLoad >= -350 && deltaAtLoad <= Date.now() - startedAt + 350;
        const start = alreadyAtTarget ? startedAt : Date.now();
        try {
          // Avoid rewinding audio already playing from the requested position.
          if (!alreadyAtTarget) {
            if (S.Platform.PlayerAPI?.seekTo && (delay !== 300 || !S.Player.seek)) {
              await S.Platform.PlayerAPI.seekTo(target);
            } else {
              await S.Player.seek(target);
            }
          }
        } catch { continue; }
        // Confirm twice so a startup reset cannot masquerade as a successful seek.
        let confirmed = true;
        for (const interval of [250, 550]) {
          await sleep(interval);
          const state = current();
          if (!state) return;
          const delta = state.position - target;
          if (delta < -350 || delta > Date.now() - start + 350) {
            confirmed = false;
            break;
          }
        }
        if (confirmed) {
          notify("Resumed " + label(record));
          return;
        }
      }
    } catch { /* Keep the original bookmark available for manual recovery. */ }
    failedSeek = record;
    notify("Could not verify the seek. Move to " + label(record) + " manually.", true, 12000);
  }

  function save() {
    if (busy) return;
    try {
      const s = snapshot();
      if (!s) return;
      if (failedSeek) {
        if (matches(s, failedSeek) && s.position + 350 < failedSeek.position) return;
        failedSeek = null;
      }
      if (pending && Date.now() > pending.expires) pending = null;
      if (pending && (contexts(s).includes(pending.record.playlist) || matches(s, pending.record))) {
        if (matches(s, pending.record)) {
          const target = pending.record;
          pending = null;
          busy = true;
          restorePosition(target).finally(() => { busy = false; });
        }
        // Preserve the saved bookmark until the manually selected track arrives.
        return;
      }
      let changed = false;
      for (const uri of contexts(s)) {
        const old = records[uri];
        if (old?.track === s.track && old.position === s.position) continue;
        records[uri] = { ...s, playlist: uri, updatedAt: Date.now() };
        changed = true;
      }
      if (!changed) return;
      persist();
    } catch (error) {
      console.warn("[Playlist Resume] Unable to read playback:", error);
    }
  }

  function validRecord(uri) {
    const r = records[uri];
    return r && r.playlist === uri && validPair(uri, r.track) &&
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
      notify("No saved playback yet. Start this " + contextName(uri) + (SHOW.test(uri) || EPISODE.test(uri) ? "." : " with shuffle off."));
      return;
    }
    // Capture a different playlist's final position before switching.
    let current;
    try { current = snapshot(); } catch { current = null; }
    pending = null;
    if (current && !contexts(current).includes(uri)) save();
    failedSeek = null;
    let startedAt = null;
    busy = true;
    try {
      if (matches(current, record)) {
        await S.Player.play();
      } else {
        // First use the desktop client's native playback controls, preserving
        // the playlist context. Verify the result rather than assuming that the
        // client's internal context shape is supported in every version.
        let started = false;
        try {
          // playUri takes a playback context, an origin, then playback options.
          const options = { seekTo: Math.round(record.position) };
          if (!EPISODE.test(uri)) options.skipTo = { uri: record.track };
          if (!EPISODE.test(record.track)) options.shuffle = false;
          startedAt = Date.now();
          await S.Player.playUri(uri, {}, options);
          started = await waitForTrack(record, 4000);
        } catch (error) {
          console.debug("[Playlist Resume] Native playback unavailable:", error);
        }
        if (!started) {
          // Official playback endpoint; Spotify may require Premium.
          if (!S.CosmosAsync?.put) throw new Error("Playback API unavailable.");
          startedAt = Date.now();
          await S.CosmosAsync.put("https://api.spotify.com/v1/me/player/play", EPISODE.test(record.track) && !PLAYLIST.test(uri) ? {
            uris: [record.track], position_ms: record.position
          } : {
            context_uri: record.playlist,
            offset: { uri: record.track },
            position_ms: record.position
          });
          started = await waitForTrack(record);
        }
        if (!started) throw new Error("Playback did not start in the saved " + contextName(uri) + ".");
      }
      await restorePosition(record, startedAt);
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
      notify((EPISODE.test(record.track) ? "Play this episode: " : "Select this track in the " + contextName(uri) + ": ") + label(record) +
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
    const isShow = uris => uris?.length === 1 && SHOW.test(uris[0]);
    const isEpisode = uris => uris?.length === 1 && EPISODE.test(uris[0]);
    const isSupported = uris => isPlaylist(uris) || isAlbum(uris) || isShow(uris) || isEpisode(uris);
    new S.ContextMenu.Item("Resume Podcast", uris => resume(uris[0]), isShow).register();
    new S.ContextMenu.Item("Resume Episode", uris => resume(uris[0]), isEpisode).register();
    new S.ContextMenu.Item("Resume Playlist", uris => resume(uris[0]), isPlaylist).register();
    new S.ContextMenu.Item("Resume Album", uris => resume(uris[0]), isAlbum).register();
    new S.ContextMenu.Item("Show Saved Position", uris => {
      const r = validRecord(uris[0]);
      notify((r ? label(r) : "No saved position yet.") + " · v1.4 beta", false, 12000);
    }, isSupported).register();
    S.Player.addEventListener("songchange", () => setTimeout(save, 300));
    S.Player.addEventListener("onplaypause", save);
    setInterval(save, 250);
    window.addEventListener("beforeunload", save);
    save();
    console.info("[Playlist Resume] 1.4 beta ready (playlists, albums and podcasts).");
  }

  init();
})();
