import { detectPitch, STRINGS, Tuner, WINDOW } from "../tuner.js";

let failures = 0, total = 0;
function check(ok, text) {
  total++;
  if (!ok) failures++;
  console.log(ok ? "GEÇTİ" : "KALDI", text);
}

let seed = 1;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 31) - 1;

/** Zayıf temel sesli, sönen ve gürültülü gitar teli. */
function pluck(f, rate, seconds, noise) {
  const levels = [0.4, 1, 0.7, 0.4, 0.25, 0.15];
  return Float32Array.from({ length: rate * seconds }, (_, n) => {
    const t = n / rate;
    let v = 0;
    levels.forEach((a, i) => {
      const k = i + 1;
      v += a * Math.exp(-t * (0.8 + 0.5 * k)) * Math.sin(2 * Math.PI * f * k * Math.sqrt(1 + 0.00005 * k * k) * t + k);
    });
    return 0.05 * v + noise * random();
  });
}

function run(samples, rate, tuner = new Tuner(), from = 0) {
  let reading = null;
  for (let i = 0; i + WINDOW <= samples.length; i += Math.floor(rate * 0.06)) {
    reading = tuner.update(detectPitch(samples.subarray(i, i + WINDOW), rate), from + (i + WINDOW) / rate);
  }
  return reading;
}

const shifted = (f, cents) => f * 2 ** (cents / 1200);

for (const rate of [44100, 48000]) {
  for (const string of STRINGS) {
    for (const cents of [-40, -12, 0, 12, 40]) {
      const r = run(pluck(shifted(string.frequency, cents), rate, 1.5, 0.002), rate);
      const want = cents === 0 ? "ok" : cents < 0 ? "tighten" : "loosen";
      check(r?.string === string && r.advice === want && Math.abs(r.cents - cents) < 3,
        `${rate} Hz, ${string.id}. tel ${string.name}, sapma ${cents} -> ölçülen ${r?.cents.toFixed(1)}`);
    }
  }
}

const rate = 48000;
check(run(new Float32Array(rate), rate) === null, "sessizlikte sonuç yok");
check(run(Float32Array.from({ length: rate }, () => 0.05 * random()), rate) === null, "yalnız gürültüde sonuç yok");

const manual = new Tuner();
manual.selected = STRINGS[5];
check(run(pluck(246.942, rate, 1, 0), rate, manual)?.advice === "far", "1. tel seçiliyken 2. tel çalınırsa 'sık' demez");

const tuner = new Tuner();
run(pluck(110, rate, 1.5, 0), rate, tuner);
const next = run(pluck(shifted(146.832, -20), rate, 1, 0), rate, tuner, 1.6);
check(next?.string.id === 4 && next.advice === "tighten", "La'dan Re'ye geçince eski OK kalmaz");
check(tuner.update(null, 3) !== null && tuner.update(null, 5) === null, "ses kesilince sonuç kısa süre kalır, sonra silinir");

console.log(failures ? `${failures}/${total} TEST KALDI` : `${total} TESTİN HEPSİ GEÇTİ`);
process.exit(failures ? 1 : 0);
