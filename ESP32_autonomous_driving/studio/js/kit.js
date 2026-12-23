// 학생 코드에서 쓰는 부품 (작업자 안에서 돈다)
import { fetchLib } from './libs.js';
import * as store from './store.js';
import { toFile, fromFile } from './aidr.js';

const cfg = {};
const controls = { direction: -1, joystick: { x: 0, y: 0 }, stop: false, driving: false, saving: true, finish: false, learning: false, upload: false };
const waiting = new Map();
let asked = 0, tf = null, folder = null, learned = null; // learned: 학습에 쓴 사진 폴더와 그 폴더의 카메라 화면 설정
let taught = null; // 방향 모델이 배운 방향 [직진, 오른쪽, 왼쪽, 정지] (비중이 0이면 배우지 않음)

const post = (type, data = {}, move = []) => postMessage({ type, ...data }, move);
const ask = (what, data = {}) => new Promise((done, fail) => { waiting.set(++asked, { done, fail }); post('ask', { id: asked, what, data }); });

class Stop extends Error { name = 'Stop'; } // 고르기를 취소하면 오류 없이 끝낸다

// 목표 정확도 「끔」(0): 학습 코드는 정확도가 이 값에 닿으면 멈추므로, 예전 판의 코드도 닿지 않는 값을 준다
const given = (values) => (values.cnn_target === 0 ? { ...values, cnn_target: Infinity } : values);

export function setup(values, input) {
  Object.assign(cfg, given(values));
  Object.assign(controls, input.controls);
  folder = input.folder;
}

export function receive(data) {
  if (data.type === 'cfg') Object.assign(cfg, given(data.values));
  else if (data.type === 'input') Object.assign(controls, data.values);
  else if (data.type === 'folder') folder = data.name;
  else if (data.type === 'reply') {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.stop) job?.fail(new Stop(data.stop));
    else if (data.error) job?.fail(new Error(data.error));
    else job?.done(data.result);
  }
}

// ---------------------------------------------------------
// 무한 반복 막기: 3초 동안 한 번도 쉬지 않은 반복문을 멈춘다
// ---------------------------------------------------------
let last = performance.now(), ticks = 0;
export const alive = () => { last = performance.now(); };
setInterval(alive, 100);
function tick(line) {
  if ((++ticks & 15) === 0 && performance.now() - last > 3000) {
    throw Object.assign(new Error('반복문이 쉬지 않고 계속 돕니다. 끝나는 조건을 넣거나, 반복문 안에 await sleep(20);을 넣으세요.'), { line });
  }
  return true;
}
const breath = new MessageChannel(), breaths = [];
breath.port1.onmessage = () => { alive(); breaths.shift()?.(); };
const rest = () => new Promise((done) => { breaths.push(done); breath.port2.postMessage(0); }); // 다른 일을 처리할 틈
const sleep = (ms = 0) => new Promise((done) => { setTimeout(() => { alive(); done(); }, ms); });

const lines = [];
const word = (w) => (typeof w === 'string' ? w : typeof w === 'object' ? JSON.stringify(w) : String(w));
function print(...words) {
  lines.push(words.map(word).join(' '));
  if (lines.length === 1) setTimeout(() => post('print', { lines: lines.splice(0).slice(-200) }), 50);
}
console.log = print;

// ---------------------------------------------------------
// 사진 다루기. 사진 = { width, height, channels, data }
// ---------------------------------------------------------
async function toPixels(source) {
  const bitmap = await createImageBitmap(source);
  const { width, height } = bitmap;
  const paper = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  paper.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { width, height, channels: 4, data: paper.getImageData(0, 0, width, height).data };
}

function toPng(photo) {
  const canvas = new OffscreenCanvas(photo.width, photo.height);
  canvas.getContext('2d').putImageData(new ImageData(photo.data, photo.width, photo.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

function remap(photo, from) {
  const { width, height, channels, data } = photo, to = new data.constructor(data.length);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = from(x, y) * channels;
      for (let c = 0; c < channels; c++) to[at++] = data[start + c];
    }
  }
  return { ...photo, data: to };
}
const flipLeftRight = (photo) => remap(photo, (x, y) => y * photo.width + photo.width - 1 - x);
const flipUpDown = (photo) => remap(photo, (x, y) => (photo.height - 1 - y) * photo.width + x);

// 가장자리를 검게 가린다. 값은 640x480 화면 기준
function cover(photo, top, bottom, left, right) {
  if (!(top || bottom || left || right)) return photo;
  const { width, height, channels } = photo, data = photo.data.slice(), scale = width / 640;
  const [y0, y1, x0, x1] = [top, 480 - bottom, left, 640 - right].map((v) => v * scale);
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += channels) {
      if (y < y0 || y >= y1 || x < x0 || x >= x1) data[at] = data[at + 1] = data[at + 2] = 0;
    }
  }
  return { ...photo, data };
}

