import { createWriteStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { config } from "./config.js";
import { igLinkOf } from "./instagram.js";
import { assertSizeOk } from "./sticker.js";

const HOSTS = new Set(["x.com", "twitter.com", "mobile.twitter.com", "mobile.x.com"]);
const API = "https://api.fxtwitter.com";

export function xLinkOf(text) {
  const match = String(text || "").match(
    /https?:\/\/(?:mobile\.)?(?:twitter|x)\.com\/(?:i\/web\/|[^/\s]+\/)?status(?:es)?\/(\d+)/i
  );
  return match ? { source: "x", url: match[0], id: match[1] } : null;
}

export function socialLinkOf(text) {
  const x = xLinkOf(text);
  const ig = igLinkOf(text);
  if (!x) return ig;
  if (!ig) return x;
  return String(text).indexOf(x.url) <= String(text).indexOf(ig.url) ? x : ig;
}

export function videoLinkPlan(source, item) {
  if (source === "ig") {
    // O Instagram informa se o vídeo tem som. Sem som, uma versão só resolve.
    // Com som, as outras versões ficam de reserva: a escolhida pode vir muda.
    const audio = item.hasAudio !== false;
    return {
      sources: audio ? [item.url, ...(item.alternates || [])] : [item.url],
      cut: false,
      audio,
    };
  }
  return {
    sources: [item.url, ...(item.alternates || [])],
    cut: true,
    audio: true,
  };
}

function mp4Variants(item) {
  const formats = item?.formats || [];
  const variants = item?.variants || [];
  // GIF do X chega com bitrate 0 e um único MP4. Descartar bitrate falso
  // fazia o bot dizer que o post não tinha mídia.
  const fromFormats = formats
    .filter((entry) => entry.container === "mp4" && entry.url)
    .map((entry) => ({ url: entry.url, bitrate: Number(entry.bitrate) || 0 }));
  if (fromFormats.length) return fromFormats;
  return variants
    .filter((entry) => entry.content_type === "video/mp4" && entry.url)
    .map((entry) => ({ url: entry.url, bitrate: Number(entry.bitrate) || 0 }));
}

const PHOTO_NAME = /([?&])name=[^&]*/;

// A figurinha é 512px. "large" (~2048px no lado maior) chega nítida
// sem baixar o original, que em foto de câmera passa fácil dos 16 MB.
export function photoUrl(url) {
  if (!url) return null;
  if (PHOTO_NAME.test(url)) return url.replace(PHOTO_NAME, "$1name=large");
  return `${url}${url.includes("?") ? "&" : "?"}name=large`;
}

export function pickPhotos(tweet) {
  const items = (tweet?.media?.all || tweet?.media?.photos || [])
    .filter((entry) => entry.type === "photo" && entry.url);
  return items.map((entry) => photoUrl(entry.url));
}

export function pickVideo(tweet) {
  const items = tweet?.media?.all || tweet?.media?.videos || [];
  const item = items.find((entry) => entry.type === "video" || entry.type === "gif");
  if (!item) return null;
  const variants = mp4Variants(item);
  if (!variants.length) return null;
  // A figurinha final é 512px. A variante mais leve que ainda passa disso
  // chega boa e gasta menos disco e CPU do que o original em alta.
  const ranked = [...variants].sort((a, b) => a.bitrate - b.bitrate);
  const lightEnough = ranked.filter((entry) => entry.bitrate <= 900_000);
  const chosen = lightEnough.at(-1) || ranked[0];
  // A versão leve às vezes vem sem faixa de áudio. As mais pesadas ficam
  // de reserva para a figurinha sair com o som do vídeo.
  const alternates = ranked
    .filter((entry) => entry.url !== chosen.url)
    .sort((a, b) => b.bitrate - a.bitrate)
    .map((entry) => entry.url);
  return {
    url: chosen.url,
    alternates,
    // Todas as versões, da mais pesada para a mais leve. O !baixar escolhe por aqui.
    versions: [...ranked].reverse().map((entry) => ({ url: entry.url, bitrate: entry.bitrate })),
    seconds: Number(item.duration) || 0,
    kind: item.type,
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
  };
}

function qualityOf(entry) {
  return Number(entry.bitrate) || Number(entry.width) || 0;
}

// Ordem de tentativa para o !baixar: da melhor qualidade para a mais leve.
// No X, a taxa de bits e a duração estimam o tamanho, e o que passa do limite sai da lista.
// Se nada couber, fica a mais leve, e o download recusa se ela ainda for grande.
export function downloadSources(item, maxBytes) {
  const versions = item.versions?.length
    ? item.versions.filter((entry) => entry.url)
    : [item.url, ...(item.alternates || [])].filter(Boolean).map((url) => ({ url }));
  const seconds = Number(item.seconds) || 0;
  const ranked = [...versions].sort((a, b) => qualityOf(b) - qualityOf(a));
  const fits = ranked.filter((entry) => {
    if (!entry.bitrate || !seconds) return true;
    return (entry.bitrate * seconds) / 8 <= maxBytes;
  });
  return (fits.length ? fits : ranked.slice(-1)).map((entry) => entry.url);
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "zap-fig-bot" },
    signal: AbortSignal.timeout(20_000),
    redirect: "follow",
  });
  if (!response.ok) throw new Error("Não consegui abrir esse post do X.");
  return response.json();
}

