// 실습 화면: 조종(사진 모으기 포함), 자율주행, 학습
import { cfg, settings } from './settings.js';
import { DIRECTIONS, total } from './store.js';
import { link } from './car.js';
import { runner } from './runner.js';
import { drawMap } from './virtual_car.js';
import { matchMask } from './library.js';
import { h, s, icon, button, link as linkButton, equal, row, css, toast, VideoView, ResultBars, Joystick, LineChart, duration } from './ui.js';

const KEYS = { KeyW: 0, ArrowUp: 0, KeyD: 1, ArrowRight: 1, KeyA: 2, ArrowLeft: 2, Space: 3, KeyS: 4, ArrowDown: 4 };
const typing = (node) => node?.closest?.('textarea, select, .CodeMirror, input:not([type=checkbox]):not([type=range])');
const running = () => runner.state !== 'idle';

// ---------------------------------------------------------
// 카메라와 자동차가 있는 화면
// ---------------------------------------------------------
class CarScreen {
  constructor(work) {
    this.work = work;
    this.closing = new AbortController();
    this.status = '';
    this.ms = 0;
    this.video = new VideoView();
    this.dot = h('i.dot');
    this.state = h('span.headline');
    this.info = h('span.info');
    this.node = h('section.stage', { 'aria-label': work.title }, h('div.state', { role: 'status' }, this.dot, this.state, this.info), this.video.node);
    const on = (target, name, work2) => target.addEventListener(name, work2, { signal: this.closing.signal });
    on(link, 'change', () => this.refresh());
    on(link, 'speed', () => this.showInfo());
    on(link, 'restart', () => this.carChanged());
    on(runner, 'state', () => this.refresh());
    on(settings, 'change', () => this.refresh());
    on(window, 'keydown', (e) => this.key(e, true));
    on(window, 'keyup', (e) => this.key(e, false));
    on(window, 'blur', () => this.letGo());
    on(document, 'visibilitychange', () => { if (document.hidden) this.hidden(); });
  }

  close() { this.closing.abort(); }
  letGo() {}
  hidden() { this.letGo(); link.halt(); }
  carChanged() { this.letGo(); }

