const assert = require("node:assert/strict");
const test = require("node:test");
global.LotteryModel = require("../model.js");

class AudioStub {
  constructor() {
    this.paused = true;
    this.volume = 1;
    this.source = "";
  }
  addEventListener() {}
  getAttribute(name) { return name === "src" ? this.source : null; }
  set src(value) { this.source = value; }
  load() {}
  pause() { this.paused = true; }
  async play() { this.paused = false; }
}

global.Audio = AudioStub;
require("../sound.js");

test("applies background music disable and volume changes to the active player", async () => {
  const statuses = [];
  const audio = new global.LotterySound.StageAudio((status) => statuses.push(status));
  audio.enableMusicFromGesture();
  const resolveTrack = async () => ({ name: "美景仙音", src: "mp3/美景仙音.mp3" });

  await audio.apply({ musicEnabled: true, trackId: "scenery", musicVolume: .35 }, resolveTrack);
  assert.equal(audio.music.paused, false);
  assert.equal(audio.music.volume, .35);

  audio.setVolume(.7);
  assert.equal(audio.music.volume, .7);

  audio.stopMusic();
  assert.equal(audio.music.paused, true);
  assert.equal(statuses.at(-1), "背景音乐已关闭");

  await audio.apply({ musicEnabled: false, trackId: "scenery", musicVolume: .7 }, resolveTrack);
  assert.equal(audio.music.paused, true);
  assert.equal(audio.music.volume, .7);

  await audio.apply({ musicEnabled: true, trackId: "scenery", musicVolume: .45 }, resolveTrack);
  assert.equal(audio.music.paused, false);
  assert.equal(audio.music.volume, .45);
});
