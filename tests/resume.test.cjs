const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "playlist-resume.js"), "utf8");
const playlist = "spotify:playlist:example";
const album = "spotify:album:example";
const track1 = "spotify:track:one";
const track2 = "spotify:track:two";
const longPosition = 3654821;
const storageKey = "playlist-resume:v1";

function fixture({native = true, official = false, previous = {}} = {}) {
  const state = (context_uri, uri) => ({context_uri, item: {uri, name: "Example track"}});
  let stored = JSON.stringify(previous);
  let progress = 90000;
  let shuffle = true;
  let tick;
  let route;
  let apiCalls = [];
  const menu = {};
  const notifications = [];
  const S = {
    Player: {
      data: state(playlist, track1),
      getProgress: () => progress,
      getDuration: () => 7800000,
      getShuffle: () => shuffle,
      setShuffle: value => { shuffle = value; },
      play: () => {},
      pause: () => {},
      playUri: async (context, origin, options) => {
        if (!native) throw Error("Native unavailable");
        S.Player.data = state(context, options.skipTo?.uri || context);
        progress = 0;
      },
      addEventListener: () => {},
      formatTime: ms => String(ms)
    },
    Platform: {
      PlayerAPI: {seekTo: async ms => { progress = ms; }},
      History: {push: value => { route = value; }}
    },
    CosmosAsync: {put: async (url, body) => {
      apiCalls.push({url, body});
      if (!official) throw Error("API unavailable");
      S.Player.data = state(body.context_uri || body.uris[0], body.offset?.uri || body.uris[0]);
      progress = body.position_ms;
    }},
    ContextMenu: {Item: class {
      constructor(name, action, enabled) { Object.assign(this,{name, action, enabled}); }
      register() { menu[this.name] = this; }
    }},
    LocalStorage: {
      get: key => { assert.equal(key, storageKey); return stored; },
      set: (key, value) => { assert.equal(key, storageKey); stored = value; }
    },
    showNotification: message => notifications.push(message)
  };
  const context = {
    Spicetify:S,
    console:{info(){},debug(){},warn(){}},
    window:{addEventListener(){}}, setTimeout,
    setInterval: cb => { tick = cb; }
  };
  vm.runInNewContext(source, context);
  return {
    api:S.Platform.PlayerAPI, tick, player:S.Player, menu, notifications, apiCalls,
    setPlayback: (uri, track, position, metadata) => { S.Player.data = state(uri, track); S.Player.data.item.metadata = metadata; progress = position; tick(); },
    current: () => ({context: S.Player.data.context_uri, track:S.Player.data.item.uri, progress, shuffle}),
    records: () => JSON.parse(stored),
    route: () => route
  };
}

test("saves independent bookmarks and shows menus only for supported contexts", () => {
  const f = fixture();
  f.setPlayback(album, track2, longPosition);
  assert.equal(f.records()[playlist].position, 90000);
  assert.equal(f.records()[album].position, longPosition);
  assert(f.menu["Resume Playlist"].enabled([playlist]));
  assert(!f.menu["Resume Playlist"].enabled([album]));
  assert(f.menu["Resume Album"].enabled([album]));
  assert(!f.menu["Resume Album"].enabled([playlist]));
  assert(f.menu["Show Saved Position"].enabled([playlist]));
  assert(f.menu["Show Saved Position"].enabled([album]));
  assert(!f.menu["Show Saved Position"].enabled([track1]));
});

test("preserves previous bookmarks when loading existing local storage", () => {
  const previous = {[album]:{playlist:album,track:track2,title:"Saved album",artist:"",position:longPosition,updatedAt:1}};
  const f = fixture({previous});
  assert.equal(f.records()[album].position, longPosition);
  assert.equal(f.records()[playlist].position, 90000);
});

test("native resume restores context, track and long timestamp; disables shuffle", async () => {
  const f = fixture();
  f.setPlayback(album, track2, longPosition);
  await f.menu["Resume Playlist"].action([playlist]);
  assert.deepEqual(f.current(),{context:playlist,track:track1,progress:90000,shuffle:false});
  await f.menu["Resume Album"].action([album]);
  assert.deepEqual(f.current(),{context:album,track:track2,progress:longPosition,shuffle:false});
});

test("official endpoint fallback preserves album context and timestamp", async () => {
  const f = fixture({native:false,official:true});
  f.setPlayback(album,track2,longPosition);
  await f.menu["Resume Playlist"].action([playlist]);
  await f.menu["Resume Album"].action([album]);
  assert.equal(f.apiCalls.length,2);
  assert.equal(f.apiCalls[1].body.context_uri,album);
  assert.equal(f.apiCalls[1].body.offset.uri,track2);
  assert.equal(f.apiCalls[1].body.position_ms,longPosition);
  assert.equal(f.current().progress,longPosition);
});

test("manual fallback navigates to the original album and seeks when selected", async () => {
  const f = fixture({native:false,official:false});
  f.setPlayback(album,track2,longPosition);
  f.setPlayback(playlist,track1,90000);
  await f.menu["Resume Album"].action([album]);
  assert.equal(f.route(),"/album/example");
  f.setPlayback(album,track2,0);
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(f.current().progress,longPosition);
});

test("resume still seeks when shuffle controls are unavailable", async () => {
  const f = fixture();
  f.setPlayback(album,track2,longPosition);
  delete f.player.getShuffle;
  await f.menu["Resume Playlist"].action([playlist]);
  assert.equal(f.current().progress,90000);
  assert.equal(f.route(),undefined);
});