  key(e, down) {
    if (!running() || document.querySelector('dialog[open]') || typing(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
    if (this.pressKey(e.code, down, e.repeat)) e.preventDefault();
  }

  handle(data) {
    if (data.type === 'show') this.video.show(data.width, data.height, data.data);
    else if (data.type === 'status') { this.status = data.text; this.showInfo(); }
    else if (data.type === 'progress') this.waitText = data.text;
    else if (data.type === 'begin') { this.waitText = '실행을 준비하는 중'; this.status = ''; this.ms = 0; this.video.clear(); }
    else if (['done', 'error', 'stopped'].includes(data.type)) this.letGo();
    if (['progress', 'begin', 'started', 'model'].includes(data.type)) this.refresh();
  }

  infoParts() { return [this.status]; }
  showInfo() {
    this.info.textContent = running() && link.state === 'connected'
      ? [...this.infoParts(), link.fps ? `1초에 ${Math.round(link.fps)}장` : '', this.ms ? `판단 ${Math.round(this.ms)} ms` : ''].filter(Boolean).join('    ') : '';
  }

  refresh() {
    const on = running(), state = on ? link.state : 'off';
    const words = { off: on ? '준비 중' : '멈춤', connecting: '연결 중', connected: link.virtual ? '가상 자동차 연결됨' : '연결됨', failed: '연결 안 됨' };
    this.state.textContent = words[state];
    this.state.classList.toggle('warn', state === 'failed');
    this.dot.className = `dot ${{ connected: 'ok', failed: 'bad' }[state] ?? ''}`;
    const virtual = () => { settings.update({ car_type: 'virtual' }); };
    if (!on) {
      const real = cfg.car_type === 'real';
      this.video.message('[바로 실행]을 누르면 카메라 화면이 표시됩니다.', ...(real ? [button('가상 자동차로 실행', () => { virtual(); this.node.dispatchEvent(new CustomEvent('run', { bubbles: true })); }, '', '자동차 없이 화면 속 트랙에서 실습합니다.')] : []));
    } else if (state === 'off') this.video.message(this.waitText ?? '실행을 준비하는 중');
    else if (state === 'failed') this.video.message(`${link.message}\n3초마다 다시 연결합니다.`, ...(cfg.car_type === 'real' ? [button('가상 자동차로 연결', virtual)] : []));
    else this.video.message(state === 'connecting' ? link.message : '');
    this.showInfo();
    this.changed?.();
  }
}

// ---------------------------------------------------------
// 조종하기, 사진 모으기
// ---------------------------------------------------------
export class ControlScreen extends CarScreen {
  constructor(work) {
    super(work);
    this.saving = true;
    this.saveError = '';
    this.folder = null;
    this.held = []; // 누르고 있는 단추(나중에 누른 것이 우선)
    this.halting = false; // 조이스틱 화면의 [정지]를 누르고 있음
    if (work.joystick) {
      this.stick = new Joystick((x, y) => this.push(x, y));
      const joy = h('div.card.controls.joy', {}, this.stick.node);
      if (work.collect) { // 누르고 있는 동안 세우고 정지 사진을 모은다
        this.stopPad = h('button.pad.halt', { type: 'button', tabIndex: -1, title: '누르고 있는 동안 자동차를 세우고 정지 사진을 모읍니다. 스페이스 바로도 됩니다.' }, icon('square'), '정지');
        this.stopPad.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); this.stopPad.setPointerCapture(e.pointerId); this.hold(true); });
        for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) this.stopPad.addEventListener(end, () => this.hold(false));
        this.stopPad.addEventListener('contextmenu', (e) => e.preventDefault());
        joy.append(this.stopPad);
      }
      this.node.append(joy);
    } else {
      const shapes = [['forward', '앞'], ['turn', '오른쪽'], ['left', '왼쪽'], ['square', '정지'], ['back', '뒤']];
      this.pads = [0, 2, 3, 1, 4].map((way) => {
        const [shape, text] = shapes[way], words = way === 1 ? [text, icon(shape)] : [icon(shape), text];
        const pad = h(`button.pad${way === 3 ? '.halt' : ''}`, { type: 'button', 'data-way': way, tabIndex: -1 }, words);
        pad.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); pad.setPointerCapture(e.pointerId); this.press(way, true); });
        for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(end, () => this.press(way, false));
        pad.addEventListener('contextmenu', (e) => e.preventDefault());
        return pad;
      });
      this.node.append(h('div.card.controls', {}, h('div.pads', {}, this.pads)));
    }
    this.home = button('출발 위치로', () => { link.virtual?.reset(); toast('가상 자동차를 출발 위치로 옮겼습니다.'); });
    this.node.append(h('div.foot', {}, h('span.soft.grow', {}, work.collect ? '가장자리에서 가운데로 돌아오는 사진도 모으면 더 잘 달립니다.' : work.joystick ? '조이스틱을 끌어 조종하세요. 놓으면 멈춥니다.' : '방향키나 W·A·S·D로 조종하세요. 떼면 멈춥니다.'), this.home));
    this.refresh();
  }

  start() { return { saving: this.saving }; }

  pressKey(code, down, repeat) {
    if (this.stopPad && code === 'Space') { if (!repeat) this.hold(down); return true; }
    if (this.stick || !(code in KEYS)) return false;
    if (!repeat) this.press(KEYS[code], down);
    return true;
  }

  hold(down) { // 조이스틱 화면의 [정지]
    if (!this.stopPad || this.halting === down) return;
    this.halting = down;
    this.stopPad.classList.toggle('down', down);
    runner.input({ stop: down });
    if (down) link.halt();
  }

  press(way, down) {
    const before = this.held.at(-1) ?? -1;
    this.held = this.held.filter((w) => w !== way);
    if (down) this.held.push(way);
    const now = this.held.at(-1) ?? -1;
    this.pads?.forEach((pad) => pad.classList.toggle('down', Number(pad.dataset.way) === now));
    if (now !== before) {
      runner.input({ direction: now });
      if (now === -1) link.halt();
    }
  }

  push(x, y) { // 조이스틱 방향 설정을 적용한 값
    if (cfg.stick_flip_x) x = -x;
    if (cfg.stick_flip_y) y = -y;
    [x, y] = { 90: [-y, x], 180: [-x, -y], 270: [y, -x] }[cfg.stick_turn] ?? [x, y];
    runner.input({ joystick: { x: x + 0, y: y + 0 } });
    if (!x && !y) link.halt();
  }

  letGo() {
    this.stick?.release();
    this.hold(false);
    if (this.held.length) { this.held = [this.held[0]]; this.press(this.held[0], false); }
  }

  handle(data) {
    if (data.type === 'saved') {
      if (data.error) { this.saving = false; this.saveError = data.error; runner.input({ saving: false }); } else this.folder = data.folder;
      this.changed?.();
      this.showInfo();
    }
    super.handle(data);
  }

  infoParts() { return [this.status, this.work.collect ? `저장 ${this.folder ? total(this.folder) : 0}장` : '']; }

  refresh() {
    super.refresh();
    if (this.home) { this.home.hidden = cfg.car_type !== 'virtual'; this.home.disabled = !link.virtual; }
  }

  // 「사진 저장」 설정 묶음에 저장 상태와 폴더 단추를 함께 넣는다
  collectPanel(body, pick) {
    const box = h('input', { type: 'checkbox', checked: true, onchange: () => { this.saving = box.checked; this.saveError = ''; runner.input({ saving: box.checked }); this.changed(); } });
    const counts = h('p'), place = h('p.soft');
    const use = (folder) => { this.folder = folder; runner.useFolder(folder?.name ?? null); this.changed(); this.showInfo(); };
    body.prepend(h('div.full.stack', {}, h('label.check', {}, box, '주행 중 사진 저장'), counts, place, equal(
      button('새 폴더', () => { use(null); toast('다음 사진부터 새 폴더에 저장합니다.'); }),
      button('이어서 모으기', async () => {
        this.letGo();
        const folder = await pick(this.work.collect);
        if (!folder) return;
        use(folder);
        await matchMask(folder.mask, '이 폴더의 사진'); // 같은 폴더의 사진은 같은 화면 설정으로
      }, '', '전에 모은 폴더에 이어서 저장합니다.'))));
    this.changed = () => {
      box.checked = this.saving;
      const c = this.folder?.counts ?? [0, 0, 0, 0, 0];
      counts.textContent = this.work.collect === 'speed' ? `저장한 사진 ${c[0]}장` : DIRECTIONS.map((n, i) => (c[i] || i < 3 ? `${n} ${c[i]}장` : '')).filter(Boolean).join('   ');
      counts.style.whiteSpace = 'pre-wrap';
      place.className = this.saveError ? 'warn' : 'soft';
      place.textContent = this.saveError || (this.folder ? `저장 폴더: ${this.folder.name}` : '움직이면 새 폴더에 저장합니다.');
    };
    this.changed();
  }
}

