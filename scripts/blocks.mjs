// Draws the contribution graph as falling blocks and saves it as an animated SVG.
// GitHub shows README images without scripts, so the physics is worked out here
// and stored in the picture as CSS keyframes.
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SIZE = 12, PITCH = 15, ROWS = 7;  // block size, block plus gap, days in a week
const SIDE = 24, TOP = 92, BOTTOM = 14; // space around the graph
const GRAVITY = 900, BOUNCE = 0.42;     // px/s², share of speed kept in a bounce
const REST_SPEED = 30;                  // slower than this, a block settles
const FILL = 7.5, HOLD = 4;             // seconds to drop the blocks, then to show the full graph
const CLEAR = 1.75;                     // seconds for the floor to fade from the middle to the sides

// From an empty day to the busiest days
const COLORS = {
  dark: ["#2a2521", "#6b3d1a", "#a8621f", "#e08a2e", "#ffc06a"],
  light: ["#eee8df", "#f6cd98", "#e59d4a", "#b96824", "#74390f"],
};

// Small seeded random generator, so the same day always gives the same picture
const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Drops one week. Blocks are ordered from the bottom up: { release, height, mass }.
// Returns, for each block, every moment its motion changed: { t, y, v, rest }.
function dropColumn(blocks) {
  const b = blocks.map((o) => ({ ...o, y: o.height, v: 0, rest: false, log: [{ t: 0, y: o.height, v: 0, rest: true }] }));
  let t = 0, active = 0;
  const gap = (i) => b[i].y - (i ? b[i - 1].y + PITCH : 0);

  while (true) {
    // Find what happens next: a new block or a collision
    let dt = active < b.length ? Math.max(0, b[active].release - t) : Infinity;
    for (let i = 0; i < active; i++) {
      if (b[i].rest) continue;
      const g = Math.max(0, gap(i));
      if (!i || b[i - 1].rest) dt = Math.min(dt, (b[i].v + Math.sqrt(b[i].v ** 2 + 2 * GRAVITY * g)) / GRAVITY);
      else if (b[i].v - b[i - 1].v < -1e-6) dt = Math.min(dt, g / (b[i - 1].v - b[i].v));
    }
    if (dt === Infinity) break;

    t += dt;
    for (let i = 0; i < active; i++) {
      if (b[i].rest) continue;
      b[i].y += b[i].v * dt - (GRAVITY * dt * dt) / 2;
      b[i].v -= GRAVITY * dt;
    }
    if (active < b.length && b[active].release <= t + 1e-9) {
      b[active].log.push({ t, y: b[active].y, v: 0, rest: false });
      active++;
    }

    // Pass momentum through everything that touches until nothing is pushing in
    const before = b.map((o) => o.v);
    for (let round = 0, busy = true; busy && round < 5000; round++) {
      busy = false;
      for (let i = 0; i < active; i++) {
        if (gap(i) > 1e-6) continue;
        const low = i ? b[i - 1] : { v: 0, mass: Infinity };
        const speed = low.v - b[i].v;
        if (speed < 0.01) continue;
        busy = true;
        const push = (1 + (speed > REST_SPEED ? BOUNCE : 0)) * speed;
        const share = low.mass === Infinity ? 1 : low.mass / (low.mass + b[i].mass);
        b[i].v += push * share;
        if (i) low.v -= push * (1 - share);
      }
    }
    for (let i = 0; i < active; i++) {
      const settled = gap(i) < 1e-6 && Math.abs(b[i].v) < REST_SPEED && (!i || b[i - 1].rest);
      if (settled) { b[i].y = i * PITCH; b[i].v = 0; }
      if (settled !== b[i].rest || (!settled && Math.abs(b[i].v - before[i]) > 0.5)) {
        b[i].rest = settled;
        b[i].log.push({ t, y: b[i].y, v: b[i].v, rest: settled });
      }
    }
  }
  return b.map((o) => o.log);
}

const num = (n, d = 1) => String(+n.toFixed(d));

// Turns a list of motion changes into keyframes. Constant GRAVITYeration is a parabola,
// and a cubic Bezier can follow a parabola exactly, so no accuracy is lost.
function keyframes(name, log, total, home, fallOut) {
  const frames = [];
  const add = (t, p, ease) => {
    const at = num((t / total) * 100, 2);
    if (frames.length && frames.at(-1).at === at) frames.pop();
    frames.push({ at, body: `transform:translateY(${num(home - p)}px)`, ease });
  };
  const arc = (t, p, v, d) => {
    const end = p + v * d - (GRAVITY * d * d) / 2, move = end - p;
    const ease = Math.abs(move) < 0.05 ? "" : `cubic-bezier(.333,${num((v * d) / (3 * move), 3)},.667,${num(1 - (v * d - GRAVITY * d * d) / (3 * move), 3)})`;
    add(t, p, ease);
    return end;
  };
  log.forEach((s, i) => {
    const next = log[i + 1] ?? { t: s.t, y: s.y };
    const d = next.t - s.t;
    if (s.rest || d <= 0) { add(s.t, s.y, ""); if (d > 0) add(next.t, s.y, ""); return; }
    const top = s.v / GRAVITY;
    if (top > 0.004 && top < d - 0.004) arc(s.t + top, arc(s.t, s.y, s.v, top), 0, d - top);
    else arc(s.t, s.y, s.v, d);
    add(next.t, next.y, "");
  });
  // The fall at the end also drifts and turns, in the same movement
  const gone = num(((fallOut.start + fallOut.time) / total) * 100, 2);
  frames.push({ at: num((fallOut.start / total) * 100, 2), body: "transform:translate(0,0) rotate(0)", ease: "cubic-bezier(.333,0,.667,.333)" });
  frames.push({ at: `${gone}%,100`, body: `transform:translate(${num(fallOut.drift)}px,${num((GRAVITY * fallOut.time ** 2) / 2)}px) rotate(${num(fallOut.turn, 0)}deg)` });
  return `@keyframes ${name}{${frames.map((f) => `${f.at}%{${f.body}${f.ease ? `;animation-timing-function:${f.ease}` : ""}}`).join("")}}`;
}

