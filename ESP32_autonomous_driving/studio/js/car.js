// 자동차 연결: 카메라 사진 받기(MJPEG)와 조종 명령 보내기
import { cfg, settings } from './settings.js';
import { VirtualCar } from './virtual_car.js';

const HOLD = 400;     // 이 시간 동안 새 명령이 없으면 스스로 세움 (펌웨어는 500 ms)
const REPEAT = 150;   // 같은 명령을 다시 보내는 간격
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export function checkAddress(ip) {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)?.slice(1).map(Number);
  if (!parts || parts.some((n) => n > 255)) return '카메라 주소는 192.168.0.60처럼 숫자 네 개로 입력하세요.';
  const [a, b] = parts;
  if (a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32)) return '';
  return '집이나 학교 안에서 쓰는 주소(192.168., 10., 172.16~31.)만 연결할 수 있습니다.';
}

export async function permission() { // 'granted', 'prompt', 'denied' 또는 알 수 없음('')
  for (const name of ['local-network-access', 'local-network']) {
    try { return (await navigator.permissions.query({ name })).state; } catch { /* 이 브라우저에는 없는 이름 */ }
  }
  return '';
}

// ---------------------------------------------------------
// 사진 흐름에서 가장 최근 사진만 꺼내기
// ---------------------------------------------------------
export class PhotoReader {
  buffer = new Uint8Array(65536);
  size = 0;

  add(bytes) {
    if (this.size + bytes.length > this.buffer.length) {
      const bigger = new Uint8Array(Math.max(this.buffer.length * 2, this.size + bytes.length));
      bigger.set(this.buffer.subarray(0, this.size));
      this.buffer = bigger;
    }
    this.buffer.set(bytes, this.size);
    this.size += bytes.length;
  }

  // 다 받은 사진 가운데 마지막 것과 받은 장수
  take() {
    let at = 0, photo = null, count = 0;
    for (;;) {
      const head = new TextDecoder('latin1').decode(this.buffer.subarray(at, Math.min(at + 300, this.size)));
      const found = /Content-Length: *(\d+)\r\n\r\n/i.exec(head);
      if (!found) break;
      const start = at + found.index + found[0].length, end = start + Number(found[1]);
      if (end > this.size) break;
      photo = this.buffer.slice(start, end);
      count++;
      at = end;
    }
    if (at) { this.buffer.copyWithin(0, at, this.size); this.size -= at; }
    if (this.size > 1 << 20) this.size = 0; // 알 수 없는 내용이 쌓이면 버림
    return [photo, count];
  }
}

// ---------------------------------------------------------
// 실제 자동차 한 대와의 연결
// ---------------------------------------------------------
class RealCar {
  constructor(ip, link) {
    Object.assign(this, { ip, link, closed: new AbortController(), busy: false, sent: '', at: 0, stops: 0 });
  }

  ask(path, ms) {
    return fetch(`http://${this.ip}${path}`, { cache: 'no-store', signal: AbortSignal.any([this.closed.signal, AbortSignal.timeout(ms)]) });
  }

  // 사진을 받는 동안 돌아오지 않는다. 끊기면 오류를 낸다.
  async open(ready) {
    const state = await permission();
    const ms = state === 'granted' ? 5000 : 60000; // 허용 창에 답할 시간
    this.link.say(state === 'prompt' ? '브라우저가 주변 기기 접근을 물으면 [허용]을 누르세요.' : '');
    // PC용·단독 주행용 펌웨어와 같은 방향의 사진을 받는다. 뒤집기는 설정으로 한다
    for (const [name, value] of [['hmirror', 1], ['vflip', 0]]) await this.ask(`/setting?var=${name}&val=${value}`, ms);
    const stop = new AbortController();
    let late = setTimeout(() => stop.abort(), 8000);
    try {
      const reply = await fetch(`http://${this.ip}:81/stream`, { cache: 'no-store', signal: AbortSignal.any([this.closed.signal, stop.signal]) });
      const from = reply.body.getReader(), photos = new PhotoReader();
      for (;;) {
        const { done, value } = await from.read();
        if (done) throw new Error('카메라가 연결을 끊었습니다.');
        photos.add(value);
        const [photo, count] = photos.take();
        if (!photo) continue;
        clearTimeout(late);
        late = setTimeout(() => stop.abort(), 4000); // 4초 동안 사진이 없으면 다시 연결
        ready();
        this.link.arrive({ jpeg: photo.buffer }, count);
      }
    } finally {
      clearTimeout(late);
      stop.abort();
    }
  }