// ---------------------------------------------------------
// 자율주행
// ---------------------------------------------------------
export class DriveScreen extends CarScreen {
  constructor(work) {
    super(work);
    this.driving = false;
    this.model = '';
    this.bars = new ResultBars(work.speed, DIRECTIONS.slice(0, 4));
    this.go = button('자율주행 시작', () => this.drive(!this.driving), 'main', '스페이스 바로도 시작하고 세웁니다.', ['자동차 세우기']);
    this.go.classList.add('grow');
    this.home = button('출발 위치로', () => { this.drive(false); link.virtual?.reset(); toast('가상 자동차를 출발 위치로 옮겼습니다.'); });
    this.send = work.upload && button('보드에 업로드', () => runner.input({ upload: true }), 'tint', '모델과 카메라 화면 설정을 보드에 넣습니다.');
    this.node.append(h('div.card', {}, this.bars.node), h('div.foot', {}, this.go, this.home, this.send));
    this.refresh();
  }

  start() { this.driving = false; this.model = ''; return {}; }

  pressKey(code, down, repeat) {
    if (code !== 'Space') return false;
    if (down && !repeat) this.drive(!this.driving);
    return true;
  }

  drive(on) {
    on = on && running() && link.state === 'connected' && Boolean(this.model);
    if (on === this.driving) return;
    this.driving = on;
    runner.input({ driving: on });
    if (!on) link.halt();
    this.refresh();
  }

  letGo() {}
  hidden() { if (this.driving) { this.drive(false); toast('다른 화면으로 옮겨 자동차를 세웠습니다.'); } link.halt(); }
  carChanged() { this.drive(false); }

