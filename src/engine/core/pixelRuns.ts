/*
 * 화소 묶음 압축 — 같은 색이 이어지면 (길이, 색) 두 칸, 아니면 (길이, 화소들…).
 * 페이지가 닫히는 순간 쓰려고 만든 것이라 기다림이 없어야 한다(PNG 굽기는 비동기).
 * 머리 칸의 맨 위 비트 = 1 이면 되풀이.
 */
const REPEAT = 0x80000000;

export function packPixels(data: Uint8ClampedArray): Uint8Array {
  const px = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  const n = px.length;
  const out = new Uint32Array(n + (n >> 2) + 2);
  let o = 0;
  let lit = -1; // 지금 쌓는 «그대로» 묶음의 머리 칸
  for (let i = 0; i < n; ) {
    const v = px[i];
    let j = i + 1;
    while (j < n && px[j] === v) j++;
    const run = j - i;
    if (run >= 4) {
      out[o++] = REPEAT | run;
      out[o++] = v;
      lit = -1;
    } else {
      if (lit < 0) {
        lit = o++;
        out[lit] = 0;
      }
      for (let k = i; k < j; k++) out[o++] = v;
      out[lit] += run;
    }
    i = j;
  }
  return new Uint8Array(out.buffer, 0, o * 4);
}

/** 크기가 안 맞으면(손상) null */
export function unpackPixels(bytes: Uint8Array, pixels: number): Uint8ClampedArray<ArrayBuffer> | null {
  if (bytes.length % 4) return null;
  const src = new Uint32Array(bytes.slice().buffer);
  const out = new Uint32Array(pixels);
  let p = 0;
  for (let i = 0; i < src.length; ) {
    const h = src[i++];
    const len = h & 0x7fffffff;
    if (p + len > pixels) return null;
    if (h & REPEAT) out.fill(src[i++], p, p + len);
    else {
      if (i + len > src.length) return null;
      out.set(src.subarray(i, i + len), p);
      i += len;
    }
    p += len;
  }
  return p === pixels ? new Uint8ClampedArray(out.buffer) : null;
}
