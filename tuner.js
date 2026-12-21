// Nota algılama ve yönlendirme mantığı. Ekrandan bağımsızdır, test edilebilir.

export const WINDOW = 4096;

// Standart akort (La = 440 Hz)
export const STRINGS = [
  { id: 6, letter: "E", name: "Mi", frequency: 82.407 },
  { id: 5, letter: "A", name: "La", frequency: 110.0 },
  { id: 4, letter: "D", name: "Re", frequency: 146.832 },
  { id: 3, letter: "G", name: "Sol", frequency: 195.998 },
  { id: 2, letter: "B", name: "Si", frequency: 246.942 },
  { id: 1, letter: "E", name: "Mi", frequency: 329.628 },
];

const centsBetween = (heard, target) => 1200 * Math.log2(heard / target);

/** Ses örneklerinden temel frekansı bulur (YIN algoritması). Nota yoksa null döner. */
export function detectPitch(input, sampleRate, { min = 60, max = 500, threshold = 0.15, minLevel = 0.002 } = {}) {
  const count = input.length;
  const maxLag = Math.floor(sampleRate / min) + 2;
  const window = count - maxLag;
  if (window <= maxLag) return null;

  let mean = 0;
  for (let i = 0; i < count; i++) mean += input[i];
  mean /= count;
  const x = new Float32Array(count);
  let power = 0;
  for (let i = 0; i < count; i++) {
    x[i] = input[i] - mean;
    power += x[i] * x[i];
  }
  if (Math.sqrt(power / count) <= minLevel) return null;

  // Sinyalin kendi gecikmeli haliyle farkı; tam periyotta sıfıra yaklaşır.
  const diff = new Float32Array(maxLag).fill(1);
  let sum = 0;
  for (let lag = 1; lag < maxLag; lag++) {
    let d = 0;
    for (let i = 0; i < window; i++) {
      const e = x[i] - x[i + lag];
      d += e * e;
    }
    sum += d;
    diff[lag] = sum > 0 ? (d * lag) / sum : 1;
  }

  const end = maxLag - 1;
  let lag = Math.max(2, Math.floor(sampleRate / max));
  while (lag < end && diff[lag] >= threshold) lag++;
  if (lag >= end) return null;
  // Gürültü küçük sahte dipler yaratır; eşik altındaki bölgenin en dibini al.
  let best = lag;
  for (; lag < end && diff[lag] < threshold; lag++) if (diff[lag] < diff[best]) best = lag;

  // Dibin çevresine parabol oturt: örnekler arası hassasiyet, gürültüye dayanıklı.
  const reach = Math.min(Math.max(1, Math.floor(best / 50)), end - best);
  let y0 = 0, y1 = 0, y2 = 0, s2 = 0, s4 = 0;
  for (let i = -reach; i <= reach; i++) {
    const y = diff[best + i];
    y0 += y; y1 += i * y; y2 += i * i * y;
    s2 += i * i; s4 += i ** 4;
  }
  const n = 2 * reach + 1;
  const curve = (n * y2 - s2 * y0) / (n * s4 - s2 * s2);
  const shift = curve > 0 ? Math.max(-reach, Math.min(reach, -(y1 / s2) / (2 * curve))) : 0;
  return sampleRate / (best + shift);
}

const OK_RANGE = 5;       // OK için izin verilen sapma (sent)
const OK_RELEASE = 8;     // OK'den çıkma sınırı; titremeyi önler
const OK_DELAY = 0.4;     // Bu kadar saniye doğru kalmalı
const MEMORY = 1.5;       // Ses kesilince son sonucun ekranda kalma süresi
const FAR_RANGE = 350;

/** Ham frekansları sakin, kararlı bir yönlendirmeye çevirir. */
export class Tuner {
  #selected = null;
  #lastHeard = -Infinity;
  #history; #outliers; #goodSince; #ok; #last;

  constructor() { this.reset(); }

  /** null ise en yakın tel otomatik seçilir. */
  get selected() { return this.#selected; }
  set selected(string) { this.#selected = string; this.reset(); }

  reset() {
    this.#history = [];
    this.#outliers = 0;
    this.#goodSince = null;
    this.#ok = false;
    this.#last = null;
  }

  /** advice: "tighten" | "loosen" | "hold" | "ok" | "far" */
  update(frequency, time) {
    if (frequency === null) {
      const silence = time - this.#lastHeard;
      if (silence > 0.3) this.#goodSince = null;
      if (silence > MEMORY) this.reset();
      return this.#last;
    }
    this.#lastHeard = time;

    // Tek seferlik sıçramaları atla; üst üste gelirse yeni nota kabul et.
    if (this.#history.length && Math.abs(centsBetween(frequency, this.#median())) > 80) {
      if (++this.#outliers < 2) return this.#last;
      this.reset();
    }
    this.#outliers = 0;
    this.#history.push(frequency);
    if (this.#history.length > 5) this.#history.shift();

    const pitch = this.#median();
    const distance = (s) => Math.abs(centsBetween(pitch, s.frequency));
    const string = this.#selected ?? STRINGS.reduce((a, b) => (distance(b) < distance(a) ? b : a));
    if (this.#last && this.#last.string !== string) {
      this.#goodSince = null;
      this.#ok = false;
    }
    const cents = centsBetween(pitch, string.frequency);

    if (Math.abs(cents) <= OK_RANGE) {
      this.#goodSince ??= time;
      if (time - this.#goodSince >= OK_DELAY) this.#ok = true;
    } else {
      this.#goodSince = null;
      if (Math.abs(cents) > OK_RELEASE) this.#ok = false;
    }

    let advice = cents < 0 ? "tighten" : "loosen";
    if (this.#ok) advice = "ok";
    else if (Math.abs(cents) > FAR_RANGE) advice = "far";
    else if (Math.abs(cents) <= OK_RANGE) advice = "hold";

    return (this.#last = { string, frequency: pitch, cents, advice });
  }

  #median() {
    return [...this.#history].sort((a, b) => a - b)[Math.floor(this.#history.length / 2)];
  }
}
