const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let width = canvas.width = window.innerWidth;
let height = canvas.height = window.innerHeight;
window.addEventListener('resize', () => {
  width = canvas.width = window.innerWidth;
  height = canvas.height = window.innerHeight;
});

const HEX_RADIUS = 24;
const GRID_RADIUS = 28;
const SQRT3 = Math.sqrt(3);
const WIN_TERRITORY_PCT = 50.0;

let gameMode = 'ffa';
let gameState = 'menu';
let hexMap = new Map();
let players = [];
let mouse = { x: width / 2, y: height / 2 };
let difficulty = 1.0;
let lastTime = 0;
let eventTimer = 0;

let weakAllianceCooldown = 0;
let weakAllianceDuration = 0;
let weakAllies = [];

let flags = [];
let teamScores = { 0: 0, 1: 0 };
const WIN_CAPTURES = 3;

window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});

function showBanner(text, color = '#ffd166') {
  const banner = document.getElementById('eventBanner');
  banner.innerText = text;
  banner.style.borderColor = color;
  banner.style.color = color;
  banner.style.display = 'block';
  eventTimer = 3.5;
}

function selectMode(mode) {
  gameMode = mode;
  document.getElementById('btnFfa').classList.toggle('active', mode === 'ffa');
  document.getElementById('btnWeak').classList.toggle('active', mode === 'weak_alliance');
  document.getElementById('btnTeams').classList.toggle('active', mode === 'teams');
  document.getElementById('btnCtf').classList.toggle('active', mode === 'ctf');
}

function returnToMenu() {
  gameState = 'menu';
  document.getElementById('startScreen').classList.remove('hidden');
  document.getElementById('endScreen').classList.add('hidden');
  document.getElementById('hud').style.display = 'none';
  document.getElementById('leaderboard').style.display = 'none';
  document.getElementById('eventBanner').style.display = 'none';
  initGrid();
  draw();
}

function hexKey(q, r) { return `${q},${r}`; }

function hexToPixel(q, r) {
  const x = HEX_RADIUS * (3 / 2 * q);
  const y = HEX_RADIUS * (SQRT3 / 2 * q + SQRT3 * r);
  return { x, y };
}

function pixelToHex(x, y) {
  const q = (2 / 3 * x) / HEX_RADIUS;
  const r = (-1 / 3 * x + SQRT3 / 3 * y) / HEX_RADIUS;
  return hexRound(q, r);
}

function hexRound(q, r) {
  let s = -q - r;
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(s);
  const qDiff = Math.abs(rq - q), rDiff = Math.abs(rr - r), sDiff = Math.abs(rs - s);
  if (qDiff > rDiff && qDiff > sDiff) rq = -rr - rs;
  else if (rDiff > sDiff) rr = -rq - rs;
  return { q: rq, r: rr };
}

function hexDistance(q1, r1, q2, r2) {
  return (Math.abs(q1 - q2) + Math.abs(q1 + r1 - q2 - r2) + Math.abs(r1 - r2)) / 2;
}

function getNeighbors(q, r) {
  return [
    { q: q + 1, r: r }, { q: q + 1, r: r - 1 }, { q: q, r: r - 1 },
    { q: q - 1, r: r }, { q: q - 1, r: r + 1 }, { q: q, r: r + 1 }
  ];
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const l2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
}

function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function initGrid() {
  hexMap.clear();
  for (let q = -GRID_RADIUS; q <= GRID_RADIUS; q++) {
    const r1 = Math.max(-GRID_RADIUS, -q - GRID_RADIUS);
    const r2 = Math.min(GRID_RADIUS, -q + GRID_RADIUS);
    for (let r = r1; r <= r2; r++) {
      hexMap.set(hexKey(q, r), { q, r, owner: null, trail: null });
    }
  }
}

function claimInitialArea(player, cq, cr, radius = 2) {
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = -radius; dr <= radius; dr++) {
      if (hexDistance(0, 0, dq, dr) <= radius) {
        const cell = hexMap.get(hexKey(cq + dq, cr + dr));
        if (cell) {
          cell.owner = player.id;
          cell.trail = null;
        }
      }
    }
  }
}

function isAreaFree(cq, cr, radius = 3) {
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = -radius; dr <= radius; dr++) {
      if (hexDistance(0, 0, dq, dr) <= radius) {
        const cell = hexMap.get(hexKey(cq + dq, cr + dr));
        if (!cell || cell.owner !== null || cell.trail !== null) {
          return false;
        }
      }
    }
  }
  return true;
}

