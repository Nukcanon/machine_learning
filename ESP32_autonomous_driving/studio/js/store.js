// 사진·모델·코드를 브라우저(IndexedDB)에 저장한다. 화면과 작업자(worker)가 함께 쓴다.
export const DIRECTIONS = ['직진', '오른쪽', '왼쪽', '정지', '후진'];
export const FOLDERS = ['_0_forward', '_1_right', '_2_left', '_3_stop', '_4_backward'];
const PREFIX = ['f', 'r', 'l', 's', 'b'];

let opening;
function open() {
  opening ??= new Promise((done, fail) => {
    const ask = indexedDB.open('ai_driving', 1);
    ask.onupgradeneeded = () => {
      const db = ask.result;
      db.createObjectStore('folders', { keyPath: 'name' });
      db.createObjectStore('photos', { keyPath: ['folder', 'file'] });
      db.createObjectStore('models', { keyPath: 'name' });
      db.createObjectStore('weights');
      db.createObjectStore('codes', { keyPath: 'name' });
    };
    ask.onsuccess = () => {
      ask.result.onversionchange = () => { ask.result.close(); opening = null; };
      ask.result.onclose = () => { opening = null; };
      done(ask.result);
    };
    ask.onerror = () => { opening = null; fail(ask.error); };
  });
  return opening;
}

const value = (ask) => new Promise((done, fail) => { ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error); });

// 한 번에 모두 저장되거나, 하나도 저장되지 않는다.
async function write(stores, work) {
  const db = await open();
  const tx = db.transaction(stores, 'readwrite');
  const ended = new Promise((done, fail) => {
    tx.oncomplete = done;
    // 실패한 요청의 오류가 원인(용량 초과 등)이다. tx.error는 비어 있을 수 있다
    tx.onerror = tx.onabort = (event) => fail(friendly(event.target?.error ?? tx.error));
  });
  ended.catch(() => {});
  let result;
  try { result = await work(...stores.map((s) => tx.objectStore(s))); } catch (error) {
    try { tx.abort(); } catch { /* 이미 끝남 */ }
    throw friendly(error);
  }
  await ended;
  return result;
}

const read = async (store, work) => value(work((await open()).transaction(store).objectStore(store)));

function friendly(error) {
  if (error?.name === 'QuotaExceededError') {
    return Object.assign(new Error('저장 공간이 부족합니다. [사진 관리]에서 쓰지 않는 폴더를 내보낸 뒤 지우세요.'), { name: 'QuotaExceededError' });
  }
  if (!error || error instanceof DOMException) { // 브라우저의 영어 오류는 이름만 덧붙인다
    return Object.assign(new Error(`저장하지 못했습니다. 다시 시도하세요.${error?.name ? ` (${error.name})` : ''}`), { name: error?.name ?? 'Error' });
  }
  return error;
}

const all = (folder) => IDBKeyRange.bound([folder], [folder, []]);

