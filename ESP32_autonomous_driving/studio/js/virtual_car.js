// 가상 자동차: 동키카 기본 코스 위를 달리는 자동차와 카메라를 흉내 낸다. 길이 단위는 cm
import { PAPER, OUTER, INNER, MIDDLE } from './track.js';

const WIDTH = 320, HEIGHT = 240;
const WORLD = { width: 184, height: 219, scale: 6 };
const LINE = 1.9; // 검은 줄 너비
const CAMERA = { height: 14, down: 30 * Math.PI / 180, view: 64 * Math.PI / 180, ahead: 8 };
const TOP_SPEED = 32, TURN = 24; // 바퀴가 가장 빠를 때의 속도, 좌우 바퀴 사이의 유효 거리

// 길 가운데를 촘촘하게 이은 점
export const ROUTE = MIDDLE.flatMap(([x, y], i) => {
  const [nx, ny] = MIDDLE[(i + 1) % MIDDLE.length];
  return [0, 0.25, 0.5, 0.75].map((t) => [x + (nx - x) * t, y + (ny - y) * t]);
});

function drawLines(paper, color) {
  paper.strokeStyle = color;
  paper.lineWidth = LINE;
  paper.lineJoin = 'round';
  for (const points of [OUTER, INNER]) {
    paper.beginPath();
    for (const [x, y] of points) paper.lineTo(x, y);
    paper.closePath();
    paper.stroke();
  }
}

let ground = null, rays = null;

// 위에서 본 바닥: 나무색 바닥에 놓인 흰 종이와 검은 줄
function makeGround() {
  const { width, height, scale } = WORLD, canvas = new OffscreenCanvas(width * scale, height * scale);
  const paper = canvas.getContext('2d', { willReadFrequently: true });
  paper.scale(scale, scale);
  for (let y = 0; y < height; y += 0.5) { // 나뭇결
    const light = Math.random() * 14 - 7;
    paper.fillStyle = `rgb(${165 + light} ${150 + light} ${124 + light})`;
    paper.fillRect(0, y, width, 0.6);
  }
  paper.fillStyle = 'rgb(220 224 222)';
  paper.fillRect(...PAPER);
  drawLines(paper, 'rgb(28 28 28)');
  return paper.getImageData(0, 0, canvas.width, canvas.height).data;
}

// 카메라의 점마다 바닥의 어디를 보는지, 얼마나 밝은지 미리 계산해 둔다
function makeRays() {
  const focus = WIDTH / 2 / Math.tan(CAMERA.view / 2), cos = Math.cos(CAMERA.down), sin = Math.sin(CAMERA.down);
  const ahead = new Float32Array(WIDTH * HEIGHT), side = new Float32Array(WIDTH * HEIGHT), light = new Float32Array(WIDTH * HEIGHT);
  for (let y = 0, i = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++, i++) {
      const u = (x - WIDTH / 2 + 0.5) / focus, v = (y - HEIGHT / 2 + 0.5) / focus, fall = sin + v * cos;
      const far = fall > 0.03 ? CAMERA.height / fall : 1e4;
      ahead[i] = CAMERA.ahead + far * (cos - v * sin);
      side[i] = far * u;
      light[i] = Math.max(1.06 - 0.35 * (u * u + v * v) - Math.min(far / 900, 0.35), 0.3);
    }
  }
  return { ahead, side, light };
}
const NOISE = Int8Array.from({ length: 8191 }, () => (Math.random() + Math.random() - 1) * 14);

export class VirtualCar {
  constructor(link) {
    this.link = link;
    this.timer = 0;
    this.left = this.right = this.goLeft = this.goRight = 0; // 바퀴의 지금 속도와 목표 속도 (-1 ~ 1)
    this.at = 0;
    this.reset();
  }

  reset() {
    const [x, y] = ROUTE[0], [nx, ny] = ROUTE[6];
    Object.assign(this, { x, y, angle: Math.atan2(ny - y, nx - x), left: 0, right: 0 });
  }

  open(ready) {
    ground ??= makeGround();
    rays ??= makeRays();
    let last = performance.now();
    return new Promise((done, fail) => {
      this.fail = () => fail(new Error('닫음'));
      this.timer = setInterval(() => {
        const now = performance.now();
        this.move(Math.min((now - last) / 1000, 0.25), now);
        last = now;
        ready();
        const photo = this.look(); // 실제 카메라처럼 찍은 사진은 한 박자 늦게 도착한다
        if (this.photo) this.link.arrive(this.photo);
        this.photo = photo;
      }, 50);
    });
  }

  close() { clearInterval(this.timer); this.fail?.(); }

