(() => {
  "use strict";

  const model = globalThis.LotteryModel;
  const { StageAudio, BUNDLED_TRACKS } = globalThis.LotterySound;
  const find = (id) => document.getElementById(id);
  const projector = new URLSearchParams(location.search).get("stage") === "1";
  const syncKey = "winter-dance-lottery:sync";
  const soundRoundKey = "winter-dance-lottery:audio-round";
  const settings = find("settings");
  const results = find("results");
  const resetDialog = find("reset-dialog");
  const stage = new globalThis.LotteryStage();
  const audio = projector ? null : new StageAudio((message) => { find("music-status").textContent = message; });
  const historyTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "medium", hour12: false });

  let state = model.initialState();
  let repository;
  let loadingStorage;
  let channel;
  let projectorWindow;
  let busy = false;
  let toastTimer;
  let wakeTimer;
  let settingsTab = "awards";
  let resultKey = "";
  let historyKey = "";
  let selectedHistory;
  let pendingReset;
  let queueKey = "";
  let savedSoundKey = "";
  let musicDraft;
  let refreshAfterChange = false;
  let personalTracks = [];
  let themeDraft;
  const autoSaveTimers = new Map();
  let ownedRound;
  let dragId;

  if (projector) {
    document.body.classList.add("projector");
    document.title = "冬序·舞间 · 投屏舞台";
  }

  function node(tag, className = "", text = "") {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function button(text, className, action, id, label) {
    const control = node("button", className, text);
    control.type = "button";
    control.dataset.action = action;
    control.dataset.id = id;
    if (label) control.setAttribute("aria-label", label);
    return control;
  }

  function notice(message, error = false) {
    const target = settings.open ? find("settings-notice") : find("toast");
    target.textContent = message;
    target.dataset.error = String(error);
    target.hidden = false;
    if (target.id === "toast") {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { target.hidden = true; }, 4400);
    }
  }

  function autoSaveStatus(message, error = false) {
    const status = find("autosave-status");
    status.textContent = message;
    status.dataset.error = String(error);
  }

  function scheduleAutoSave(key, actionFactory, delay = 450) {
    clearTimeout(autoSaveTimers.get(key));
    autoSaveStatus("修改待自动保存");
    const timer = setTimeout(async () => {
      autoSaveTimers.delete(key);
      if (busy || loadingStorage) {
        scheduleAutoSave(key, actionFactory, 100);
        return;
      }
      const updated = await change(typeof actionFactory === "function" ? actionFactory() : actionFactory);
      if (updated) {
        if (key === "awards") find("award-editor").querySelectorAll("[data-dirty]").forEach((field) => delete field.dataset.dirty);
        if (key === "batches") find("batch-fields").querySelectorAll("[data-dirty]").forEach((field) => delete field.dataset.dirty);
        if (key === "theme") themeDraft = undefined;
        autoSaveStatus("设置已自动保存");
      } else if (!busy) {
        autoSaveStatus("修改未保存，请检查输入", true);
      }
    }, delay);
    autoSaveTimers.set(key, timer);
  }

  function cancelAutoSaves() {
    for (const timer of autoSaveTimers.values()) clearTimeout(timer);
    autoSaveTimers.clear();
  }

  function readDraft(container) {
    return new Map([...container.querySelectorAll("[data-dirty]")].map((field) => [field.dataset.key, field.value]));
  }

  function awardField(label, key, award, draft) {
    const wrapper = node("label", "", label);
    const input = node("input");
    input.dataset.field = key;
    input.dataset.key = award.id + "." + key;
    input.dataset.lock = "";
    input.type = key === "quota" ? "number" : "text";
    input.value = draft.get(input.dataset.key) ?? award[key];
    input.autocomplete = "off";
    input.required = key !== "prize";
    if (key === "quota") {
      input.min = Math.max(1, model.wonCount(model.sessionOf(state), award.id));
      input.max = Math.max(model.MAX_QUOTA, award.quota);
      input.step = 1;
    } else {
      input.maxLength = key === "name" ? 50 : 90;
      if (key === "prize") input.placeholder = "填写奖品名称";
    }
    if (draft.has(input.dataset.key)) input.dataset.dirty = "";
    wrapper.append(input);
    return wrapper;
  }

  function renderAwards(session, preserve = true) {
    const editor = find("award-editor");
    const draft = preserve ? readDraft(editor) : new Map();
    editor.replaceChildren(...session.awards.map((award) => {
      const card = node("div", "award-card");
      card.dataset.award = award.id;
      const grid = node("div", "award-fields");
      grid.append(
        awardField("奖项名", "name", award, draft),
        awardField("名额", "quota", award, draft),
        awardField("奖品名称", "prize", award, draft),
      );
      const remove = button("移除", "quiet-button", "remove-award", award.id, "移除 " + award.name);
      remove.dataset.lock = "";
      if (model.wonCount(session, award.id)) {
        remove.dataset.fixed = "";
        remove.title = "该奖项已有中奖记录";
      }
      card.append(grid, remove);
      return card;
    }));
    find("empty-awards").hidden = session.awards.length !== 0;
  }

  function renderBatchFields(session, preserve = true) {
    const container = find("batch-fields");
    const draft = preserve ? readDraft(container) : new Map();
    container.replaceChildren(...session.awards.map((award) => {
      const label = node("label");
      const input = node("input");
      input.type = "number";
      input.min = 1;
      input.max = award.quota;
      input.step = 1;
      input.required = true;
      input.dataset.key = award.id;
      input.dataset.lock = "";
      input.value = draft.get(award.id) ?? award.batchSize;
      if (draft.has(award.id)) input.dataset.dirty = "";
      input.setAttribute("aria-label", award.name + "每轮人数");
      label.append(node("span", "", award.name), input);
      return label;
    }));
    find("batch-form").hidden = !session.awards.length;
  }

  function renderQueue(session, now) {
    const progress = model.planProgress(session, now);
    const locked = !repository || model.inProgress(session, now);
    const key = JSON.stringify([session.id, locked, progress.steps, session.awards.map(({ name }) => name)]);
    if (queueKey === key) return;
    queueKey = key;
    const hint = find("queue-progress");
    hint.textContent = progress.steps.length === 0 ? "请先设置奖项。" :
      "已完成 " + progress.completed + " / " + progress.steps.length + " 轮" +
      (progress.position < 0 ? " · 本场已完成" : " · 当前第 " + (progress.position + 1) + " 轮");
    const rows = progress.steps.map((step, index) => {
      const award = model.awardOf(session, step.awardId);
      const moveable = !locked && (step.status === "pending" || step.status === "next");
      const row = node("li", "queue-row");
      row.dataset.step = step.id;
      row.dataset.status = step.status;
      row.draggable = moveable;
      const current = step.status === "active" || step.status === "next";
      if (current) row.setAttribute("aria-current", "step");
      const stageOfStep = { done: "已完成", active: "抽取中", next: "当前", pending: "待抽" }[step.status];
      const grip = node("span", "drag-grip", moveable ? "⠿" : "·");
      grip.setAttribute("aria-hidden", "true");
      const title = node("span", "queue-title");
      title.append(document.createTextNode((index + 1) + ". " + award.name), node("small", "", step.count + " 名"));
      const actions = node("div", "queue-buttons");
      const up = button("↑", "icon-button", "up", step.id, "上移第 " + (index + 1) + " 轮 " + award.name);
      const down = button("↓", "icon-button", "down", step.id, "下移第 " + (index + 1) + " 轮 " + award.name);
      up.disabled = !moveable || index === 0 || progress.steps[index - 1].status === "done";
      down.disabled = !moveable || index === progress.steps.length - 1;
      actions.append(up, down);
      row.append(grip, title, node("span", "queue-status", stageOfStep), actions);
      return row;
    });
    find("queue-list").replaceChildren(...rows);
  }

  function renderPeople(session) {
    const eligible = new Set(model.eligiblePeople(session).map((person) => person.id));
    const examples = session.participants.filter((person) => person.id.startsWith("demo-")).length;
    const total = session.participants.length + " 人 · " + eligible.size + " 人可抽";
    find("people-total").textContent = examples ? total + " · 含 " + examples + " 位演示姓名" : total;
    find("empty-people").hidden = session.participants.length !== 0;
    find("people-list").replaceChildren(...session.participants.map((person) => {
      const row = node("li");
      const name = node("span", "", person.name);
      if (!eligible.has(person.id)) name.title = "已中奖或已在本轮锁定";
      const remove = button("移除", "quiet-button", "remove-person", person.id, "移除 " + person.name);
      remove.dataset.lock = "";
      row.append(name, remove);
      return row;
    }));
  }

  function setTab(group, selected) {
    for (const tab of group.querySelectorAll("[data-tab]")) {
      const active = tab.dataset.tab === selected;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      find(tab.getAttribute("aria-controls")).hidden = !active;
    }
  }

  function effectFields() {
    find("effect-enabled").checked = state.sound.effectsEnabled;
    const effect = Math.round(state.sound.effectsVolume * 100);
    find("effect-volume").value = effect;
    find("effect-percent").textContent = effect + "%";
  }

  function renderTrackOptions(selected = find("music-track").value) {
    const list = [...BUNDLED_TRACKS, ...personalTracks];
    let choice = selected;
    if (!list.some((track) => track.id === choice)) choice = "";
    const select = find("music-track");
    select.replaceChildren(new Option("选择背景音乐", ""));
    for (const [label, tracks] of [["MP3 目录", BUNDLED_TRACKS], ["自定义曲目", personalTracks]]) {
      if (!tracks.length) continue;
      const group = document.createElement("optgroup");
      group.label = label;
      for (const track of tracks) group.append(new Option(track.name, track.id));
      select.append(group);
    }
    select.value = choice;
  }

  function musicFields() {
    const sound = musicDraft ?? state.sound;
    renderTrackOptions(sound.trackId);
    find("music-enabled").checked = sound.musicEnabled;
    const volume = Math.round(sound.musicVolume * 100);
    find("music-volume").value = volume;
    find("music-percent").textContent = volume + "%";
  }

  function speedFields(session) {
    const drawSettings = session.drawSettings ?? { holdSeconds: 2, animationSpeed: "fast" };
    const dwell = find("winner-dwell");
    dwell.value = drawSettings.holdSeconds;
    find("winner-dwell-value").textContent = drawSettings.holdSeconds + " 秒";
    for (const choice of find("speed-form").querySelectorAll("input[name='animation-speed']")) {
      choice.checked = choice.value === drawSettings.animationSpeed;
    }
  }

  function renderThemePreview(draft) {
    for (const previewId of ["theme-logo-preview", "theme-preview-logo"]) {
      const logo = find(previewId);
      if (draft.logo) {
        logo.style.backgroundImage = 'url("' + draft.logo + '")';
        logo.style.backgroundSize = "contain";
        logo.style.backgroundPosition = "center";
        logo.style.backgroundColor = "transparent";
        logo.style.borderRadius = "0";
      } else {
        logo.style.removeProperty("background-image");
        logo.style.removeProperty("background-size");
        logo.style.removeProperty("background-position");
        logo.style.removeProperty("background-color");
        logo.style.removeProperty("border-radius");
      }
    }
    const preview = find("theme-preview");
    preview.style.backgroundImage = draft.background ? 'linear-gradient(#08112755, #08112755), url("' + draft.background + '")' : "";
    find("theme-preview-left").textContent = draft.leftTitle;
    find("theme-preview-right").textContent = draft.rightTitle;
    find("theme-preview-left").style.fontSize = { small: "9px", medium: "10px", large: "12px" }[draft.leftTitleSize] ?? "10px";
    find("theme-preview-right").style.fontSize = { small: "9px", medium: "10px", large: "12px" }[draft.rightTitleSize] ?? "10px";
  }

  function renderTheme() {
    const theme = model.migrateState(state).theme;
    const draft = themeDraft ?? theme;
    find("theme-left-title").value = draft.leftTitle;
    find("theme-right-title").value = draft.rightTitle;
    find("theme-left-size").value = draft.leftTitleSize ?? "medium";
    find("theme-right-size").value = draft.rightTitleSize ?? "medium";
    find("theme-image-status").textContent = draft.background
      ? (draft.background !== theme.background ? "背景图片已更新，正在自动保存。" : "已保存自定义主题背景图。")
      : "使用内置月下主题背景。";
    find("theme-logo-status").textContent = draft.logo
      ? (draft.logo !== theme.logo ? "Logo 已更新，正在自动保存。" : "已保存自定义 Logo。")
      : "当前使用北京大学学生舞蹈团红色 Logo。";
    renderThemePreview(draft);
  }

  function updateLocks(session, now) {
    const locked = !repository || model.inProgress(session, now);
    for (const control of settings.querySelectorAll("[data-lock]")) {
      control.disabled = locked || Object.hasOwn(control.dataset, "fixed");
    }
    find("test-effect").disabled = model.inProgress(session, now);
    find("restart-draw").disabled = !repository;
    find("factory-reset").disabled = !repository;
  }

  function renderSettings(options = {}) {
    const session = model.sessionOf(state);
    setTab(find("settings-tabs"), settingsTab);
    if (options.runChanged) {
      find("award-editor").replaceChildren();
      find("batch-fields").replaceChildren();
      clearPeopleForm();
    }
    const now = Date.now();
    if (settingsTab === "awards") renderAwards(session, options.clear !== "awards");
    if (settingsTab === "people") renderPeople(session);
    if (settingsTab === "speed") speedFields(session);
    if (settingsTab === "draw") {
      for (const choice of find("panel-draw").querySelectorAll("input")) {
        choice.checked = choice.value === (session.drawSettings?.mode ?? "reel");
      }
    }
    if (settingsTab === "order") {
      renderQueue(session, now);
      renderBatchFields(session, options.clear !== "batches");
    }
    if (settingsTab === "sound") {
      effectFields();
      if (options.music) musicFields();
    }
    if (settingsTab === "history") renderHistory(now);
    if (settingsTab === "theme") renderTheme();
    updateLocks(session, now);
  }

  function renderResults(session, now) {
    const groups = session.awards.map((award) => ({ award, winners: model.revealedFor(session, award.id, now) }));
    const key = JSON.stringify([session.id, state.revision, groups.map((group) => group.winners.length)]);
    if (key === resultKey) return;
    resultKey = key;
    const count = groups.reduce((total, group) => total + group.winners.length, 0);
    const total = session.awards.reduce((sum, award) => sum + award.quota, 0);
    find("results-progress").textContent = "已揭晓 " + count + " / " + total + " 名";
    const cards = groups.map(({ award, winners }) => {
      const card = node("section", "result-card");
      card.dataset.award = award.id;
      const heading = node("header");
      heading.append(node("h3", "", award.name), node("span", "", winners.length + " / " + award.quota));
      card.append(heading);
      if (award.prize) card.append(node("p", "gift-caption", award.prize));
      const slots = node("ol", "result-slots");
      const visibleSlots = Math.min(award.quota, Math.max(model.MAX_QUOTA, winners.length));
      slots.style.setProperty("--slot-columns", Math.min(visibleSlots, visibleSlots > 6 ? 4 : 3));
      for (let index = 0; index < visibleSlots; index++) {
        const winner = winners[index];
        const slot = node("li", "result-slot", winner?.name);
        slot.dataset.empty = String(!winner);
        if (!winner) slot.setAttribute("aria-label", "第 " + (index + 1) + " 个名额未揭晓");
        slots.append(slot);
      }
      card.append(slots);
      if (visibleSlots < award.quota) card.append(node("p", "hint", "另有 " + (award.quota - visibleSlots) + " 个未揭晓名额。"));
      return card;
    });
    if (!cards.length) cards.push(node("p", "empty-state", "还没有设置奖项。"));
    find("result-cards").replaceChildren(...cards);
  }

  function renderHistory(now) {
    const records = model.recentRuns(state, now);
    const record = records.find((item) => item.id === selectedHistory) ?? records[0];
    selectedHistory = record?.id;
    const key = JSON.stringify([state.revision, selectedHistory, records.map((item) => item.id)]);
    if (historyKey === key) return;
    historyKey = key;
    find("history-empty").hidden = Boolean(record);
    find("history-layout").hidden = !record;
    if (!record) {
      find("history-runs").replaceChildren();
      find("history-results").replaceChildren();
      find("history-summary").textContent = "";
      return;
    }

    find("history-runs").replaceChildren(...records.map((item) => {
      const row = node("li");
      const date = node("time", "", historyTime.format(item.endedAt));
      date.dateTime = new Date(item.endedAt).toISOString();
      const info = (item.completed ? "已完成" : "未完成") + " · " + item.winnerCount + " 位";
      const control = button("", "history-run", "show-run", item.id);
      control.setAttribute("aria-pressed", String(item.id === record.id));
      control.append(date, node("span", "hint", info));
      row.append(control);
      return row;
    }));
    find("history-summary").textContent = (record.completed ? "已完成" : "未完成") +
      " · " + record.roundCount + " 轮已揭晓 · 共 " + record.winnerCount + " 位";
    find("history-results").replaceChildren(...record.groups.map((group) => {
      const card = node("section", "result-card history-card");
      const header = node("header");
      header.append(node("h4", "", group.name), node("span", "", group.winners.length + " 位"));
      card.append(header);
      if (group.prize) card.append(node("p", "gift-caption", group.prize));
      const winners = node("ul", "history-names");
      winners.append(...group.winners.map((name) => node("li", "result-slot", name)));
      card.append(winners);
      return card;
    }));
  }

  function scene() {
    clearTimeout(wakeTimer);
    const now = Date.now();
    const session = model.sessionOf(state);
    const round = model.roundOf(session);
    const frame = model.sceneFrame(session, now);
    stage.paint(state, round, frame);
    if (audio) {
      audio.setUnderlay(frame.phase === "spinning" || frame.phase === "hold");
      if (round && ownedRound === round.id) audio.syncEffects(round, frame);
    }
    if (settings.open) {
      updateLocks(session, now);
      if (settingsTab === "order") renderQueue(session, now);
      if (settingsTab === "history") renderHistory(now);
    }
    if (results.open) renderResults(session, now);
    if (frame.until) wakeTimer = setTimeout(scene, Math.max(8, frame.until - Date.now() + 6));
  }

  function resolveTrack(id) {
    return BUNDLED_TRACKS.find((track) => track.id === id) ?? repository?.readTrack(id);
  }

  function currentSound() {
    if (!musicDraft) return state.sound;
    const { trackId, musicEnabled, musicVolume } = musicDraft;
    return { ...state.sound, trackId, musicEnabled, musicVolume };
  }

  function applyStoredSound() {
    if (!audio) return;
    const sound = currentSound();
    const signature = JSON.stringify(sound);
    if (savedSoundKey === signature) return;
    savedSoundKey = signature;
    void audio.apply(sound, resolveTrack);
  }

  function publish() {
    channel?.postMessage(state.revision);
    try { localStorage.setItem(syncKey, state.revision + "-" + Date.now()); } catch { /* The broadcast channel still works. */ }
    if (projectorWindow && !projectorWindow.closed) {
      projectorWindow.postMessage({ kind: syncKey }, location.protocol === "file:" ? "*" : location.origin);
    }
  }

  function forgetAudioRound() {
    ownedRound = undefined;
    audio?.stopEffects();
    try { sessionStorage.removeItem(soundRoundKey); } catch { /* Playback can continue without session storage. */ }
  }

  async function refresh() {
    if (!repository) return;
    if (busy) {
      refreshAfterChange = true;
      return;
    }
    try {
      const fetched = await repository.read();
      if (fetched.revision > state.revision) {
        const runChanged = fetched.session.id !== state.session.id;
        const soundChanged = JSON.stringify(state.sound) !== JSON.stringify(fetched.sound);
        state = fetched;
        if (runChanged) {
          forgetAudioRound();
          void refreshTracks();
        }
        if (settings.open) renderSettings({ runChanged, music: soundChanged });
        applyStoredSound();
        scene();
      }
    } catch { /* Keep presenting the last saved state. */ }
  }

  async function change(action) {
    if (!repository) {
      notice("本地存储尚未就绪。请用 Chrome 或 Edge 的常规窗口打开。", true);
      return null;
    }
    if (busy) return null;
    if (action.type === "factory-reset") cancelAutoSaves();
    busy = true;
    let updated;
    try {
      const runId = state.session.id;
      state = await repository.update({ expectedRunId: runId, ...action });
      updated = state;
      if (musicDraft === action) musicDraft = undefined;
      const runChanged = runId !== state.session.id;
      if (runChanged) forgetAudioRound();
      if (action.type === "factory-reset") {
        personalTracks = [];
        themeDraft = undefined;
        musicDraft = undefined;
        audio.stopMusic();
        autoSaveStatus("默认设置已恢复");
      }
      applyStoredSound();
      const editingVisibleSettings = settings.open && (
        (action.type === "save-awards" && settingsTab === "awards") ||
        (action.type === "save-batches" && settingsTab === "order") ||
        (action.type === "draw-settings" && settingsTab === "speed") ||
        (action.type === "sound" && settingsTab === "sound") ||
        (action.type === "save-theme" && settingsTab === "theme")
      );
      if (settings.open && editingVisibleSettings) {
        if (action.type === "save-batches") renderQueue(state.session, Date.now());
        updateLocks(state.session, Date.now());
      } else if (settings.open) {
        renderSettings({
          runChanged,
          clear: action.type === "save-awards" ? "awards" : action.type === "save-batches" ? "batches" : "",
          music: action.type === "sound" && Object.hasOwn(action, "musicEnabled"),
        });
      }
      if (["sound", "save-theme", "save-awards", "save-batches", "draw-settings", "draw-mode", "move-step", "add-award", "remove-award"].includes(action.type)) {
        autoSaveStatus("设置已自动保存");
      }
      publish();
    } catch (error) {
      notice(error.message || "操作尚未保存，请重试。", true);
    } finally {
      busy = false;
      scene();
    }
    if (!updated || refreshAfterChange) {
      refreshAfterChange = false;
      void refresh();
    }
    return updated;
  }

  async function advanceStage() {
    const visiblePhase = stage.root.dataset.phase;
    if (loadingStorage) {
      try { await loadingStorage; } catch { return; }
    }
    if (busy || settings.open || results.open || resetDialog.open) return;
    if (!repository) {
      notice("本地存储尚未就绪。", true);
      return;
    }
    const session = model.sessionOf(state);
    const frame = model.sceneFrame(session);
    if (visiblePhase !== frame.phase) {
      scene();
      return;
    }
    if (frame.phase === "spinning" || frame.phase === "hold") return;
    const unlocked = frame.phase === "preview" && audio ? audio.unlockEffects().catch(() => {}) : Promise.resolve();
    if (frame.phase === "opening" || frame.phase === "preview") {
      void audio?.startMusic(currentSound(), resolveTrack);
    }
    const updated = await change({
      type: "advance",
      expectedScene: { phase: frame.phase, stepId: frame.step?.id, roundId: session.scene.roundId },
    });
    if (!updated) return;
    stage.root.focus({ preventScroll: true });
    const nextRound = model.roundOf(model.sessionOf(updated));
    if (audio && nextRound && frame.phase === "preview") {
      ownedRound = nextRound.id;
      try { sessionStorage.setItem(soundRoundKey, ownedRound); } catch { /* Sound can still play in this window. */ }
    }
    find("toast").hidden = true;
    await unlocked;
    scene();
  }

  function showSettings() {
    if (projector || settings.open) return;
    find("settings-notice").hidden = true;
    renderSettings({ music: true });
    settings.showModal();
    find("tab-" + settingsTab).focus();
    if (repository) void refreshTracks();
  }

  function showResults() {
    if (results.open) return;
    resultKey = "";
    renderResults(model.sessionOf(state), Date.now());
    results.showModal();
  }

  function openProjector() {
    const address = new URL(location.href);
    address.searchParams.set("stage", "1");
    address.hash = "";
    projectorWindow = window.open(address.href, "winter-dance-stage", "popup,width=1280,height=720");
    if (projectorWindow) projectorWindow.focus();
    else notice("请允许此页面打开投屏窗口，然后重试。", true);
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement;
  }

  function fullscreenChanged() {
    const label = fullscreenElement() ? "退出全屏" : "全屏";
    find("fullscreen").title = label;
    find("fullscreen").setAttribute("aria-label", label);
  }

  async function toggleFullscreen() {
    try {
      if (fullscreenElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        await exit.call(document);
      } else {
        const root = document.documentElement;
        const enter = root.requestFullscreen || root.webkitRequestFullscreen;
        if (!enter) throw new Error("fullscreen");
        await enter.call(root);
      }
    } catch {
      notice("可用浏览器的全屏菜单隐藏标签栏，当前页面已铺满舞台。");
    }
  }

  function wireTabs(group, update) {
    group.addEventListener("click", (event) => {
      const tab = event.target.closest("[data-tab]");
      if (!tab) return;
      update(tab.dataset.tab);
      find("settings-notice").hidden = true;
    });
    group.addEventListener("keydown", (event) => {
      if (!event.target.closest("[data-tab]") || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const tabs = [...group.querySelectorAll("[data-tab]")];
      const index = tabs.indexOf(event.target);
      const offset = event.key === "ArrowLeft" ? -1 : 1;
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length;
      tabs[next].click();
      tabs[next].focus();
    });
  }

  function wireQueue() {
    const list = find("queue-list");
    const clear = () => {
      dragId = undefined;
      for (const row of list.querySelectorAll("[data-dragging], [data-drop]")) {
        delete row.dataset.dragging;
        delete row.dataset.drop;
      }
    };
    list.addEventListener("dragstart", (event) => {
      const row = event.target.closest(".queue-row");
      if (!row?.draggable) return;
      dragId = row.dataset.step;
      row.dataset.dragging = "true";
      event.dataTransfer.setData("text/plain", dragId);
      event.dataTransfer.effectAllowed = "move";
    });
    list.addEventListener("dragover", (event) => {
      const row = event.target.closest(".queue-row");
      if (!dragId || !row?.draggable || dragId === row.dataset.step) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const bounds = row.getBoundingClientRect();
      for (const old of list.querySelectorAll("[data-drop]")) delete old.dataset.drop;
      row.dataset.drop = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
    });
    list.addEventListener("dragleave", (event) => {
      const row = event.target.closest(".queue-row");
      if (row && !(event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) delete row.dataset.drop;
    });
    list.addEventListener("drop", (event) => {
      const row = event.target.closest(".queue-row");
      if (!dragId || !row?.draggable || row.dataset.step === dragId) return;
      event.preventDefault();
      const bounds = row.getBoundingClientRect();
      const side = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
      const id = dragId;
      clear();
      void change({ type: "move-step", id, targetId: row.dataset.step, side });
    });
    list.addEventListener("dragend", clear);
    list.addEventListener("click", async (event) => {
      const control = event.target.closest("[data-action]");
      if (!control) return;
      const ordered = model.sessionOf(state).plan;
      const index = ordered.findIndex((step) => step.id === control.dataset.id);
      const up = control.dataset.action === "up";
      const target = ordered[index + (up ? -1 : 1)];
      if (!target) return;
      if (await change({ type: "move-step", id: control.dataset.id, targetId: target.id, side: up ? "before" : "after" })) {
        const matches = [...list.querySelectorAll("button")].filter((item) => item.dataset.id === control.dataset.id && !item.disabled);
        (matches.find((item) => item.dataset.action === control.dataset.action) ?? matches[0])?.focus();
      }
    });
  }

  async function refreshTracks() {
    if (!repository || projector) return;
    try {
      personalTracks = await repository.listTracks();
      if (settings.open && settingsTab === "sound") renderTrackOptions(currentSound().trackId);
    } catch { /* The bundled tracks remain available. */ }
  }

  async function importTracks(input) {
    if (!repository) return;
    const files = [...input.files].filter((file) => /\.mp3$/i.test(file.name) && file.size > 0);
    input.value = "";
    if (!files.length) {
      notice("请选择含有 MP3 的文件或文件夹。", true);
      return;
    }
    try {
      const tracks = files.map((file) => ({ id: "custom-" + model.id(), name: file.name.replace(/\.mp3$/i, ""), blob: file }));
      await repository.saveTracks(tracks);
      await refreshTracks();
      renderTrackOptions(tracks[0].id);
      queueMusicSave();
      notice(repository.persistentTracks ? "已添加 " + tracks.length + " 首 MP3。" : "曲目已加入当前窗口。");
    } catch (error) {
      notice(error.message || "未能保存曲目，请重试。", true);
    }
  }

  function wireSounds() {
    const effectSwitch = find("effect-enabled");
    const effectSlider = find("effect-volume");
    effectSwitch.addEventListener("change", () => scheduleAutoSave("sound-effects", {
      type: "sound", effectsEnabled: effectSwitch.checked,
    }, 0));
    effectSlider.addEventListener("input", () => {
      find("effect-percent").textContent = effectSlider.value + "%";
      audio.setEffectVolume(effectSwitch.checked, Number(effectSlider.value) / 100);
    });
    effectSlider.addEventListener("change", () => scheduleAutoSave("sound-effects", {
      type: "sound", effectsVolume: Number(effectSlider.value) / 100,
    }, 0));
    find("test-effect").addEventListener("click", async () => {
      if (!state.sound.effectsEnabled || !state.sound.effectsVolume) {
        notice("请先启用音效并调高音量。");
        return;
      }
      if (model.inProgress(model.sessionOf(state))) return;
      try { await audio.previewEffects(); } catch { notice("此浏览器无法播放音效。", true); }
    });
    const musicSwitch = find("music-enabled");
    const musicSlider = find("music-volume");
    find("music-track").addEventListener("change", (event) => {
      if (!event.target.value) musicSwitch.checked = false;
      queueMusicSave();
    });
    const setMusicPlayback = (enabled) => {
      musicSwitch.checked = enabled;
      queueMusicSave(enabled);
      if (!musicSwitch.checked) channel?.postMessage({ stopMusic: true });
    };
    musicSwitch.addEventListener("change", () => setMusicPlayback(musicSwitch.checked));
    find("play-music").addEventListener("click", () => setMusicPlayback(true));
    find("stop-music").addEventListener("click", () => setMusicPlayback(false));
    musicSlider.addEventListener("input", () => {
      find("music-percent").textContent = musicSlider.value + "%";
      audio.setVolume(Number(musicSlider.value) / 100);
    });
    musicSlider.addEventListener("change", () => queueMusicSave());
    find("music-form").addEventListener("submit", (event) => {
      event.preventDefault();
      queueMusicSave();
    });
    find("import-files-button").addEventListener("click", () => find("import-files").click());
    find("import-folder-button").addEventListener("click", () => find("import-folder").click());
    find("import-files").addEventListener("change", (event) => importTracks(event.target));
    find("import-folder").addEventListener("change", (event) => importTracks(event.target));
  }

  function queueMusicSave(start = false) {
    const trackId = find("music-track").value;
    if (find("music-enabled").checked && !trackId) {
      find("music-enabled").checked = false;
      notice("请先选择一首背景音乐。", true);
    }
    const action = {
      type: "sound",
      trackId,
      musicEnabled: find("music-enabled").checked,
      musicVolume: Number(find("music-volume").value) / 100,
    };
    musicDraft = action;
    const sound = currentSound();
    savedSoundKey = JSON.stringify(sound);
    if (start && sound.musicEnabled) void audio.startMusic(sound, resolveTrack);
    else void audio.apply(sound, resolveTrack);
    scheduleAutoSave("sound-music", action, 0);
  }

  function clearPeopleForm() {
    find("people-input").value = "";
    find("replace-people").checked = false;
    find("save-people").textContent = "加入名单";
  }

  function currentThemeDraft() {
    themeDraft ??= { ...model.migrateState(state).theme };
    themeDraft.leftTitle = find("theme-left-title").value;
    themeDraft.rightTitle = find("theme-right-title").value;
    themeDraft.leftTitleSize = find("theme-left-size").value;
    themeDraft.rightTitleSize = find("theme-right-size").value;
    return themeDraft;
  }

  async function prepareThemeImage(file, options = {}) {
    if (!/^image\/(png|jpeg|webp)$/u.test(file.type)) {
      throw new Error("请选择 PNG、JPG 或 WebP 格式的图片。");
    }
    const isLogo = options.kind === "Logo";
    if (file.size > (isLogo ? 8 : 24) * 1024 * 1024) throw new Error(isLogo ? "Logo 图片不能超过 8 MB。" : "图片不能超过 24 MB。");
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, (options.maxWidth ?? 2560) / bitmap.width, (options.maxHeight ?? 1440) / bitmap.height);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { alpha: options.alpha ?? false });
      if (!context) throw new Error("无法处理这张图片，请换一张再试。");
      for (const factor of (options.factors ?? [1, .82, .66, .52])) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale * factor));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale * factor));
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL("image/webp", factor === 1 ? .82 : .76);
        if (encoded.startsWith("data:image/webp;base64,") && encoded.length <= (options.maxLength ?? 4_500_000)) return encoded;
      }
      throw new Error(isLogo ? "Logo 压缩后仍然过大，请换一张较小的图片。" : "图片压缩后仍然过大，请换一张较小的图片。");
    } finally {
      bitmap.close();
    }
  }

  function prepareThemeBackground(file) {
    return prepareThemeImage(file, { kind: "背景", maxWidth: 2560, maxHeight: 1440, maxLength: 4_500_000 });
  }

  function prepareThemeLogo(file) {
    return prepareThemeImage(file, { kind: "Logo", maxWidth: 512, maxHeight: 512, maxLength: 450_000, factors: [1, .82, .66, .52], alpha: true });
  }

  function confirmReset(kind) {
    const factory = kind === "factory-reset";
    pendingReset = { type: kind, expectedRunId: state.session.id };
    find("reset-title").textContent = factory ? "恢复出厂设置" : "重新开始抽奖";
    find("reset-description").textContent = factory
      ? "恢复默认设置，载入预置的 50 人名单。当前结果、历史记录和自定义曲目将被清除。"
      : "已揭晓的结果会存入历史。保留名单和设置，新一场从第一轮开始。";
    find("reset-confirm").textContent = factory ? "确认恢复" : "确认重新开始";
    resetDialog.returnValue = "";
    resetDialog.showModal();
  }

  function wireSettings() {
    wireTabs(find("settings-tabs"), (tab) => {
      settingsTab = tab;
      renderSettings({ music: tab === "sound" });
      find("settings-scroll").scrollTop = 0;
    });
    wireQueue();
    wireSounds();
    find("panel-draw").addEventListener("change", (event) => {
      scheduleAutoSave("draw-mode", { type: "draw-mode", mode: event.target.value }, 0);
    });

    const awardsForm = find("awards-form");
    const saveAwards = () => {
      if (!awardsForm.checkValidity()) {
        autoSaveStatus("请完成奖项信息后自动保存", true);
        return;
      }
      scheduleAutoSave("awards", () => ({
        type: "save-awards",
        awards: [...find("award-editor").children].map((card) => ({
          id: card.dataset.award,
          ...Object.fromEntries([...card.querySelectorAll("input")].map((input) => [input.dataset.field, input.value])),
        })),
      }));
    };
    awardsForm.addEventListener("input", (event) => {
      event.target.dataset.dirty = "";
      saveAwards();
    });
    awardsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      saveAwards();
    });
    const batchForm = find("batch-form");
    const saveBatches = () => {
      if (!batchForm.checkValidity()) {
        autoSaveStatus("请完成每轮人数后自动保存", true);
        return;
      }
      scheduleAutoSave("batches", () => ({
        type: "save-batches",
        batches: [...find("batch-fields").querySelectorAll("input")].map((input) => ({ id: input.dataset.key, size: input.value })),
      }));
    };
    batchForm.addEventListener("input", (event) => {
      event.target.dataset.dirty = "";
      saveBatches();
    });
    batchForm.addEventListener("submit", (event) => {
      event.preventDefault();
      saveBatches();
    });
    const dwell = find("winner-dwell");
    const saveSpeed = () => {
      const animationSpeed = find("speed-form").querySelector("input[name='animation-speed']:checked")?.value;
      scheduleAutoSave("speed", () => ({ type: "draw-settings", holdSeconds: Number(dwell.value), animationSpeed }), 450);
    };
    dwell.addEventListener("input", () => {
      find("winner-dwell-value").textContent = dwell.value + " 秒";
      saveSpeed();
    });
    find("speed-form").querySelectorAll("input[name='animation-speed']").forEach((choice) => {
      choice.addEventListener("change", saveSpeed);
    });
    const updateTheme = () => {
      renderThemePreview(currentThemeDraft());
      const form = find("theme-form");
      if (!form.checkValidity()) {
        autoSaveStatus("请完成主题标题后自动保存", true);
        return;
      }
      scheduleAutoSave("theme", () => ({ type: "save-theme", theme: { ...currentThemeDraft() } }));
    };
    find("theme-form").addEventListener("input", updateTheme);
    find("theme-form").addEventListener("change", updateTheme);
    find("theme-form").addEventListener("submit", (event) => {
      event.preventDefault();
      updateTheme();
    });
    find("theme-background").addEventListener("change", async (event) => {
      const input = event.target;
      const file = input.files?.[0];
      if (!file) return;
      find("theme-image-status").textContent = "正在压缩背景图片…";
      try {
        currentThemeDraft().background = await prepareThemeBackground(file);
        renderTheme();
        scheduleAutoSave("theme", () => ({ type: "save-theme", theme: { ...currentThemeDraft() } }), 0);
      } catch (error) {
        input.value = "";
        notice(error.message || "无法读取这张图片，请换一张再试。", true);
        renderTheme();
      }
    });
    find("theme-logo").addEventListener("change", async (event) => {
      const input = event.target;
      const file = input.files?.[0];
      if (!file) return;
      find("theme-logo-status").textContent = "正在压缩 Logo 图片…";
      try {
        currentThemeDraft().logo = await prepareThemeLogo(file);
        renderTheme();
        scheduleAutoSave("theme", () => ({ type: "save-theme", theme: { ...currentThemeDraft() } }), 0);
      } catch (error) {
        input.value = "";
        notice(error.message || "无法读取这张 Logo，请换一张再试。", true);
        renderTheme();
      }
    });
    find("clear-theme-background").addEventListener("click", () => {
      find("theme-background").value = "";
      currentThemeDraft().background = "";
      renderTheme();
      scheduleAutoSave("theme", () => ({ type: "save-theme", theme: { ...currentThemeDraft() } }), 0);
    });
    find("clear-theme-logo").addEventListener("click", () => {
      find("theme-logo").value = "";
      currentThemeDraft().logo = "";
      renderTheme();
      scheduleAutoSave("theme", () => ({ type: "save-theme", theme: { ...currentThemeDraft() } }), 0);
    });
    find("add-award").addEventListener("click", async () => {
      if (await change({ type: "add-award" })) find("award-editor").lastElementChild?.querySelector("input")?.focus();
    });
    find("award-editor").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-action='remove-award']");
      if (remove) void change({ type: "remove-award", id: remove.dataset.id });
    });
    const replacePeople = find("replace-people");
    replacePeople.addEventListener("change", () => {
      find("save-people").textContent = replacePeople.checked ? "替换名单" : "加入名单";
    });
    find("people-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = find("people-input");
      const replace = replacePeople.checked;
      if (await change({ type: "add-names", text: input.value, replace })) {
        clearPeopleForm();
        input.focus();
        notice(replace ? "名单已替换。" : "名单已保存。");
      }
    });
    find("people-list").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-action='remove-person']");
      if (remove) void change({ type: "remove-person", id: remove.dataset.id });
    });
    find("history-runs").addEventListener("click", (event) => {
      const control = event.target.closest("button[data-id]");
      if (!control || selectedHistory === control.dataset.id) return;
      selectedHistory = control.dataset.id;
      renderHistory(Date.now());
      find("history-runs").querySelector('[aria-pressed="true"]')?.focus();
    });
    find("open-projector").addEventListener("click", openProjector);
    find("restart-draw").addEventListener("click", () => confirmReset("restart"));
    find("factory-reset").addEventListener("click", () => confirmReset("factory-reset"));
    resetDialog.addEventListener("close", async () => {
      const action = pendingReset;
      const confirmed = resetDialog.returnValue === "confirm";
      pendingReset = undefined;
      resetDialog.returnValue = "";
      if (!confirmed || !action) return;
      if (!await change(action)) return;
      if (action.type === "factory-reset") settingsTab = "awards";
      settings.close();
      stage.root.focus({ preventScroll: true });
    });
  }

  function shortcuts(event) {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || settings.open || results.open || resetDialog.open) return;
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      void toggleFullscreen();
    }
    if (event.code === "Space") {
      event.preventDefault();
      void advanceStage();
    }
  }

  async function boot() {
    new globalThis.LotteryPointerTrail();
    find("show-settings").addEventListener("click", showSettings);
    find("show-results").addEventListener("click", showResults);
    find("fullscreen").addEventListener("click", toggleFullscreen);
    document.addEventListener("fullscreenchange", fullscreenChanged);
    document.addEventListener("webkitfullscreenchange", fullscreenChanged);
    document.addEventListener("keydown", shortcuts);
    find("start-show").addEventListener("click", () => {
      if (stage.root.dataset.phase === "opening") void advanceStage();
    });
    find("start-sphere").addEventListener("click", () => {
      if (stage.root.dataset.phase === "preview") void advanceStage();
    });
    if (audio) {
      wireSettings();
      const armAudio = () => {
        const session = model.sessionOf(state);
        if (ownedRound && ownedRound === model.roundOf(session)?.id && model.inProgress(session) && audio.context?.state !== "running") {
          void audio.unlockEffects().then(scene, () => {});
        }
      };
      document.addEventListener("pointerdown", armAudio, { passive: true });
      document.addEventListener("keydown", armAudio);
      globalThis.addEventListener("pagehide", () => {
        audio.stopMusic();
        audio.stopEffects();
      });
      try { ownedRound = sessionStorage.getItem(soundRoundKey); } catch { /* Audio ownership is optional on reload. */ }
    }
    scene();
    loadingStorage = model.openRepository().then(async (storage) => {
      state = await storage.read();
      repository = storage;
    });
    try {
      await loadingStorage;
    } catch (error) {
      notice(error.message === "请先关闭正在使用旧版抽奖页的窗口。" ? error.message : "本地存储不可用，请用 Chrome 或 Edge 常规窗口打开。", true);
    } finally {
      loadingStorage = undefined;
    }
    if (settings.open) renderSettings({ music: true });
    applyStoredSound();
    scene();
    if (!repository) return;

    void refreshTracks();
    if ("BroadcastChannel" in window) {
      try {
        channel = new BroadcastChannel(syncKey);
        channel.addEventListener("message", (event) => {
          if (event.data?.stopMusic) audio?.stopMusic();
          else void refresh();
        });
      } catch { /* The storage event and polling can still sync the stage. */ }
    }
    window.addEventListener("storage", (event) => {
      if (event.key === syncKey || event.key === model.STORAGE_KEY) void refresh();
    });
    window.addEventListener("message", (event) => {
      const sameOrigin = event.origin === location.origin || location.protocol === "file:";
      if (projector && sameOrigin && event.source === window.opener && event.data?.kind === syncKey) void refresh();
    });
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        void refresh();
        scene();
      }
    });
    if (projector) setInterval(refresh, 1200);
  }

  void boot();
})();
