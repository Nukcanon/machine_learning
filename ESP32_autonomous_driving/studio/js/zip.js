// zip 만들기와 풀기. 사진은 이미 압축돼 있어 그대로 담는다.
const table = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes, crc = 0) {
  crc = ~crc;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

const LIMIT = 0xFFFFFFFF;

// files: 이름과 내용(글자, 바이트, Blob)의 목록. progress(끝난 수, 전체)
export async function makeZip(files, progress = () => {}) {
  const parts = [], list = [];
  const now = new Date();
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  let offset = 0;
  for (const [i, [name, data]] of files.entries()) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const title = new TextEncoder().encode(name);
    const head = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [8, 0, 2], [10, time, 2], [12, day, 2], [14, crc, 4], [18, blob.size, 4], [22, blob.size, 4], [26, title.length, 2], [28, 0, 2]]
      .forEach(([at, v, size]) => (size === 4 ? head.setUint32(at, v, true) : head.setUint16(at, v, true)));
    parts.push(head, title, blob);
    const entry = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [10, 0, 2], [12, time, 2], [14, day, 2], [16, crc, 4], [20, blob.size, 4], [24, blob.size, 4], [28, title.length, 2], [42, offset, 4]]
      .forEach(([at, v, size]) => (size === 4 ? entry.setUint32(at, v, true) : entry.setUint16(at, v, true)));
    list.push(entry, title);
    offset += 30 + title.length + blob.size;
    if (offset > LIMIT || files.length > 65535) throw new Error('한 번에 내보낼 수 있는 크기(4 GB)를 넘었습니다. 폴더를 나누어 내보내세요.');
    if (i % 50 === 49) progress(i + 1, files.length);
  }
  const size = list.reduce((sum, p) => sum + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...list, end], { type: 'application/zip' });
}

const broken = () => new Error('zip 파일을 읽을 수 없습니다. 다른 파일을 고르세요.');

// [{ path, open() → Blob }] 목록을 돌려준다. 내용은 open을 부를 때 푼다.
export async function readZip(file) {
  const bytes = async (from, size) => new DataView(await file.slice(from, from + size).arrayBuffer());
  const tailAt = Math.max(0, file.size - 65557);
  const tail = await bytes(tailAt, file.size - tailAt);
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw broken();
  const count = tail.getUint16(at + 10, true), size = tail.getUint32(at + 12, true), from = tail.getUint32(at + 16, true);
  if (from === LIMIT || count === 65535) throw new Error('4 GB가 넘는 zip은 열 수 없습니다. 압축을 풀고 [폴더 가져오기]를 누르세요.');
  const list = await bytes(from, size), files = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw broken();
    const flags = list.getUint16(p + 8, true), method = list.getUint16(p + 10, true), packed = list.getUint32(p + 20, true);
    const nameSize = list.getUint16(p + 28, true), start = list.getUint32(p + 42, true);
    const raw = new Uint8Array(list.buffer, p + 46, nameSize);
    const path = new TextDecoder(flags & 0x800 ? 'utf-8' : 'euc-kr').decode(raw).replaceAll('\\', '/');
    p += 46 + nameSize + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    if (path.endsWith('/')) continue;
    files.push({
      path,
      async open() {
        const head = await bytes(start, 30);
        const data = file.slice(start + 30 + head.getUint16(26, true) + head.getUint16(28, true)).slice(0, packed);
        if (method === 0) return data;
        if (method !== 8) throw broken();
        return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return files;
}
