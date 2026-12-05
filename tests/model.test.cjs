const assert = require("node:assert/strict");
const test = require("node:test");
const model = require("../model.js");

const at = 1_000_000;
const run = (state, action, now = at) => model.updateState(state, action, now);
const sessionOf = model.sessionOf;
const draw = (state, now = at) => run(state, { type: "draw", stepId: model.currentStep(model.sessionOf(state)).id }, now);
const batchTime = (length) => length * (model.SPIN_MS + model.HOLD_MS);

test("seeds the four default awards as four full-award rounds, two-second reveals, and a replaceable roster", () => {
  const fresh = model.initialState();
  const session = sessionOf(fresh);
  assert.equal(fresh.schema, 8);
  assert.equal(session.drawSettings.holdSeconds, 2);
  assert.equal(model.HOLD_MS, 2000);
  assert.equal(new Set(session.participants.map(({ name }) => name)).size, 50);
  assert.deepEqual(session.awards.map(({ name, quota }) => [name, quota]), [
    ["一等奖", 1], ["二等奖", 2], ["三等奖", 3], ["幸运奖", 5],
  ]);
  assert.deepEqual(session.plan.map((step) => [model.awardOf(session, step.awardId).name, step.count]), [
    ["幸运奖", 5], ["三等奖", 3], ["二等奖", 2], ["一等奖", 1],
  ]);
  assert.equal(model.planProgress(session, at).position, 0);
  const imported = run(fresh, { type: "add-names", text: " 张同学\r\n王同学，张同学; Li Ming\tLi  Ming ", replace: true });
  assert.deepEqual(sessionOf(imported).participants.map(({ name }) => name), ["张同学", "王同学", "Li Ming"]);
  assert.equal(sessionOf(fresh).participants.length, 50);
});

test("adds theme defaults to saved shows and keeps custom labels and backgrounds", () => {
  const fresh = model.initialState();
  assert.deepEqual(fresh.theme, {
    leftTitle: "北京大学学生舞蹈团",
    rightTitle: "舞蹈沙龙·现场抽奖",
    background: "",
    logo: "",
    leftTitleSize: "medium",
    rightTitleSize: "medium",
  });
  const migrated = model.migrateState({ ...fresh, schema: 4, theme: undefined });
  assert.equal(migrated.schema, 8);
  const custom = run(migrated, { type: "save-theme", theme: {
    leftTitle: "清华大学学生会",
    rightTitle: "迎新晚会·幸运抽奖",
    background: "data:image/webp;base64,AAAA",
  } });
  assert.deepEqual(JSON.parse(JSON.stringify(custom.theme)), {
    leftTitle: "清华大学学生会",
    rightTitle: "迎新晚会·幸运抽奖",
    background: "data:image/webp;base64,AAAA",
    logo: "",
    leftTitleSize: "medium",
    rightTitleSize: "medium",
  });
  assert.throws(() => run(custom, { type: "save-theme", theme: {
    leftTitle: " ", rightTitle: "抽奖", background: "",
  } }), /请填写/);
  assert.throws(() => run(custom, { type: "save-theme", theme: {
    leftTitle: "标题", rightTitle: "抽奖", background: "javascript:alert(1)",
  } }), /主题图片格式/);
});

test("migrates the previous font-picker settings and untouched default dwell time", () => {
  const previous = structuredClone(model.initialState());
  previous.schema = 7;
  previous.session.drawSettings.holdSeconds = 3;
  previous.theme.titleFont = "fz-baosong";
  previous.theme.bodyFont = "fz-baosong";
  const migrated = model.migrateState(previous);
  assert.equal(migrated.schema, 8);
  assert.equal(migrated.session.drawSettings.holdSeconds, 2);
  assert.equal(Object.hasOwn(migrated.theme, "titleFont"), false);
  assert.equal(Object.hasOwn(migrated.theme, "bodyFont"), false);
  assert.equal(migrated.theme.leftTitle, previous.theme.leftTitle);
});