// 줄이기: 칸마다 안에 든 점들의 평균
function shrink(photo, width, height) {
  const { data, channels } = photo, to = new Uint8Array(width * height * 3);
  for (let y = 0, at = 0; y < height; y++) {
    const y0 = Math.floor(y * photo.height / height), y1 = Math.max(Math.floor((y + 1) * photo.height / height), y0 + 1);
    for (let x = 0; x < width; x++, at += 3) {
      const x0 = Math.floor(x * photo.width / width), x1 = Math.max(Math.floor((x + 1) * photo.width / width), x0 + 1);
      let r = 0, g = 0, b = 0;
      for (let py = y0; py < y1; py++) {
        for (let p = (py * photo.width + x0) * channels, end = p + (x1 - x0) * channels; p < end; p += channels) { r += data[p]; g += data[p + 1]; b += data[p + 2]; }
      }
      const count = (y1 - y0) * (x1 - x0);
      to[at] = r / count + 0.5; to[at + 1] = g / count + 0.5; to[at + 2] = b / count + 0.5;
    }
  }
  return { width, height, channels: 3, data: to };
}

function toGray(photo) {
  const { width, height, channels, data } = photo, to = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < to.length; i++, p += channels) to[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2] + 0.5;
  return { width, height, channels: 1, data: to };
}

// 조금씩 옮기고 확대·축소한다. 빈 자리는 가장자리 색으로 채운다.
function moveAndZoom(photo, moveX = 0.05, moveY = 0.05, zoom = 0.05) {
  const { width, height, channels, data } = photo, to = new Uint8Array(data.length);
  const any = (size) => (Math.random() * 2 - 1) * size;
  const zx = 1 + any(zoom), zy = 1 + any(zoom), dx = any(moveX) * width, dy = any(moveY) * height;
  const columns = new Int32Array(width), parts = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const from = Math.min(Math.max((x - width / 2) * zx + width / 2 + dx, 0), width - 1.001);
    columns[x] = from; parts[x] = from - columns[x];
  }
  const row = width * channels;
  for (let y = 0, at = 0; y < height; y++) {
    const from = Math.min(Math.max((y - height / 2) * zy + height / 2 + dy, 0), height - 1.001);
    const y0 = Math.floor(from), fy = from - y0;
    for (let x = 0; x < width; x++) {
      const p = y0 * row + columns[x] * channels, fx = parts[x];
      for (let c = p; c < p + channels; c++) {
        const top = data[c] + (data[c + channels] - data[c]) * fx, low = data[c + row] + (data[c + row + channels] - data[c + row]) * fx;
        to[at++] = top + (low - top) * fy + 0.5;
      }
    }
  }
  return { ...photo, data: to };
}

// ---------------------------------------------------------
// 자동차
// ---------------------------------------------------------
const car = {
  connect: () => ask('connect'),
  async photo() { // 가장 최근 사진 한 장. 연결이 끊기면 다시 이어질 때까지 기다린다
    for (;;) {
      const got = await ask('photo');
      alive();
      if (got.pixels) return { width: got.width, height: got.height, channels: 4, data: got.pixels };
      try { return await toPixels(new Blob([got.jpeg], { type: 'image/jpeg' })); } catch { /* 깨진 사진은 건너뜀 */ }
    }
  },
  send: (command) => post('send', { command: String(command) }),
};