function findSafeSpawn(player) {
  if (gameMode === 'ctf') {
    return { q: player.spawnQ, r: player.spawnR };
  }

  const maxMargin = GRID_RADIUS - 4;
  const candidateCells = [];
  hexMap.forEach(cell => {
    if (hexDistance(0, 0, cell.q, cell.r) <= maxMargin) {
      candidateCells.push(cell);
    }
  });

  for (let attempt = 0; attempt < 250; attempt++) {
    const cand = candidateCells[Math.floor(Math.random() * candidateCells.length)];
    if (!isAreaFree(cand.q, cand.r, 3)) continue;

    let farFromPlayers = true;
    for (const other of players) {
      if (other.id !== player.id && other.alive) {
        const oh = pixelToHex(other.x, other.y);
        if (hexDistance(cand.q, cand.r, oh.q, oh.r) < 7) {
          farFromPlayers = false;
          break;
        }
      }
    }
    if (farFromPlayers) return { q: cand.q, r: cand.r };
  }

  for (let attempt = 0; attempt < 200; attempt++) {
    const cand = candidateCells[Math.floor(Math.random() * candidateCells.length)];
    if (isAreaFree(cand.q, cand.r, 2)) {
      return { q: cand.q, r: cand.r };
    }
  }

  let bestCell = candidateCells[0];
  let bestOccupied = Infinity;
  for (let i = 0; i < 80; i++) {
    const cand = candidateCells[Math.floor(Math.random() * candidateCells.length)];
    let occupied = 0;
    for (let dq = -2; dq <= 2; dq++) {
      for (let dr = -2; dr <= 2; dr++) {
        if (hexDistance(0, 0, dq, dr) <= 2) {
          const c = hexMap.get(hexKey(cand.q + dq, cand.r + dr));
          if (!c || c.owner !== null || c.trail !== null) occupied++;
        }
      }
    }
    if (occupied < bestOccupied) {
      bestOccupied = occupied;
      bestCell = cand;
    }
  }
  return { q: bestCell.q, r: bestCell.r };
}

function startGame() {
  initGrid();
  players = [];
  difficulty = 1.0;
  weakAllianceCooldown = 0;
  weakAllianceDuration = 0;
  weakAllies = [];
  teamScores = { 0: 0, 1: 0 };
  flags = [];
  eventTimer = 0;
  document.getElementById('eventBanner').style.display = 'none';

  let configs = [];

  if (gameMode === 'ctf') {
    configs = [
      { id: 0, name: 'Tú (Cian)', color: '#00f2fe', team: 0, isBot: false, q: -18, r: 9, spawnQ: -18, spawnR: 9 },
      { id: 1, name: 'Aliado Cian 1', color: '#00b4d8', team: 0, isBot: true, q: -16, r: 2, spawnQ: -16, spawnR: 2 },
      { id: 2, name: 'Aliado Cian 2', color: '#48cae4', team: 0, isBot: true, q: -10, r: 15, spawnQ: -10, spawnR: 15 },
      { id: 3, name: 'Rival Rojo 1', color: '#ff4d6d', team: 1, isBot: true, q: 18, r: -9, spawnQ: 18, spawnR: -9 },
      { id: 4, name: 'Rival Rojo 2', color: '#ff758f', team: 1, isBot: true, q: 16, r: -2, spawnQ: 16, spawnR: -2 },
      { id: 5, name: 'Rival Rojo 3', color: '#c9184a', team: 1, isBot: true, q: 10, r: -15, spawnQ: 10, spawnR: -15 }
    ];

    const flag0Pos = hexToPixel(-18, 9);
    const flag1Pos = hexToPixel(18, -9);
    flags = [
      { team: 0, homeQ: -18, homeR: 9, homeX: flag0Pos.x, homeY: flag0Pos.y, x: flag0Pos.x, y: flag0Pos.y, carrierId: null, color: '#00f2fe' },
      { team: 1, homeQ: 18, homeR: -9, homeX: flag1Pos.x, homeY: flag1Pos.y, x: flag1Pos.x, y: flag1Pos.y, carrierId: null, color: '#ff4d6d' }
    ];
  } else {
    configs = [
      { id: 0, name: 'Tú', color: '#00f2fe', team: 0, isBot: false, q: -16, r: 8, spawnQ: -16, spawnR: 8 },
      { id: 1, name: gameMode === 'teams' ? 'Aliado Alpha' : 'Bot Rojo', color: gameMode === 'teams' ? '#00b4d8' : '#ff4d6d', team: gameMode === 'teams' ? 0 : 1, isBot: true, q: -8, r: -10, spawnQ: -8, spawnR: -10 },
      { id: 2, name: gameMode === 'teams' ? 'Naranja (Eq.2)' : 'Bot Naranja', color: '#ff9f1c', team: gameMode === 'teams' ? 1 : 2, isBot: true, q: 10, r: -16, spawnQ: 10, spawnR: -16 },
      { id: 3, name: gameMode === 'teams' ? 'Amarillo (Eq.2)' : 'Bot Amarillo', color: '#ffbf69', team: gameMode === 'teams' ? 1 : 3, isBot: true, q: 16, r: -4, spawnQ: 16, spawnR: -4 },
      { id: 4, name: gameMode === 'teams' ? 'Violeta (Eq.3)' : 'Bot Violeta', color: '#9b5de5', team: gameMode === 'teams' ? 2 : 4, isBot: true, q: 6, r: 12, spawnQ: 6, spawnR: 12 },
      { id: 5, name: gameMode === 'teams' ? 'Verde (Eq.3)' : 'Bot Verde', color: '#06d6a0', team: gameMode === 'teams' ? 2 : 5, isBot: true, q: -12, r: 16, spawnQ: -12, spawnR: 16 }
    ];
  }

  configs.forEach(cfg => {
    const pos = hexToPixel(cfg.q, cfg.r);
    const p = {
      ...cfg,
      x: pos.x,
      y: pos.y,
      angle: Math.random() * Math.PI * 2,
      alive: true,
      respawnTimer: 0,
      bounceGraceTimer: 0,
      trailHexes: [],
      trailPoints: [],
      lastHexKey: hexKey(cfg.q, cfg.r),
      botTargetAngle: Math.random() * Math.PI * 2,
      botTimer: 0,
      botMaxTrail: 7 + Math.floor(Math.random() * 7)
    };
    claimInitialArea(p, cfg.q, cfg.r, gameMode === 'ctf' ? 3 : 2);
    players.push(p);
  });

  if (gameMode === 'ctf') {
    claimInitialArea(players[0], -18, 9, 3);
    claimInitialArea(players[3], 18, -9, 3);
  }

  document.getElementById('startScreen').classList.add('hidden');
  document.getElementById('endScreen').classList.add('hidden');
  document.getElementById('hud').style.display = 'flex';
  document.getElementById('leaderboard').style.display = 'block';

  const modeBadge = document.getElementById('hudModeInfo');
  if (gameMode === 'weak_alliance' || gameMode === 'ctf') {
    modeBadge.style.display = 'block';
  } else {
    modeBadge.style.display = 'none';
  }

  gameState = 'playing';
  lastTime = performance.now();
  requestAnimationFrame(gameLoop);
}