  // 앞 명령의 대답을 기다렸다 보내고, 정지만은 바로 보낸다
  async send(command) {
    const stop = command === 'stop';
    if (stop && this.sent === 'stop' && this.stops >= 3 && performance.now() - this.at < 1000) return;
    if (this.busy && !(stop && this.sent !== 'stop')) return;
    if (command === this.sent && performance.now() - this.at < REPEAT) return;
    this.stops = stop ? (this.sent === 'stop' ? this.stops : 0) : 0;
    this.sent = command;
    this.at = performance.now();
    this.busy = true;
    try {
      await this.ask(`/action?go=${encodeURIComponent(command).replaceAll('%2C', ',')}`, 1000);
      if (stop) this.stops++;
    } catch { /* 다음 차례에 다시 보냄 */ } finally { this.busy = false; }
  }

  close() {
    this.closed.abort();
    // 닫은 뒤에도 정지 명령은 끝까지 보낸다
    const halt = () => fetch(`http://${this.ip}/action?go=stop`, { keepalive: true, cache: 'no-store', signal: AbortSignal.timeout(1500) }).catch(() => {});
    if (this.sent) { halt(); setTimeout(halt, 200); }
  }
}

// ---------------------------------------------------------
// 실습이 쓰는 연결. 끊기면 다시 연결하고, 주소를 바꾸면 새로 연결한다
// 알림(change): state는 'off', 'connecting', 'connected', 'failed'
// ---------------------------------------------------------
class Link extends EventTarget {
  state = 'off';
  message = '';
  fps = 0;
  running = false;
  car = null;
  #photo = null; #wanted = []; #count = 0; #since = 0; #command = ''; #at = 0; #round = 0; #timer = 0; #release = null; #ready = []; #asking = Promise.resolve(); #held = Promise.resolve();

  constructor() {
    super();
    settings.addEventListener('change', ({ detail }) => {
      if (this.running && detail.some((k) => k === 'ip' || k === 'car_type')) this.restart();
    });
    addEventListener('pagehide', () => this.stop());
  }

  get virtual() { return this.car instanceof VirtualCar ? this.car : null; }

  set(state, message = '') {
    this.state = state;
    this.message = message;
    if (state !== 'connected') this.fps = 0;
    this.dispatchEvent(new Event('change'));
  }

  say(message) { if (this.state === 'connecting') this.set('connecting', message || this.message); }

  connect() { // 처음 연결될 때까지 기다린다
    if (!this.running) this.start();
    return this.state === 'connected' ? Promise.resolve() : new Promise((done) => this.#ready.push(done));
  }

  start() {
    this.running = true;
    this.#timer = setInterval(() => this.#tick(), 30);
    this.#since = performance.now();
    this.restart();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.#timer);
    this.#round++;
    this.#close();
    this.#release?.();
    this.#release = null;
    this.#photo = null;
    this.#wanted = [];
    this.#ready = [];
    this.#command = '';
    this.set('off');
  }

  restart() {
    const round = ++this.#round;
    this.#close();
    this.#photo = null;
    this.#command = '';
    this.dispatchEvent(new Event('restart'));
    this.#keep(round);
  }

  #close() {
    this.car?.close();
    this.car = null;
  }