// ---------------------------------------------------------
// 화면
// ---------------------------------------------------------
const screen = {
  show(photo) { // 흑백·RGB 사진도 화면에 그릴 수 있게 RGBA로 바꾼다
    const { width, height, channels, data } = photo;
    let pixels;
    if (channels === 4 && data instanceof Uint8ClampedArray) pixels = data.slice();
    else {
      pixels = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let p = 0, at = 0; at < pixels.length; p += channels, at += 4) for (let c = 0; c < 3; c++) pixels[at + c] = data[p + (channels >= 3 ? c : 0)];
    }
    post('show', { width, height, data: pixels }, [pixels.buffer]);
  },
  status: (text) => post('status', { text }),
  warn: (text) => post('warn', { text: String(text) }), // 실습 화면 위쪽 띠에 알림
  result: (values, ms = 0) => post('result', { values: Array.from(values), ms }),
  epoch(epoch, r) {
    if (r.again) return; // 새로 학습한 것이 없는 에폭
    print(`에폭 ${epoch}  오차 ${r.loss.toFixed(4)}  ${r.word} ${r.score.toFixed(4)}  검증 오차 ${r.checkLoss.toFixed(4)}  검증 ${r.word} ${r.checkScore.toFixed(4)}`);
    post('epoch', { epoch, result: r });
  },
  score(list, answers) { // 채점 결과와 사진 몇 장
    const count = Math.min(12, list.length);
    const samples = Array.from({ length: count }, (_, k) => {
      const i = Math.floor((k + 0.5) * list.length / count), { image, label, steer, speed } = list[i], { width, height, channels, data } = image;
      const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let p = 0, at = 0; p < data.length; p += channels, at += 4) for (let c = 0; c < 3; c++) pixels[at + c] = data[p + (channels === 3 ? c : 0)];
      return { width, height, pixels, answer: answers[i], label, steer, speed };
    });
    post('score', { all: list.map(({ label, steer, speed }) => ({ label, steer, speed })), answers, samples }, samples.map((s) => s.pixels.buffer));
  },
};

// ---------------------------------------------------------
// 사진 폴더
// ---------------------------------------------------------
const MASK = ['top', 'bottom', 'left', 'right', 'flip_h', 'flip_v'];
const photos = {
  choose: (kind) => ask('folder', { kind }),
  // value: { label } 또는 { steer, speed }. 폴더가 없으면 새로 만든다
  async save(photo, value) {
    try {
      folder ??= (await store.newFolder('label' in value ? 'direction' : 'speed', Object.fromEntries(MASK.map((k) => [k, cfg[k]])))).name;
      post('saved', { folder: await store.addPhotos(folder, [{ file: store.photoName(value), blob: await toPng(photo), ...value }]) });
    } catch (error) { // 저장만 멈추고 조종은 계속한다
      controls.saving = false;
      post('saved', { error: error.message });
    }
  },
  // 찍은 시간 순서로 불러온다. prepare는 사진을 모델에 넣을 크기로 바꾸는 함수
  async load(name, prepare) {
    const list = (await store.photoList(name)).filter((p) => p.label !== 4); // 후진은 학습하지 않음
    learned = { folder: name, mask: (await store.getFolder(name))?.mask ?? null };
    const ready = new Array(list.length);
    let next = 0, done = 0;
    const work = async () => {
      while (next < list.length) {
        const i = next++, { blob, file, label, steer, speed } = list[i];
        let photo;
        try { photo = await toPixels(blob); } catch { print(`${file}: 깨진 사진이라 건너뜁니다.`); }
        if (photo) ready[i] = label === undefined ? { image: prepare(photo), steer, speed } : { image: prepare(photo), label };
        alive();
        if (++done % 25 === 0 || done === list.length) post('progress', { text: '사진을 불러오는 중', done, total: list.length });
      }
    };
    await Promise.all(Array.from({ length: 8 }, work));
    const result = ready.filter(Boolean);
    if (result.length < 100) throw new Error(`사진이 ${result.length}장뿐입니다. 100장 이상 모은 뒤 학습하세요.`);
    print(`사진 ${result.length}장을 불러왔습니다.`);
    return result;
  },
};

// ---------------------------------------------------------
// 학습과 판단 (TensorFlow.js)
// ---------------------------------------------------------
const DEVICES = { webgpu: '그래픽(WebGPU)', webgl: '그래픽(WebGL)', cpu: 'CPU' };

async function addLib(key) {
  const url = await fetchLib(key);
  try { importScripts(url); } finally { URL.revokeObjectURL(url); }
}