  handle(data) {
    if (data.type === 'result') { this.ms = this.ms ? this.ms * 0.9 + data.ms * 0.1 : data.ms; this.bars.set(data.values); }
    else if (data.type === 'model') { this.model = data.name; this.bars.learned(data.ways); }
    else if (['done', 'error', 'stopped', 'begin'].includes(data.type)) { this.drive(false); this.model = ''; this.bars.learned(null); }
    super.handle(data);
  }

  refresh() {
    if (!this.go) return;
    if (link.state !== 'connected' && this.driving) { this.drive(false); return; } // 다시 연결되자마자 달리지 않게
    super.refresh();
    this.go.textContent = this.driving ? '자동차 세우기' : '자율주행 시작';
    this.go.className = `button grow ${this.driving ? 'stop' : 'main'}`;
    this.go.disabled = !this.driving && !(running() && link.state === 'connected' && this.model);
    this.home.hidden = cfg.car_type !== 'virtual';
    this.home.disabled = !link.virtual;
    if (this.send) this.send.disabled = !(running() && this.model);
  }
}

// 「자동차 연결」 설정 묶음: 주소와 연결 단추, 가상 트랙 지도
export function carPanel(body, setters) {
  const ip = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, 'aria-label': '카메라 주소(IP)', value: cfg.ip });
  const connect = () => {
    const same = ip.value.trim() === cfg.ip;
    settings.update({ ip: ip.value });
    ip.blur();
    if (link.running) { if (same) link.restart(); } else toast('주소를 저장했습니다. [바로 실행]을 누르면 연결합니다.');
  };
  ip.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
  ip.addEventListener('blur', () => { if (ip.value.trim() !== cfg.ip && !link.running) settings.update({ ip: ip.value }); });
  const address = h('div.full.row', {}, h('span', { title: '[펌웨어 업로드]에서 와이파이에 연결하면 자동으로 입력됩니다.' }, '카메라 주소(IP)'), h('div.field.grow', {}, ip), button('연결', connect, '', '입력한 주소로 다시 연결합니다.'));
  const map = h('canvas.map.full', { role: 'img', 'aria-label': '위에서 본 가상 트랙' });
  body.append(address, map);
  setters.ip = (v) => {
    if (document.activeElement !== ip) ip.value = v;
    address.hidden = cfg.car_type !== 'real';
    map.hidden = !address.hidden;
  };
  const draw = () => {
    if (!map.isConnected) return;
    requestAnimationFrame(draw);
    if (map.hidden || !map.offsetParent || performance.now() - (draw.at ?? 0) < 60) return;
    draw.at = performance.now();
    const theme = document.documentElement.dataset.theme;
    if (draw.theme !== theme) { // 테마가 바뀔 때만 색을 다시 읽는다
      draw.theme = theme;
      draw.colors = { floor: css('--track'), paper: css('--panel'), line: css('--ink'), soft: css('--soft'), accent: css('--accent') };
    }
    drawMap(map, link.virtual, draw.colors);
  };
  setTimeout(draw);
}

// ---------------------------------------------------------
// 학습하기
// ---------------------------------------------------------
export class TrainScreen {
  constructor(work, exportModel) {
    Object.assign(this, { work, exportModel, closing: new AbortController(), shown: 'curve' });
    this.text = h('p.grow', { role: 'status' });
    this.device = h('span.soft');
    this.fill = h('i');
    this.bar = h('div.bar', {}, this.fill);
    this.score = new LineChart(work.speed ? '조이스틱 값과의 차이' : '정확도', true, !work.speed);
    this.loss = new LineChart('오차');
    this.charts = h('div.charts', {}, this.score.node, this.loss.node);
    this.report = h('div.result-scroll', { hidden: true });
    this.tabs = h('div.tabs', { role: 'tablist' }, [['curve', '학습 곡선'], ['report', '채점 결과']].map(([key, text]) => h('button', { type: 'button', role: 'tab', 'data-tab': key, onclick: () => this.tab(key) }, text)));
    this.finish = button('학습 마치기', () => { runner.input({ finish: true }); this.ending = true; this.refresh(); }, '', '지금까지 학습한 모델을 저장합니다.');
    this.saved = h('span.good');
    this.file = button('모델 내보내기', () => this.exportModel(this.name));
    this.node = h('section.stage', { 'aria-label': work.title }, h('div.state', {}, this.text, this.device), this.bar, this.tabs, this.charts, this.report,
      h('div.foot', {}, h('span.soft.grow', {}, '바꾼 설정은 다음 에폭부터 적용됩니다.'), this.saved, equal(this.file, this.finish)));
    settings.addEventListener('change', () => this.refresh(), { signal: this.closing.signal });
    runner.addEventListener('state', () => this.refresh(), { signal: this.closing.signal });
    this.reset();
  }