function isSameTeam(p1, p2) {
  if (!p1 || !p2) return false;
  if (p1.id === p2.id) return true;
  if (gameMode === 'teams' || gameMode === 'ctf') {
    return p1.team === p2.team;
  }
  if (gameMode === 'weak_alliance') {
    return weakAllies.includes(p1.id) && weakAllies.includes(p2.id);
  }
  return false;
}

function eliminatePlayer(victim, killer = null) {
  if (!victim.alive) return;

  flags.forEach(f => {
    if (f.carrierId === victim.id) {
      f.carrierId = null;
      f.x = f.homeX;
      f.y = f.homeY;
      showBanner(`🛡️ ¡Bandera ${f.team === 0 ? 'Cian' : 'Roja'} recuperada y devuelta a su base!`, '#06d6a0');
    }
  });

  if (gameMode === 'weak_alliance' && weakAllies.includes(victim.id)) {
    weakAllies = [];
    weakAllianceDuration = 0;
    weakAllianceCooldown = 300;
  }

  const hasKiller = killer && killer.id !== victim.id;

  victim.trailHexes = [];
  victim.trailPoints = [];
  const victimCells = [];
  hexMap.forEach(cell => {
    if (cell.owner === victim.id) victimCells.push(cell);
    if (cell.trail === victim.id) cell.trail = null;
  });

  if (hasKiller) {
    for (let i = victimCells.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [victimCells[i], victimCells[j]] = [victimCells[j], victimCells[i]];
    }
    const halfCount = Math.ceil(victimCells.length * 0.5);
    victimCells.forEach((cell, idx) => {
      cell.owner = idx < halfCount ? killer.id : null;
    });
    showBanner(`⚔️ ¡${killer.name} cortó a ${victim.name} y absorbió el 50% de su territorio!`, killer.color);
  } else {
    victimCells.forEach(cell => {
      cell.owner = null;
    });
    if (victim.id === 0) {
      showBanner(`💥 ¡Cortaste tu propia cola! Reapareciendo en 4s...`, '#ff4d6d');
    }
  }

  victim.alive = false;
  victim.respawnTimer = 4.0;
}

function captureTerritory(player) {
  player.trailHexes.forEach(k => {
    const c = hexMap.get(k);
    if (c) {
      c.owner = player.id;
      c.trail = null;
    }
  });
  player.trailHexes = [];
  player.trailPoints = [];

  const visited = new Set();
  const queue = [];

  hexMap.forEach((cell, key) => {
    const isBorder = Math.abs(cell.q) === GRID_RADIUS || Math.abs(cell.r) === GRID_RADIUS || Math.abs(-cell.q - cell.r) === GRID_RADIUS;
    if (isBorder && cell.owner !== player.id) {
      visited.add(key);
      queue.push(cell);
    }
  });

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const neighbors = getNeighbors(curr.q, curr.r);
    for (const n of neighbors) {
      const nk = hexKey(n.q, n.r);
      if (!visited.has(nk) && hexMap.has(nk)) {
        const nCell = hexMap.get(nk);
        if (nCell.owner !== player.id) {
          visited.add(nk);
          queue.push(nCell);
        }
      }
    }
  }

  hexMap.forEach((cell, key) => {
    if (!visited.has(key) && cell.owner !== player.id) {
      cell.owner = player.id;
      if (cell.trail !== null && cell.trail !== player.id) {
        const victim = players.find(pl => pl.id === cell.trail);
        if (victim && !isSameTeam(player, victim)) eliminatePlayer(victim, player);
      }
    }
  });
}

