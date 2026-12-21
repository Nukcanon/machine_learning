// 학생 코드를 작업자에서 실행하고, 화면·자동차·저장소와 이어 준다.
import { cfg, settings } from './settings.js';
import { checkSyntax, explain } from './guard.js';
import { link } from './car.js';

class Runner extends EventTarget {
  worker = null;
  state = 'idle'; // 'idle', 'starting', 'running'
  work = null;
  answers = {}; // 고르기 창을 여는 함수들: folder, model, upload
  controls = {};
  folder = null;
  #round = 0;
  #wake = null;

  constructor() {
    super();
    settings.addEventListener('change', ({ detail }) => this.post({ type: 'cfg', values: Object.fromEntries(detail.map((k) => [k, cfg[k]])) }));
  }

  tell(type, data = {}) { this.dispatchEvent(new CustomEvent('message', { detail: { type, ...data } })); }

  set(state) { this.state = state; this.dispatchEvent(new Event('state')); }

  post(data, move = []) { this.worker?.postMessage(data, move); }

  input(values) { Object.assign(this.controls, values); this.post({ type: 'input', values }); }

  useFolder(name) { this.folder = name; this.post({ type: 'folder', name }); }

  // again: 그래픽 장치가 멈춰 스스로 다시 시작한 횟수
  async start(work, code, controls, again = 0) {
    if (this.state !== 'idle') return;
    const round = ++this.#round;
    this.again = again;
    this.restart = () => this.start(work, code, controls, again + 1);
    if (!again) this.chosen = {};
    this.work = work;
    this.controls = { direction: -1, joystick: { x: 0, y: 0 }, stop: false, driving: false, saving: true, finish: false, upload: false, learning: work.screen === 'train', ...controls };
    this.set('starting');
    this.tell('begin');
    const wrong = await checkSyntax(code);
    if (round !== this.#round) return;
    if (wrong) { this.tell('error', wrong); this.#end(); return; }
    const worker = this.worker = new Worker(new URL('./worker.js', import.meta.url));
    worker.onmessage = ({ data }) => { if (worker === this.worker) this.#receive(data); };
    worker.onerror = (e) => {
      e.preventDefault();
      if (worker !== this.worker) return;
      this.tell('error', { line: 0, message: '실행을 준비하지 못했습니다. 인터넷 연결을 확인하고 페이지를 새로 고치세요.' });
      this.#end();
    };
    if (work.screen === 'train') this.#stayAwake(round);
    this.post({ type: 'run', code, cfg: { ...cfg, ...(again > 1 && cfg.device === 'auto' && { device: 'webgl' }) }, input: { controls: { ...this.controls }, folder: this.folder }, needs: work.screen !== 'control' || /\btf\b/.test(code) });
  }

  async #receive(data) {
    switch (data.type) {
      case 'started': this.set('running'); this.tell('started'); break;
      case 'send': link.send(data.command); break;
      case 'ask': this.#answer(data); break;
      case 'done': this.tell('done', { note: data.note }); this.#end(); break;
      case 'error': {
        const message = explain(data.message);
        if (this.work.screen === 'train' && message.includes('그래픽 장치가 멈') && this.again < 2) { // 드라이버가 잠깐 멈춘 것이면 다시 하면 된다
          this.#end();
          await this.restart();
          this.tell('again');
          break;
        }
        this.tell('error', { line: data.line, message });
        this.#end();
        break;
      }
      default:
        if (data.type === 'saved' && data.folder) this.folder = data.folder.name;
        this.tell(data.type, data);
    }
  }

  async #answer({ id, what, data }) {
    const { worker } = this;
    let reply, move = [];
    try {
      if (what === 'connect') reply = { result: await link.connect() };
      else if (what === 'photo') {
        const photo = await link.photo();
        move = [photo.jpeg ?? photo.pixels.buffer];
        reply = { result: photo };
      } else {
        const result = this.again && this.chosen[what] || await this.answers[what](data);
        if (worker === this.worker) this.chosen[what] = result;
        reply = result ? { result } : { stop: { folder: '폴더를 고르지 않았습니다.', model: '모델을 고르지 않았습니다.' }[what] };
      }
    } catch (error) { reply = { error: error.message }; }
    if (worker === this.worker) this.post({ type: 'reply', id, ...reply }, move);
  }

  stop() {
    if (this.state === 'idle') return;
    this.tell('stopped');
    this.#end();
  }

  #end() {
    this.#round++;
    link.halt();
    link.stop();
    this.worker?.terminate();
    this.worker = null;
    this.#wake?.release().catch(() => {});
    this.#wake = null;
    this.set('idle');
  }

  async #stayAwake(round) { // 학습하는 동안 PC가 잠들지 않게
    try {
      const wake = await navigator.wakeLock?.request('screen');
      if (round === this.#round) this.#wake = wake ?? null; else await wake?.release();
    } catch { /* 지원하지 않으면 그대로 진행 */ }
  }
}

export const runner = new Runner();