// ---------------------------------------------------------
// 사진 폴더
// ---------------------------------------------------------
const pad = (n, size = 2) => String(n).padStart(size, '0');
export function timeText(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}_${pad(date.getMinutes())}_${pad(date.getSeconds())}`;
}

let lastMicro = 0;
function photoTime() { // 같은 순간에 찍어도 이름이 겹치지 않게
  const now = Math.max(Math.round((performance.timeOrigin + performance.now()) * 1000), lastMicro + 1);
  lastMicro = now;
  return `${timeText(new Date(Math.floor(now / 1000)))}_${pad(now % 1000000, 6)}`;
}

export function photoName(value) {
  const time = photoTime();
  if ('label' in value) return `${FOLDERS[value.label]}/${PREFIX[value.label]}${time}.png`;
  const mark = (v) => (v < 0 ? '-' : '+') + pad(Math.abs(Math.round(v * 100)), 3);
  return `images/${time}_x${mark(value.steer)}_y${mark(value.speed)}.png`;
}

// 찍은 시간 순서로 늘어놓기 위한 값
export const timeOf = (file) => /\d{8}(?:_\d+)+/.exec(file)?.[0] ?? '';
export const total = (folder) => folder.counts.reduce((a, b) => a + b, 0);

export const folderList = async () => (await read('folders', (s) => s.getAll())).sort((a, b) => b.changed - a.changed);
export const getFolder = (name) => read('folders', (s) => s.get(name));

export async function newFolder(kind, mask, wanted = '') {
  const base = wanted || timeText() + (kind === 'speed' ? '_joystick' : '');
  return write(['folders'], async (folders) => {
    let name = base;
    for (let i = 2; await value(folders.getKey(name)) !== undefined; i++) name = `${base} (${i})`;
    const folder = { name, kind, mask, counts: kind === 'speed' ? [0] : [0, 0, 0, 0, 0], created: Date.now(), changed: Date.now() };
    folders.add(folder);
    return folder;
  });
}

// items: [{ file, blob, label } 또는 { file, blob, steer, speed }]
export async function addPhotos(name, items) {
  return write(['folders', 'photos'], async (folders, photos) => {
    const folder = await value(folders.get(name));
    if (!folder) throw new Error('사진을 저장할 폴더가 없습니다. [새 폴더]를 누르세요.');
    for (const item of items) {
      const old = await value(photos.get([name, item.file]));
      if (old) folder.counts[old.label ?? 0]--;
      photos.put({ folder: name, ...item });
      folder.counts[item.label ?? 0]++;
    }
    folder.changed = Date.now();
    folders.put(folder);
    return folder;
  });
}

export async function photoList(name) { // 사진 내용은 필요할 때 읽히므로 목록은 가볍다
  const list = await read('photos', (s) => s.getAll(all(name)));
  return list.map((p) => [timeOf(p.file), p]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, p]) => p);
}

export async function removePhotos(name, files) {
  return write(['folders', 'photos'], async (folders, photos) => {
    const folder = await value(folders.get(name));
    if (!folder) return null; // 이미 지운 폴더
    for (const file of files) {
      const old = await value(photos.get([name, file]));
      if (!old) continue;
      photos.delete([name, file]);
      folder.counts[old.label ?? 0]--;
    }
    folder.changed = Date.now();
    folders.put(folder);
    return folder;
  });
}

export const removeFolder = (name) => write(['folders', 'photos'], async (folders, photos) => { folders.delete(name); photos.delete(all(name)); });

// ---------------------------------------------------------
// 모델: kind는 'CNN', 'SPEED', 'ESP32'
// ---------------------------------------------------------
export const modelList = async () => (await read('models', (s) => s.getAll())).sort((a, b) => b.created - a.created);

export async function saveModel(kind, data, info = {}, wanted = '') {
  const time = timeText().replaceAll('_', '');
  const base = wanted || `model_${kind}_${time}`;
  return write(['models', 'weights'], async (models, weights) => {
    let name = base;
    for (let i = 2; await value(models.getKey(name)) !== undefined; i++) name = `${base} (${i})`;
    const { weights: bytes, ...rest } = data;
    const model = { name, kind, created: Date.now(), size: bytes.byteLength, info, ...rest };
    models.add(model);
    weights.add(bytes, name);
    return model;
  });
}

export async function getModel(name) {
  const model = await read('models', (s) => s.get(name));
  if (!model) throw new Error('모델이 없습니다. 다른 모델을 고르세요.');
  return { ...model, weights: await read('weights', (s) => s.get(name)) };
}

export const modelInfo = (name) => read('models', (s) => s.get(name)); // 가중치 없이 정보만

export const removeModel = (name) => write(['models', 'weights'], async (models, weights) => { models.delete(name); weights.delete(name); });

// ---------------------------------------------------------
// 고친 코드
// ---------------------------------------------------------
export const getCode = async (name) => (await read('codes', (s) => s.get(name)))?.text;
export const saveCode = (name, text) => write(['codes'], async (codes) => { codes.put({ name, text, changed: Date.now() }); });
export const removeCode = (name) => write(['codes'], async (codes) => { codes.delete(name); });

// ---------------------------------------------------------
// 저장 공간
// ---------------------------------------------------------
export async function space() {
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { used: usage, free: Math.max(quota - usage, 0) };
  } catch { return null; }
}
export const keepForever = () => navigator.storage?.persist?.().catch(() => false);
