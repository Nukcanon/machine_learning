// 키보드로 조종

// ---------------------------------------------------------
// 1. 카메라 화면 맞추기
// ---------------------------------------------------------
function adjust(photo) {
  if (cfg.flip_h) photo = flipLeftRight(photo);
  if (cfg.flip_v) photo = flipUpDown(photo);
  return cover(photo, cfg.top, cfg.bottom, cfg.left, cfg.right);
}

// ---------------------------------------------------------
// 2. 모터 제어
// ---------------------------------------------------------
const commands = ['fwd', 'right', 'left', 'stop', 'back'];
const names = ['직진', '오른쪽', '왼쪽', '정지', '후진'];

async function drive() {
  while (true) {
    const direction = controls.direction; // 누른 단추의 번호 (-1이면 누르지 않음)
    car.send(commands[direction] ?? 'stop');
    screen.status(names[direction] ?? '정지');
    await sleep(100);
  }
}

// ---------------------------------------------------------
// 3. 조종하기
// ---------------------------------------------------------
async function watch() {
  while (true) {
    const photo = await car.photo(); // 가장 최근 사진 한 장
    screen.show(adjust(photo));
  }
}

await car.connect();
await Promise.all([drive(), watch()]); // 조종과 사진 받기를 함께