export function draw(weeks, theme) {
  const random = seeded(weeks.length * 1000 + weeks.flat().reduce((a, n) => a + (n ?? 0), 0));
  const palette = COLORS[theme];
  const width = weeks.length * PITCH - (PITCH - SIZE) + SIDE * 2, height = TOP + ROWS * PITCH + BOTTOM;
  const floorY = TOP + ROWS * PITCH;

  // Colour by how busy a day was compared with the other active days
  const active = weeks.flat().filter(Boolean).sort((a, b) => a - b);
  const limits = [0.35, 0.65, 0.88].map((q) => active[Math.floor(active.length * q)]);
  const level = (n) => (n ? 1 + limits.filter((l) => n > l).length : 0);

  const above = ROWS * PITCH + TOP + 4; // hidden just above the picture
  // A block needs this long to fall clear of the next one
  const clear = Math.sqrt((2 * PITCH) / GRAVITY) + 0.01;
  const spaced = (times) => times.map((_, i) => times.slice(0, i + 1).reduce((last, t) => Math.max(t, last + clear), -1));
  const columns = weeks.map((days) => {
    const releases = spaced(Array.from({ length: ROWS }, () => 0.4 + random() * FILL).sort((a, b) => a - b));
    return dropColumn(releases.map((release, k) => ({ release, height: above, mass: 1 + level(days[ROWS - 1 - k]) * 1.2 })));
  });

  // After a pause the floor fades from the middle to both sides. A block falls when the
  // floor under it is gone, or when the block below has dropped far enough to let it go.
  const middle = (weeks.length - 1) / 2, fade = 0.3;
  const open = Math.max(...columns.flat().map((log) => log.at(-1).t)) + HOLD;
  const gone = (c) => open + (Math.abs(c - middle) / middle) * CLEAR;
  const letGo = Math.sqrt(PITCH / GRAVITY);
  const drops = columns.map((column, c) => {
    let t = gone(c) + fade * 0.7;
    return column.map((_, k) => (t += k ? letGo * (0.85 + random() * 0.4) : 0));
  });
  const fallTime = (k) => Math.sqrt((2 * (k * PITCH + BOTTOM + PITCH * 2)) / GRAVITY);
  const total = Math.max(...drops.flat()) + fallTime(ROWS) + 0.5;
  const at = (t) => num((t / total) * 100, 2);

  let css = "", shapes = "", floor = "";
  columns.forEach((column, c) => {
    // Blocks tip towards the gap, so they turn and drift to the middle
    const side = Math.sign(middle - c) || 1, pull = Math.max(-1, Math.min(1, (middle - c) / 6));
    column.forEach((log, k) => {
      const id = `b${c}_${k}`, day = weeks[c][ROWS - 1 - k], y = k * PITCH, start = drops[c][k], fall = fallTime(k);
      const fallOut = { start, time: fall, drift: pull * (16 + random() * 6) * fall, turn: side * (50 + random() * 200) * fall };
      css += keyframes(id, log, total, y, fallOut);
      css += `#${id}{animation-name:${id}}`;
      shapes += `<rect id="${id}" x="${SIDE + c * PITCH}" y="${floorY - y - SIZE}" fill="${palette[level(day)]}"${day == null ? ' fill-opacity=".45"' : ""}/>`;
    });
    css += `@keyframes f${c}{0%{opacity:0}2%,${at(gone(c))}%{opacity:1}${at(gone(c) + fade)}%,100%{opacity:0}}#f${c}{animation-name:f${c}}`;
    floor += `<rect id="f${c}" class="floor" x="${SIDE + c * PITCH - (c ? 2 : 0)}" y="${floorY + 2}" fill="${palette[2]}"/>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><style>rect{width:${SIZE}px;height:${SIZE}px;rx:2.5px;transform-box:fill-box;transform-origin:center;animation:${num(total, 2)}s linear infinite}.floor{width:${PITCH}px;height:2px;rx:0}${css}@media (prefers-reduced-motion:reduce){rect{animation:none!important}}</style>${shapes}${floor}</svg>\n`;
}

export const toWeeks = (calendar) => calendar.weeks.map(({ contributionDays }) => {
  const days = Array(ROWS).fill(null);
  contributionDays.forEach((d) => { days[d.weekday] = d.contributionCount; });
  return days;
});

async function fetchCalendar(login, token) {
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{weeks{contributionDays{weekday contributionCount}}}}}}`;
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { login } }),
  });
  const result = await response.json();
  if (!response.ok || result.errors) throw new Error(`GitHub said ${response.status}: ${JSON.stringify(result.errors ?? result.message)}`);
  return result.data.user.contributionsCollection.contributionCalendar;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const weeks = toWeeks(await fetchCalendar(process.env.GITHUB_REPOSITORY_OWNER, process.env.GITHUB_TOKEN));
  mkdirSync("dist", { recursive: true });
  for (const theme of Object.keys(COLORS)) writeFileSync(`dist/blocks-${theme}.svg`, draw(weeks, theme));
  console.log(`Drew ${weeks.length} weeks`);
}