  async #keep(round) {
    const mine = () => this.running && round === this.#round;
    while (mine()) {
      const real = cfg.car_type === 'real', ip = cfg.ip;
      this.set('connecting', real ? `${ip}에 연결하는 중` : '가상 자동차를 준비하는 중');
      let problem = real ? checkAddress(ip) : '';
      if (!problem && real && typeof AbortSignal.any !== 'function') problem = '이 브라우저 판으로는 자동차에 연결할 수 없습니다.\n브라우저를 최신으로 업데이트하세요.';
      if (!problem && real && !(await this.#alone())) problem = '다른 탭에서 자동차를 사용하고 있습니다. 그 탭의 실습을 멈추세요.';
      if (!mine()) return;
      if (!problem) {
        const car = this.car = real ? new RealCar(ip, this) : new VirtualCar(this);
        let was = false;
        try {
          await car.open(() => {
            if (was || !mine()) return;
            was = true;
            this.set('connected');
            this.#ready.splice(0).forEach((done) => done());
          });
        } catch { /* 아래에서 안내 */ }
        car.close();
        if (!mine()) return;
        this.car = null;
        this.#photo = null;
        problem = was ? '연결이 끊겼습니다.\n자동차 전원과 와이파이를 확인하세요.'
          : await this.#blocked(ip);
      }
      if (!mine()) return;
      this.set('failed', problem);
      await wait(3000);
    }
  }

  // 연결하지 못한 까닭
  async #blocked(ip) {
    const state = await permission();
    if (state === 'denied') return '브라우저가 자동차 연결을 막았습니다.\n주소 표시줄 왼쪽 아이콘을 누르고 「로컬 네트워크 액세스」를 허용하세요.';
    if (!state && location.protocol === 'https:') return `${ip}에 연결할 수 없습니다.\n이 브라우저 판은 자동차(로컬 네트워크) 연결을 지원하지 않을 수 있습니다.\n브라우저를 최신으로 업데이트하세요.`;
    return `${ip}에 연결할 수 없습니다.\n자동차 전원과 와이파이, ESP32-CAM의 웹용 펌웨어를 확인하세요.\n주소가 다르면 설정에서 바꾸세요.`;
  }

  // 카메라는 한 번에 한 곳에만 사진을 보내므로 탭 하나만 쓰게 한다.
  // 이 탭의 요청은 차례로: 멈춘 직후 다시 실행해도 앞 요청·앞 잠금과 겹치지 않게
  #alone() {
    const job = this.#asking.then(() => this.#lock());
    this.#asking = job.catch(() => {});
    return job;
  }

  async #lock() {
    if (!navigator.locks || this.#release) return true;
    await Promise.race([this.#held, wait(2000)]); // 이 탭이 방금 놓은 잠금이 다 풀릴 때까지
    if (this.#release) return true;
    for (let i = 0; i < 4; i++) { // 다른 탭이 놓아줄 때까지 잠깐 기다림
      const got = await new Promise((done) => {
        this.#held = navigator.locks.request('ai_driving_car', { ifAvailable: true }, (lock) => {
          if (!lock) return done(false);
          return new Promise((release) => { this.#release = release; done(true); });
        }).catch(() => done(true));
      });
      if (got) { if (!this.running) { this.#release?.(); this.#release = null; } return true; }
      await wait(150);
    }
    return false;
  }

  // 사진이 오면 기다리는 쪽에 바로 주고, 아니면 가장 최근 것만 남긴다
  arrive(photo, count = 1) {
    this.#count += count;
    const next = this.#wanted.shift();
    if (next) next(photo); else this.#photo = photo;
  }

  photo() {
    const photo = this.#photo;
    this.#photo = null;
    return photo ? Promise.resolve(photo) : new Promise((done) => this.#wanted.push(done));
  }

  send(command) {
    this.#command = command;
    this.#at = performance.now();
    if (this.state === 'connected') this.car?.send(command);
  }

  halt() { if (this.#command && this.#command !== 'stop') this.send('stop'); }

  #tick() {
    const now = performance.now();
    if (now - this.#since >= 1000) {
      this.fps = this.#count * 1000 / (now - this.#since);
      this.#count = 0;
      this.#since = now;
      this.dispatchEvent(new Event('speed'));
    }
    if (this.state !== 'connected' || !this.#command) return;
    this.car?.send(now - this.#at > HOLD ? 'stop' : this.#command);
  }
}

export const link = new Link();