// 작은 모델로 계산해 보고 값이 맞는 장치만 쓴다.
async function works(learn) {
  const x = tf.ones([1, 8, 8, 1]);
  const model = tf.sequential({ layers: [
    tf.layers.conv2d({ inputShape: [8, 8, 1], filters: 2, kernelSize: 3, strides: 2, padding: 'same', activation: 'relu', kernelInitializer: 'ones' }),
    tf.layers.flatten(), tf.layers.dense({ units: 1, kernelInitializer: 'ones' })] });
  const answer = async () => { const out = tf.tidy(() => model.predict(x)); const v = (await out.data())[0]; out.dispose(); return v; };
  try {
    const first = await answer();
    if (!(Math.abs(first - 242) < 0.5)) return false; // 손으로 계산한 값
    if (!learn) return true;
    const optimizer = tf.train.sgd(0.00001);
    tf.tidy(() => { optimizer.minimize(() => model.apply(x, { training: true }).square().mean()); });
    optimizer.dispose();
    return await answer() < first;
  } finally { x.dispose(); model.dispose(); }
}

// 합성곱 가중치의 기울기를 빠르게 구한다. TensorFlow.js의 기본 방법은 앞쪽 층에서 8배까지 느리다.
// 사진 묶음과 색(채널)의 자리를 바꾸면 기울기도 합성곱 한 번으로 나온다(값은 같다).
function fastGradient() {
  const original = tf.getGradient('Conv2D');
  const gradFunc = (dy, saved, attrs) => {
    const grads = original.gradFunc(dy, saved, attrs), [x, filter] = saved, { strides, pad, dilations, dataFormat } = attrs;
    const stride = Array.isArray(strides) ? strides[0] : strides;
    const simple = (pad === 'same' || pad === 'valid') && [strides].flat().every((v) => v === stride) && [dilations ?? 1].flat().every((v) => v === 1) && (dataFormat ?? 'NHWC') === 'NHWC';
    if (!simple) return grads;
    grads.filter = () => {
      const [high, wide, from, to] = filter.shape;
      const edge = (size, out, kernel) => { const all = pad === 'same' ? Math.max((out - 1) * stride + kernel - size, 0) : 0; return [all >> 1, all - (all >> 1)]; };
      const sides = [[0, 0], edge(x.shape[1], dy.shape[1], high), edge(x.shape[2], dy.shape[2], wide), [0, 0]];
      const wider = sides.flat().some(Boolean) ? tf.pad(x, sides) : x;
      return tf.conv2d(wider.transpose([3, 1, 2, 0]), dy.transpose([1, 2, 0, 3]), 1, 'valid', 'NHWC', stride).slice([0, 0, 0, 0], [from, high, wide, to]).transpose([1, 2, 0, 3]);
    };
    return grads;
  };
  tf.unregisterGradient('Conv2D');
  tf.registerGradient({ ...original, gradFunc });
}

export async function startTensorflow() {
  post('progress', { text: 'TensorFlow.js를 불러오는 중' });
  await addLib('tf');
  tf = self.tf;
  tf.enableProdMode();
  const learn = controls.learning;
  // WebAssembly 장치는 .wasm 파일을 내용 확인(무결성 검사) 없이 받아야 해서 쓰지 않는다
  const order = !learn ? ['webgl', 'webgpu', 'cpu'] : cfg.device === 'auto' ? ['webgpu', 'webgl', 'cpu'] : [cfg.device, 'webgl', 'cpu'];
  let device = '';
  for (const name of new Set(order)) {
    try {
      if (name === 'webgpu') {
        if (!(await navigator.gpu?.requestAdapter())) continue;
        await addLib('tfWebgpu');
      }
      if (name === 'webgl') tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', 256 * 1024 * 1024); // 다 쓴 그래픽 메모리를 돌려줌
      if (await tf.setBackend(name) && await works(learn)) { device = name; break; }
    } catch { /* 다음 장치로 */ }
  }
  if (!device) throw new Error('이 브라우저에서는 학습 계산을 할 수 없습니다. 최신 크롬이나 엣지에서 여세요.');
  if (learn) {
    if (device === 'webgpu') fastGradient(); // WebGL은 기본 방법이 더 빠름
    print(`계산 장치: ${DEVICES[device]}`);
    post('device', { device, text: DEVICES[device] });
  }
}

