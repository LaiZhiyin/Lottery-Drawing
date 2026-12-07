(() => {
  "use strict";

  const model = globalThis.LotteryModel;
  const find = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const SLOTS = 9;

  function node(tag, text = "", className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    return element;
  }

  function fitReelName(element, name) {
    if (element.textContent === name) return;
    const width = [...name].reduce((sum, character) => sum + (/^[\x20-\x7e]$/u.test(character) ? .6 : 1), 0);
    element.textContent = name;
    element.style.setProperty("--glyphs", Math.max(1, width).toFixed(2));
  }

  function stageText(id, value) {
    const label = find(id);
    const text = value ?? "";
    label.textContent = text;
    label.classList.toggle("long-copy", [...text].length > 18);
    return label;
  }

  function setGift(id, prize) {
    stageText(id, prize).hidden = !prize;
  }

  function scatterSnow() {
    const snow = document.createDocumentFragment();
    for (let index = 0; index < 26; index++) {
      const isCrystal = index % 3 !== 0;
      const flake = node("span", isCrystal ? "❄\uFE0E" : "", isCrystal ? "snow-crystal" : "snow-speck");
      const duration = 15 + (index * 7.31) % 18;
      flake.style.setProperty("--snow-x", 2 + (index * 37.43) % 96 + "%");
      flake.style.setProperty("--snow-size", isCrystal ? 8 + index % 7 + "px" : 2 + index % 3 + "px");
      flake.style.setProperty("--snow-duration", duration + "s");
      flake.style.setProperty("--snow-delay", -(duration * ((index * .617 + .3) % 1)) + "s");
      flake.style.setProperty("--snow-drift", ((index % 2 ? -1 : 1) * (4 + index % 9)) + "vw");
      flake.style.setProperty("--snow-turn", (index % 2 ? -190 : 220) + "deg");
      snow.append(flake);
    }
    find("snowfield").append(snow);
  }

  class StageView {
    constructor() {
      this.root = find("stage");
      this.opening = find("opening-scene");
      this.brief = find("round-overview");
      this.draw = find("draw-scene");
      this.sphere = find("sphere-scene");
      this.nameSphere = new globalThis.LotteryNameSphere();
      this.roundResult = find("round-result");
      this.total = find("total-scene");
      this.reel = find("reel");
      this.grid = find("winner-grid");
      this.settled = find("settled-name");
      this.announcement = find("stage-announcement");
      this.timer = 0;
      this.lastKey = "";
      this.lastSpinKey = "";
      this.lastPhase = "";
      this.glow = null;
      this.themeKey = "";
      this.cells = Array.from({ length: SLOTS }, () => node("span", "", "reel-cell"));
      find("reel-cells").replaceChildren(...this.cells);
      const lettering = find("calligraphy");
      const showArtwork = () => this.opening.classList.add("has-calligraphy");
      if (lettering.complete && lettering.naturalWidth) showArtwork();
      else lettering.addEventListener("load", showArtwork, { once: true });
      scatterSnow();
    }

    spin(round, frame) {
      cancelAnimationFrame(this.timer);
      const winner = round.winners[frame.index];
      const previous = new Set(round.winners.slice(0, frame.index).map((person) => person.id));
      const candidates = round.candidates.filter((person) => !previous.has(person.id));
      if (!candidates.some((person) => person.id === winner.id)) candidates.push(winner);
      const offset = (parseInt(round.id.slice(-5), 16) + frame.index * 13 || 0) % candidates.length;
      const names = Array.from({ length: model.WHEEL_STEPS + 2 * SLOTS }, (_, index) => (
        candidates[(offset + index) % candidates.length].name
      ));
      const finish = SLOTS + model.WHEEL_STEPS;
      names[finish] = winner.name;
      if (candidates.length > 1 && names[finish - 1] === winner.name) {
        names[finish - 1] = candidates.find((person) => person.id !== winner.id).name;
      }

      const duration = frame.revealAt - frame.start;
      const renderFrame = () => {
        const elapsed = Date.now() - frame.start;
        const position = SLOTS + model.spinProgress(elapsed / duration) * model.WHEEL_STEPS;
        const base = Math.floor(position);
        const still = reduceMotion.matches;
        this.cells.forEach((cell, index) => {
          const coordinate = base + index - 4;
          const angle = (coordinate - position) * .58;
          const depth = Math.cos(angle);
          const y = still ? 0 : Math.sin(angle) * .63;
          const scale = still ? .85 : .66 + Math.max(0, depth) * .34;
          const visible = depth > 0 && Math.abs(angle) < 1.48;
          const opacity = still ? Number(index === 4) : (visible ? depth ** 4 : 0);
          const name = still ? "正在抽取" : names[coordinate] ?? winner.name;
          fitReelName(cell, name);
          cell.style.opacity = opacity;
          cell.style.zIndex = Math.round(depth * 30);
          cell.style.setProperty("--wheel-y", "calc(var(--reel-height) * " + y.toFixed(4) + ")");
          cell.style.setProperty("--wheel-scale", scale.toFixed(3));
        });
        if (elapsed < duration && !still) this.timer = requestAnimationFrame(renderFrame);
      };
      renderFrame();
    }

    showOpening(session) {
      const hasRounds = session.rounds.length > 0;
      const finished = hasRounds && !model.currentStep(session);
      const enter = find("start-show");
      enter.hidden = hasRounds && !finished;
      enter.textContent = finished ? "查看总名单" : "开始抽奖";
      find("opening-guidance").textContent = finished
        ? "按空格 查看总名单"
        : (hasRounds ? "按空格 进入下一轮" : "按空格 进入第一轮");
      this.announcement.textContent = "冬序·舞间";
    }

    showBrief(frame, index) {
      find("brief-index").textContent = index;
      stageText("brief-award", frame.awardName);
      stageText("brief-gift", frame.prize || "待设置");
      find("stage-round-count").textContent = frame.count + " 位";
      this.announcement.textContent = [index, frame.awardName, frame.prize, frame.count + " 位"].filter(Boolean).join("，");
    }

    showDraw(round, frame, index) {
      const spinning = frame.phase === "spinning";
      find("draw-index").textContent = index;
      stageText("stage-award", round.awardName);
      setGift("stage-gift", round.prize);
      this.reel.hidden = !spinning;
      this.settled.hidden = spinning;

      const total = round.winners.length;
      const position = frame.index + 1;
      find("stage-progress").textContent = (spinning ? "正在抽取 " + position : "已揭晓 " + frame.shown) + " / " + total + " 位";
      find("draw-marks").replaceChildren(...Array.from({ length: total <= 10 ? total : 0 }, (_, index) => {
        const dot = node("i");
        if (index < frame.shown) dot.dataset.status = "done";
        else if (index === frame.index) dot.dataset.status = "current";
        return dot;
      }));

      if (spinning) {
        this.announcement.textContent = round.awardName + "，正在抽取第 " + position + " 位";
        const spinKey = round.id + ":" + frame.index;
        if (this.lastSpinKey !== spinKey) {
          this.lastSpinKey = spinKey;
          this.glow?.cancel();
          this.spin(round, frame);
        }
        return;
      }

      const winner = round.winners[frame.index].name;
      fitReelName(this.settled, winner);
      this.announcement.textContent = round.awardName + "，" + winner;
      if (this.lastPhase === "spinning" && !reduceMotion.matches) {
        this.glow?.cancel();
        this.glow = find("reveal-light").animate([{ opacity: 0 }, { opacity: .56, offset: .23 }, { opacity: 0 }], 1050);
        this.settled.animate(
          [{ opacity: .76, transform: "translateY(3px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 400, easing: "ease-out" },
        );
      }
    }

    showRoundResult(round, index, session) {
      find("result-index").textContent = index + " · 本轮获奖名单";
      stageText("round-award", round.awardName);
      setGift("round-gift", round.prize);
      this.grid.replaceChildren(...round.winners.map((person) => node("li", person.name, "winner")));
      this.grid.scrollTop = 0;
      find("stage-guidance").textContent = model.currentStep(session) ? "按空格 进入下一轮" : "按空格 查看总名单";
      this.announcement.textContent = round.awardName + "，本轮获奖人 " + round.winners.map((person) => person.name).join("、");
    }

    showSphere(session, round, frame, index) {
      const preview = frame.phase === "preview";
      const spinning = frame.phase === "spinning";
      const award = preview ? frame : round;
      find("sphere-index").textContent = index;
      stageText("sphere-award", award.awardName);
      setGift("sphere-gift", award.prize);
      const progress = preview ? "本轮抽取 " + frame.count + " 位"
        : (spinning ? "正在抽取 " + (frame.index + 1) : "已揭晓 " + frame.shown) + " / " + round.winners.length + " 位";
      find("sphere-progress").textContent = progress;
      find("start-sphere").hidden = !preview;
      find("sphere-guidance").hidden = !preview;
      const winner = frame.phase === "hold" ? round.winners[frame.index].name : "";
      this.announcement.textContent = [index, award.awardName, award.prize, progress, winner].filter(Boolean).join("，");
      this.nameSphere.show(session, round, frame);
    }

    showAllWinners(session) {
      let total = 0;
      const groups = session.awards.map((award) => {
        const group = node("section", "", "stage-result-group");
        const winners = model.revealedFor(session, award.id);
        total += winners.length;
        group.dataset.wide = String(winners.length >= 5);
        const heading = node("header");
        heading.append(node("h3", award.name), node("span", winners.length + " 位"));
        group.append(heading);
        if (award.prize) group.append(node("p", award.prize, "stage-result-prize"));
        const names = node("ul", "", "stage-result-names");
        names.append(...winners.map((person) => node("li", person.name)));
        group.append(names);
        return group;
      });
      const container = find("stage-results-groups");
      container.replaceChildren(...groups);
      container.scrollTop = 0;
      this.total.dataset.dense = String(total > 24);
      find("total-count").textContent = session.rounds.length + " 轮 · " + total + " 位获奖者";
      this.announcement.textContent = "全场获奖名单，共 " + total + " 位";
    }

    applyTheme(theme) {
      const key = JSON.stringify(theme);
      if (key === this.themeKey) return;
      this.themeKey = key;
      find("stage-brand-title").textContent = theme.leftTitle;
      find("stage-event-title").textContent = theme.rightTitle;
      const brand = find("stage-brand-title").parentElement;
      brand.dataset.size = theme.leftTitleSize ?? "medium";
      find("stage-event-title").dataset.size = theme.rightTitleSize ?? "medium";
      const logo = find("stage-brand-logo");
      if (theme.logo) {
        logo.style.backgroundImage = 'url("' + theme.logo + '")';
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
      const scenery = find("moon-scenery");
      scenery.style.backgroundImage = theme.background ? 'url("' + theme.background + '")' : "";
      const suffix = document.body.classList.contains("projector") ? " · 投屏舞台" : "";
      document.title = theme.rightTitle + " · " + theme.leftTitle + suffix;
      document.querySelector('meta[name="description"]').content = theme.leftTitle + " · " + theme.rightTitle;
    }

    paint(state, round, frame) {
      this.applyTheme(state.theme);
      const { phase } = frame;
      const session = model.sessionOf(state);
      const key = [session.id, state.revision, round?.id, frame.step?.id, phase, frame.index].join("|");
      if (key === this.lastKey) return;
      if (phase !== "spinning") {
        cancelAnimationFrame(this.timer);
        this.lastSpinKey = "";
      }

      const stepId = frame.step?.id ?? round?.stepId;
      const position = session.plan.findIndex((item) => item.id === stepId);
      const index = position < 0 ? "" : "第 " + (position + 1) + " / " + session.plan.length + " 轮";
      const showSphere = phase === "preview" ? session.drawSettings?.mode === "sphere"
        : (phase === "spinning" || phase === "hold") && round?.mode === "sphere";
      const panel = showSphere ? this.sphere : {
        opening: this.opening, preview: this.brief, spinning: this.draw, hold: this.draw,
        "round-result": this.roundResult, "grand-result": this.total,
      }[phase];
      const panelChanged = panel.hidden || !this.lastKey;
      for (const scene of [this.opening, this.brief, this.draw, this.sphere, this.roundResult, this.total]) {
        scene.hidden = scene !== panel;
      }
      if (!showSphere) this.nameSphere.stop();
      this.root.dataset.phase = phase;
      this.root.dataset.premier = String(Boolean(frame.premier || round?.premier));
      this.root.dataset.wide = String(phase === "round-result" && round.winners.length > 8);
      this.grid.dataset.dense = String(phase === "round-result" && round.winners.length > 18);
      if (showSphere) this.showSphere(session, round, frame, index);
      else if (phase === "opening") {
        this.glow?.cancel();
        this.showOpening(session);
      }
      else if (phase === "preview") this.showBrief(frame, index);
      else if (phase === "round-result") this.showRoundResult(round, index, session);
      else if (phase === "grand-result") this.showAllWinners(session);
      else this.showDraw(round, frame, index);

      if (panelChanged && !reduceMotion.matches) {
        this.panelEntrance?.cancel();
        this.panelEntrance = panel.animate(
          [{ opacity: .45, translate: "0 8px" }, { opacity: 1, translate: "0 0" }],
          { duration: 480, easing: "cubic-bezier(.22,.76,.28,1)" },
        );
      }
      this.lastKey = key;
      this.lastPhase = phase;
    }
  }

  const PARTICLE_COLORS = ["130, 172, 255", "171, 142, 255", "213, 201, 255"];

  class PointerTrail {
    constructor() {
      this.canvas = find("cursor-trail");
      this.context = this.canvas.getContext("2d");
      if (!this.context) return;

      this.particles = [];
      this.last = null;
      this.frame = 0;
      this.resize();
      new ResizeObserver(() => this.resize()).observe(this.canvas);
      const observer = new MutationObserver(() => this.placeCanvas());
      observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
      document.addEventListener("pointermove", (event) => this.move(event), { passive: true });
      reduceMotion.addEventListener("change", () => this.clear());
    }

    resize() {
      const { width, height } = this.canvas.getBoundingClientRect();
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      const pixelsWide = Math.round(width * ratio);
      const pixelsHigh = Math.round(height * ratio);
      if (this.width === width && this.height === height && this.ratio === ratio) return;
      this.clear();
      this.canvas.width = pixelsWide;
      this.canvas.height = pixelsHigh;
      this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.width = width;
      this.height = height;
      this.ratio = ratio;
    }

    clear() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.last = null;
      this.particles.length = 0;
      this.context.clearRect(0, 0, this.width || 0, this.height || 0);
    }

    placeCanvas() {
      const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
      const parent = dialog || document.body;
      if (this.canvas.parentElement === parent) return;
      this.clear();
      parent.prepend(this.canvas);
      this.resize();
    }

    move(event) {
      if (reduceMotion.matches || event.pointerType !== "mouse") return;
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) {
        this.last = null;
        return;
      }

      const now = performance.now();
      const previous = this.last;
      const dx = previous ? x - previous.x : 0;
      const dy = previous ? y - previous.y : 0;
      const distance = Math.hypot(dx, dy);
      if (previous && distance < 3 && now - previous.time < 100) return;
      const trail = previous && distance < 155 && now - previous.time < 100;
      const count = trail ? Math.min(12, Math.max(2, Math.floor(distance / 5))) : 2;
      for (let index = 0; index < count; index++) {
        const along = trail ? (index + .65) / count : 1;
        this.particles.push({
          x: x - dx * (1 - along) + (Math.random() - .5) * 8,
          y: y - dy * (1 - along) + (Math.random() - .5) * 8,
          vx: (Math.random() - .5) * .044,
          vy: -.016 - Math.random() * .031,
          size: .8 + Math.random() * 1.8,
          born: now,
          duration: 520 + Math.random() * 300,
          color: PARTICLE_COLORS[Math.floor(Math.random() * PARTICLE_COLORS.length)],
        });
      }
      if (this.particles.length > 150) this.particles.splice(0, this.particles.length - 150);
      this.last = { x, y, time: now };
      if (!this.frame) this.frame = requestAnimationFrame((time) => this.paint(time));
    }

    paint(now) {
      const context = this.context;
      context.clearRect(0, 0, this.width, this.height);
      context.globalCompositeOperation = "lighter";
      this.particles = this.particles.filter((particle) => {
        const elapsed = Math.max(0, now - particle.born);
        if (elapsed >= particle.duration) return false;
        const alpha = (1 - elapsed / particle.duration) ** 1.65;
        const x = particle.x + elapsed * particle.vx;
        const y = particle.y + elapsed * particle.vy;
        const size = particle.size * (.55 + alpha * .45);
        context.strokeStyle = "rgba(" + particle.color + ", " + alpha * .32 + ")";
        context.lineWidth = .85;
        context.beginPath();
        context.moveTo(x - particle.vx * 135, y - particle.vy * 135);
        context.lineTo(x, y);
        context.stroke();
        context.fillStyle = "rgba(" + particle.color + ", " + alpha * .19 + ")";
        context.beginPath();
        context.arc(x, y, size * 2.1, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = "rgba(" + particle.color + ", " + alpha * .82 + ")";
        context.beginPath();
        context.arc(x, y, size, 0, Math.PI * 2);
        context.fill();
        return true;
      });
      context.globalCompositeOperation = "source-over";
      this.frame = this.particles.length ? requestAnimationFrame((time) => this.paint(time)) : 0;
    }
  }

  globalThis.LotteryStage = StageView;
  globalThis.LotteryPointerTrail = PointerTrail;
})();