async function loadTweet(link) {
  const parsed = typeof link === "string" ? xLinkOf(link) : link;
  if (!parsed) throw new Error("Esse link não é de um post do X.");
  try {
    const data = await fetchJson(`${API}/status/${parsed.id}`);
    if (!data?.tweet) throw new Error("sem post");
    return data.tweet;
  } catch {
    throw new Error("Não consegui abrir esse post do X.");
  }
}

export async function resolveXMedia(link) {
  const tweet = await loadTweet(link);
  const photos = pickPhotos(tweet);
  if (photos.length) return { kind: "photo", urls: photos };
  const video = pickVideo(tweet);
  if (video) return { kind: video.kind, ...video };
  throw new Error("Esse post não tem foto, vídeo nem GIF.");
}

export async function resolveXVideo(link) {
  const media = await resolveXMedia(link);
  if (media.kind === "photo") throw new Error("Esse post não tem vídeo nem GIF.");
  return media;
}

const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

function mediaHost(hostname) {
  if (hostname.endsWith("twimg.com")) return { prefix: "x", name: "X" };
  if (hostname.endsWith("cdninstagram.com") || hostname.endsWith("fbcdn.net")) {
    return { prefix: "ig", name: "Instagram" };
  }
  return null;
}

function extensionOf(url, type = "") {
  const name = new URL(url).pathname.split(".").pop()?.toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "mp4"].includes(name)) return name;
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("jpeg") || type.includes("jpg")) return "jpg";
  return "mp4";
}

export async function downloadMedia(url) {
  const target = new URL(url);
  const host = target.protocol === "https:" ? mediaHost(target.hostname) : null;
  if (!host) throw new Error("A mídia desse post não está disponível para download.");
  let response;
  try {
    response = await fetch(target, {
      headers: host.prefix === "ig"
        ? { "user-agent": BROWSER, referer: "https://www.instagram.com/" }
        : { "user-agent": "zap-fig-bot" },
      signal: AbortSignal.timeout(60_000),
      redirect: "follow",
    });
  } catch {
    throw new Error(`Não consegui baixar a mídia do ${host.name}.`);
  }
  if (!response.ok || !response.body) {
    throw new Error(`Não consegui baixar a mídia do ${host.name}.`);
  }
  const tmp = path.join(
    os.tmpdir(),
    `${host.prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.${extensionOf(url, response.headers.get("content-type") || "")}`
  );
  const announced = Number(response.headers.get("content-length") || 0);
  if (announced) assertSizeOk(announced);
  const max = config.maxMediaMB * 1024 * 1024;
  let received = 0;
  const limited = Readable.fromWeb(response.body);
  limited.on("data", (chunk) => {
    received += chunk.length;
    if (received > max) {
      limited.destroy(new Error(
        `Mídia muito pesada. Máximo: ${config.maxMediaMB}MB.`
      ));
    }
  });
  try {
    await pipeline(limited, createWriteStream(tmp));
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error.code === "ABORT_ERR"
      ? new Error(`O download da mídia do ${host.name} demorou demais.`)
      : error;
  }
  return tmp;
}

export async function downloadVideo(url) {
  return downloadMedia(url);
}

export { HOSTS };