test("escapes track metadata before displaying a bookmark", () => {
  const f = fixture({previous:{[album]:{playlist:album,track:track2,title:"<b>Track</b>",position:1}}});
  f.menu["Show Saved Position"].action([album]);
  assert.match(f.notifications.at(-1), /v1\.4 beta/);
  assert.match(f.notifications.pop(),/^&lt;b&gt;Track&lt;\/b&gt;/);
});

const show = "spotify:show:demo";
const episode = "spotify:episode:first";
const next = "spotify:episode:second";

test("show and episode menus restore independent positions without changing shuffle", async () => {
  const f = fixture();
  assert(f.menu["Resume Podcast"].enabled([show]));
  assert(f.menu["Resume Episode"].enabled([episode]));
  assert(!f.menu["Resume Podcast"].enabled([episode]));
  assert(!f.menu["Resume Episode"].enabled([episode,next]));
  assert(f.menu["Show Saved Position"].enabled([show]));
  f.setPlayback(show,episode,longPosition);
  f.setPlayback(show,next,50000);
  f.setPlayback(album,track1,100);
  await f.menu["Resume Podcast"].action([show]);
  assert.deepEqual(f.current(),{context:show,track:next,progress:50000,shuffle:true});
  await f.menu["Resume Episode"].action([episode]);
  assert.equal(f.current().progress,longPosition);
  assert.equal(f.current().track,episode);
});

test("standalone episode fallback uses the Spotify URI list", async () => {
  const f = fixture({native:false,official:true});
  f.setPlayback(undefined,episode,longPosition);
  f.setPlayback(album,track1,100);
  await f.menu["Resume Episode"].action([episode]);
  assert.equal(f.apiCalls[0].body.uris[0],episode);
  assert.equal(f.current().progress,longPosition);
});

test("manual show resume waits for the saved episode", async () => {
  const f = fixture({native:false});
  f.setPlayback(show,episode,longPosition);
  f.setPlayback(album,track1,100);
  await f.menu["Resume Podcast"].action([show]);
  assert.equal(f.route(),"/show/demo");
  f.setPlayback(show,next,0);
  assert.equal(f.records()[show].track,episode);
  f.setPlayback(show,episode,0);
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(f.current().progress,longPosition);
});

test("episode metadata can identify a show inside a playlist", () => {
  const f = fixture();
  f.setPlayback(playlist,episode,500,{show_uri:show});
  assert.equal(f.records()[show].position,500);
  f.menu["Show Saved Position"].action([episode]);
  assert.equal(f.records()[playlist].track,episode);
  assert.equal(f.records()[episode].position,500);
});

test("retries a seek reset by startup and preserves the exact millisecond", async () => {
  const f = fixture();
  f.setPlayback(playlist,track1,73456);
  f.setPlayback(album,track2,0);
  const seek = f.api.seekTo;
  let calls = 0;
  f.api.seekTo = async ms => {
    await seek(ms);
    if (++calls === 1) setTimeout(() => f.setPlayback(playlist,track1,0),400);
  };
  await f.menu["Resume Playlist"].action([playlist]);
  assert.equal(calls,2);
  assert.equal(f.current().progress,73456);
  assert.equal(f.records()[playlist].position,73456);
  assert.match(f.notifications.at(-1),/^Resumed/);
});

test("rejected internal seek falls back to the public player", async () => {
  const f = fixture();
  f.setPlayback(album,track2,0);
  f.player.seek = f.api.seekTo;
  f.api.seekTo = async () => { throw Error("not ready"); };
  await f.menu["Resume Playlist"].action([playlist]);
  assert.equal(f.current().progress,90000);
});

test("ignored seek never reports success or overwrites the bookmark with zero", async () => {
  const f = fixture();
  f.setPlayback(album,track2,0);
  f.api.seekTo = async () => {};
  await f.menu["Resume Playlist"].action([playlist]);
  f.tick();
  assert.equal(f.records()[playlist].position,90000);
  assert.match(f.notifications.at(-1),/Could not verify/);
});

test("switching tracks during startup cancels the delayed seek", async () => {
  const f = fixture();
  f.setPlayback(album,track2,0);
  const action = f.menu["Resume Playlist"].action([playlist]);
  setTimeout(() => f.setPlayback(album,track2,12345),50);
  await action;
  assert.equal(f.current().progress,12345);
  assert.equal(f.notifications.length,0);
});

test("native context playback starts at the bookmark even when later seeks fail", async () => {
  const f = fixture();
  const calls = [];
  let seeks = 0;
  f.api.seekTo = async () => { seeks++; throw Error("seek blocked"); };
  f.player.playUri = async (context, origin, options) => {
    calls.push([context, options.skipTo?.uri, options.seekTo, options.shuffle]);
    f.setPlayback(context, options.skipTo?.uri || context, options.seekTo);
  };
  f.setPlayback(album,track2,63421);
  f.setPlayback(show,episode,longPosition);
  await f.menu["Resume Playlist"].action([playlist]);
  await f.menu["Resume Album"].action([album]);
  await f.menu["Resume Podcast"].action([show]);
  await f.menu["Resume Playlist"].action([playlist]);
  await f.menu["Resume Episode"].action([episode]);
  assert.deepEqual(calls, [
    [playlist,track1,90000,false], [album,track2,63421,false],
    [show,episode,longPosition,undefined], [playlist,track1,90000,false],
    [episode,undefined,longPosition,undefined]
  ]);
  assert.equal(seeks,0);
  assert.equal(f.current().progress,longPosition);
  assert.equal(f.notifications.filter(n => n.startsWith("Resumed")).length,5);
});