test("upgrades an untouched prior default show to four single-award rounds", () => {
  const prior = model.initialState();
  prior.schema = 5;
  prior.session.drawSettings.holdSeconds = 3;
  prior.theme.leftTitle = "原有主题标题";
  prior.session.awards = [
    { id: "award-1", name: "一等奖", quota: 1, batchSize: 1, prize: "月白礼盒" },
    { id: "award-2", name: "二等奖", quota: 2, batchSize: 1, prize: "冬日围巾" },
    { id: "award-3", name: "三等奖", quota: 3, batchSize: 1, prize: "舞团纪念卡" },
    { id: "award-4", name: "幸运奖", quota: 10, batchSize: 5, prize: "冬序纪念礼" },
  ];
  prior.session.plan = [
    ["award-4", 5], ["award-4", 5], ["award-3", 1], ["award-3", 1],
    ["award-3", 1], ["award-2", 1], ["award-2", 1], ["award-1", 1],
  ].map(([awardId, count], index) => ({ id: "legacy-plan-" + index, awardId, count }));
  const upgraded = model.migrateState(prior);
  const session = sessionOf(upgraded);
  assert.equal(upgraded.schema, 8);
  assert.equal(session.drawSettings.holdSeconds, 2);
  assert.equal(upgraded.theme.leftTitle, "原有主题标题");
  assert.deepEqual(session.awards.map(({ name, quota, batchSize }) => [name, quota, batchSize]), [
    ["一等奖", 1, 1], ["二等奖", 2, 2], ["三等奖", 3, 3], ["幸运奖", 5, 5],
  ]);
  assert.deepEqual(session.plan.map((step) => step.count), [5, 3, 2, 1]);

  const customized = structuredClone(prior);
  customized.session.plan.reverse();
  assert.equal(model.sessionOf(model.migrateState(customized)).awards[3].quota, 10);
});

test("reveals a five-name batch individually, with the default two seconds after each name", () => {
  const session = sessionOf(draw(model.initialState()));
  const round = model.roundOf(session);
  const cycle = model.SPIN_MS + model.HOLD_MS;
  for (let index = 0; index < 5; index++) {
    const start = at + index * cycle;
    assert.deepEqual(model.timeline(round, start), {
      phase: "spinning", shown: index, index, start, revealAt: start + model.SPIN_MS, until: start + model.SPIN_MS,
    });
    assert.equal(model.revealedFor(session, "award-4", start).length, index);
    const reveal = model.timeline(round, start + model.SPIN_MS);
    assert.equal(reveal.phase, "hold");
    assert.equal(reveal.shown, index + 1);
    assert.equal(reveal.until - reveal.revealAt, model.HOLD_MS);
    assert.equal(model.timeline(round, reveal.until - 1).phase, "hold");
    assert.equal(model.revealedFor(session, "award-4", reveal.revealAt).length, index + 1);
  }
  assert.deepEqual(model.timeline(round, at + 5 * cycle), { phase: "result", shown: 5 });
  assert.equal(model.planProgress(session, at + 5 * cycle).position, 1);
});

test("preserves a locked round through reload and guarantees unique people across rounds", () => {
  const fresh = model.initialState();
  const first = draw(fresh);
  const restored = JSON.parse(JSON.stringify(first));
  assert.deepEqual(model.roundOf(sessionOf(restored)), model.roundOf(sessionOf(first)));
  assert.throws(() => draw(restored, at + 3), /正在揭晓/);
  assert.equal(model.planProgress(sessionOf(restored), at + 3).steps[0].status, "active");
  const second = draw(restored, at + batchTime(5));
  const third = draw(second, at + batchTime(5) * 2);
  const revealed = sessionOf(third).rounds.flatMap((round) => round.winners);
  assert.equal(new Set(revealed.map((person) => person.id)).size, 10);
  assert.equal(model.eligiblePeople(sessionOf(third)).length, 40);
  const solo = model.roundOf(sessionOf(third));
  assert.equal(solo.awardName, "二等奖");
  assert.equal(model.timeline(solo, solo.startedAt + model.SPIN_MS).phase, "hold");
  assert.equal(model.timeline(solo, solo.startedAt + batchTime(2)).phase, "result");
});

