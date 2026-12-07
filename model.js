(function (root) {
  "use strict";

  const SPIN_MS = 4200;
  const HOLD_MS = 2000;
  const SPHERE_SPIN_MS = 3000;
  const SPIN_SPEEDS = { slow: 6800, medium: 5400, fast: 4200, ultra: 3000 };
  const WHEEL_STEPS = 27;
  const MAX_QUOTA = 250;
  const HISTORY_LIMIT = 5;
  const DATABASE_NAME = "winter-dance-lottery";
  const STORAGE_KEY = DATABASE_NAME + ":state";
  const DEMO_NAMES = [
    "林知遥", "沈予安", "许知微", "周映雪", "陈望舒", "顾明川", "苏予宁", "叶听澜", "宋清越", "唐云舒",
    "陆星禾", "夏闻溪", "梁疏桐", "江叙白", "程书宁", "季晚晴", "何知秋", "余南乔", "温以棠", "谢临舟",
    "韩若昀", "方亦初", "秦照野", "祝星阑", "白映溪", "池言蹊", "裴清和", "乔晚月", "陶青岚", "黎栖迟",
    "薛闻笙", "孟知晏", "邵听雪", "钟灵均", "齐景珩", "简明杳", "施之蓝", "俞若川", "高翊宁", "金书曼",
    "柯语霏", "贺今夏", "柳澹宁", "姚初霁", "罗宜秋", "邱昱白", "杜诗南", "潘从心", "莫予慈", "赵昭宜",
  ];
  const DEFAULTS = [
    { id: "award-1", name: "一等奖", quota: 1, batchSize: 1, prize: "月白礼盒" },
    { id: "award-2", name: "二等奖", quota: 2, batchSize: 2, prize: "冬日围巾" },
    { id: "award-3", name: "三等奖", quota: 3, batchSize: 3, prize: "舞团纪念卡" },
    { id: "award-4", name: "幸运奖", quota: 5, batchSize: 5, prize: "冬序纪念礼" },
  ];
  const RANKS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

  function id() {
    return [...root.crypto.getRandomValues(new Uint32Array(3))]
      .map((value) => value.toString(16).padStart(8, "0")).join("");
  }

  function clean(value) {
    return value.normalize("NFC").trim().replace(/\s+/gu, " ");
  }

  function nameKey(value) {
    return clean(value.normalize("NFKC")).toLowerCase();
  }

  function defaultSound() {
    return { effectsEnabled: true, effectsVolume: .8, musicEnabled: true, musicVolume: .35, trackId: "scenery" };
  }

  function defaultTheme() {
    return {
      leftTitle: "北京大学学生舞蹈团", rightTitle: "舞蹈沙龙·现场抽奖", background: "", logo: "",
      leftTitleSize: "medium", rightTitleSize: "medium",
    };
  }

  function migrateSoundDefaults(sound) {
    const previous = { effectsEnabled: true, effectsVolume: .65, musicEnabled: false, musicVolume: .35, trackId: "" };
    if (!sound || Object.keys(previous).every((key) => sound[key] === previous[key])) return defaultSound();
    return { ...defaultSound(), ...sound };
  }

  function defaultPlan(awards) {
    return [...awards].reverse().flatMap((award) => {
      return Array.from({ length: Math.ceil(award.quota / award.batchSize) }, (_, index) => ({
        id: "plan-" + award.id + "-" + index,
        awardId: award.id,
        count: Math.min(award.batchSize, award.quota - index * award.batchSize),
      }));
    });
  }

  function makeSession() {
    const awards = DEFAULTS.map((award) => ({ ...award }));
    return {
      id: id(), awards, plan: defaultPlan(awards), rounds: [], scene: { kind: "opening" },
      drawSettings: { holdSeconds: 2, animationSpeed: "fast", mode: "reel" },
      participants: DEMO_NAMES.map((name, index) => ({ id: "demo-" + (index + 1), name })),
    };
  }

  function initialState() {
    return {
      schema: 8, revision: 0, sound: defaultSound(), theme: defaultTheme(), session: makeSession(), history: [],
    };
  }

  function wasPreviousDefaultSession(session) {
    const awards = [
      ["award-1", "一等奖", 1, 1, "月白礼盒"],
      ["award-2", "二等奖", 2, 1, "冬日围巾"],
      ["award-3", "三等奖", 3, 1, "舞团纪念卡"],
      ["award-4", "幸运奖", 10, 5, "冬序纪念礼"],
    ];
    const plan = [
      ["award-4", 5], ["award-4", 5],
      ["award-3", 1], ["award-3", 1], ["award-3", 1],
      ["award-2", 1], ["award-2", 1], ["award-1", 1],
    ];
    return session.rounds.length === 0 && session.scene.kind === "opening" &&
      session.drawSettings.holdSeconds === 3 && session.drawSettings.animationSpeed === "fast" &&
      session.participants.length === DEMO_NAMES.length && session.participants.every((person, index) => (
        person.id === "demo-" + (index + 1) && person.name === DEMO_NAMES[index]
      )) &&
      session.awards.length === awards.length && session.awards.every((award, index) => (
        [award.id, award.name, award.quota, award.batchSize, award.prize].every((value, field) => value === awards[index][field])
      )) &&
      session.plan.length === plan.length && session.plan.every((step, index) => (
        step.awardId === plan[index][0] && step.count === plan[index][1]
      ));
  }

  function sessionOf(state) {
    return state.session;
  }

  function awardOf(session, awardId) {
    return session.awards.find((award) => award.id === awardId);
  }

  function roundOf(session) {
    return session.rounds.find((round) => round.id === session.scene.roundId);
  }

  function currentStep(session) {
    const used = new Set(session.rounds.map((round) => round.stepId));
    return session.plan.find((step) => !used.has(step.id));
  }

  function timeline(round, now = Date.now()) {
    if (!round) return { phase: "opening", shown: 0 };
    const count = round.winners.length;
    if (round.legacyRevealAt !== undefined) {
      const done = now >= round.legacyRevealAt;
      return done ? { phase: "result", shown: count } : {
        phase: "spinning", shown: 0, index: 0, start: round.startedAt,
        revealAt: round.legacyRevealAt, until: round.legacyRevealAt,
      };
    }
    const span = round.spinMs + round.holdMs;
    const index = Math.floor(Math.max(0, now - round.startedAt) / span);
    if (index >= count) return { phase: "result", shown: count };
    const start = round.startedAt + index * span;
    const revealAt = start + round.spinMs;
    if (now < revealAt) return { phase: "spinning", shown: index, index, start, revealAt, until: revealAt };
    return { phase: "hold", shown: index + 1, index, start, revealAt, until: start + span };
  }

  function sceneFrame(session, now = Date.now()) {
    if (session.scene.kind === "preview") {
      const step = session.plan.find((item) => item.id === session.scene.stepId) ?? currentStep(session);
      const award = step && awardOf(session, step.awardId);
      return award ? {
        phase: "preview", shown: 0, step, award,
        awardName: award.name, prize: award.prize, count: step.count,
        premier: award.id === session.awards[0]?.id,
      } : { phase: "grand-result", shown: 0 };
    }
    if (session.scene.kind === "grand-result") return { phase: "grand-result", shown: 0 };
    const frame = timeline(roundOf(session), now);
    if (session.scene.kind === "round" && frame.phase === "result") return { ...frame, phase: "round-result" };
    return frame;
  }

  function phaseOf(session, now = Date.now()) {
    return sceneFrame(session, now).phase;
  }

  function inProgress(session, now = Date.now()) {
    const phase = phaseOf(session, now);
    return phase === "spinning" || phase === "hold";
  }

  function planProgress(session, now = Date.now()) {
    const finished = new Set();
    const byStep = new Map(session.rounds.map((round) => [round.stepId, round]));
    const upcoming = currentStep(session);
    let position = -1;
    const steps = session.plan.map((step, index) => {
      const round = byStep.get(step.id);
      let status = "pending";
      if (round && timeline(round, now).phase === "result") {
        status = "done";
        finished.add(step.id);
      } else if (round) {
        status = "active";
        position = index;
      } else if (step.id === upcoming?.id && position < 0) {
        status = "next";
        position = index;
      }
      return { ...step, status };
    });
    return { steps, position, completed: finished.size };
  }

  function wonCount(session, awardId) {
    return session.rounds.reduce((total, round) => total + (round.awardId === awardId ? round.winners.length : 0), 0);
  }

  function revealedFor(session, awardId, now = Date.now()) {
    return session.rounds.flatMap((round) => (
      round.awardId === awardId ? round.winners.slice(0, timeline(round, now).shown) : []
    ));
  }

  function runFinished(session, now) {
    return session.rounds.length > 0 && !currentStep(session) &&
      session.rounds.every((round) => timeline(round, now).phase === "result");
  }

  function snapshotRun(session, now) {
    const groups = new Map();
    let winnerCount = 0;
    let roundCount = 0;
    for (const round of session.rounds) {
      const winners = round.winners.slice(0, timeline(round, now).shown);
      if (!winners.length) continue;
      const key = JSON.stringify([round.awardId, round.awardName, round.prize]);
      if (!groups.has(key)) {
        groups.set(key, { name: round.awardName, prize: round.prize, winners: [] });
      }
      groups.get(key).winners.push(...winners.map((person) => person.name));
      winnerCount += winners.length;
      roundCount++;
    }
    if (!winnerCount) return null;
    const completed = runFinished(session, now);
    const last = session.rounds.at(-1);
    const finishedAt = last.legacyRevealAt ?? last.startedAt + (last.spinMs + last.holdMs) * last.winners.length;
    return {
      id: session.id, endedAt: completed ? finishedAt : now, completed, roundCount, winnerCount,
      groups: [...groups.values()],
    };
  }

  function latestRuns(records) {
    return records.filter(Boolean).sort((a, b) => b.endedAt - a.endedAt).slice(0, HISTORY_LIMIT);
  }

  function recentRuns(state, now = Date.now()) {
    const session = sessionOf(state);
    const current = runFinished(session, now) ? snapshotRun(session, now) : null;
    return latestRuns([current, ...state.history]);
  }

  function eligiblePeople(session) {
    const previous = session.rounds.flatMap((round) => round.winners);
    const names = new Set(previous.map((person) => nameKey(person.name)));
    const ids = new Set(previous.map((person) => person.id));
    return session.participants.filter((person) => !ids.has(person.id) && !names.has(nameKey(person.name)));
  }

  function drawBlocker(session, now = Date.now()) {
    if (inProgress(session, now)) return "本轮正在揭晓。";
    const step = currentStep(session);
    if (!step) return session.awards.length ? "本场抽奖已完成，请查看结果。" : "请先在设置中添加奖项。";
    const available = eligiblePeople(session).length;
    if (available < step.count) {
      return "当前轮次需要 " + step.count + " 人，还可抽 " + available + " 人。请在设置中调整名单或每轮人数。";
    }
    return "";
  }

  function spinProgress(ratio) {
    const progress = Math.max(0, Math.min(1, ratio));
    return .91 * (1 - (1 - progress) ** 2.85) + .09 * progress;
  }

  function spinCrossing(step) {
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 21; iteration++) {
      const middle = (low + high) / 2;
      if (spinProgress(middle) < step / WHEEL_STEPS) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  }

  function randomBelow(limit) {
    const buffer = new Uint32Array(1);
    const range = 2 ** 32;
    const ceiling = range - range % limit;
    do { root.crypto.getRandomValues(buffer); } while (buffer[0] >= ceiling);
    return buffer[0] % limit;
  }

  function beginDraw(session, stepId, now) {
    const blocker = drawBlocker(session, now);
    if (blocker) throw new Error(blocker);
    const step = currentStep(session);
    if (stepId !== step.id) throw new Error("轮次已更新，请核对顺序后再按空格。");
    const award = awardOf(session, step.awardId);
    const mode = session.drawSettings?.mode ?? "reel";
    const animationSpeed = session.drawSettings?.animationSpeed ?? "fast";
    const people = eligiblePeople(session);
    const candidates = people.slice();
    for (let index = 0; index < step.count; index++) {
      const selected = index + randomBelow(people.length - index);
      [people[index], people[selected]] = [people[selected], people[index]];
    }
    const round = {
      id: id(), stepId: step.id, awardId: award.id, awardName: award.name, prize: award.prize,
      premier: award.id === session.awards[0].id, candidates, winners: people.slice(0, step.count),
      startedAt: now,
      mode, animationSpeed,
      spinMs: mode === "sphere" ? SPHERE_SPIN_MS : (SPIN_SPEEDS[animationSpeed] ?? SPIN_MS),
      holdMs: Math.max(1, Math.min(5, Number(session.drawSettings?.holdSeconds) || 2)) * 1000,
    };
    session.rounds.push(round);
    session.scene = { kind: "round", roundId: round.id };
  }

  function replan(session) {
    const used = new Set(session.rounds.map((round) => round.stepId));
    const locked = session.plan.filter((step) => used.has(step.id));
    const remaining = new Map(session.awards.map((award) => [award.id, award.quota - wonCount(session, award.id)]));
    const pending = [];
    for (const prior of session.plan) {
      const left = remaining.get(prior.awardId);
      if (used.has(prior.id) || !(left > 0)) continue;
      const award = awardOf(session, prior.awardId);
      const count = Math.min(left, award.batchSize);
      pending.push({ ...prior, count });
      remaining.set(award.id, left - count);
    }
    for (const award of [...session.awards].reverse()) {
      const additional = [];
      for (let left = remaining.get(award.id); left > 0;) {
        const count = Math.min(left, award.batchSize);
        additional.push({ id: id(), awardId: award.id, count });
        left -= count;
      }
      const index = pending.findLastIndex((step) => step.awardId === award.id);
      pending.splice(index < 0 ? pending.length : index + 1, 0, ...additional);
    }
    session.plan = locked.concat(pending);
    const next = currentStep(session);
    if (session.scene.kind === "preview") {
      if (next) session.scene.stepId = next.id;
      else session.scene = { kind: session.rounds.length ? "grand-result" : "opening" };
    } else if (session.scene.kind === "grand-result" && next) {
      session.scene = { kind: "opening" };
    }
  }

  function advanceStage(session, now, expectedScene) {
    const frame = sceneFrame(session, now);
    if (expectedScene && (
      frame.phase !== expectedScene.phase ||
      frame.step?.id !== expectedScene.stepId ||
      session.scene.roundId !== expectedScene.roundId
    )) {
      throw new Error("舞台进度已更新，请查看当前画面后再按空格。");
    }
    switch (frame.phase) {
      case "opening":
      case "round-result": {
        const step = currentStep(session);
        if (!step && !session.rounds.length) throw new Error("请先在设置中添加奖项。");
        session.scene = step ? { kind: "preview", stepId: step.id } : { kind: "grand-result" };
        break;
      }
      case "preview":
        beginDraw(session, frame.step.id, now);
        break;
      case "grand-result":
        session.scene = { kind: "opening" };
        break;
      default:
        throw new Error("本轮正在抽取，请等待本轮名单揭晓。");
    }
  }

  function migrateSession(old, demo) {
    const originalDefault = old.awards.length === 3 && old.awards.every((award, index) => {
      const expected = DEFAULTS[index];
      return award.id === expected.id && award.name === expected.name && award.quota === expected.quota;
    });
    const awards = old.awards.map((award) => ({
      ...award,
      batchSize: award.quota <= 3 ? 1 : award.name === "幸运奖" && award.quota <= MAX_QUOTA ? Math.min(5, award.quota) : award.quota,
    }));
    if (originalDefault) awards.push({ ...DEFAULTS[3], prize: demo ? DEFAULTS[3].prize : "" });
    const rounds = old.rounds.map((round) => ({
      ...round, stepId: "saved-" + round.id, legacyRevealAt: round.revealAt,
      candidates: old.participants, spinMs: round.revealAt - round.startedAt, holdMs: 0,
    }));
    const session = {
      awards, rounds, participants: old.participants,
      scene: old.scene.kind === "round" ? old.scene : { kind: "opening" },
      plan: rounds.map((round) => ({ id: round.stepId, awardId: round.awardId, count: round.winners.length })),
    };
    const setupOrder = originalDefault ? [DEFAULTS[3].id, ...old.order] : old.order;
    for (const awardId of setupOrder) {
      const award = awardOf(session, awardId);
      if (!award) continue;
      for (let left = award.quota - wonCount(session, awardId); left > 0;) {
        const count = Math.min(left, award.batchSize);
        session.plan.push({ id: id(), awardId, count });
        left -= count;
      }
    }
    return session;
  }

  function migrateState(old, now = Date.now()) {
    if (!old) return initialState();
    if (old.schema === 8) return old;
    if (old.schema === 7) {
      const upgraded = structuredClone(old);
      upgraded.schema = 8;
      upgraded.theme = { ...defaultTheme(), ...(upgraded.theme ?? {}) };
      delete upgraded.theme.titleFont;
      delete upgraded.theme.bodyFont;
      const session = upgraded.session;
      session.drawSettings ??= { holdSeconds: 2, animationSpeed: "fast" };
      if (session.drawSettings.holdSeconds === 3) session.drawSettings.holdSeconds = 2;
      return upgraded;
    }
    if (old.schema === 6) {
      const upgraded = structuredClone(old);
      upgraded.schema = 7;
      upgraded.sound = migrateSoundDefaults(upgraded.sound);
      upgraded.theme = { ...defaultTheme(), ...(upgraded.theme ?? {}) };
      return migrateState(upgraded, now);
    }
    if (old.schema === 5) {
      const upgraded = { ...old, schema: 6, theme: old.theme ?? defaultTheme(), session: structuredClone(old.session) };
      if (wasPreviousDefaultSession(upgraded.session)) {
        upgraded.session.awards = DEFAULTS.map((award) => ({ ...award }));
        upgraded.session.plan = defaultPlan(upgraded.session.awards);
      }
      return migrateState(upgraded, now);
    }
    if (old.schema === 4) return migrateState({ ...old, schema: 5, theme: old.theme ?? defaultTheme() }, now);
    if (old.schema === 3) {
      const { demo, live } = structuredClone(old.sessions);
      const baselinePlan = defaultPlan(live.awards);
      const customOrder = live.plan.length !== baselinePlan.length || live.plan.some((step, index) => (
        step.awardId !== baselinePlan[index].awardId || step.count !== baselinePlan[index].count
      ));
      const previousBatchDefaults = [1, 1, 1, 5];
      const previousBatchSetup = live.awards.length === DEFAULTS.length && live.awards.every((award, index) => (
        award.id === DEFAULTS[index].id && award.name === DEFAULTS[index].name &&
        award.quota === DEFAULTS[index].quota && award.batchSize === previousBatchDefaults[index]
      ));
      const formalSetup = live.awards.length !== DEFAULTS.length || live.awards.some((award, index) => {
        const preset = DEFAULTS[index];
        return award.name !== preset.name || award.quota !== preset.quota || award.prize ||
          (award.batchSize !== preset.batchSize && !previousBatchSetup);
      }) || live.drawSettings.holdSeconds !== 3 || live.drawSettings.animationSpeed !== "fast" || customOrder;
      const keepLive = old.activeSession === "live" || live.participants.length > 0 || live.rounds.length > 0 || formalSetup;
      const session = keepLive ? live : demo;
      const previous = keepLive ? demo : live;
      session.id = id();
      previous.id = id();
      return migrateState({
        schema: 7, revision: old.revision + 1, sound: migrateSoundDefaults(old.sound), theme: defaultTheme(), session,
        history: latestRuns([snapshotRun(previous, now)]),
      }, now);
    }
    if (old.schema === 2) {
      const upgraded = structuredClone(old);
      upgraded.schema = 3;
      for (const session of Object.values(upgraded.sessions)) {
        session.drawSettings ??= { holdSeconds: 3, animationSpeed: "fast" };
        session.drawSettings.holdSeconds = Math.max(1, Math.min(5, Number(session.drawSettings.holdSeconds) || 3));
        if (!Object.hasOwn(SPIN_SPEEDS, session.drawSettings.animationSpeed)) session.drawSettings.animationSpeed = "fast";
      }
      return migrateState(upgraded, now);
    }
    if (old.schema !== 1) throw new Error("浏览器保存着其他版本的数据，请用对应版本打开。");
    return migrateState({
      schema: 2, revision: old.revision + 1, activeSession: old.activeSession,
      sound: { ...defaultSound(), effectsEnabled: !old.sound.muted, effectsVolume: old.sound.volume },
      sessions: { demo: migrateSession(old.sessions.demo, true), live: migrateSession(old.sessions.live, false) },
    }, now);
  }

  function changePeople(session, text, replace) {
    const names = text.split(/[\r\n,，、；;\t]+/u).map(clean).filter(Boolean);
    if (!names.length) throw new Error("请输入至少一个姓名。");
    if (names.some((name) => [...name].length > 60)) throw new Error("每个姓名请控制在 60 字以内。");
    const participants = replace ? [] : session.participants;
    const used = new Set(participants.map((person) => nameKey(person.name)));
    const additions = [];
    for (const name of names) {
      const key = nameKey(name);
      if (used.has(key)) continue;
      used.add(key);
      additions.push({ id: id(), name });
    }
    if (!additions.length) throw new Error("这些姓名已经在名单中。同名参与者可以在姓名后加编号。");
    session.participants = participants.concat(additions);
  }

  function saveAwards(session, updates) {
    for (const update of updates) {
      const award = awardOf(session, update.id);
      if (!award) throw new Error("奖项已更新，请重新打开设置。");
      const name = clean(update.name);
      const prize = clean(update.prize);
      const quota = Number(update.quota);
      if (!name) throw new Error("请填写奖项名。");
      if ([...name].length > 50 || [...prize].length > 90) throw new Error("请缩短奖项名或奖品名。");
      if (!Number.isSafeInteger(quota) || quota < 1 || quota > Math.max(MAX_QUOTA, award.quota)) {
        throw new Error("名额须是 1 至 " + Math.max(MAX_QUOTA, award.quota) + " 的整数。");
      }
      if (quota < wonCount(session, award.id)) throw new Error("名额不能少于该奖项已发出的数量。");
      Object.assign(award, { name, prize, quota, batchSize: Math.min(award.batchSize, quota) });
    }
    const names = session.awards.map((award) => nameKey(award.name));
    if (new Set(names).size !== names.length) throw new Error("请为各奖项填写不同的名称。");
    replan(session);
  }

  function saveBatches(session, updates) {
    for (const update of updates) {
      const award = awardOf(session, update.id);
      const size = Number(update.size);
      if (!award || !Number.isSafeInteger(size) || size < 1 || size > award.quota) {
        throw new Error("每轮人数须在 1 与该奖项名额之间。");
      }
      award.batchSize = size;
    }
    replan(session);
  }

  function shiftStep(session, action) {
    const used = new Set(session.rounds.map((round) => round.stepId));
    const from = session.plan.findIndex((step) => step.id === action.id);
    const to = session.plan.findIndex((step) => step.id === action.targetId);
    if (from < 0 || to < 0 || from === to || used.has(action.id) || used.has(action.targetId)) return;
    const [step] = session.plan.splice(from, 1);
    const target = session.plan.findIndex((item) => item.id === action.targetId);
    session.plan.splice(target + (action.side === "after" ? 1 : 0), 0, step);
    if (session.scene.kind === "preview") session.scene.stepId = currentStep(session)?.id;
  }

  function soundUpdate(sound, patch) {
    for (const key of ["effectsEnabled", "musicEnabled"]) {
      if (typeof patch[key] === "boolean") sound[key] = patch[key];
    }
    for (const key of ["effectsVolume", "musicVolume"]) {
      if (Number.isFinite(patch[key])) sound[key] = Math.max(0, Math.min(1, patch[key]));
    }
    if (typeof patch.trackId === "string") sound.trackId = patch.trackId;
  }

  function themeUpdate(state, patch) {
    const leftTitle = clean(String(patch.leftTitle ?? ""));
    const rightTitle = clean(String(patch.rightTitle ?? ""));
    const background = typeof patch.background === "string" ? patch.background : "";
    const logo = typeof patch.logo === "string" ? patch.logo : "";
    const leftTitleSize = patch.leftTitleSize ?? "medium";
    const rightTitleSize = patch.rightTitleSize ?? "medium";
    if (!leftTitle || !rightTitle) throw new Error("请填写左上角小标题和右侧抽奖标题。");
    if ([...leftTitle].length > 60 || [...rightTitle].length > 60) throw new Error("标题请控制在 60 字以内。");
    if (background && (
      background.length > 4_500_000 ||
      !/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/u.test(background)
    )) throw new Error("主题图片格式不支持或文件过大，请更换一张较小的 PNG、JPG 或 WebP 图片。");
    if (logo && (logo.length > 450_000 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/u.test(logo))) {
      throw new Error("Logo 图片格式不支持或文件过大，请选择较小的 PNG、JPG 或 WebP 图片。");
    }
    if (!["small", "medium", "large"].includes(leftTitleSize) || !["small", "medium", "large"].includes(rightTitleSize)) {
      throw new Error("标题字号请选择小、中或大。");
    }
    state.theme = { leftTitle, rightTitle, background, logo, leftTitleSize, rightTitleSize };
  }

  function updateState(previous, action, now = Date.now()) {
    const state = structuredClone(migrateState(previous, now));
    state.revision++;
    const session = sessionOf(state);
    if (action.expectedRunId && action.expectedRunId !== session.id) {
      throw new Error("抽奖已重新开始，请核对当前进度后再操作。");
    }
    if (action.type === "sound") {
      soundUpdate(state.sound, action);
      return state;
    }
    if (action.type === "save-theme") {
      themeUpdate(state, action.theme ?? {});
      return state;
    }
    if (action.type === "restart") {
      state.history = latestRuns([snapshotRun(session, now), ...state.history]);
      session.id = id();
      session.rounds = [];
      session.scene = { kind: "opening" };
      replan(session);
      return state;
    }
    if (action.type === "factory-reset") return { ...initialState(), revision: state.revision };
    if (action.type === "draw") {
      beginDraw(session, action.stepId, now);
      return state;
    }
    if (inProgress(session, now)) throw new Error("本轮正在揭晓，结束后即可继续调整。");

    if (action.type === "advance") {
      advanceStage(session, now, action.expectedScene);
      return state;
    }

    switch (action.type) {
      case "draw-settings": {
        const seconds = Number(action.holdSeconds);
        const speed = action.animationSpeed;
        if (!Number.isInteger(seconds) || seconds < 1 || seconds > 5) throw new Error("名字停留时间须为 1 至 5 秒。");
        if (!Object.hasOwn(SPIN_SPEEDS, speed)) throw new Error("请选择有效的抽奖动画速度。");
        session.drawSettings = { ...session.drawSettings, holdSeconds: seconds, animationSpeed: speed };
        break;
      }
      case "draw-mode": {
        if (action.mode !== "reel" && action.mode !== "sphere") throw new Error("请选择有效的抽奖模式。");
        session.drawSettings = { ...session.drawSettings, mode: action.mode };
        break;
      }
      case "add-names":
        changePeople(session, action.text, action.replace === true);
        break;
      case "remove-person":
        session.participants = session.participants.filter((person) => person.id !== action.id);
        break;
      case "save-awards":
        saveAwards(session, action.awards);
        break;
      case "add-award": {
        let rank = session.awards.filter((award) => award.name !== "幸运奖").length + 1;
        const label = () => rank <= RANKS.length ? RANKS[rank - 1] + "等奖" : "第" + rank + "等奖";
        while (session.awards.some((award) => award.name === label())) rank++;
        session.awards.push({ id: id(), name: label(), prize: "", quota: 1, batchSize: 1 });
        replan(session);
        break;
      }
      case "remove-award":
        if (wonCount(session, action.id)) throw new Error("这个奖项已有中奖记录，请保留奖项。");
        session.awards = session.awards.filter((award) => award.id !== action.id);
        replan(session);
        break;
      case "save-batches":
        saveBatches(session, action.batches);
        break;
      case "move-step":
        shiftStep(session, action);
        break;
      default:
        throw new Error("不支持的设置操作。");
    }
    return state;
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DATABASE_NAME, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("show")) database.createObjectStore("show");
        if (!database.objectStoreNames.contains("tracks")) database.createObjectStore("tracks", { keyPath: "id" });
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("请先关闭正在使用旧版抽奖页的窗口。"));
    });
  }

  function stateOperation(database, transform, { seed = false, clearTracks = false } = {}) {
    return new Promise((resolve, reject) => {
      const stores = clearTracks ? ["show", "tracks"] : "show";
      const transaction = database.transaction(stores, transform || seed ? "readwrite" : "readonly");
      const store = transaction.objectStore("show");
      const request = store.get("state");
      let result;
      let failure;
      request.onsuccess = () => {
        try {
          const old = request.result;
          const current = migrateState(old);
          result = transform ? transform(current) : current;
          if (transform || (seed && current !== old)) store.put(result, "state");
          if (clearTracks) transaction.objectStore("tracks").clear();
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error("操作尚未保存，请重试。"));
    });
  }

  function trackOperation(database, mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("tracks", mode);
      const request = operation(transaction.objectStore("tracks"));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error ?? new Error("曲目未能保存。"));
    });
  }

  async function openRepository() {
    let database;
    try {
      database = await openDatabase();
    } catch (error) {
      if (error.message === "请先关闭正在使用旧版抽奖页的窗口。") throw error;
      const storage = root.localStorage;
      const read = () => migrateState(JSON.parse(storage.getItem(STORAGE_KEY)));
      const tracks = new Map();
      storage.setItem(STORAGE_KEY, JSON.stringify(read()));
      return {
        read: async () => read(),
        persistentTracks: false,
        update: async (action) => {
          const write = () => {
            const state = updateState(read(), action);
            storage.setItem(STORAGE_KEY, JSON.stringify(state));
            if (action.type === "factory-reset") tracks.clear();
            return state;
          };
          return root.navigator?.locks ? root.navigator.locks.request(STORAGE_KEY, write) : write();
        },
        listTracks: async () => [...tracks.values()].map(({ id, name }) => ({ id, name })),
        readTrack: async (id) => tracks.get(id),
        saveTracks: async (records) => { for (const record of records) tracks.set(record.id, record); },
      };
    }
    await stateOperation(database, null, { seed: true });
    return {
      read: () => stateOperation(database),
      update: (action) => stateOperation(database, (state) => updateState(state, action), { clearTracks: action.type === "factory-reset" }),
      persistentTracks: true,
      listTracks: async () => (await trackOperation(database, "readonly", (table) => table.getAll()))
        .map(({ id, name }) => ({ id, name })),
      readTrack: (id) => trackOperation(database, "readonly", (table) => table.get(id)),
      saveTracks: (records) => trackOperation(database, "readwrite", (table) => {
        for (const track of records) table.put(track);
      }),
    };
  }

  const model = {
    SPIN_MS, HOLD_MS, SPIN_SPEEDS, WHEEL_STEPS, MAX_QUOTA, STORAGE_KEY, id, initialState, migrateState, sessionOf,
    awardOf, roundOf, currentStep, timeline, sceneFrame, phaseOf, inProgress, planProgress, wonCount, revealedFor, eligiblePeople,
    drawBlocker, spinProgress, spinCrossing, recentRuns, updateState, openRepository,
  };
  if (typeof module === "object" && module.exports) module.exports = model;
  else root.LotteryModel = model;
})(globalThis);
