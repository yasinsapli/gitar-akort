import { detectPitch, STRINGS, Tuner, WINDOW } from "./tuner.js";

const $ = (id) => document.getElementById(id);
const tuner = new Tuner();
const TITLES = {
  tighten: "Teli sık ↑",
  loosen: "Teli gevşet ↓",
  hold: "Güzel, böyle kalsın",
  ok: "OK",
  far: "Çok uzak",
};
// Yalnızca deneme için: ?demo=108.5 mikrofon yerine bu frekansta yapay ses kullanır.
const demo = Number(new URLSearchParams(location.search).get("demo"));

let session = null; // { context, stream, timer, wakeLock }
let reading = null;

const buttons = STRINGS.map((string) => {
  const button = document.createElement("button");
  button.type = "button";
  button.innerHTML = `<b>${string.letter}</b><small>${string.id}</small>`;
  button.setAttribute("aria-label", `${string.id}. tel, ${string.name}`);
  button.onclick = () => select(tuner.selected === string ? null : string);
  $("strings").append(button);
  return button;
});

function select(string) {
  tuner.selected = string;
  reading = null;
  render();
}

function render() {
  const target = reading?.string ?? tuner.selected;
  const advice = reading?.advice;
  document.body.dataset.advice = advice ?? "";
  $("letter").textContent = target?.letter ?? "–";
  $("name").textContent = target ? `${target.name} · ${target.id}. tel` : "Standart akort";
  $("title").textContent = TITLES[advice] ?? "Bir tel çal";
  $("detail").textContent = !reading
    ? "Telefonu gitara yakın tut"
    : advice === "far"
      ? "Doğru teli çaldığından emin ol"
      : `${reading.frequency.toFixed(1)} Hz → ${reading.string.frequency.toFixed(1)} Hz`;
  $("needle").hidden = !reading;
  if (reading) $("needle").style.left = `${50 + Math.max(-50, Math.min(50, reading.cents))}%`;
  buttons.forEach((button, i) => {
    button.classList.toggle("active", STRINGS[i] === target);
    button.setAttribute("aria-pressed", STRINGS[i] === tuner.selected);
  });
  $("auto").disabled = !tuner.selected;
  $("auto").textContent = tuner.selected ? "Otomatiğe dön" : "Teli otomatik buluyor";
}

async function openSource(context) {
  if (demo > 0) {
    const gain = new GainNode(context, { gain: 0.05 });
    [1, 0.8, 0.4].forEach((level, i) => {
      const tone = new OscillatorNode(context, { frequency: demo * (i + 1) });
      tone.connect(new GainNode(context, { gain: level })).connect(gain);
      tone.start();
    });
    return { node: gain, stream: null };
  }
  // Konuşma için yapılan ses işlemeleri tel sesini bozar; kapatılmasını iste.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  return { node: new MediaStreamAudioSourceNode(context, { mediaStream: stream }), stream };
}

async function start() {
  $("start").disabled = true;
  $("error").textContent = "";
  let context, stream;
  try {
    if (!demo && !navigator.mediaDevices?.getUserMedia) throw new Error("unsupported");
    context = new AudioContext();
    const resumed = context.resume(); // Safari bunu dokunma anında ister
    const source = await openSource(context);
    stream = source.stream;
    await resumed;
    if (document.hidden) throw new Error("hidden");

    const analyser = new AnalyserNode(context, { fftSize: WINDOW });
    source.node.connect(analyser);
    const samples = new Float32Array(WINDOW);
    const timer = setInterval(() => {
      if (context.state !== "running") return stop("Dinleme durdu. Devam etmek için Başla'ya dokun.");
      analyser.getFloatTimeDomainData(samples);
      reading = tuner.update(detectPitch(samples, context.sampleRate), performance.now() / 1000);
      render();
    }, 60);
    session = { context, stream, timer, source: source.node };
    stream?.getTracks().forEach((track) => {
      track.onended = () => stop("Mikrofon bağlantısı kesildi. Yeniden Başla'ya dokun.");
    });
    $("welcome").hidden = true;
    render();
    // Akort sırasında ekran kararmasın (destekleyen tarayıcılarda).
    const current = session;
    navigator.wakeLock?.request("screen").then((lock) => {
      if (session === current) current.wakeLock = lock;
      else lock.release();
    }).catch(() => {});
  } catch (error) {
    stream?.getTracks().forEach((track) => track.stop());
    context?.close();
    $("error").textContent = {
      NotAllowedError: "Mikrofon izni verilmedi. Safari'de sayfa ayarlarından mikrofona izin verip yeniden dene.",
      NotFoundError: "Mikrofon bulunamadı.",
    }[error.name] ?? (error.message === "hidden" ? "" : "Mikrofon başlatılamadı. Sayfayı yenileyip yeniden dene.");
  } finally {
    $("start").disabled = false;
  }
}

function stop(message = "") {
  if (!session) return;
  const { context, stream, timer, wakeLock } = session;
  session = null;
  clearInterval(timer);
  stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
  context.close();
  wakeLock?.release();
  tuner.reset();
  reading = null;
  render();
  $("error").textContent = message;
  $("welcome").hidden = false;
}

$("start").onclick = start;
$("auto").onclick = () => select(null);
// Uygulamadan çıkınca mikrofonu bırak.
document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
render();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