test("checks the displayed phase before advancing and preserves winners when returning home", () => {
  let state = model.initialState();
  for (const awardId of ["award-2", "award-3", "award-4"]) {
    state = run(state, { type: "remove-award", id: awardId });
  }
  const opening = { type: "advance", expectedScene: { phase: "opening" } };
  state = run(state, opening);
  const { step } = model.sceneFrame(sessionOf(state), at);
  assert.throws(() => run(state, opening), /进度已更新/);
  state = run(state, { type: "advance", expectedScene: { phase: "preview", stepId: step.id } });
  const round = model.roundOf(sessionOf(state));
  const end = at + batchTime(1);
  assert.equal(model.sceneFrame(sessionOf(state), end).phase, "round-result");
  state = run(state, { type: "advance", expectedScene: { phase: "round-result", roundId: round.id } }, end);
  assert.equal(model.sceneFrame(sessionOf(state), end).phase, "grand-result");
  state = run(state, { type: "advance", expectedScene: { phase: "grand-result" } }, end);
  assert.equal(model.sceneFrame(sessionOf(state), end).phase, "opening");
  assert.deepEqual(model.revealedFor(sessionOf(state), "award-1", end), round.winners);
  state = run(state, opening, end);
  assert.equal(model.sceneFrame(sessionOf(state), end).phase, "grand-result");
});

test("moves pending steps while preserving completed rounds and recalculates remainder batches", () => {
  const first = draw(model.initialState());
  const later = at + batchTime(5);
  const oldOrder = sessionOf(first).plan;
  const moved = run(first, { type: "move-step", id: oldOrder[2].id, targetId: oldOrder[1].id, side: "before" }, later);
  assert.equal(sessionOf(moved).plan[0].id, oldOrder[0].id);
  assert.equal(sessionOf(moved).plan[1].id, oldOrder[2].id);
  const frozen = run(moved, { type: "move-step", id: oldOrder[1].id, targetId: oldOrder[0].id, side: "before" }, later);
  assert.deepEqual(sessionOf(frozen).plan, sessionOf(moved).plan);
  const regrouped = run(moved, { type: "save-batches", batches: [{ id: "award-3", size: 2 }] }, later);
  assert.deepEqual(sessionOf(regrouped).plan.filter((step) => step.awardId === "award-3").map((step) => step.count), [2, 1]);
  assert.equal(sessionOf(regrouped).plan[1].id, oldOrder[2].id);
});

test("reports unavailable people before a round and keeps historic winners excluded after reimport", () => {
  const few = run(model.initialState(), { type: "add-names", text: "李同学", replace: true });
  assert.throws(() => draw(few), /还可抽 1 人/);
  assert.equal(model.sessionOf(few).rounds.length, 0);
  const first = draw(model.initialState());
  const later = at + batchTime(5);
  const winner = model.roundOf(sessionOf(first)).winners[0];
  const removed = run(first, { type: "remove-person", id: winner.id }, later);
  const added = run(removed, { type: "add-names", text: winner.name }, later);
  assert.equal(sessionOf(added).participants.length, 50);
  assert.equal(model.eligiblePeople(sessionOf(added)).length, 45);
  assert.equal(model.revealedFor(sessionOf(added), "award-4", later)[0].name, winner.name);
});

test("migrates legacy award data, music preferences, and already recorded results", () => {
  const previous = model.initialState();
  const oldAwards = sessionOf(previous).awards.slice(0, 3).map(({ batchSize, ...award }) => award);
  const first = sessionOf(previous).participants[0];
  const oldRound = {
    id: "legacy-1", awardId: "award-3", awardName: "三等奖", prize: "旧奖品",
    premier: false, startedAt: at - 4500, revealAt: at, winners: [first],
  };
  const migrated = model.migrateState({
    schema: 1, revision: 2, activeSession: "demo", sound: { volume: .24, muted: true },
    sessions: {
      demo: { participants: sessionOf(previous).participants, awards: oldAwards, order: ["award-3", "award-1", "award-2"], rounds: [oldRound], scene: { kind: "round", roundId: oldRound.id, page: 0 } },
      live: { participants: [], awards: oldAwards.map((award) => ({ ...award, prize: "" })), order: ["award-3", "award-2", "award-1"], rounds: [], scene: { kind: "opening" } },
    },
  });
  assert.equal(migrated.schema, 8);
  assert.equal(migrated.sound.effectsEnabled, false);
  assert.equal(migrated.sound.effectsVolume, .24);
  assert.equal(migrated.sound.musicEnabled, true);
  assert.equal(model.revealedFor(sessionOf(migrated), "award-3", at)[0].name, first.name);
  assert.equal(model.roundOf(sessionOf(migrated)).prize, "旧奖品");
  assert.equal(model.currentStep(sessionOf(migrated)).awardId, "award-4");
});

