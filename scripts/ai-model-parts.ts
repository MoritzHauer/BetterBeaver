/**
 * Prints the `file` entry for a model that the app downloads (plan 0030 step
 * 5): its size and the SHA-256 of every part. Reads the file once and keeps
 * none of it.
 *
 *   node scripts/ai-model-parts.ts <id> <url or path>
 *
 * The URL has to name one version for good, on Hugging Face
 * `https://huggingface.co/<org>/<repo>/resolve/<commit>/<file>`. Compare the
 * SHA-256 of the whole file, which goes to stderr, with the one its page shows.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

const PART_BYTES = 32 * 1024 * 1024;

const [id, source] = process.argv.slice(2);
if (id === undefined || source === undefined) {
  console.error("Usage: node scripts/ai-model-parts.ts <id> <url or path>");
  process.exit(1);
}

async function* read(from: string): AsyncGenerator<Uint8Array> {
  if (!/^https?:/.test(from)) {
    yield* createReadStream(from) as AsyncIterable<Uint8Array>;
    return;
  }
  const response = await fetch(from);
  if (!response.ok || response.body === null) {
    throw new Error(`${from} answered ${response.status}`);
  }
  yield* response.body as unknown as AsyncIterable<Uint8Array>;
}

const whole = createHash("sha256");
const sha256: string[] = [];
let part = createHash("sha256");
let inPart = 0;
let bytes = 0;
for await (const chunk of read(source)) {
  whole.update(chunk);
  bytes += chunk.length;
  for (let at = 0; at < chunk.length;) {
    const piece = chunk.subarray(at, at + PART_BYTES - inPart);
    part.update(piece);
    inPart += piece.length;
    at += piece.length;
    if (inPart === PART_BYTES) {
      sha256.push(part.digest("hex"));
      part = createHash("sha256");
      inPart = 0;
    }
  }
}
if (inPart > 0) {
  sha256.push(part.digest("hex"));
}
console.error(
  `${bytes} bytes, SHA-256 of the whole file: ${whole.digest("hex")}`,
);
console.log(
  JSON.stringify(
    { id, url: source, bytes, partBytes: PART_BYTES, sha256 },
    null,
    2,
  ),
);
