// 펌웨어 업로드: USB로 연결한 보드에 펌웨어를 올리고 와이파이를 설정한다. 시리얼 모니터
import { settings } from './settings.js';
import { LIBS, fetchLib } from './libs.js';
import { getModel, modelInfo } from './store.js';
import { pack } from './aidr.js';
import { chooseModel, matchMask } from './library.js';
import { md5 } from './md5.js';
import { h, button, link, equal, row, openDialog, toast } from './ui.js';

// 합친 펌웨어가 있는 곳. 다른 사이트의 파일을 쓰려면 이 주소를 바꾼다
const FIRMWARE = new URL('../firmware/', import.meta.url);
const BOARDS = [
  { key: 'car', name: 'ESP32', text: '모터 제어', file: 'ESP32_rc_car_by_serial_firmware.bin', after: '' },
  { key: 'web', name: 'ESP32-CAM · 웹용', text: '웹 스튜디오 실습과 자율주행', file: 'ESP32_video_streaming_by_web_firmware.bin', after: ' 처음이면 와이파이를 연결하세요.' },
  { key: 'self', name: 'ESP32-CAM · 단독 주행용', text: '학습한 모델을 넣어 PC 없이 주행', file: 'ESP32_self_driving_firmware.bin', after: ' 렌즈를 1초 넘게 가렸다 떼면 출발합니다.' },
];
const CHIPS = { 0x1A86: 'CH340', 0x10C4: 'CP210x', 0x0403: 'FTDI', 0x303A: 'ESP32' };
const FILTERS = Object.keys(CHIPS).map((id) => ({ usbVendorId: Number(id) }));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// 보드(ROM·펌웨어)가 시리얼로 보내는 글 가운데 이 창이 보고 판단하는 것. 펌웨어의 글을 바꾸면 여기만 바꾼다
// 펌웨어 글은 수업 자료와 같은 영어 (설치판 board.py와 같은 목록)
const WORDS = {
  download: ['waiting for download'], // ROM: 올리기 모드
  address: ['Server IP: '],           // PC용 펌웨어가 주소를 알림
  web: ['http://'],                   // 웹용 펌웨어가 주소를 알림
  input: ['Input Mode'],              // 와이파이 설정을 기다림
  timeout: ['Timeout'],               // 와이파이 연결 실패
  self: ['= ESP32 '],                 // 단독 주행용 펌웨어의 첫 줄
  motor: ['RC Car'],                  // 모터 제어 보드 펌웨어의 첫 줄
  connecting: ['[Connecting'],        // 공유기에 연결하는 중
  hotspot: ['[Starting AP'],          // 보드가 직접 와이파이를 만드는 중
  ssid: ['SSID'],                     // 와이파이 이름을 물음
  password: ['Password'],             // 와이파이 암호를 물음
  saved: ['Saved!'],                  // 설정을 저장함
};
const COMMANDS = { setup: 'setup\n', mode: '1' }; // 와이파이 설정 시작, 공유기에 연결하는 방식
const ADDRESS = /(?:Server IP: |http:\/\/)(\d+\.\d+\.\d+\.\d+)(?=\s)/; // 주소 알림에서 주소 꺼내기 (줄 끝까지 받은 것만)
const has = (text, key) => WORDS[key].some((w) => text.includes(w));
const MOTOR_BOARD = '모터 제어 보드입니다. 와이파이는 ESP32-CAM을 USB로 연결하고 설정하세요.';
const SELF_BOARD = '단독 주행용 펌웨어입니다. 와이파이를 쓰려면 웹용을 업로드하세요.';
const chip = (port) => CHIPS[port.getInfo().usbVendorId] ?? 'USB';

// esptool-js는 기다리다 시간이 지나면 다음에 온 대답을 버린다. 기다리던 읽기를 이어 쓰게 바꾼다
async function* readOn(ms) {
  const { reader } = this;
  if (!reader) return;
  if (this.waiting?.reader !== reader) this.waiting = { reader, read: null };
  const box = this.waiting;
  box.read ??= reader.read();
  let timer, got = null;
  try { got = await Promise.race([box.read, new Promise((done) => { timer = setTimeout(done, ms, null); })]); } catch { box.read = null; return; } finally { clearTimeout(timer); }
  if (!got) return;
  box.read = null;
  if (!got.done && got.value) yield got.value;
}

class Stopped extends Error {}

