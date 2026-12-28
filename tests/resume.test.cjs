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
      playUri: async (track, context) => {
        if (!native) throw Error("Native unavailable");
        S.Player.data = state(context.uri, track);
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
      S.Player.data = state(body.context_uri, body.offset.uri);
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
    player:S.Player, menu, notifications, apiCalls,
    setPlayback: (uri, track, position) => { S.Player.data = state(uri, track); progress = position; tick(); },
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
  await new Promise(setImmediate);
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
  assert.match(f.notifications.pop(),/^&lt;b&gt;Track&lt;\/b&gt;/);
});
