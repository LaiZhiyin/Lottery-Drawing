const assert = require("node:assert/strict");
const test = require("node:test");
globalThis.LotteryModel = require("../model.js");

class AudioStub {
  constructor() {
    this.paused = true;
    this.volume = 1;
    this.source = "";
  }
  addEventListener() {}
  hasAttribute(name) { return name === "src" && Boolean(this.source); }
  removeAttribute(name) { if (name === "src") this.source = ""; }
  set src(value) { this.source = value; }
  load() {}
  pause() { this.paused = true; }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
}

globalThis.Audio = AudioStub;
require("../sound.js");

test("includes Heartbeat-Groove in the bundled background music choices", () => {
  const track = globalThis.LotterySound.BUNDLED_TRACKS.find(({ id }) => id === "heartbeat-groove");

  assert.deepEqual(track, {
    id: "heartbeat-groove",
    name: "Heartbeat-Groove",
    src: "mp3/Heartbeat-Groove.mp3",
  });
});

test("applies background music disable and volume changes to the active player", async () => {
  const statuses = [];
  const audio = new globalThis.LotterySound.StageAudio((status) => statuses.push(status));
  const resolveTrack = () => ({ name: "美景仙音", src: "mp3/美景仙音.mp3" });
  const prefs = { musicEnabled: true, trackId: "scenery", musicVolume: .35 };

  await audio.apply(prefs, resolveTrack);
  assert.equal(audio.music.paused, true);
  await audio.startMusic(prefs, resolveTrack);
  assert.equal(audio.music.paused, false);
  assert.equal(audio.music.volume, .35);

  audio.setVolume(.7);
  assert.equal(audio.music.volume, .7);
  audio.setUnderlay(true);
  assert.equal(audio.music.volume, .7 * .58);
  audio.setUnderlay(false);
  assert.equal(audio.music.volume, .7);

  audio.stopMusic();
  assert.equal(audio.music.paused, true);
  assert.equal(audio.music.source, "");
  assert.equal(statuses.at(-1), "背景音乐已停止");

  await audio.apply({ ...prefs, musicVolume: .7 }, resolveTrack);
  assert.equal(audio.music.paused, true);
  assert.equal(audio.music.volume, .7);

  await audio.startMusic({ ...prefs, musicVolume: .45 }, resolveTrack);
  assert.equal(audio.music.paused, false);
  assert.equal(audio.music.volume, .45);
  await audio.apply({ ...prefs, musicEnabled: false }, resolveTrack);
  assert.equal(audio.music.paused, true);
  assert.equal(audio.music.source, "");
});

test("stopping cancels an MP3 that is still being read from storage", async () => {
  const audio = new globalThis.LotterySound.StageAudio(() => {});
  const prefs = { musicEnabled: true, trackId: "custom", musicVolume: .35 };
  let resolve;
  const loading = audio.startMusic(prefs, () => new Promise((done) => { resolve = done; }));
  audio.stopMusic();
  resolve({ name: "自定义音乐", blob: new Blob(["mp3"], { type: "audio/mpeg" }) });
  await loading;

  assert.equal(audio.music.paused, true);
  assert.equal(audio.music.source, "");
  assert.equal(audio.objectURL, "");
});
