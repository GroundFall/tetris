(() => {
  const COLS = 10;
  const ROWS = 20;
  const CELL = 30;

  const COLORS = {
    I: "#22d3ee",
    J: "#3b82f6",
    L: "#f97316",
    O: "#eab308",
    S: "#22c55e",
    T: "#a855f7",
    Z: "#ef4444",
  };

  // Shapes defined on a 4x4 (or smaller) grid, rotation state 0
  const SHAPES = {
    I: [
      [0, 1], [1, 1], [2, 1], [3, 1],
    ],
    J: [
      [0, 0], [0, 1], [1, 1], [2, 1],
    ],
    L: [
      [2, 0], [0, 1], [1, 1], [2, 1],
    ],
    O: [
      [1, 0], [2, 0], [1, 1], [2, 1],
    ],
    S: [
      [1, 0], [2, 0], [0, 1], [1, 1],
    ],
    T: [
      [1, 0], [0, 1], [1, 1], [2, 1],
    ],
    Z: [
      [0, 0], [1, 0], [1, 1], [2, 1],
    ],
  };

  const boardCanvas = document.getElementById("board");
  const ctx = boardCanvas.getContext("2d");
  const nextCanvas = document.getElementById("next");
  const nextCtx = nextCanvas.getContext("2d");
  const holdCanvas = document.getElementById("hold");
  const holdCtx = holdCanvas.getContext("2d");

  const scoreEl = document.getElementById("score");
  const levelEl = document.getElementById("level");
  const linesEl = document.getElementById("lines");
  const overlay = document.getElementById("overlay");
  const overlayText = document.getElementById("overlay-text");
  const restartBtn = document.getElementById("restart-btn");
  const continueBtn = document.getElementById("continue-btn");

  function createGrid() {
    return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  }

  function bagGenerator() {
    let bag = [];
    return () => {
      if (bag.length === 0) {
        bag = Object.keys(SHAPES);
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      return bag.pop();
    };
  }

  class Piece {
    constructor(type) {
      this.type = type;
      this.cells = SHAPES[type].map(([x, y]) => [x, y]);
      this.x = 3;
      this.y = type === "I" ? -1 : 0;
      this.rotation = 0;
    }

    getBlocks() {
      return this.cells.map(([cx, cy]) => [cx + this.x, cy + this.y]);
    }

    rotated(dir) {
      if (this.type === "O") return this.cells.map((c) => [...c]);
      const size = this.type === "I" ? 4 : 3;
      return this.cells.map(([x, y]) => {
        if (dir > 0) {
          return [size - 1 - y, x];
        }
        return [y, size - 1 - x];
      });
    }
  }

  class Game {
    constructor() {
      this.grid = createGrid();
      this.getNext = bagGenerator();
      this.queue = [this.getNext(), this.getNext(), this.getNext()];
      this.holdType = null;
      this.canHold = true;
      this.score = 0;
      this.lines = 0;
      this.level = 1;
      this.dropInterval = 1000;
      this.dropTimer = 0;
      this.lastTime = 0;
      this.now = 0;
      this.paused = false;
      this.gameOver = false;
      this.lastAction = null;
      this.lastKick = 0;
      this.b2bActive = false;
      this.messages = [];
      this.flashUntil = 0;
      this.spawn();
      requestAnimationFrame((t) => this.loop(t));
    }

    spawn() {
      const type = this.queue.shift();
      this.queue.push(this.getNext());
      this.current = new Piece(type);
      this.canHold = true;
      this.lastAction = null;
      if (this.collides(this.current.getBlocks())) {
        this.gameOver = true;
        this.showOverlay("GAME OVER");
      }
    }

    collides(blocks) {
      for (const [x, y] of blocks) {
        if (x < 0 || x >= COLS || y >= ROWS) return true;
        if (y >= 0 && this.grid[y][x]) return true;
      }
      return false;
    }

    tryMove(dx, dy) {
      const moved = this.current.getBlocks().map(([x, y]) => [x + dx, y + dy]);
      if (!this.collides(moved)) {
        this.current.x += dx;
        this.current.y += dy;
        this.lastAction = "move";
        return true;
      }
      return false;
    }

    tryRotate(dir) {
      const rotatedCells = this.current.rotated(dir);
      const kicks = [0, -1, 1, -2, 2];
      for (const kick of kicks) {
        const blocks = rotatedCells.map(([x, y]) => [
          x + this.current.x + kick,
          y + this.current.y,
        ]);
        if (!this.collides(blocks)) {
          this.current.cells = rotatedCells;
          this.current.x += kick;
          this.current.rotation = (this.current.rotation + (dir > 0 ? 1 : 3)) % 4;
          this.lastAction = "rotate";
          this.lastKick = kick;
          return true;
        }
      }
      return false;
    }

    // 3-corner rule: checks the 4 corners of the T piece's 3x3 bounding box.
    getTCorners() {
      const ox = this.current.x;
      const oy = this.current.y;
      const pts = {
        tl: [ox, oy],
        tr: [ox + 2, oy],
        bl: [ox, oy + 2],
        br: [ox + 2, oy + 2],
      };
      const filled = {};
      for (const key in pts) {
        const [x, y] = pts[key];
        filled[key] = x < 0 || x >= COLS || y >= ROWS || (y >= 0 && !!this.grid[y][x]);
      }
      return filled;
    }

    detectTSpin() {
      if (this.current.type !== "T" || this.lastAction !== "rotate") return "none";
      const corners = this.getTCorners();
      const totalFilled = Object.values(corners).filter(Boolean).length;
      if (totalFilled < 3) return "none";

      const frontPairs = {
        0: ["tl", "tr"],
        1: ["tr", "br"],
        2: ["bl", "br"],
        3: ["tl", "bl"],
      };
      const [f1, f2] = frontPairs[this.current.rotation];
      const frontFilled = (corners[f1] ? 1 : 0) + (corners[f2] ? 1 : 0);

      if (frontFilled === 2) return "full";
      if (Math.abs(this.lastKick) === 2) return "full";
      return "mini";
    }

    hardDrop() {
      let dropped = 0;
      while (this.tryMove(0, 1)) dropped++;
      this.score += dropped * 2;
      this.lockPiece();
    }

    softDrop() {
      if (this.tryMove(0, 1)) {
        this.score += 1;
      } else {
        this.lockPiece();
      }
    }

    lockPiece() {
      for (const [x, y] of this.current.getBlocks()) {
        if (y < 0) {
          this.gameOver = true;
          this.showOverlay("GAME OVER");
          return;
        }
        this.grid[y][x] = this.current.type;
      }
      const tSpin = this.detectTSpin();
      this.resolveLineClear(tSpin);
      this.spawn();
    }

    resolveLineClear(tSpin) {
      let cleared = 0;
      for (let y = ROWS - 1; y >= 0; y--) {
        if (this.grid[y].every((cell) => cell !== null)) {
          this.grid.splice(y, 1);
          this.grid.unshift(Array(COLS).fill(null));
          cleared++;
          y++;
        }
      }

      const isPerfectClear =
        cleared > 0 && this.grid.every((row) => row.every((cell) => cell === null));

      const messageLines = [];
      let points = 0;
      let isDifficult = false;

      if (tSpin !== "none") {
        const tspinScores = {
          "full-0": 400, "mini-0": 100,
          "full-1": 800, "mini-1": 200,
          "full-2": 1200, "mini-2": 400,
          "full-3": 1600,
        };
        points = (tspinScores[`${tSpin}-${cleared}`] || 0) * this.level;
        const prefix = tSpin === "mini" ? "T-SPIN MINI" : "T-SPIN";
        const names = { 1: "SINGLE", 2: "DOUBLE", 3: "TRIPLE" };
        messageLines.push(names[cleared] ? `${prefix} ${names[cleared]}!` : `${prefix}!`);
        isDifficult = cleared > 0;
      } else if (cleared > 0) {
        const lineScores = { 1: 100, 2: 300, 3: 500, 4: 800 };
        points = lineScores[cleared] * this.level;
        if (cleared === 4) {
          messageLines.push("TETRIS!");
          isDifficult = true;
        }
      }

      if (isPerfectClear) {
        const pcScores = { 1: 800, 2: 1200, 3: 1800, 4: 2000 };
        points = pcScores[cleared] * this.level;
        messageLines.push("PERFECT CLEAR!");
        isDifficult = true;
      }

      let backToBack = false;
      if (cleared > 0) {
        if (isDifficult && this.b2bActive) {
          points = Math.floor(points * 1.5);
          backToBack = true;
        }
        this.b2bActive = isDifficult;
      }

      this.score += points;

      if (cleared > 0) {
        this.lines += cleared;
        this.level = Math.floor(this.lines / 10) + 1;
        this.dropInterval = Math.max(100, 1000 - (this.level - 1) * 80);
      }

      if (backToBack) messageLines.unshift("BACK-TO-BACK!");

      if (messageLines.length > 0) {
        const variant = isPerfectClear ? "perfect" : tSpin !== "none" ? "tspin" : "tetris";
        this.showMessage(messageLines, variant);
      }
    }

    showMessage(lines, variant) {
      this.messages.push({ lines, variant, start: this.now, duration: 1400 });
      if (variant === "tetris" || variant === "perfect") {
        this.flashUntil = this.now + 250;
      }
    }

    hold() {
      if (!this.canHold) return;
      const currentType = this.current.type;
      if (this.holdType === null) {
        this.holdType = currentType;
        this.spawn();
      } else {
        const newType = this.holdType;
        this.holdType = currentType;
        this.current = new Piece(newType);
        this.lastAction = null;
      }
      this.canHold = false;
    }

    togglePause() {
      if (this.gameOver) return;
      this.paused = !this.paused;
      if (this.paused) {
        this.showOverlay("PAUSE", true);
      } else {
        this.hideOverlay();
      }
    }

    showOverlay(text, showContinue = false) {
      overlayText.textContent = text;
      continueBtn.classList.toggle("hidden", !showContinue);
      overlay.classList.remove("hidden");
    }

    hideOverlay() {
      overlay.classList.add("hidden");
    }

    update(delta) {
      if (this.paused || this.gameOver) return;
      this.dropTimer += delta;
      if (this.dropTimer > this.dropInterval) {
        this.dropTimer = 0;
        if (!this.tryMove(0, 1)) {
          this.lockPiece();
        }
      }
    }

    getGhostY() {
      let dy = 0;
      while (!this.collides(this.current.getBlocks().map(([x, y]) => [x, y + dy + 1]))) {
        dy++;
      }
      return this.current.y + dy;
    }

    loop(time) {
      const delta = time - this.lastTime;
      this.lastTime = time;
      this.now = time;
      this.update(delta);
      this.draw();
      scoreEl.textContent = this.score;
      levelEl.textContent = this.level;
      linesEl.textContent = this.lines;
      requestAnimationFrame((t) => this.loop(t));
    }

    draw() {
      ctx.clearRect(0, 0, boardCanvas.width, boardCanvas.height);

      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const cell = this.grid[y][x];
          if (cell) drawCell(ctx, x, y, COLORS[cell]);
        }
      }

      if (!this.gameOver) {
        const ghostY = this.getGhostY();
        for (const [cx, cy] of this.current.cells) {
          const x = cx + this.current.x;
          const y = cy + ghostY;
          if (y >= 0) drawCell(ctx, x, y, COLORS[this.current.type], true);
        }

        for (const [x, y] of this.current.getBlocks()) {
          if (y >= 0) drawCell(ctx, x, y, COLORS[this.current.type]);
        }
      }

      drawGridLines();
      this.drawFlash();
      this.drawMessages();
      drawPreview(nextCtx, nextCanvas, this.queue[0]);
      drawPreview(holdCtx, holdCanvas, this.holdType);
    }

    drawFlash() {
      if (this.now < this.flashUntil) {
        const remain = (this.flashUntil - this.now) / 250;
        ctx.fillStyle = `rgba(255,255,255,${0.35 * remain})`;
        ctx.fillRect(0, 0, boardCanvas.width, boardCanvas.height);
      }
    }

    drawMessages() {
      this.messages = this.messages.filter((m) => this.now - m.start < m.duration);
      const colors = { tspin: "#c084fc", tetris: "#facc15", perfect: "#67e8f9" };
      this.messages.forEach((m, i) => {
        const elapsed = this.now - m.start;
        const t = elapsed / m.duration;
        const alpha = t < 0.15 ? t / 0.15 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
        const rise = t * 20;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const centerY = boardCanvas.height / 2 - rise + i * 30;
        m.lines.forEach((line, li) => {
          const isSub = line === "BACK-TO-BACK!";
          ctx.font = isSub ? "bold 14px sans-serif" : "bold 22px sans-serif";
          ctx.fillStyle = isSub ? "#f472b6" : colors[m.variant] || "#ffffff";
          ctx.strokeStyle = "rgba(0,0,0,0.6)";
          ctx.lineWidth = 4;
          const y = centerY + li * 26 - ((m.lines.length - 1) * 13);
          ctx.strokeText(line, boardCanvas.width / 2, y);
          ctx.fillText(line, boardCanvas.width / 2, y);
        });
        ctx.restore();
      });
    }
  }

  function drawCell(context, x, y, color, ghost = false) {
    const px = x * CELL;
    const py = y * CELL;
    if (ghost) {
      context.strokeStyle = color;
      context.lineWidth = 2;
      context.strokeRect(px + 2, py + 2, CELL - 4, CELL - 4);
      return;
    }
    context.fillStyle = color;
    context.fillRect(px, py, CELL, CELL);
    context.strokeStyle = "rgba(0,0,0,0.4)";
    context.lineWidth = 2;
    context.strokeRect(px, py, CELL, CELL);
    context.fillStyle = "rgba(255,255,255,0.25)";
    context.fillRect(px, py, CELL, 4);
  }

  function drawGridLines() {
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= COLS; x++) {
      ctx.beginPath();
      ctx.moveTo(x * CELL, 0);
      ctx.lineTo(x * CELL, ROWS * CELL);
      ctx.stroke();
    }
    for (let y = 0; y <= ROWS; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * CELL);
      ctx.lineTo(COLS * CELL, y * CELL);
      ctx.stroke();
    }
  }

  function drawPreview(context, canvas, type) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!type) return;
    const cells = SHAPES[type];
    const size = 24;
    const maxX = Math.max(...cells.map((c) => c[0]));
    const maxY = Math.max(...cells.map((c) => c[1]));
    const offsetX = (canvas.width - (maxX + 1) * size) / 2;
    const offsetY = (canvas.height - (maxY + 1) * size) / 2;
    for (const [cx, cy] of cells) {
      const px = offsetX + cx * size;
      const py = offsetY + cy * size;
      context.fillStyle = COLORS[type];
      context.fillRect(px, py, size, size);
      context.strokeStyle = "rgba(0,0,0,0.4)";
      context.lineWidth = 2;
      context.strokeRect(px, py, size, size);
    }
  }

  let game = new Game();

  document.addEventListener("keydown", (e) => {
    if (e.code === "Space") {
      e.preventDefault();
      game.togglePause();
      return;
    }
    if (game.gameOver || game.paused) return;
    switch (e.code) {
      case "ArrowLeft":
        e.preventDefault();
        game.tryMove(-1, 0);
        break;
      case "ArrowRight":
        e.preventDefault();
        game.tryMove(1, 0);
        break;
      case "ArrowDown":
        e.preventDefault();
        game.softDrop();
        break;
      case "ArrowUp":
        e.preventDefault();
        game.hardDrop();
        break;
      case "KeyF":
        e.preventDefault();
        game.tryRotate(1);
        break;
      case "KeyS":
        e.preventDefault();
        game.tryRotate(-1);
        break;
      case "KeyE":
        e.preventDefault();
        game.hold();
        break;
    }
  });

  restartBtn.addEventListener("click", () => {
    game = new Game();
    overlay.classList.add("hidden");
  });

  continueBtn.addEventListener("click", () => {
    game.togglePause();
  });

  boardCanvas.addEventListener("click", () => {
    game.togglePause();
  });

  function guarded(fn) {
    return () => {
      if (game.gameOver || game.paused) return;
      fn();
    };
  }

  function bindTouchButton(id, action, { repeat = false } = {}) {
    const el = document.getElementById(id);
    let intervalId = null;
    const stop = (e) => {
      e.preventDefault();
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      action();
      if (repeat) {
        intervalId = setInterval(action, 100);
      }
    });
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointerleave", stop);
    el.addEventListener("pointercancel", stop);
  }

  bindTouchButton("btn-left", guarded(() => game.tryMove(-1, 0)), { repeat: true });
  bindTouchButton("btn-right", guarded(() => game.tryMove(1, 0)), { repeat: true });
  bindTouchButton("btn-softdrop", guarded(() => game.softDrop()), { repeat: true });
  bindTouchButton("btn-harddrop", guarded(() => game.hardDrop()));
  bindTouchButton("btn-rotate-left", guarded(() => game.tryRotate(-1)));
  bindTouchButton("btn-rotate-right", guarded(() => game.tryRotate(1)));
  bindTouchButton("btn-hold", guarded(() => game.hold()));
  bindTouchButton("btn-pause", () => game.togglePause());
})();
