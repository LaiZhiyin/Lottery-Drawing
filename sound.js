(() => {
  "use strict";

  const model = globalThis.LotteryModel;
  const BUNDLED_TRACKS = [
    ["march", "马年进行曲"],
    ["scenery", "美景仙音"],
    ["wasai", "你好哇塞"],
    ["brighter", "一切都在变好"],
    ["heartbeat-groove", "Heartbeat-Groove"],
  ].map(([id, name]) => ({ id, name, src: "mp3/" + encodeURIComponent(name) + ".mp3" }));

  class StageAudio {
    constructor(onMusicStatus) {
      this.onMusicStatus = onMusicStatus;
      this.context = null;
      this.output = null;
      this.tones = new Set();
      this.lastSpin = "";
      this.musicRequested = false;
      this.prefs = model.initialState().sound;
      this.trackSource = "";
      this.objectURL = "";
      this.changeToken = 0;
      this.releaseMusic = null;
      this.underlay = false;
      this.music = new Audio();
      this.music.loop = true;
      this.music.preload = "none";
      this.music.disableRemotePlayback = true;
      this.music.addEventListener("error", () => {
        if (this.musicRequested && this.music.error) this.stopMusic("曲目无法播放，请检查 MP3 文件");
      });
    }

    reportMusic(message) {
      this.onMusicStatus(message);
    }

    startMusic(prefs, resolveTrack) {
      if (!prefs.musicEnabled || !prefs.trackId) return;
      this.musicRequested = true;
      return this.apply(prefs, resolveTrack);
    }

    apply(prefs, resolveTrack) {
      this.prefs = { ...prefs };
      this.setEffectVolume();
      this.setVolume();
      if (!prefs.musicEnabled || !prefs.trackId) {
        this.stopMusic("背景音乐已关闭");
        return;
      }
      if (!this.musicRequested) {
        this.reportMusic("曲目已就绪 · 点击播放");
        return;
      }
      if (this.trackSource === prefs.trackId) return;
      this.clearMusic();
      this.trackSource = prefs.trackId;
      const token = this.changeToken;
      const play = () => this.loadMusic(prefs.trackId, resolveTrack, token);
      this.reportMusic("正在读取曲目");
      const locks = globalThis.window?.navigator.locks;
      if (!locks) return play();
      return locks.request("winter-dance-lottery:music", { ifAvailable: true }, async (lock) => {
        if (token !== this.changeToken) return;
        if (!lock) {
          this.stopMusic("另一个抽奖窗口正在播放");
          return;
        }
        const released = new Promise((resolve) => { this.releaseMusic = resolve; });
        await play();
        await released;
      }).catch(() => {
        if (token === this.changeToken) this.stopMusic("播放器暂不可用，请重新播放");
      });
    }

    async loadMusic(selection, resolveTrack, token) {
      try {
        let track = resolveTrack(selection);
        if (track?.then) track = await track;
        if (token !== this.changeToken) return;
        if (!track) {
          this.stopMusic("找不到所选曲目，请重新添加或选曲");
          return;
        }
        this.objectURL = track.blob ? URL.createObjectURL(track.blob) : "";
        this.music.src = this.objectURL || track.src;
        await this.music.play();
        if (token === this.changeToken) this.reportMusic("正在播放 · " + track.name);
      } catch (error) {
        if (token !== this.changeToken) return;
        this.stopMusic(error.name === "NotAllowedError"
          ? "浏览器拦截了播放，请点击「播放」"
          : "曲目无法播放，请检查 MP3 文件");
      }
    }

    clearMusic() {
      this.changeToken++;
      if (this.music.hasAttribute("src")) {
        this.music.pause();
        this.music.removeAttribute("src");
        this.music.load();
      }
      if (this.objectURL) URL.revokeObjectURL(this.objectURL);
      this.objectURL = "";
      this.trackSource = "";
      this.releaseMusic?.();
      this.releaseMusic = null;
    }

    setVolume(volume = this.prefs.musicVolume) {
      this.prefs.musicVolume = volume;
      this.music.volume = volume * (this.underlay ? .58 : 1);
    }

    stopMusic(status = "背景音乐已停止") {
      this.musicRequested = false;
      this.clearMusic();
      this.reportMusic(status);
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