function findNearestFriendlyTilePos(player) {
  let bestPos = null;
  let bestDist = Infinity;
  hexMap.forEach(cell => {
    if (cell.owner === player.id) {
      const pos = hexToPixel(cell.q, cell.r);
      const d = Math.hypot(pos.x - player.x, pos.y - player.y);
      if (d < bestDist) {
        bestDist = d;
        bestPos = pos;
      }
    }
  });
  return bestPos;
}

function findNearestEnemyTrailPos(player) {
  let bestPos = null;
  let bestDist = Infinity;
  hexMap.forEach(cell => {
    if (cell.trail !== null && cell.trail !== player.id) {
      const tOwner = players.find(pl => pl.id === cell.trail);
      if (tOwner && !isSameTeam(player, tOwner)) {
        const pos = hexToPixel(cell.q, cell.r);
        const d = Math.hypot(pos.x - player.x, pos.y - player.y);
        if (d < bestDist && d < HEX_RADIUS * 14) {
          bestDist = d;
          bestPos = pos;
        }
      }
    }
  });
  return bestPos;
}

function updateWeakAlliance(dt, alivePlayers) {
  if (weakAllies.length > 0) {
    weakAllianceDuration -= dt;
    if (weakAllianceDuration <= 0 || !players[weakAllies[0]].alive || !players[weakAllies[1]].alive) {
      weakAllies = [];
      weakAllianceCooldown = 300;
    }
  } else {
    if (weakAllianceCooldown > 0) {
      weakAllianceCooldown = Math.max(0, weakAllianceCooldown - dt);
    } else if (alivePlayers.length >= 3) {
      const ranked = alivePlayers.map(p => {
        let count = 0;
        hexMap.forEach(c => { if (c.owner === p.id) count++; });
        return { id: p.id, count };
      }).sort((a, b) => a.count - b.count);

      weakAllies = [ranked[0].id, ranked[1].id];
      weakAllianceDuration = 60;
    }
  }
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function checkTrailCollisions(player, prevX, prevY) {
  if (!player.alive) return;
  const hitRadius = HEX_RADIUS * 0.58;

  for (const other of players) {
    if (!other.alive) continue;

    if (other.id === player.id) {
      // Ignorar autocorte durante la inmunidad breve tras rebotar en el borde
      if (player.bounceGraceTimer > 0) continue;

      const pts = player.trailPoints;
      // Solo evaluar segmentos antiguos (dejando un margen de distancia recorrido de al menos 65px detrás del cuerpo)
      if (pts.length >= 4) {
        let accDist = Math.hypot(player.x - pts[pts.length - 1].x, player.y - pts[pts.length - 1].y);
        let safeIndex = pts.length - 1;
        while (safeIndex > 0 && accDist < HEX_RADIUS * 2.8) {
          accDist += Math.hypot(pts[safeIndex].x - pts[safeIndex - 1].x, pts[safeIndex].y - pts[safeIndex - 1].y);
          safeIndex--;
        }

        for (let i = 0; i < safeIndex; i++) {
          const p1 = pts[i];
          const p2 = pts[i + 1];
          const crossed = segmentsIntersect(prevX, prevY, player.x, player.y, p1.x, p1.y, p2.x, p2.y);
          const touched = distToSegment(player.x, player.y, p1.x, p1.y, p2.x, p2.y) < hitRadius * 0.55;
          if (crossed || touched) {
            eliminatePlayer(player, null);
            return;
          }
        }
      }
    } else if (!isSameTeam(player, other)) {
      const pts = other.trailPoints;
      if (pts.length > 0) {
        for (let i = 0; i < pts.length; i++) {
          const p1 = pts[i];
          const p2 = i + 1 < pts.length ? pts[i + 1] : { x: other.x, y: other.y };
          const crossed = segmentsIntersect(prevX, prevY, player.x, player.y, p1.x, p1.y, p2.x, p2.y);
          const touched = distToSegment(player.x, player.y, p1.x, p1.y, p2.x, p2.y) < hitRadius;
          if (crossed || touched) {
            eliminatePlayer(other, player);
            break;
          }
        }
      }
    }
  }
}

function update(dt) {
  if (gameState !== 'playing') return;

  if (eventTimer > 0) {
    eventTimer -= dt;
    if (eventTimer <= 0) {
      document.getElementById('eventBanner').style.display = 'none';
    }
  }

  const human = players[0];
  let humanTiles = 0;
  hexMap.forEach(c => { if (c.owner === 0) humanTiles++; });
  const totalTiles = hexMap.size;
  const humanPct = (humanTiles / totalTiles) * 100;

  difficulty = Math.min(2.6, Math.max(0.85, 0.85 + (humanPct / 18)));
  const alivePlayers = players.filter(p => p.alive);

  if (gameMode === 'weak_alliance') {
    updateWeakAlliance(dt, alivePlayers);
  }

  const baseSpeed = 84;
  players.forEach(p => {
    if (!p.alive) {
      if (p.respawnTimer > 0) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.alive = true;
          const spawnHex = findSafeSpawn(p);
          const pos = hexToPixel(spawnHex.q, spawnHex.r);
          p.x = pos.x;
          p.y = pos.y;
          p.angle = Math.atan2(-p.y, -p.x);
          p.bounceGraceTimer = 0;
          p.trailHexes = [];
          p.trailPoints = [];
          p.lastHexKey = hexKey(spawnHex.q, spawnHex.r);
          claimInitialArea(p, spawnHex.q, spawnHex.r, 2);
        }
      }
      return;
    }

    if (p.bounceGraceTimer > 0) {
      p.bounceGraceTimer = Math.max(0, p.bounceGraceTimer - dt);
    }

    const isCarryingFlag = gameMode === 'ctf' && flags.some(f => f.carrierId === p.id);
    const speedMultiplier = isCarryingFlag ? 0.88 : 1.0;
    const speed = (p.isBot ? baseSpeed * (0.95 * difficulty) : baseSpeed * (0.95 + (difficulty - 0.85) * 0.65)) * speedMultiplier;

    if (!p.isBot) {
      const targetAngle = Math.atan2(mouse.y - height / 2, mouse.x - width / 2);
      let diff = targetAngle - p.angle;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      p.angle += diff * Math.min(1, dt * 6);
    } else {
      p.botTimer -= dt;
      const distFromCenter = Math.hypot(p.x, p.y);
      const maxDist = HEX_RADIUS * GRID_RADIUS * 1.38;

      if (gameMode === 'ctf') {
        const myFlag = flags.find(f => f.team === p.team);
        const enemyFlag = flags.find(f => f.team !== p.team);
        if (enemyFlag && enemyFlag.carrierId === p.id) {
          p.botTargetAngle = Math.atan2(myFlag.homeY - p.y, myFlag.homeX - p.x);
        } else if (myFlag && myFlag.carrierId !== null && Math.random() < 0.7) {
          const thief = players.find(pl => pl.id === myFlag.carrierId);
          if (thief) p.botTargetAngle = Math.atan2(thief.y - p.y, thief.x - p.x);
        } else if (distFromCenter > maxDist) {
          p.botTargetAngle = Math.atan2(-p.y, -p.x);
        } else if (p.botTimer <= 0) {
          p.botTimer = 0.7 + Math.random() * 0.8;
          if (enemyFlag && enemyFlag.carrierId === null && Math.random() < 0.6) {
            p.botTargetAngle = Math.atan2(enemyFlag.y - p.y, enemyFlag.x - p.x);
          } else {
            p.botTargetAngle += (Math.random() - 0.5) * 1.4;
          }
        }
      } else {
        const enemyTrailPos = p.trailHexes.length <= 4 ? findNearestEnemyTrailPos(p) : null;
        let enemyNearby = false;
        for (const other of alivePlayers) {
          if (other.id !== p.id && !isSameTeam(p, other)) {
            if (Math.hypot(other.x - p.x, other.y - p.y) < HEX_RADIUS * 8) {
              enemyNearby = true;
              break;
            }
          }
        }

        if (distFromCenter > maxDist) {
          p.botTargetAngle = Math.atan2(-p.y, -p.x);
        } else if (p.trailHexes.length >= p.botMaxTrail || (p.trailHexes.length >= 3 && enemyNearby)) {
          const homePos = findNearestFriendlyTilePos(p);
          if (homePos) {
            p.botTargetAngle = Math.atan2(homePos.y - p.y, homePos.x - p.x);
          }
        } else if (enemyTrailPos) {
          p.botTargetAngle = Math.atan2(enemyTrailPos.y - p.y, enemyTrailPos.x - p.x);
        } else if (p.botTimer <= 0) {
          p.botTimer = 0.55 + Math.random() * 0.7;
          if (p.trailHexes.length === 0) {
            p.botTargetAngle += (Math.random() - 0.5) * 1.2;
          } else {
            p.botTargetAngle += (p.id % 2 === 0 ? 1 : -1) * (0.45 + Math.random() * 0.35);
          }
        }
      }

      const lookAheadX = p.x + Math.cos(p.botTargetAngle) * HEX_RADIUS * 1.3;
      const lookAheadY = p.y + Math.sin(p.botTargetAngle) * HEX_RADIUS * 1.3;
      const aheadHex = pixelToHex(lookAheadX, lookAheadY);
      const aheadCell = hexMap.get(hexKey(aheadHex.q, aheadHex.r));
      if (aheadCell && aheadCell.trail === p.id) {
        const homePos = findNearestFriendlyTilePos(p);
        if (homePos) {
          p.botTargetAngle = Math.atan2(homePos.y - p.y, homePos.x - p.x) + (Math.random() > 0.5 ? 0.6 : -0.6);
        } else {
          p.botTargetAngle += Math.PI * 0.65;
        }
      }

      let diff = p.botTargetAngle - p.angle;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      p.angle += diff * Math.min(1, dt * 5.2);
    }

    const prevX = p.x;
    const prevY = p.y;
    const stepX = Math.cos(p.angle) * speed * dt;
    const stepY = Math.sin(p.angle) * speed * dt;
    p.x += stepX;
    p.y += stepY;

    const hCheck = pixelToHex(p.x, p.y);
    if (!hexMap.has(hexKey(hCheck.q, hCheck.r))) {
      p.x = prevX;
      p.y = prevY;

      // Activar gracia de autocorte por 0.65s para que el rebote físico nunca provoque muerte falsa con la propia estela
      p.bounceGraceTimer = 0.65;

      const tryX = prevX + stepX;
      const tryY = prevY + stepY;
      const validX = hexMap.has(hexKey(pixelToHex(tryX, prevY).q, pixelToHex(tryX, prevY).r));
      const validY = hexMap.has(hexKey(pixelToHex(prevX, tryY).q, pixelToHex(prevX, tryY).r));

      let vx = Math.cos(p.angle);
      let vy = Math.sin(p.angle);

      if (validX && !validY) {
        vy = -vy;
      } else if (!validX && validY) {
        vx = -vx;
      } else {
        const dist = Math.hypot(prevX, prevY) || 1;
        const nx = -prevX / dist;
        const ny = -prevY / dist;
        const dot = vx * nx + vy * ny;
        if (dot < 0) {
          vx = vx - 2 * dot * nx;
          vy = vy - 2 * dot * ny;
        } else {
          vx = nx;
          vy = ny;
        }
      }

      p.angle = Math.atan2(vy, vx);
      if (p.isBot) p.botTargetAngle = p.angle;

      const bounceX = prevX + Math.cos(p.angle) * speed * dt;
      const bounceY = prevY + Math.sin(p.angle) * speed * dt;
      const bHex = pixelToHex(bounceX, bounceY);
      if (hexMap.has(hexKey(bHex.q, bHex.r))) {
        p.x = bounceX;
        p.y = bounceY;
      } else {
        const lastHexCoords = p.lastHexKey.split(',').map(Number);
        const safePos = hexToPixel(lastHexCoords[0], lastHexCoords[1]);
        p.x = safePos.x;
        p.y = safePos.y;
      }
    }

    if (gameMode === 'ctf') {
      const myHomeFlag = flags.find(f => f.team === p.team);
      flags.forEach(f => {
        if (f.carrierId === p.id) {
          f.x = p.x;
          f.y = p.y;
          if (myHomeFlag && Math.hypot(p.x - myHomeFlag.homeX, p.y - myHomeFlag.homeY) <= HEX_RADIUS * 2.0) {
            teamScores[p.team]++;
            f.carrierId = null;
            f.x = f.homeX;
            f.y = f.homeY;
            showBanner(`🎉 ¡${p.name} capturó la bandera en su base! (${teamScores[0]} - ${teamScores[1]})`, p.color);
            if (teamScores[p.team] >= WIN_CAPTURES) {
              endGame(p.team === 0, humanPct);
            }
          }
        } else if (f.carrierId === null && f.team !== p.team) {
          if (Math.hypot(p.x - f.x, p.y - f.y) < HEX_RADIUS * 1.3) {
            f.carrierId = p.id;
            showBanner(`🚨 ¡${p.name} robó la bandera ${f.team === 0 ? 'Cian' : 'Roja'}!`, '#ff4d6d');
          }
        }
      });
    }

    checkTrailCollisions(p, prevX, prevY);
    if (!p.alive) return;

    const h = pixelToHex(p.x, p.y);
    const key = hexKey(h.q, h.r);
    const cell = hexMap.get(key);

    if (!cell) return;

    const cellOwnerObj = cell.owner !== null ? players.find(pl => pl.id === cell.owner) : null;
    const isFriendlyGround = cell.owner === p.id || (cellOwnerObj && isSameTeam(p, cellOwnerObj));

    if (!isFriendlyGround) {
      if (p.trailPoints.length === 0) {
        p.trailPoints.push({ x: prevX, y: prevY });
        p.trailPoints.push({ x: p.x, y: p.y });
      } else {
        const lastPt = p.trailPoints[p.trailPoints.length - 1];
        if (Math.hypot(p.x - lastPt.x, p.y - lastPt.y) >= 8) {
          p.trailPoints.push({ x: p.x, y: p.y });
        }
      }
    }

    if (key !== p.lastHexKey) {
      p.lastHexKey = key;

      if (isFriendlyGround) {
        if (p.trailHexes.length > 0) {
          captureTerritory(p);
          if (p.isBot) {
            p.botMaxTrail = 7 + Math.floor(Math.random() * 8);
          }
        }
      } else {
        if (cell.trail !== p.id) {
          cell.trail = p.id;
          p.trailHexes.push(key);
        }
      }
    }
  });

  if (gameMode !== 'ctf') {
    const tileCounts = new Map();
    players.forEach(p => tileCounts.set(p.id, 0));
    hexMap.forEach(c => {
      if (c.owner !== null) {
        tileCounts.set(c.owner, (tileCounts.get(c.owner) || 0) + 1);
      }
    });

    if (gameMode === 'teams') {
      const teamTiles = {};
      players.forEach(p => {
        teamTiles[p.team] = (teamTiles[p.team] || 0) + (tileCounts.get(p.id) || 0);
      });
      for (const [teamId, count] of Object.entries(teamTiles)) {
        const pct = (count / totalTiles) * 100;
        if (pct >= WIN_TERRITORY_PCT) {
          endGame(Number(teamId) === human.team, pct);
          break;
        }
      }
    } else if (gameMode === 'weak_alliance' && weakAllies.length === 2) {
      const allyTiles = (tileCounts.get(weakAllies[0]) || 0) + (tileCounts.get(weakAllies[1]) || 0);
      const allyPct = (allyTiles / totalTiles) * 100;
      if (allyPct >= WIN_TERRITORY_PCT) {
        endGame(weakAllies.includes(human.id), allyPct);
      } else {
        for (const p of players) {
          const pct = ((tileCounts.get(p.id) || 0) / totalTiles) * 100;
          if (pct >= WIN_TERRITORY_PCT) {
            endGame(p.id === human.id, pct);
            break;
          }
        }
      }
    } else {
      for (const p of players) {
        const pct = ((tileCounts.get(p.id) || 0) / totalTiles) * 100;
        if (pct >= WIN_TERRITORY_PCT) {
          endGame(p.id === human.id, pct);
          break;
        }
      }
    }
  }

  updateHUD(humanPct, players.filter(p => p.alive).length);
}