test("keeps five recent draws, preserves the current setup on restart, and clears records on factory reset", () => {
  let state = model.initialState();
  for (const awardId of ["award-2", "award-3", "award-4"]) {
    state = run(state, { type: "remove-award", id: awardId });
  }
  state = run(state, { type: "add-names", text: "张同学", replace: true });
  state = run(state, { type: "draw-settings", holdSeconds: 1, animationSpeed: "ultra" });
  state = run(state, { type: "sound", musicVolume: .25 });
  const opened = sessionOf(state);
  const completed = [];

  for (let index = 0; index < 6; index++) {
    const start = at + 10_000 * index;
    state = draw(state, start);
    const end = start + 4000;
    completed.push(sessionOf(state).id);
    assert.equal(model.recentRuns(state, end)[0].id, completed.at(-1));
    assert.equal(model.recentRuns(state, end)[0].completed, true);
    state = run(state, { type: "restart" }, end);
  }

  const reopened = sessionOf(state);
  assert.notEqual(reopened.id, opened.id);
  assert.equal(reopened.scene.kind, "opening");
  assert.deepEqual(reopened.rounds, []);
  assert.deepEqual(reopened.participants, opened.participants);
  assert.deepEqual(reopened.awards, opened.awards);
  assert.deepEqual(reopened.plan, opened.plan);
  assert.deepEqual(reopened.drawSettings, opened.drawSettings);
  assert.equal(state.sound.musicVolume, .25);
  assert.deepEqual(model.recentRuns(state).map(({ id }) => id), completed.slice(1).reverse());
  assert.deepEqual(state.history[0].groups[0].winners, ["张同学"]);

  const factory = run(state, { type: "factory-reset", expectedRunId: reopened.id }, at + 90_000);
  assert.equal(factory.revision, state.revision + 1);
  assert.equal(sessionOf(factory).participants.length, 50);
  assert.equal(sessionOf(factory).awards.length, 4);
  assert.deepEqual(model.recentRuns(factory), []);
  assert.equal(factory.sound.musicVolume, .35);
});

test("archives only revealed winners when restarting during a draw", () => {
  const started = draw(model.initialState());
  const round = model.roundOf(sessionOf(started));
  const restarted = run(started, { type: "restart" }, round.startedAt + round.spinMs + 1);
  const [history] = model.recentRuns(restarted);
  assert.equal(history.completed, false);
  assert.equal(history.roundCount, 1);
  assert.equal(history.winnerCount, 1);
  assert.deepEqual(history.groups[0].winners, [round.winners[0].name]);
  assert.throws(() => run(restarted, { type: "restart", expectedRunId: sessionOf(started).id }), /重新开始/);
  assert.equal(model.recentRuns(run(started, { type: "restart" }, at + 1)).length, 0);
});

test("keeps a configured formal roster and archives other revealed legacy results", () => {
  const practice = sessionOf(draw(model.initialState()));
  const live = sessionOf(run(model.initialState(), { type: "add-names", text: "正式名单", replace: true }));
  const old = {
    schema: 3, revision: 5, activeSession: "demo", sound: model.initialState().sound,
    sessions: { demo: practice, live },
  };
  const migrated = model.migrateState(old, at + model.SPIN_MS + 1);
  assert.equal(migrated.revision, 6);
  assert.deepEqual(migrated.session.participants, live.participants);
  assert.equal(migrated.history[0].winnerCount, 1);
  assert.equal(migrated.history[0].completed, false);
});

test("the wheel slows toward the result and audio crossings follow that motion", () => {
  let previous = 0;
  let interval = 0;
  for (let tick = 1; tick <= model.WHEEL_STEPS; tick++) {
    const time = model.spinCrossing(tick);
    assert.ok(time > previous);
    assert.ok(time - previous > interval);
    assert.ok(Math.abs(model.spinProgress(time) - tick / model.WHEEL_STEPS) < 1e-5);
    interval = time - previous;
    previous = time;
  }
});