  // 펌웨어(motor_control.ino)와 같은 명령
  send(command) {
    this.at = performance.now();
    const [way, power, x, y] = command.split(',');
    const go = (left, right) => { this.goLeft = left; this.goRight = right; };
    if (x !== undefined && y !== undefined) {
      const wheel = (v) => Math.max(-1, Math.min(1, v));
      let a = Number(x) / 100;
      const b = Number(y) / 100;
      if (b < 0 && a) a -= 2 * a * Math.min(Math.abs(b), Math.abs(a)) / Math.abs(a);
      go(wheel(b + a), wheel(b - a));
      return;
    }
    const speed = Math.min((Number(power ?? 420) + 26) / 793, 1); // 바퀴가 돌기 시작하는 힘(230)은 뺀다
    const kind = { fwd: 'F', back: 'B', left: 'L', right: 'R' }[way] ?? way;
    if (kind === 'F') go(speed, speed);
    else if (kind === 'B') go(-speed, -speed);
    else if (kind === 'L') go(-speed * 0.8, speed * 0.8);
    else if (kind === 'R') go(speed * 0.8, -speed * 0.8);
    else go(0, 0);
  }

  move(seconds, now) {
    if (now - this.at > 500) this.goLeft = this.goRight = 0; // 명령이 끊기면 선다
    for (let rest = seconds; rest > 0; rest -= 0.01) {
      const t = Math.min(rest, 0.01), change = t * 5;
      for (const [name, goal] of [['left', this.goLeft], ['right', this.goRight]]) this[name] += Math.max(-change, Math.min(change, goal - this[name]));
      const speed = (this.left + this.right) / 2 * TOP_SPEED;
      this.angle += (this.left - this.right) * TOP_SPEED / TURN * t;
      this.x += Math.cos(this.angle) * speed * t;
      this.y += Math.sin(this.angle) * speed * t;
    }
    this.x = Math.max(5, Math.min(WORLD.width - 5, this.x));
    this.y = Math.max(5, Math.min(WORLD.height - 5, this.y));
  }

  // 길 가운데에서 벗어난 거리
  get off() { return Math.sqrt(Math.min(...ROUTE.map(([x, y]) => (x - this.x) ** 2 + (y - this.y) ** 2))); }

  // 실제 카메라처럼 거꾸로 달려 있어 위아래·좌우가 뒤집힌 사진이 나온다
  look() {
    const { width, height, scale } = WORLD, { ahead, side, light } = rays;
    const across = width * scale, down = height * scale, fx = Math.cos(this.angle) * scale, fy = Math.sin(this.angle) * scale;
    const x0 = this.x * scale, y0 = this.y * scale, pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4), size = WIDTH * HEIGHT;
    let noise = Math.floor(Math.random() * NOISE.length);
    for (let i = 0; i < size; i++) {
      const x = (x0 + fx * ahead[i] - fy * side[i]) | 0, y = (y0 + fy * ahead[i] + fx * side[i]) | 0;
      if (++noise >= NOISE.length) noise = 0;
      const from = (Math.min(Math.max(y, 0), down - 1) * across + Math.min(Math.max(x, 0), across - 1)) * 4, to = (size - 1 - i) * 4;
      pixels[to] = ground[from] * light[i] + NOISE[noise];
      pixels[to + 1] = ground[from + 1] * light[i] + NOISE[noise];
      pixels[to + 2] = ground[from + 2] * light[i] + NOISE[noise];
      pixels[to + 3] = 255;
    }
    return { pixels, width: WIDTH, height: HEIGHT };
  }
}

// 위에서 본 작은 지도. colors: { floor, paper, line, soft, accent } (화면 테마의 색)
export function drawMap(canvas, car, colors) {
  const ratio = devicePixelRatio || 1, width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
  const paper = canvas.getContext('2d'), [left, top, wide, high] = PAPER, scale = Math.min(canvas.width / wide, canvas.height / high);
  paper.setTransform(1, 0, 0, 1, 0, 0);
  paper.fillStyle = colors.floor; // 바닥
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.setTransform(scale, 0, 0, scale, canvas.width / 2 - (left + wide / 2) * scale, canvas.height / 2 - (top + high / 2) * scale);
  paper.fillStyle = colors.paper;
  paper.fillRect(...PAPER);
  drawLines(paper, colors.line);
  const [[x, y], [nx, ny]] = [ROUTE[0], ROUTE[6]], at = car ?? { x, y, angle: Math.atan2(ny - y, nx - x) };
  paper.translate(at.x, at.y);
  paper.rotate(at.angle);
  paper.fillStyle = car ? colors.accent : colors.soft;
  paper.beginPath();
  paper.moveTo(7, 0);
  paper.lineTo(-5, 5);
  paper.lineTo(-3, 0);
  paper.lineTo(-5, -5);
  paper.closePath();
  paper.fill();
}