function endGame(won, pct) {
  gameState = 'ended';
  document.getElementById('endScreen').classList.remove('hidden');
  document.getElementById('endTitle').innerText = won ? '¡VICTORIA!' : 'DERROTA';
  document.getElementById('endTitle').style.color = won ? '#06d6a0' : '#ff4d6d';

  if (gameMode === 'ctf') {
    document.getElementById('endStats').innerText = `Marcador Final — Equipo Cian: ${teamScores[0]} | Equipo Rojo: ${teamScores[1]}`;
  } else {
    document.getElementById('endStats').innerText = `El ganador alcanzó el ${pct.toFixed(1)}% del territorio (Meta: ${WIN_TERRITORY_PCT}%).`;
  }
}

function updateHUD(humanPct, aliveCount) {
  document.getElementById('hudTerritory').innerText = `Territorio: ${humanPct.toFixed(1)}% / ${WIN_TERRITORY_PCT}%`;
  let speedLabel = difficulty < 1.15 ? 'Muy lento' : (difficulty < 1.6 ? 'Moderado' : 'Intenso');
  document.getElementById('hudDiff').innerText = `Dificultad dinámica: ${difficulty.toFixed(2)}x (${speedLabel})`;
  document.getElementById('hudAlive').innerText = `Jugadores vivos: ${aliveCount}`;

  const modeBadge = document.getElementById('hudModeInfo');
  if (gameMode === 'weak_alliance') {
    if (weakAllies.length === 2) {
      const n1 = players[weakAllies[0]].name;
      const n2 = players[weakAllies[1]].name;
      modeBadge.style.color = '#06d6a0';
      modeBadge.innerText = `🤝 Alianza Débil activa (${Math.ceil(weakAllianceDuration)}s): ${n1} + ${n2}`;
    } else if (weakAllianceCooldown > 0) {
      modeBadge.style.color = '#ffd166';
      modeBadge.innerText = `⏳ Próxima Alianza Débil en: ${formatTime(weakAllianceCooldown)}`;
    } else {
      modeBadge.style.color = '#00f2fe';
      modeBadge.innerText = `🤝 Alianza Débil lista para activarse`;
    }
  } else if (gameMode === 'ctf') {
    modeBadge.style.color = '#00f2fe';
    modeBadge.innerText = `🚩 Banderas (Meta: ${WIN_CAPTURES}) — Cian: ${teamScores[0]} | Rojo: ${teamScores[1]}`;
  }

  const counts = players.map(p => {
    let c = 0;
    hexMap.forEach(cell => { if (cell.owner === p.id) c++; });
    const isWeakAlly = gameMode === 'weak_alliance' && weakAllies.includes(p.id);
    const hasFlag = gameMode === 'ctf' && flags.some(f => f.carrierId === p.id);
    return { ...p, pct: (c / hexMap.size) * 100, isWeakAlly, hasFlag };
  }).sort((a, b) => b.pct - a.pct);

  const lb = document.getElementById('lbList');
  lb.innerHTML = counts.map(p => `<div class="lb-row" style="color:${p.alive ? p.color : '#64748b'}; text-decoration:${p.alive ? 'none' : 'line-through'}"> <span>${p.hasFlag ? '🚩 ' : ''}${p.isWeakAlly ? '🤝 ' : ''}${p.name}</span> <span>${p.pct.toFixed(1)}%</span> </div>`).join('');
}

