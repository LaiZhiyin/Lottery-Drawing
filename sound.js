(() => {
  "use strict";

  const model = globalThis.LotteryModel;
  const BUNDLED_TRACKS = [
    ["march", "马年进行曲"],
    ["scenery", "美景仙音"],
    ["wasai", "你好哇塞"],
    ["brighter", "一切都在变好"],
  ].map(([id, name]) => ({ id, name, src: "mp3/" + encodeURIComponent(name) + ".mp3" }));

  class StageAudio {
    constructor(onMusicStatus) {
      this.onMusicStatus = onMusicStatus;
      this.context = null;
      this.output = null;
      this.tones = new Set();
      this.lastSpin = "";
      this.playbackAllowed = false;
      this.prefs = model.initialState().sound;
      this.trackSource = "";
      this.trackName = "";
      this.objectURL = "";
      this.changeToken = 0;
      this.underlay = false;
      this.music = new Audio();
      this.music.loop = true;
      this.music.preload = "none";
      this.music.addEventListener("playing", () => this.reportMusic("正在播放 · " + this.trackName));
      this.music.addEventListener("error", () => {
        if (this.prefs.musicEnabled) this.reportMusic("曲目无法播放，请重新选曲。");
      });
    }

    reportMusic(message) {
      this.onMusicStatus(message);
    }

    enableMusicFromGesture() {
      if (this.playbackAllowed) return;
      this.playbackAllowed = true;
      if (this.prefs.musicEnabled && this.prefs.trackId === this.trackSource) void this.playMusic();
    }

    async playMusic() {
      if (!this.prefs.musicEnabled || !this.trackSource || !this.music.getAttribute("src")) return;
      if (!this.playbackAllowed) {
        this.reportMusic("曲目已就绪，操作页面后可播放。");
        return;
      }
      try {
        await this.music.play();
      } catch (error) {
        if (!this.prefs.musicEnabled) return;
        if (error.name === "NotAllowedError") {
          this.playbackAllowed = false;
          this.reportMusic("点击页面任意位置即可播放背景音乐。");
        } else if (error.name !== "AbortError") {
          this.reportMusic("曲目无法播放，请检查 MP3 文件。");
        }
      }
    }

    async apply(prefs, resolveTrack) {
      const selection = prefs.trackId;
      this.prefs = prefs;
      this.setEffectVolume();
      this.setVolume();
      if (!prefs.musicEnabled || !selection) {
        this.changeToken++;
        this.music.pause();
        this.reportMusic("背景音乐已关闭");
        return;
      }
      if (this.trackSource === selection) {
        if (this.music.paused) await this.playMusic();
        return;
      }
      const token = ++this.changeToken;
      this.music.pause();
      this.reportMusic("正在读取曲目");
      let track;
      try { track = await resolveTrack(selection); } catch { track = null; }
      if (token !== this.changeToken) return;
      if (!track) {
        this.reportMusic("找不到所选曲目，请重新添加或选曲。");
        return;
      }
      if (this.objectURL) URL.revokeObjectURL(this.objectURL);
      this.objectURL = track.blob ? URL.createObjectURL(track.blob) : "";
      this.trackName = track.name;
      this.trackSource = selection;
      this.music.src = this.objectURL || track.src;
      this.music.load();
      await this.playMusic();
    }

    setVolume(volume = this.prefs.musicVolume) {
      this.music.volume = volume * (this.underlay ? .58 : 1);
    }

    stopMusic() {
      this.prefs = { ...this.prefs, musicEnabled: false };
      this.changeToken++;
      this.music.pause();
      this.reportMusic("背景音乐已关闭");
    }

    setUnderlay(active) {
      if (this.underlay === active) return;
      this.underlay = active;
      this.setVolume();
    }

    setEffectVolume(enabled = this.prefs.effectsEnabled, volume = this.prefs.effectsVolume) {
      if (!this.output) return;
      const now = this.context.currentTime;
      this.output.gain.cancelScheduledValues(now);
      this.output.gain.setTargetAtTime(enabled ? volume : 0, now, .024);
    }

    async unlockEffects() {
      if (!this.context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) throw new Error("此浏览器无法播放抽奖音效。");
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = this.prefs.effectsEnabled ? this.prefs.effectsVolume : 0;
        this.output.connect(this.context.destination);
      }
      if (this.context.state !== "running") await this.context.resume();
    }

    stopEffects() {
      for (const tone of this.tones) {
        try { tone.stop(); } catch { /* The oscillator has already stopped. */ }
      }
      this.tones.clear();
    }

    tone(freq, at, length, gainLevel, attack, shape = "sine") {
      const osc = this.context.createOscillator();
      const gain = this.context.createGain();
      osc.type = shape;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(gainLevel, at + attack);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      osc.connect(gain).connect(this.output);
      osc.start(at);
      osc.stop(at + length + .025);
      this.tones.add(osc);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        this.tones.delete(osc);
      };
    }

    schedule(start, revealAt, premier) {
      if (this.context?.state !== "running") return;
      const now = Date.now();
      if (revealAt < now) return;
      this.stopEffects();
      const toAudioTime = (time) => this.context.currentTime + Math.max(.012, (time - now) / 1000);
      let last = now - 80;
      for (let tick = 1; tick < model.WHEEL_STEPS; tick++) {
        const moment = start + (revealAt - start) * model.spinCrossing(tick);
        if (moment < now || moment - last < 57) continue;
        last = moment;
        const note = 450 - tick * 4 + (tick % 2) * 27;
        this.tone(note, toAudioTime(moment), .084, .072, .004, "triangle");
        this.tone(note * 2.19, toAudioTime(moment), .044, .015, .002);
      }
      const settle = toAudioTime(revealAt);
      this.tone(587.33, settle, 1.2, .17, .009);
      this.tone(880, settle + .053, .95, .081, .009);
      if (premier) this.tone(1174.66, settle + .13, 1.35, .071, .013);
    }

    syncEffects(round, frame) {
      if (frame.phase !== "spinning" || this.context?.state !== "running") return;
      const key = round.id + "-" + frame.index;
      if (key === this.lastSpin) return;
      this.lastSpin = key;
      this.schedule(frame.start, frame.revealAt, round.premier);
    }

    async previewEffects() {
      await this.unlockEffects();
      const now = Date.now();
      this.schedule(now + 30, now + 1620, true);
    }
  }

  globalThis.LotterySound = { StageAudio, BUNDLED_TRACKS };
})();