  reset() {
    Object.assign(this, { logs: [], step: 0, part: 0, begin: 0, spent: 0, name: '', ending: false, busy: '', note: '' });
    this.device.textContent = '';
    this.saved.textContent = '';
    this.tabs.lastChild.disabled = true;
    this.tab('curve');
    this.draw();
    this.refresh();
  }

  start() { this.reset(); return {}; }
  close() { this.closing.abort(); this.score.close(); this.loss.close(); clearTimeout(this.clock); }

  tab(key) {
    this.shown = key;
    this.charts.hidden = key !== 'curve';
    this.report.hidden = key !== 'report';
    for (const b of this.tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === key));
  }

  get goal() { return cfg[`${this.work.prefix}_target`] / 100; }

  draw() {
    this.score.goal = this.goal;
    this.score.set([this.logs.map((r) => r.score), this.logs.map((r) => r.checkScore)]);
    this.loss.set([this.logs.map((r) => r.loss), this.logs.map((r) => r.checkLoss)]);
  }

  refresh() {
    const on = running(), epochs = Math.max(cfg[`${this.work.prefix}_epochs`], this.logs.length, 1), done = this.logs.length + this.part;
    this.finish.disabled = !on || !this.begin || this.ending;
    this.file.disabled = !this.name;
    this.bar.classList.toggle('busy', on && !this.begin && !this.ratio);
    this.fill.style.width = `${Math.min(this.begin ? done / epochs : this.ratio ?? 0, 1) * 100}%`;
    if (on && this.begin) {
      this.spent = (performance.now() - this.begin) / 1000;
      const left = done > 0.3 && !this.ending ? `    남은 시간 약 ${duration(this.spent / done * (epochs - done))}` : '';
      this.text.textContent = this.ending ? '학습을 마치는 중' : `에폭 ${Math.min(this.logs.length + 1, epochs)}/${epochs}    ${duration(this.spent)} 경과${left}`;
      this.text.style.whiteSpace = 'pre-wrap';
    } else this.text.textContent = on ? this.busy || '실행을 준비하는 중' : this.note || '[바로 실행]을 누르고 학습할 사진 폴더를 고르세요.';
    if (this.score.goal !== this.goal) this.draw();
    clearTimeout(this.clock);
    if (on) this.clock = setTimeout(() => this.refresh(), 500);
  }

  handle(data) {
    switch (data.type) {
      case 'progress': this.busy = data.total ? `${data.text} ${data.done}/${data.total}` : data.text; this.ratio = data.total ? data.done / data.total : 0; break;
      case 'begin': this.reset(); break;
      case 'started': this.busy = '사진 폴더를 고르는 중'; this.ratio = 0; break;
      case 'device':
        this.device.textContent = `계산 장치: ${data.text}`;
        if (data.device === 'cpu') { this.device.className = 'warn'; this.device.textContent += ' (느림)'; toast('그래픽 가속을 쓸 수 없어 오래 걸립니다. 브라우저 설정에서 「그래픽 가속 사용」을 켜세요.', 7000); } else this.device.className = 'soft';
        break;
      case 'step': this.begin ||= performance.now(); this.part = data.total ? Math.min(data.count / data.total, 1) * 0.97 : 0; break;
      case 'epoch': this.logs.push(data.result); this.part = 0; this.draw(); break;
      case 'modelSaved': this.name = data.name; this.saved.textContent = '모델 저장 완료'; this.saved.title = data.name; break;
      case 'score': this.showScore(data); break;
      case 'done': if (this.name) this.part = Infinity; this.note = this.name ? `학습 완료    ${this.logs.length}에폭, ${duration(this.spent)}` : data.note || '실행이 끝났습니다.'; if (this.name) toast('학습한 모델을 저장했습니다.'); this.finishRun(); break;
      case 'error': this.note = '오류가 생겨 멈췄습니다.'; this.finishRun(); break;
      case 'stopped': this.note = '멈췄습니다. 모델은 저장하지 않았습니다.'; this.finishRun(); break;
      default: return;
    }
    this.refresh();
  }

  finishRun() { if (!this.logs.length) this.ratio = 0; this.begin = this.begin && this.logs.length ? this.begin : 0; }

  showScore({ all, answers, samples }) {
    const paint = (sample) => {
      const { width, height, pixels } = sample, canvas = h('canvas', { width, height }), paper = canvas.getContext('2d');
      paper.putImageData(new ImageData(pixels, width, height), 0, 0);
      return [canvas, paper];
    };
    let head, cards;
    if (this.work.speed) {
      const gap = ['steer', 'speed'].map((key, i) => all.reduce((sum, p, n) => sum + Math.abs(answers[n][i] - p[key]), 0) / all.length);
      head = h('section.card.stack', {}, h('b', {}, `시험 사진 ${all.length}장에서 조이스틱 값과의 평균 차이`), h('div.row.wrap', { style: 'gap: 2rem' },
        ['꺾는 정도', '속도'].map((name, i) => h('span', {}, `${name} `, h('span.title', {}, `${(gap[i] * 100).toFixed(1)}%`)))), h('p.soft', {}, '화살표의 초록은 조이스틱 값, 빨강은 모델의 답입니다.'));
      const colors = [css('--accent'), css('--stop')]; // 초록, 빨강
      cards = samples.map((p) => {
        const [canvas, paper] = paint(p), { width: w, height: hh } = p;
        paper.lineWidth = w / 50;
        for (const [color, [steer, speed]] of [[colors[0], [p.steer, p.speed]], [colors[1], p.answer]]) {
          paper.strokeStyle = color;
          paper.beginPath();
          paper.moveTo(w / 2, hh - 2);
          paper.lineTo(w / 2 + steer * w * 0.38, hh - 2 - Math.max(speed, 0.05) * hh * 0.7);
          paper.stroke();
        }
        return h('div.sample', {}, canvas, h('span.soft', {}, `꺾기 ${Math.round(p.answer[0] * 100)} (${Math.round(p.steer * 100)})`, h('br'), `속도 ${Math.round(p.answer[1] * 100)} (${Math.round(p.speed * 100)})`));
      });
    } else {
      const best = answers.map((a) => a.indexOf(Math.max(...a)));
      const lines = DIRECTIONS.slice(0, 4).map((name, label) => {
        const mine = all.map((p, i) => [p.label, best[i]]).filter(([l]) => l === label);
        return { name, count: mine.length, ratio: mine.length ? mine.filter(([, b]) => b === label).length / mine.length : 0 };
      }).filter((l) => l.count);
      const average = lines.reduce((sum, l) => sum + l.ratio, 0) / lines.length;
      head = h('section.card.stack', {}, row(h('b', {}, `시험 사진 ${all.length}장을 맞힌 비율`), h('span.push', {}, '방향 평균 ', h('span.headline.good', {}, `${Math.round(average * 100)}%`))),
        h('div.bars', {}, lines.flatMap((l) => [h('span.best', {}, l.name), h('div.gauge.best', {}, h('i', { style: `width: ${l.ratio * 100}%` })), h('span.value', {}, `${l.count}장 중 ${Math.round(l.ratio * 100)}%`)])));
      cards = samples.map((p) => {
        const guess = p.answer.indexOf(Math.max(...p.answer)), right = guess === p.label;
        return h('div.sample', {}, paint(p)[0], h(`span${right ? '.soft' : '.warn'}`, {}, right ? `${DIRECTIONS[guess]} 맞힘` : `${DIRECTIONS[guess]} (정답 ${DIRECTIONS[p.label]})`));
      });
    }
    this.report.replaceChildren(head, h('section.card', {}, h('div.samples', {}, cards)));
    this.tabs.lastChild.disabled = false;
    this.tab('report');
  }
}

export { icon, s, linkButton };