function drawHex(x, y, radius, fill, stroke) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const px = x + radius * Math.cos(angle);
    const py = y + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function drawFlag(x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-6, 12);
  ctx.lineTo(-6, -14);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-6, -14);
  ctx.lineTo(14, -7);
  ctx.lineTo(-6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function draw() {
  ctx.fillStyle = '#0f111a';
  ctx.fillRect(0, 0, width, height);

  const camTarget = players[0] || { x: 0, y: 0 };
  ctx.save();
  ctx.translate(width / 2 - camTarget.x, height / 2 - camTarget.y);

  hexMap.forEach(cell => {
    const pos = hexToPixel(cell.q, cell.r);
    if (Math.abs(pos.x - camTarget.x) > width * 0.65 || Math.abs(pos.y - camTarget.y) > height * 0.65) return;

    let fill = '#181c2c';
    if (cell.owner !== null) {
      const owner = players[cell.owner];
      if (owner) fill = owner.color + '88';
    }
    if (cell.trail !== null) {
      const tOwner = players[cell.trail];
      if (tOwner) fill = tOwner.color + '55';
    }
    drawHex(pos.x, pos.y, HEX_RADIUS - 0.8, fill, '#232942');
  });

  players.forEach(p => {
    if (!p.alive || p.trailPoints.length === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p.trailPoints[0].x, p.trailPoints[0].y);
    for (let i = 1; i < p.trailPoints.length; i++) {
      ctx.lineTo(p.trailPoints[i].x, p.trailPoints[i].y);
    }
    ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = p.color;
    ctx.lineWidth = HEX_RADIUS * 0.65;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  });

  if (gameMode === 'ctf') {
    flags.forEach(f => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(f.homeX, f.homeY, HEX_RADIUS * 2.0, 0, Math.PI * 2);
      ctx.fillStyle = f.color + '22';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = f.color;
      ctx.stroke();
      ctx.restore();
    });
  }

  if (gameMode === 'weak_alliance' && weakAllies.length === 2) {
    const p1 = players[weakAllies[0]];
    const p2 = players[weakAllies[1]];
    if (p1 && p2 && p1.alive && p2.alive) {
      ctx.save();
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = 'rgba(6, 214, 160, 0.5)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  players.forEach(p => {
    if (!p.alive) return;
    ctx.beginPath();
    ctx.arc(p.x, p.y, HEX_RADIUS * 0.68, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  });

  if (gameMode === 'ctf') {
    flags.forEach(f => {
      drawFlag(f.x, f.y - (f.carrierId !== null ? 18 : 0), f.color);
    });
  }

  ctx.restore();

  if (gameState === 'playing' && players[0] && !players[0].alive) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 17, 26, 0.72)';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#00f2fe';
    ctx.font = 'bold 34px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Reapareciendo en ${Math.ceil(players[0].respawnTimer)}s...`, width / 2, height / 2);
    ctx.restore();
  }

  if (gameState === 'playing' || gameState === 'ended') {
    drawMinimap();
  }
}

