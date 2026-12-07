(() => {
  "use strict";

  const TAU = 2 * Math.PI;
  const AVATARS = 50;
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  const SPIN_TURNS = { slow: 1, medium: 2, fast: 3, ultra: 4 };
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  function avatarPaths(sessionId, people) {
    let seed = parseInt(sessionId.slice(0, 8), 16) || 1;
    const order = Array.from({ length: AVATARS }, (_, index) => index + 1);
    for (let index = order.length - 1; index > 0; index--) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const other = (seed >>> 0) % (index + 1);
      [order[index], order[other]] = [order[other], order[index]];
    }
    return new Map(people.map((person, index) => [
      person.id, "assets/avatars/" + String(order[index % AVATARS]).padStart(2, "0") + ".webp",
    ]));
  }

  function seedPoint(index, count) {
    const y = 1 - 2 * (index + .5) / count;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * GOLDEN_ANGLE;
    return { x: ring * Math.sin(angle), y, z: ring * Math.cos(angle) };
  }

  function idleAngle(time) {
    return (time * .00022) % TAU;
  }

  class NameSphere {
    constructor() {
      this.field = document.getElementById("sphere-field");
      this.nodes = document.getElementById("sphere-nodes");
      this.reveal = document.getElementById("sphere-reveal");
      this.highlight = this.reveal.querySelector(".sphere-winner");
      this.image = document.getElementById("sphere-winner-avatar");
      this.name = document.getElementById("sphere-winner-name");
      this.confetti = Array.from({ length: 14 }, () => document.createElement("i"));
      this.confetti.forEach((piece) => { piece.className = "sphere-confetti"; });
      this.reveal.append(...this.confetti);
      this.items = [];
      this.peopleKey = "";
      this.sceneKey = "";
      this.raf = 0;
      this.angle = 0;
    }

    stop() {
      cancelAnimationFrame(this.raf);
      this.flight?.cancel();
      this.reveal.hidden = true;
      this.sceneKey = "";
    }

    setPeople(session, people) {
      const key = JSON.stringify([session.id, session.participants.map(({ id }) => id), people.map(({ id, name }) => [id, name])]);
      if (key === this.peopleKey) return false;
      this.peopleKey = key;
      const avatars = avatarPaths(session.id, session.participants);
      this.items = people.map((person, index) => {
        const element = document.createElement("div");
        element.className = "sphere-person";
        const image = document.createElement("img");
        image.src = avatars.get(person.id);
        image.alt = "";
        image.decoding = "async";
        const name = document.createElement("span");
        name.textContent = person.name;
        element.append(image, name);
        return { ...seedPoint(index, people.length), element, name: person.name, id: person.id, src: image.src };
      });
      this.nodes.replaceChildren(...this.items.map((item) => item.element));
      return true;
    }

    project(item, sine, cosine, radius) {
      const x = item.x * cosine + item.z * sine;
      const z = item.z * cosine - item.x * sine;
      const y = item.y * .98 - z * .20;
      const depth = item.y * .20 + z * .98;
      const perspective = 1 + depth * .10;
      return { x: radius * x * perspective, y: -radius * y * perspective, depth };
    }

    draw(angle, hiddenId) {
      this.angle = angle;
      const radius = this.field.clientWidth * .44;
      const sine = Math.sin(angle);
      const cosine = Math.cos(angle);
      const items = this.items.map((item) => ({ item, ...this.project(item, sine, cosine, radius) }));
      items.sort((a, b) => b.depth - a.depth);
      const labels = [];
      const separation = Math.max(46, radius * .22);
      for (const point of items) {
        const { item, x, y, depth } = point;
        const label = item.id !== hiddenId && depth > .05 && labels.every((other) => (
          Math.abs(x - other.x) > separation || Math.abs(y - other.y) > separation * .42
        ));
        if (label) labels.push(point);
        item.element.dataset.label = String(label || item.id === hiddenId);
        item.element.style.opacity = item.id === hiddenId ? 0 : label ? .70 + depth * .30 : .18 + (depth + 1) * .12;
        item.element.style.zIndex = Math.round(100 + depth * 90);
        item.element.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0) translate(-50%,-50%) scale(" + (.82 + depth * .18).toFixed(3) + ")";
      }
    }

    show(session, round, frame) {
      const phase = frame.phase;
      const previous = new Set(round?.winners.slice(0, frame.index).map(({ id }) => id));
      const people = phase === "preview"
        ? globalThis.LotteryModel.eligiblePeople(session)
        : round.candidates.filter(({ id }) => !previous.has(id));
      const changed = this.setPeople(session, people);
      const key = [session.id, round?.id, frame.step?.id, phase, frame.index].join(":");
      if (!changed && key === this.sceneKey) return;
      this.sceneKey = key;
      cancelAnimationFrame(this.raf);
      this.flight?.cancel();
      this.reveal.hidden = phase !== "hold";

      if (phase === "preview") {
        const tick = () => {
          const still = reducedMotion.matches;
          this.draw(still ? .4 : idleAngle(Date.now()));
          if (!still) this.raf = requestAnimationFrame(tick);
        };
        tick();
        return;
      }

      const winner = round.winners[frame.index];
      const item = this.items.find(({ id }) => id === winner.id);
      const facing = -Math.atan2(item.x, item.z);
      if (phase === "hold") {
        this.draw(facing, winner.id);
        this.showWinner(item, frame.revealAt);
        return;
      }

      const start = frame.index === 0 ? idleAngle(frame.start) : this.angle;
      const extra = ((facing - start) % TAU + TAU) % TAU;
      const distance = (SPIN_TURNS[round.animationSpeed] ?? SPIN_TURNS.fast) * TAU + extra;
      const tick = () => {
        const part = Math.min(1, Math.max(0, (Date.now() - frame.start) / (frame.revealAt - frame.start)));
        const eased = part * part * (3 - 2 * part);
        const still = reducedMotion.matches;
        this.draw(still ? start : start + distance * eased);
        if (part < 1 && !still) this.raf = requestAnimationFrame(tick);
      };
      tick();
    }

    showWinner(item, revealedAt) {
      this.image.src = item.src;
      this.name.textContent = item.name;
      const cardAvatar = item.element.querySelector("img");
      const avatarSize = cardAvatar.getBoundingClientRect().width;
      const cardStyle = getComputedStyle(item.element);
      const scale = new DOMMatrixReadOnly(cardStyle.transform).a;
      const nameSize = parseFloat(cardStyle.fontSize) * scale;
      this.highlight.style.setProperty("--winner-avatar-size", avatarSize * 2 + "px");
      this.highlight.style.setProperty("--winner-name-size", nameSize * 2 + "px");
      if (reducedMotion.matches || Date.now() - revealedAt > 300) return;
      const origin = item.element.getBoundingClientRect();
      const dest = this.highlight.getBoundingClientRect();
      const x = origin.left + origin.width / 2 - dest.left - dest.width / 2;
      const y = origin.top + origin.height / 2 - dest.top - dest.height / 2;
      this.flight = this.highlight.animate([
        { transform: "translate(" + x + "px," + y + "px) scale(.5)", opacity: .52 },
        { transform: "translate(0,0) scale(1)", opacity: 1 },
      ], { duration: 530, easing: "cubic-bezier(.18,.75,.27,1)" });
      this.confetti.forEach((piece, index) => {
        const angle = index * GOLDEN_ANGLE;
        const distance = dest.width * (.44 + (index % 4) * .07);
        const x = Math.cos(angle) * distance;
        const y = Math.sin(angle) * distance;
        piece.animate([
          { transform: "translate(0,0) scale(.2)", opacity: 0 },
          { transform: "translate(" + x * .78 + "px," + y * .78 + "px) rotate(150deg)", opacity: .85, offset: .56 },
          { transform: "translate(" + x + "px," + (y + 32) + "px) rotate(270deg)", opacity: 0 },
        ], { delay: 360, duration: 600, easing: "ease-out" });
      });
    }
  }

  globalThis.LotteryNameSphere = NameSphere;
})();