// ---------------------------------------------------------
// 포트 하나를 열어 읽고 쓰기
// ---------------------------------------------------------
class Serial {
  text = '';
  ended = false;
  listen = null;

  constructor(port) { this.port = port; }

  async open() {
    try { await this.port.open({ baudRate: 115200, bufferSize: 16384 }); } catch { throw new Error('포트를 열 수 없습니다. 아두이노 같은 다른 프로그램의 시리얼 모니터를 닫거나 케이블을 다시 연결하세요.'); }
    try { await this.lines(false, false); } catch { // 열린 채 남지 않게 닫는다
      await this.port.close().catch(() => {});
      throw new Error('보드와 연결이 끊겼습니다. 케이블을 다시 연결하고 [보드 연결]을 누르세요.');
    }
    this.reading = this.#read();
    return this;
  }

  async #read() {
    const decoder = new TextDecoder();
    while (this.port.readable && !this.closing) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          if (this.listen) this.listen(text); else this.text = (this.text + text).slice(-20000);
        }
      } catch { if (!this.port.readable) break; /* 잡음으로 생긴 오류는 이어서 읽음 */ } finally { this.reader.releaseLock(); }
    }
    this.ended = true;
  }

  // 두 신호를 한꺼번에 바꾼다. 따로 바꾸면 올리기 모드로 잘못 들어가는 보드가 있다
  lines(dtr, rts) { return this.port.setSignals({ dataTerminalReady: dtr, requestToSend: rts }); }

  async write(text) {
    const writer = this.port.writable.getWriter();
    try { await writer.write(new TextEncoder().encode(text)); } finally { writer.releaseLock(); }
  }

  async restart() {
    await this.lines(false, true);
    await sleep(100);
    this.text = '';
    await this.lines(false, false);
  }

  async close() {
    this.closing = true;
    await this.reader?.cancel().catch(() => {});
    await this.reading;
    await this.port.close().catch(() => {});
  }
}

// ---------------------------------------------------------
// 보드와 주고받는 일
// ---------------------------------------------------------
class Work {
  cancel = false;
  constructor(port, tell) { Object.assign(this, { port, tell }); }

  check() { if (this.cancel) throw new Stopped('취소했습니다.'); }

  async wait(serial, words, seconds) { // words 가운데 하나가 나올 때까지 읽는다
    for (const end = performance.now() + seconds * 1000; performance.now() < end; await sleep(50)) {
      this.check();
      const word = words.find((w) => serial.text.includes(w));
      if (word) { // 찾은 글 뒤에 온 글은 다음 기다림에 넘긴다
        await sleep(250);
        const got = serial.text;
        serial.text = got.slice(got.indexOf(word) + word.length);
        return [word, got];
      }
      if (serial.ended) throw new Error('보드와 연결이 끊겼습니다. 케이블을 확인하세요.');
    }
    const got = serial.text;
    return ['', got];
  }

  async use(job) {
    const serial = await new Serial(this.port).open();
    try { return await job(serial); } finally { await serial.close(); }
  }