function drawMinimap() {
  const mapSize = 150;
  const pad = 16;
  const cx = width - mapSize / 2 - pad;
  const cy = height - mapSize / 2 - pad;
  const scale = (mapSize / 2) / (HEX_RADIUS * GRID_RADIUS * 1.65);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, mapSize / 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 17, 26, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#00f2fe';
  ctx.stroke();
  ctx.clip();

  hexMap.forEach(cell => {
    if (cell.owner === null) return;
    const owner = players[cell.owner];
    if (!owner) return;
    const pos = hexToPixel(cell.q, cell.r);
    ctx.fillStyle = owner.color;
    ctx.fillRect(cx + pos.x * scale - 1.5, cy + pos.y * scale - 1.5, 3, 3);
  });

  players.forEach(p => {
    if (!p.alive) return;
    ctx.beginPath();
    ctx.arc(cx + p.x * scale, cy + p.y * scale, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  });

  if (gameMode === 'ctf') {
    flags.forEach(f => {
      ctx.fillStyle = f.color;
      ctx.fillRect(cx + f.x * scale - 4, cy + f.y * scale - 4, 8, 8);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + f.x * scale - 4, cy + f.y * scale - 4, 8, 8);
    });
  }

  ctx.restore();
}

function gameLoop(timestamp) {
  const dt = Math.min(0.05, (timestamp - lastTime) / 1000);
  lastTime = timestamp;

  update(dt);
  draw();

  if (gameState === 'playing') {
    requestAnimationFrame(gameLoop);
  }
}

initGrid();
draw();
