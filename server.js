const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const wss = new WebSocket.Server({ port: PORT });

const players = new Map();
let nextId = 1;

// Sumber otoritatif tunggal untuk zombie & peti loot di dunia
const zombies = [];
for (let i = 0; i < 24; i++) {
  const big = i % 8 === 7;
  zombies.push({
    id: 'z' + i,
    x: (Math.random() - 0.5) * 180 + 20,
    z: (Math.random() - 0.5) * 180 + 20,
    yaw: Math.random() * Math.PI * 2,
    hp: big ? 150 : 60,
    maxHp: big ? 150 : 60,
    big,
    dead: false
  });
}

const loots = [];
for (let i = 0; i < 16; i++) {
  loots.push({
    id: 'l' + i,
    x: (Math.random() - 0.5) * 180 + 20,
    z: (Math.random() - 0.5) * 180 + 20,
    taken: false
  });
}

function respawnZombie(z) {
  const angle = Math.random() * Math.PI * 2;
  const dist = 25 + Math.random() * 55;
  z.x = Math.max(-150, Math.min(280, Math.cos(angle) * dist + 20));
  z.z = Math.max(-150, Math.min(150, Math.sin(angle) * dist + 20));
  z.yaw = Math.random() * Math.PI * 2;
  z.hp = z.maxHp;
  z.dead = false;
}

function broadcast(data, exceptWs = null) {
  const msg = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client !== exceptWs && client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
}

// Loop simulasi zombie di server setiap 100ms
setInterval(() => {
  if (wss.clients.size === 0) return;
  const activePlayers = Array.from(players.values()).filter(p => !p.dead);

  for (const z of zombies) {
    if (z.dead) continue;
    let nearest = null;
    let bestD = 20;
    for (const p of activePlayers) {
      const d = Math.hypot(p.x - z.x, p.z - z.z);
      if (d < bestD) {
        bestD = d;
        nearest = p;
      }
    }
    const speed = z.big ? 1.5 : 2.3;
    if (nearest && bestD > 1.2) {
      const dx = nearest.x - z.x;
      const dz = nearest.z - z.z;
      z.yaw = Math.atan2(dx, dz);
      z.x += (dx / bestD) * speed * 0.1;
      z.z += (dz / bestD) * speed * 0.1;
    } else {
      z.yaw += (Math.random() - 0.5) * 0.4;
      z.x += Math.sin(z.yaw) * speed * 0.03;
      z.z += Math.cos(z.yaw) * speed * 0.03;
    }
  }

  broadcast({
    type: 'world',
    zombies,
    loots
  });
}, 100);

wss.on('connection', (ws) => {
  const id = 'p' + (nextId++);
  players.set(id, {
    id,
    name: 'Pemain_' + id.slice(1),
    x: 24,
    z: 26,
    yaw: 0,
    hp: 100,
    wp: 0,
    drive: false,
    dead: false
  });

  const existing = [];
  for (const [k, v] of players.entries()) {
    if (k !== id) existing.push(v);
  }
  ws.send(JSON.stringify({
    type: 'init',
    id,
    players: existing,
    zombies,
    loots
  }));

  broadcast({ type: 'join', player: players.get(id) }, ws);

  ws.on('message', (raw) => {
    let pkt;
    try {
      pkt = JSON.parse(raw.toString());
    } catch (_) {
      return;
    }
    const p = players.get(id);
    if (!p) return;

    if (pkt.type === 'state') {
      if (typeof pkt.x === 'number') p.x = pkt.x;
      if (typeof pkt.z === 'number') p.z = pkt.z;
      if (typeof pkt.yaw === 'number') p.yaw = pkt.yaw;
      if (typeof pkt.hp === 'number') p.hp = pkt.hp;
      if (typeof pkt.wp === 'number') p.wp = pkt.wp;
      if (typeof pkt.drive === 'boolean') p.drive = pkt.drive;
      if (typeof pkt.dead === 'boolean') p.dead = pkt.dead;
      if (typeof pkt.name === 'string' && pkt.name.trim()) {
        p.name = pkt.name.trim().slice(0, 16);
      }
      broadcast({ type: 'state', player: p }, ws);
    } else if (pkt.type === 'hitZombie') {
      const z = zombies.find(item => item.id === pkt.zId);
      if (z && !z.dead && typeof pkt.dmg === 'number' && pkt.dmg > 0) {
        z.hp -= pkt.dmg;
        if (z.hp <= 0) {
          z.hp = 0;
          z.dead = true;
          broadcast({ type: 'zombieKilled', zId: z.id, by: id });
          setTimeout(() => {
            respawnZombie(z);
            broadcast({ type: 'zombieRespawn', zombie: z });
          }, 3000);
        }
      }
    } else if (pkt.type === 'takeLoot') {
      const l = loots.find(item => item.id === pkt.lId);
      if (l && !l.taken) {
        l.taken = true;
        broadcast({ type: 'lootTaken', lId: l.id, by: id });
        setTimeout(() => {
          l.taken = false;
          broadcast({ type: 'lootRespawn', loot: l });
        }, 15000);
      }
    } else if (pkt.type === 'shoot') {
      broadcast({
        type: 'shoot',
        id,
        x: p.x,
        z: p.z,
        yaw: p.yaw,
        wp: p.wp
      }, ws);
    } else if (pkt.type === 'chat') {
      if (typeof pkt.text === 'string' && pkt.text.trim()) {
        broadcast({
          type: 'chat',
          name: p.name,
          text: pkt.text.trim().slice(0, 80)
        });
      }
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ type: 'leave', id });
  });
});

console.log('Malam Mayat 3D Sync Server berjalan di port ' + PORT);
