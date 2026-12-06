import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { downloadSources, pickVideo } from "../link.js";
import { hasAudio } from "../media.js";
import { menuCategory, menuHome } from "../menu.js";

const MB = 1024 * 1024;

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-y", ...args], { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`))));
  });
}

test("X: escolhe a versão mais pesada que cabe no limite, pela taxa de bits e pela duração", () => {
  const sources = downloadSources({
    seconds: 120,
    versions: [
      { url: "https://video.twimg.com/alta.mp4", bitrate: 2_176_000 },
      { url: "https://video.twimg.com/media.mp4", bitrate: 950_000 },
      { url: "https://video.twimg.com/leve.mp4", bitrate: 632_000 },
    ],
  }, 16 * MB);
  // 2.176 Mbps em 2 minutos dá ~32 MB: fica de fora. As outras cabem.
  assert.deepEqual(sources, [
    "https://video.twimg.com/media.mp4",
    "https://video.twimg.com/leve.mp4",
  ]);
});

test("X: se nenhuma versão couber, fica a mais leve", () => {
  const sources = downloadSources({
    seconds: 120,
    versions: [
      { url: "https://video.twimg.com/alta.mp4", bitrate: 5_000_000 },
      { url: "https://video.twimg.com/media.mp4", bitrate: 3_000_000 },
    ],
  }, 16 * MB);
  assert.deepEqual(sources, ["https://video.twimg.com/media.mp4"]);
});

test("Instagram: vai da maior largura para a menor, sem estimar tamanho", () => {
  const sources = downloadSources({
    seconds: 90,
    versions: [
      { url: "https://cdninstagram/480.mp4", width: 480 },
      { url: "https://cdninstagram/1080.mp4", width: 1080 },
      { url: "https://cdninstagram/720.mp4", width: 720 },
    ],
  }, 16 * MB);
  assert.deepEqual(sources, [
    "https://cdninstagram/1080.mp4",
    "https://cdninstagram/720.mp4",
    "https://cdninstagram/480.mp4",
  ]);
});

test("sem lista de versões, usa a escolhida e as alternativas na ordem dada", () => {
  const sources = downloadSources({
    url: "https://cdninstagram/a.mp4",
    alternates: ["https://cdninstagram/b.mp4"],
  }, 16 * MB);
  assert.deepEqual(sources, ["https://cdninstagram/a.mp4", "https://cdninstagram/b.mp4"]);
});

test("pickVideo do X devolve todas as versões, da mais pesada para a mais leve", () => {
  const media = pickVideo({
    media: {
      videos: [{
        type: "video",
        duration: 12,
        width: 1280,
        height: 720,
        formats: [
          { container: "mp4", bitrate: 632000, url: "https://video.twimg.com/leve.mp4" },
          { container: "mp4", bitrate: 2176000, url: "https://video.twimg.com/alta.mp4" },
        ],
      }],
    },
  });
  assert.deepEqual(media.versions, [
    { url: "https://video.twimg.com/alta.mp4", bitrate: 2176000 },
    { url: "https://video.twimg.com/leve.mp4", bitrate: 632000 },
  ]);
});

test("hasAudio enxerga a faixa de som e avisa quando o vídeo é mudo", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "baixar-"));
  const loud = path.join(dir, "com-som.mp4");
  const mute = path.join(dir, "mudo.mp4");
  await ffmpeg(["-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-c:a", "aac", "-shortest", loud]);
  await ffmpeg(["-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", "-c:v", "libx264", "-an", mute]);
  try {
    assert.equal(await hasAudio(loud), true);
    assert.equal(await hasAudio(mute), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("o menu mostra a opção 7 Baixar e a página dela", () => {
  assert.match(menuHome(false).text, /\*7\* Baixar/);
  const page = menuCategory("7", false);
  assert.ok(page);
  assert.match(page.text, /!baixar/);
  assert.equal(menuCategory("baixar", false).text, page.text);
});