function toTensor(images) {
  const { width, height, channels } = images[0], size = width * height * channels;
  const all = new Float32Array(images.length * size);
  images.forEach((image, i) => all.set(image.data, i * size));
  return tf.tensor4d(all, [images.length, height, width, channels]);
}

async function predict(model, image) {
  const out = tf.tidy(() => model.predict(toTensor([image])));
  try { return Array.from(await out.data()); } finally { out.dispose(); }
}

let epochSize = 0;
function* makeBatches(list, size, shuffle = true) {
  if (shuffle) epochSize = list.length;
  const order = list.map((_, i) => i);
  if (shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let i = 0; i < order.length; i += size) yield order.slice(i, i + size).map((k) => list[k]);
}

// 모델을 조금씩 고쳐 가며 학습한다.
// 방향: new Trainer(model, { rate, weights })   속도·방향: new Trainer(model, { rate, goal: 'number' })
const things = new Set();
class Trainer {
  constructor(model, { rate = 0.001, weights = [1, 1, 1, 1], goal = 'label' } = {}) {
    Object.assign(this, { model, weights, goal, best: null, waited: 0, total: 0, told: 0 });
    if (goal === 'label') taught = weights.map((w) => w > 0);
    this.optimizer = tf.train.adam(rate);
    this.word = goal === 'label' ? '정확도' : '차이';
    this.clear();
    things.add(this);
  }

  clear() { this.sum = { loss: 0, score: 0, count: 0, weight: 0 }; }

  set rate(value) { this.optimizer.learningRate = value; }

  // 오차의 합과 점수의 합
  measure(batch, training) {
    const guess = this.model.apply(toTensor(batch.map((p) => p.image)), { training });
    if (this.goal === 'number') {
      const gap = guess.sub(tf.tensor2d(batch.map((p) => [p.steer, p.speed])));
      return [gap.square().mean().mul(batch.length), gap.abs().mean().mul(batch.length)];
    }
    const labels = tf.tensor1d(batch.map((p) => p.label), 'int32'), weight = tf.tensor1d(batch.map((p) => this.weights[p.label]));
    const loss = guess.clipByValue(1e-7, 1).log().mul(tf.oneHot(labels, guess.shape[1])).sum(1).neg().mul(weight).sum();
    const score = guess.argMax(1).equal(labels).toFloat().mul(weight).sum();
    return [loss, score];
  }

  weigh(batch) { return this.goal === 'number' ? batch.length : batch.reduce((sum, p) => sum + this.weights[p.label], 0); }

  // 묶음 하나로 모델을 한 번 고친다
  async step(batch) {
    let score;
    const loss = tf.tidy(() => this.optimizer.minimize(() => {
      const [a, b] = this.measure(batch, true);
      score = tf.keep(b);
      return a.div(batch.length);
    }, true));
    const [[a], [b]] = await Promise.all([loss.data(), score.data()]);
    loss.dispose();
    score.dispose();
    if (!Number.isFinite(a)) throw new Error('오차가 너무 커졌습니다. [학습] 설정에서 학습률을 줄이거나 계산 장치를 바꾸세요.');
    this.sum.loss += a * batch.length;
    this.sum.score += b;
    this.sum.count += batch.length;
    this.sum.weight += this.weigh(batch);
    await rest();
    if (performance.now() - this.told > 200) { this.told = performance.now(); post('step', { count: this.sum.count, total: epochSize }); }
  }

  // 검증 사진으로 채점하고, 지금까지 가장 좋은 모델이면 기억한다
  async check(list) {
    if (!list.length) throw new Error('검증할 사진이 없습니다. 방향마다 사진을 더 모으세요.');
    // 이번 에폭에 학습한 묶음이 없으면([학습 마치기]를 바로 누름) 앞 에폭의 결과를 그대로 쓴다
    if (!this.sum.count && this.last) return { ...this.last, again: true };
    let loss = 0, score = 0, weight = 0;
    for (const batch of makeBatches(list, 32, false)) {
      const [a, b] = tf.tidy(() => this.measure(batch, false));
      loss += (await a.data())[0];
      score += (await b.data())[0];
      a.dispose();
      b.dispose();
      weight += this.weigh(batch);
      await rest();
    }
    const { sum } = this;
    const result = { word: this.word, loss: sum.loss / sum.count, score: sum.score / sum.weight, checkLoss: loss / list.length, checkScore: score / weight };
    if (!sum.count) Object.assign(result, { loss: result.checkLoss, score: result.checkScore }); // 첫 에폭부터 학습한 묶음이 없음
    this.clear();
    this.last = result;
    const rank = this.goal === 'label' ? result.checkScore : -result.checkLoss;
    if (!this.best || rank > this.best.rank) {
      this.best?.weights.forEach((w) => w.dispose());
      this.best = { rank, weights: this.model.getWeights().map((w) => w.clone()) };
      this.waited = 0;
    } else this.waited++;
    return result;
  }