  // 올리기 ---------------------------------------------------
  async flash(board, model) {
    this.tell('펌웨어를 불러오는 중');
    const reply = await fetch(new URL(board.file, FIRMWARE), { signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (!reply?.ok) throw new Error('펌웨어 파일을 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요.');
    let data;
    try { data = new Uint8Array(await reply.arrayBuffer()); } catch { throw new Error('펌웨어 파일을 받는 중 연결이 끊겼습니다. 인터넷 연결을 확인하고 다시 시도하세요.'); }
    if (data[0x1000] !== 0xE9 || data.length < 0x20000) throw new Error('펌웨어 파일이 올바르지 않습니다. 페이지를 새로 고치고 다시 시도하세요.');
    // 저장된 와이파이와 속도 설정(0x9000~0xE000)은 건드리지 않는다
    const parts = [[0x1000, data.subarray(0x1000, 0x9000)], [0xE000, data.subarray(0xE000)]];
    if (model) parts.push([0x310000, pack((await getModel(model)).weights, settings.mask())]);
    const url = await fetchLib('esptool');
    let tool;
    try { tool = await import(url); } finally { URL.revokeObjectURL(url); }
    for (let attempt = 0; attempt < 3; attempt++) {
      this.check();
      this.tell(attempt ? 'BOOT 버튼을 누르고 계세요. 업로드가 시작되면 떼세요.' : '보드에 연결하는 중', 0, attempt > 0);
      const ready = await this.downloadMode();
      if (await this.write(tool, parts, ready)) return;
    }
    throw new Error('보드가 응답하지 않습니다. BOOT 버튼을 누른 채 다시 시도하세요.');
  }

  downloadMode() {
    return this.use(async (serial) => {
      for (const hold of [100, 50, 300]) {
        this.check();
        await serial.lines(false, true);
        await sleep(100);
        serial.text = '';
        await serial.lines(true, false);
        await sleep(hold);
        await serial.lines(false, false);
        await sleep(250);
        if (has(serial.text, 'download')) return true;
      }
      return false;
    });
  }

  async write({ Transport, ESPLoader }, parts, ready) {
    const transport = Object.assign(new Transport(this.port, false), { readLoop: readOn }), quiet = { clean() {}, writeLine() {}, write() {} };
    const loader = new ESPLoader({ transport, baudrate: 460800, romBaudrate: 115200, terminal: quiet });
    const all = parts.reduce((sum, [, d]) => sum + d.length, 0);
    let started = false;
    if (ready) transport.buffer = new TextEncoder().encode(`boot:0x3 ${WORDS.download[0]}`); // 이미 올리기 모드라 시작 글을 기다리지 않는다
    try {
      try { await this.limit(loader.main(ready ? 'no_reset' : 'default_reset'), 40000); } catch (error) { if (error instanceof Stopped) throw error; return false; }
      if (!/^ESP32(?!-[A-Z]?\d)/.test(loader.chip.CHIP_NAME)) throw new Error(`ESP32 보드가 아닙니다. (${loader.chip.CHIP_NAME}) 보드를 확인하세요.`);
      started = true;
      const before = parts.map((_, i) => parts.slice(0, i).reduce((sum, [, d]) => sum + d.length, 0));
      await this.limit(loader.writeFlash({
        fileArray: parts.map(([address, d]) => ({ address, data: loader.ui8ToBstr(d) })), flashSize: 'keep', flashMode: 'keep', flashFreq: 'keep', eraseAll: false, compress: true,
        calculateMD5Hash: (image) => md5(loader.bstrToUi8(image)),
        reportProgress: (i, done, size) => { const percent = Math.floor((before[i] + parts[i][1].length * done / size) / all * 100); this.tell(`업로드 중 ${percent}%`, percent); },
      }), 240000);
      return true;
    } catch (error) {
      if (error instanceof Stopped || /보드/.test(error.message) || !started) throw error;
      throw new Error(/MD5/i.test(error.message) ? '올린 내용이 원본과 다릅니다. 케이블을 바꾸고 다시 업로드하세요.' : '업로드 중 연결이 끊겼습니다. 케이블을 확인하고 다시 시도하세요.');
    } finally {
      // 취소해도 라이브러리는 계속 시도하므로, 더는 보드를 건드리지 못하게 끊는다
      const cut = () => { throw new Error('닫음'); };
      Object.assign(transport, { write: cut, setDTR: cut, setRTS: cut, readLoop: async function* () {} });
      try { await this.port.setSignals({ dataTerminalReady: false, requestToSend: true }); await sleep(100); await this.port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* 이미 뽑힘 */ }
      await Promise.race([transport.disconnect().catch(() => {}), sleep(3000)]);
      if (this.port.readable && !this.port.readable.locked) await this.port.close().catch(() => {});
    }
  }

  limit(job, ms) { // 취소하거나 시간이 지나면 기다리지 않는다
    job.catch(() => {});
    return new Promise((done, fail) => {
      const end = performance.now() + ms;
      const timer = setInterval(() => {
        if (this.cancel) fail(new Stopped('취소했습니다.'));
        else if (performance.now() > end) fail(new Error('시간 초과'));
      }, 100);
      job.then(done, fail).finally(() => clearInterval(timer));
    }).finally(() => {});
  }

  // 와이파이 -------------------------------------------------
  async address(serial, seconds) {
    this.tell('와이파이에 연결하는 중');
    let [word, got] = await this.wait(serial, [...WORDS.address, ...WORDS.web, ...WORDS.input, ...WORDS.timeout, ...WORDS.self, ...WORDS.motor], seconds);
    const addressing = WORDS.address.includes(word) || WORDS.web.includes(word);
    const head = got.slice(0, got.indexOf(word) + word.length); // 뒤의 글은 serial.text에 넘겨져 있다
    for (const end = performance.now() + 1000; addressing && !ADDRESS.test(got) && performance.now() < end; await sleep(50)) {
      got = head + serial.text; // 주소 줄이 끝까지 오기를 잠깐 더 기다린다
    }
    const found = ADDRESS.exec(got);
    if (found) return { address: found[1], web: has(got, 'web') };
    if (WORDS.motor.includes(word)) throw new Error(MOTOR_BOARD);
    if (WORDS.self.includes(word)) throw new Error(SELF_BOARD);
    if (WORDS.input.includes(word)) throw new Error('저장된 와이파이가 없습니다. 이름과 암호를 입력하고 [저장 후 연결]을 누르세요.');
    if (WORDS.timeout.includes(word) || has(got, 'connecting')) throw new Error('와이파이에 연결할 수 없습니다. 이름과 암호, 2.4 GHz 설정을 확인하세요.');
    throw new Error('ESP32-CAM이 응답하지 않습니다. 보드와 펌웨어를 확인하세요.');
  }

  readAddress() { return this.use(async (serial) => { await serial.restart(); return this.address(serial, 25); }); }

  saveWifi(name, password) {
    return this.use(async (serial) => {
      this.tell('ESP32-CAM을 재시작하는 중');
      await serial.restart();
      let [word] = await this.wait(serial, [...WORDS.input, ...WORDS.connecting, ...WORDS.hotspot, ...WORDS.self, ...WORDS.motor], 10);
      if (!word) throw new Error('ESP32-CAM이 응답하지 않습니다. 보드와 펌웨어를 확인하세요.');
      if (WORDS.motor.includes(word)) throw new Error(MOTOR_BOARD);
      if (WORDS.self.includes(word)) throw new Error(SELF_BOARD);
      for (let i = 0; !WORDS.input.includes(word); i++) {
        if (i === 8) throw new Error('와이파이를 설정할 수 없습니다. 케이블을 다시 연결하고 시도하세요.');
        await serial.write(COMMANDS.setup);
        [word] = await this.wait(serial, WORDS.input, 3);
      }
      this.tell('와이파이 설정을 저장하는 중');
      for (const [answer, next] of [[COMMANDS.mode, WORDS.ssid], [name, WORDS.password], [password, WORDS.saved]]) {
        await serial.write(`${answer}\n`);
        if (!(await this.wait(serial, next, 8))[0]) throw new Error('와이파이를 저장할 수 없습니다. 다시 시도하세요.');
      }
      return this.address(serial, 25);
    });
  }
}

// ---------------------------------------------------------
// 업로드 창. model을 주면 단독 주행용으로 바로 올릴 수 있다
// ---------------------------------------------------------
let chosen = null; // 마지막으로 고른 포트
const okPassword = (text) => !text.length || text.length >= 8; // 암호가 없는 와이파이는 비워 둔다

export function boardWindow(model = '') {
  if (!navigator.serial) {
    return openDialog('펌웨어 업로드', 'small', (body, footer, close) => {
      body.append(h('p', {}, h('b', {}, '이 브라우저에서는 USB로 업로드할 수 없습니다.')), h('p.soft', {}, 'PC의 크롬이나 엣지에서 이 페이지를 여세요.'));
      footer.append(button('확인', () => close(), 'main'));
    });
  }
  let work = null, ports = [], monitor = null, uploaded = false;
  const say = (text, kind = 'soft') => { state.textContent = text; state.className = `${kind} grow`; };

  const select = h('select.grow', { 'aria-label': '보드 선택', onchange: () => { chosen = ports[select.value]; } });
  const dot = h('i.dot'), found = h('span.soft'), hint = h('p.soft');
  const add = button('보드 연결', async () => {
    try { chosen = await navigator.serial.requestPort({ filters: FILTERS }); } catch { /* 고르지 않음 */ }
    look();
  }, 'main', 'USB로 연결한 보드를 목록에서 고릅니다.');
  const watch = button('시리얼 모니터', () => toggleMonitor(), '', '보드가 보내는 메시지를 보고 명령을 보냅니다.');
  const uploads = BOARDS.map((board) => button('업로드', () => upload(board), 'tint', '', ['업로드 중']));
  uploads.forEach((b, i) => b.setAttribute('aria-label', `${BOARDS[i].name} 업로드`));
  const wifi = h('input', { type: 'text', placeholder: '와이파이 이름', autocomplete: 'off', 'aria-label': '와이파이 이름' });
  const password = h('input', { type: 'password', placeholder: '암호', autocomplete: 'off', 'aria-label': '와이파이 암호' });
  const reveal = link('보기', () => { password.type = password.type === 'text' ? 'password' : 'text'; reveal.textContent = password.type === 'text' ? '가리기' : '보기'; }, '', ['가리기']);
  const save = button('저장 후 연결', () => connect()), ask = button('주소 확인', () => start('readAddress', [], connected), '', '저장된 와이파이로 연결해 카메라 주소를 가져옵니다.');
  for (const input of [wifi, password]) { input.addEventListener('input', () => refresh()); input.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); }); }
  const fill = h('i'), bar = h('div.bar', {}, fill), state = h('span.soft.grow', { role: 'status' }), stop = button('취소', () => { if (work) work.cancel = true; });
  const log = h('pre.monitor', { tabIndex: 0, 'aria-label': '시리얼 모니터' }), line = h('input', { type: 'text', placeholder: '보드에 보낼 명령', 'aria-label': '보드에 보낼 명령' });
  const send = button('보내기', () => submit(), 'main'), again = button('보드 재시작', () => monitor?.restart().catch(() => {}));
  const monitorCard = h('section.stack', { hidden: true }, row(h('span.headline.grow', {}, '시리얼 모니터'), equal(again, button('화면 지우기', () => { log.textContent = ''; }))), log, row(h('div.field.grow', {}, line), send));
  line.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  const submit = async () => { if (line.value && monitor) { const text = line.value; line.value = ''; await monitor.write(`${text}\n`).catch(() => say('보내지 못했습니다. 케이블을 확인하세요.', 'warn')); } };
  const print = (text) => {
    const follow = log.scrollTop + log.clientHeight > log.scrollHeight - 30; // 위로 올려 읽는 중이면 그대로 둔다
    log.append(text.replace(/[\r\0]/g, ''));
    while (log.childNodes.length > 3000) log.firstChild.remove();
    if (follow) log.scrollTop = log.scrollHeight;
  };
  const openMonitor = async () => {
    const serial = new Serial(chosen);
    serial.listen = print;
    try { monitor = await serial.open(); serial.reading.then(() => { if (monitor === serial) { monitor = null; refresh(); } }); } catch (error) { say(error.message, 'warn'); }
    refresh();
  };
  const closeMonitor = async () => { const m = monitor; monitor = null; await m?.close(); };
  const toggleMonitor = async () => {
    const open = monitorCard.hidden;
    monitorCard.hidden = !open;
    watch.classList.toggle('on', open);
    if (open) { await openMonitor(); line.focus(); monitorCard.scrollIntoView({ block: 'nearest' }); } else { await closeMonitor(); refresh(); }
  };

  const look = async () => {
    ports = (await navigator.serial.getPorts()).filter((p) => p.connected !== false);
    if (!ports.includes(chosen)) chosen = ports.at(-1) ?? null;
    const names = ports.map(chip);
    select.replaceChildren(...(ports.length ? ports.map((p, i) => h('option', { value: String(i), selected: p === chosen }, names.filter((n) => n === names[i]).length > 1 ? `보드 ${i + 1} (${names[i]})` : `보드 (${names[i]})`)) : [h('option', {}, '연결된 보드 없음')]));
    dot.className = `dot ${ports.length ? 'ok' : 'bad'}`;
    found.textContent = ports.length ? (ports.length > 1 ? `${ports.length}개 연결됨` : '연결됨') : '연결 안 됨';
    hint.textContent = ports.length ? '다른 보드로 바꾸면 [보드 연결]을 다시 누르세요.' : '보드를 USB로 연결하고 [보드 연결]을 누르세요. 데이터 전송용 케이블이어야 합니다.';
    refresh();
  };
  const refresh = () => {
    const ready = Boolean(chosen) && !work;
    select.disabled = !ports.length || Boolean(work);
    add.disabled = Boolean(work);
    add.className = `button ${ports.length ? '' : 'main'}`;
    for (const b of [...uploads, watch, ask]) b.disabled = !ready;
    const filled = wifi.value.trim() && okPassword(password.value);
    save.disabled = !ready;
    save.className = `button ${filled && ready ? 'main' : ''}`;
    stop.disabled = !work;
    send.disabled = again.disabled = !monitor;
  };

  async function start(job, args, done) {
    if (work || !chosen) return;
    const resume = !monitorCard.hidden;
    work = new Work(chosen, (text, percent = 0, bad = false) => { say(text, bad ? 'warn' : 'soft'); bar.classList.toggle('busy', !percent); fill.style.width = `${percent}%`; });
    refresh();
    work.tell('보드에 연결하는 중');
    let failed = false;
    try {
      await closeMonitor();
      say(done(await work[job](...args)), 'good');
    } catch (error) { failed = true; say(error.message, 'warn'); }
    bar.classList.remove('busy');
    fill.style.width = failed ? '0' : '100%';
    work = null;
    uploads.forEach((b) => { b.textContent = '업로드'; });
    if (resume) await openMonitor(); else refresh();
  }
  const upload = async (board) => {
    const name = board.key === 'self' ? model || await chooseModel('ESP32') : '';
    if (board.key === 'self' && !name) return;
    if (name) await matchMask((await modelInfo(name).catch(() => null))?.info?.mask, '학습한 사진');
    uploads[BOARDS.indexOf(board)].textContent = '업로드 중';
    await start('flash', [board, name], () => { uploaded = true; return `${board.name} 업로드 완료.${board.after}`; });
    uploads[BOARDS.indexOf(board)].textContent = '업로드';
  };
  const connect = () => {
    const name = wifi.value.trim();
    if (!name || !okPassword(password.value)) { say(name ? '암호는 8자 이상이어야 합니다. 암호가 없는 와이파이면 비워 두세요.' : '와이파이 이름을 입력하세요.', 'warn'); (name ? password : wifi).focus(); return; }
    start('saveWifi', [name, password.value], connected);
  };
  const connected = ({ address, web }) => {
    if (web) settings.update({ ip: address, car_type: 'real' }); // PC용 펌웨어의 주소는 이 페이지에서 쓰지 못한다
    return web ? `연결 완료. 카메라 주소: ${address} (자동 입력)` : `카메라 주소: ${address}. PC용 펌웨어입니다. 이 페이지에서 쓰려면 웹용을 업로드하세요.`;
  };

  const step = (n, title, ...side) => h('div.board-line', {}, h('span.number-badge', {}, String(n)), h('span.headline.grow', {}, title), ...side);
  const changed = () => look();
  return openDialog('펌웨어 업로드', '', (body, footer, close, dialog) => {
    if (model) body.append(h('p', {}, `올릴 모델: `, h('b', {}, model), '. 아래에서 「ESP32-CAM · 단독 주행용」의 [업로드]를 누르세요.'));
    body.append(
      h('section.card.stack', {}, step(1, '보드 선택', dot, found), h('div.row.wrap', {}, select, equal(add, watch)), hint),
      h('section.card.stack', {}, step(2, '펌웨어 업로드'), BOARDS.map((b, i) => h('div.board-line', {}, h('div.grow', {}, h('b', {}, b.name), h('div.soft', {}, b.text)), uploads[i])), h('p.soft', {}, '저장된 와이파이와 속도 설정은 유지됩니다.')),
      h('section.card.stack', {}, step(3, '와이파이 연결', h('span.soft', {}, 'ESP32-CAM만 해당')), h('p.soft', {}, 'PC와 같은 2.4 GHz 와이파이를 입력하세요. 모바일 핫스팟도 2.4 GHz로 설정하세요. 암호가 없는 와이파이면 암호 칸을 비워 두세요.'),
        row(h('div.field.grow', {}, wifi), h('div.field.grow', {}, password), reveal), equal(save, ask)),
      monitorCard);
    footer.append(h('div.stack.grow', {}, bar, row(state, equal(stop, button('닫기', () => { if (!work) close(uploaded); else say('작업 중에는 닫을 수 없습니다. [취소]를 먼저 누르세요.', 'warn'); })))));
    navigator.serial.addEventListener('connect', changed);
    navigator.serial.addEventListener('disconnect', changed);
    dialog.addEventListener('close', () => {
      navigator.serial.removeEventListener('connect', changed);
      navigator.serial.removeEventListener('disconnect', changed);
      closeMonitor();
      password.value = '';
    });
    say('업로드할 펌웨어를 선택하세요.');
    look();
  }, { closable: () => { if (work) say('작업 중에는 닫을 수 없습니다. [취소]를 먼저 누르세요.', 'warn'); return !work; } });
}
export { LIBS, toast };
