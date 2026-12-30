import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import sharp from "sharp";

const stateKey = "commuter.upload-post-route-test";
const state = {
  session: { userId: "507f1f77bcf86cd799439012" },
  stored: null,
  heicCalls: 0,
  heicJpeg: null,
};
globalThis[Symbol.for(stateKey)] = state;

const mockedModules = new Map([
  [
    "@/lib/auth/session",
    `export async function getSession() {
      return globalThis[Symbol.for(${JSON.stringify(stateKey)})].session;
    }`,
  ],
  [
    "@/lib/db/ids",
    `export function newEntityId() {
      return "507f1f77bcf86cd799439013";
    }`,
  ],
  [
    "@/lib/storage/mediaStorage",
    `export async function putMediaObject(params) {
      const state = globalThis[Symbol.for(${JSON.stringify(stateKey)})];
      state.stored = params;
      return params;
    }`,
  ],
  [
    "heic-convert",
    `const state = globalThis[Symbol.for(${JSON.stringify(stateKey)})];
    export default async function convert() {
      state.heicCalls += 1;
      return new Uint8Array(state.heicJpeg);
    }`,
  ],
]);

registerHooks({
  resolve(specifier, context, nextResolve) {
    const source = mockedModules.get(specifier);
    if (source) {
      return {
        url: `data:text/javascript,${encodeURIComponent(source)}`,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { POST } = await import("../src/app/api/upload/route.ts");

beforeEach(() => {
  state.session = { userId: "507f1f77bcf86cd799439012" };
  state.stored = null;
  state.heicCalls = 0;
  state.heicJpeg = null;
});

async function makePng(width = 40, height = 20) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 12, g: 194, b: 168 },
    },
  })
    .png()
    .toBuffer();
}

async function postFile(buffer, name = "fixture.png", type = "image/png", purpose) {
  const form = new FormData();
  form.append("file", new File([buffer], name, { type }));
  if (purpose !== undefined) form.append("purpose", purpose);
  return POST(new Request("http://localhost/api/upload", {
    method: "POST",
    body: form,
  }));
}

test("missing purpose defaults to document and stores real WebP output", async () => {
  const png = await makePng();
  const response = await postFile(png);

  assert.equal(response.status, 201);
  const body = await response.json();
  assert.match(body.path, /\.webp$/);
  assert.equal(state.stored.filename.endsWith(".webp"), true);
  assert.equal(state.stored.contentType, "image/webp");
  assert.equal(state.stored.buffer.subarray(0, 4).toString("hex"), "52494646");

  const metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 40);
  assert.equal(metadata.height, 20);
});

test("profile and car purposes use their configured long edges", async () => {
  const png = await makePng(1200, 600);

  const profileResponse = await postFile(png, "profile.png", "image/png", "profile");
  assert.equal(profileResponse.status, 201);
  let metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 800);
  assert.equal(metadata.height, 400);

  const carResponse = await postFile(png, "car.png", "image/png", "car");
  assert.equal(carResponse.status, 201);
  metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, 600);
});

test("document purpose uses 2000px max edge and never upscales", async () => {
  const large = await makePng(3000, 1000);
  const documentResponse = await postFile(
    large,
    "document.png",
    "image/png",
    "document",
  );
  assert.equal(documentResponse.status, 201);
  let metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 2000);
  assert.equal(metadata.height, 667);

  const small = await makePng(40, 20);
  const smallResponse = await postFile(
    small,
    "small-document.png",
    "image/png",
    "document",
  );
  assert.equal(smallResponse.status, 201);
  metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 40);
  assert.equal(metadata.height, 20);
});

test("profile purpose uses 800px max edge", async () => {
  const png = await makePng(3000, 1000);
  const response = await postFile(png, "profile.png", "image/png", "profile");
  assert.equal(response.status, 201);
  const metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 800);
  assert.equal(metadata.height, 267);
});

test("car purpose uses 1600px max edge", async () => {
  const png = await makePng(3000, 1000);
  const response = await postFile(png, "car.png", "image/png", "car");
  assert.equal(response.status, 201);
  const metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 533);
});

test("EXIF orientation is applied before resizing", async () => {
  const oriented = await sharp({
    create: {
      width: 10,
      height: 20,
      channels: 3,
      background: { r: 20, g: 100, b: 180 },
    },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

  const response = await postFile(
    oriented,
    "rotated.jpg",
    "image/jpeg",
    "document",
  );
  assert.equal(response.status, 201);
  const metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.width, 20);
  assert.equal(metadata.height, 10);
  assert.equal(metadata.orientation, undefined);
});

test("invalid purpose returns 400", async () => {
  const png = await makePng();
  const response = await postFile(png, "fixture.png", "image/png", "avatar");
  assert.equal(response.status, 400);
});

test("corrupt image returns 422", async () => {
  const response = await postFile(Buffer.from("not an image"));
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.match(body.error, /corrupt|could not be decoded/i);
});

test("oversized file returns 413", async () => {
  const response = await postFile(Buffer.alloc(5 * 1024 * 1024 + 1), "large.png", "image/png");
  assert.equal(response.status, 413);
});

test("image over 64 MP returns 413", async () => {
  const jpeg = await sharp({
    create: {
      width: 8200,
      height: 8200,
      channels: 3,
      background: { r: 12, g: 194, b: 168 },
    },
  })
    .jpeg({ quality: 50 })
    .toBuffer();

  const response = await postFile(
    jpeg,
    "oversized-pixels.jpg",
    "image/jpeg",
    "document",
  );
  assert.equal(response.status, 413);
  const body = await response.json();
  assert.match(body.error, /64 MP/i);
});

test("HEIC bytes route to heic-convert regardless of name or MIME type", async () => {
  const heic = Buffer.alloc(32);
  heic.writeUInt32BE(32, 0);
  heic.write("ftyp", 4, "ascii");
  heic.write("heic", 8, "ascii");
  state.heicJpeg = await makePng().then((png) =>
    sharp(png).jpeg().toBuffer(),
  );

  const response = await postFile(
    heic,
    "misleading.bin",
    "application/octet-stream",
    "document",
  );

  assert.equal(response.status, 201);
  assert.equal(state.heicCalls, 1);
  assert.equal(state.stored.contentType, "image/webp");
});

test("PNG bytes labeled image/heic still convert as PNG", async () => {
  const png = await makePng();
  const response = await postFile(png, "mislabeled.png", "image/heic");

  assert.equal(response.status, 201);
  assert.equal(state.heicCalls, 0);
  const metadata = await sharp(state.stored.buffer).metadata();
  assert.equal(metadata.format, "webp");
});

test("heic text after the ftyp box is not treated as HEIC", async () => {
  const contents = Buffer.alloc(48);
  contents.writeUInt32BE(20, 0);
  contents.write("ftyp", 4, "ascii");
  contents.write("isom", 8, "ascii");
  contents.writeUInt32BE(0, 12);
  contents.write("heic", 36, "ascii");

  const response = await postFile(
    contents,
    "not-heic.bin",
    "application/octet-stream",
  );

  assert.equal(response.status, 422);
  const body = await response.json();
  assert.match(body.error, /Unsupported or corrupt/i);
});

test("SVG bytes renamed to .png are rejected", async () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
  );
  const response = await postFile(svg, "fake.png", "image/png");

  assert.equal(response.status, 422);
  const body = await response.json();
  assert.match(body.error, /Unsupported or corrupt/i);
  assert.ok(body.errorAr);
});

test.skip("HEIC fixture unavailable: no real HEIC fixture exists in this repository.", () => {
  assert.fail("Add a real HEIC fixture and decode assertion");
});