  // 검증 점수가 가장 좋았던 때의 모델로 되돌린다
  useBest() {
    if (this.best) this.model.setWeights(this.best.weights);
    this.dispose();
  }

  // 사진마다 모델의 답을 구한다
  async predict(list) {
    const answers = [];
    for (const batch of makeBatches(list, 32, false)) {
      const out = tf.tidy(() => this.model.predict(toTensor(batch.map((p) => p.image))));
      answers.push(...await out.array());
      out.dispose();
      await rest();
    }
    return answers;
  }

  dispose() {
    this.best?.weights.forEach((w) => w.dispose());
    this.best = null;
    if (things.delete(this)) this.optimizer.dispose();
  }
}

function smallModel() { // 펌웨어의 cnn.h와 같은 구조
  const conv = (filters, kernelSize) => tf.layers.conv2d({ filters, kernelSize, strides: 2, padding: 'same', activation: 'relu' });
  return tf.sequential({ layers: [
    tf.layers.rescaling({ scale: 1 / 127.5, offset: -1, inputShape: [60, 80, 1] }), conv(12, 5), conv(24, 3), conv(32, 3),
    tf.layers.flatten(), tf.layers.dense({ units: 48, activation: 'relu' }), tf.layers.dense({ units: 4, activation: 'softmax' })] });
}

const models = {
  async choose(kind) {
    const name = await ask('model', { kind });
    const saved = await store.getModel(name);
    let model;
    if (kind === 'ESP32') {
      model = smallModel();
      const weights = fromFile(saved.weights).map(({ shape, data }) => tf.tensor(data, shape));
      model.setWeights(weights);
      weights.forEach((w) => w.dispose());
    } else {
      model = await tf.loadLayersModel(tf.io.fromMemory({ modelTopology: saved.topology, weightSpecs: saved.specs, weightData: saved.weights }));
    }
    const blank = tf.zeros([1, ...model.inputs[0].shape.slice(1)]);
    const out = tf.tidy(() => model.predict(blank)); // 첫 판단이 늦지 않게 미리 한 번
    await out.data();
    out.dispose();
    blank.dispose();
    model.savedName = name;
    post('model', { name, ways: Array.isArray(saved.info?.ways) ? saved.info.ways : null });
    return model;
  },
  async save(model, kind) {
    let data;
    if (kind === 'ESP32') {
      data = { weights: toFile(await Promise.all(model.getWeights().map(async (w) => ({ shape: w.shape, data: await w.data() })))) };
    } else {
      await model.save(tf.io.withSaveHandler(async (made) => {
        data = { topology: made.modelTopology, specs: made.weightSpecs, weights: await new Blob([].concat(made.weightData)).arrayBuffer() };
        return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: 'JSON' } };
      }));
    }
    const { name } = await store.saveModel(kind, data, { ...learned, ...(taught && { ways: taught }) }); // 학습한 사진 폴더, 카메라 화면 설정, 배운 방향을 함께 기록
    print(`모델을 저장했습니다: ${name}`);
    post('modelSaved', { name, kind });
    return name;
  },
};

// 단독 주행용 모델을 ESP32-CAM에 올리는 창을 연다
const board = { upload(model) { controls.upload = false; return ask('upload', { name: model.savedName }); } };

export const tools = () => ({
  cfg, controls, car, screen, photos, models, board, tf, Trainer, predict, makeBatches,
  flipLeftRight, flipUpDown, cover, shrink, toGray, moveAndZoom, sleep, print, __tick: tick,
});

export async function finish() { // 남은 출력까지 보내고 끝낸다
  things.forEach((t) => t.dispose());
  await sleep(60);
}
