import test from "node:test";
import assert from "node:assert/strict";
import {
  RemoteImageError,
  fetchRemoteImage,
} from "../../src/lib/import/fetch-image.ts";

// The escape hatch Task 10's harness uses must be off for these.
delete process.env.IMPORT_ALLOW_PRIVATE_HOSTS;

test("refuses a protocol that is not http or https", async () => {
  for (const url of [
    "ftp://example.com/photo.jpg",
    "file:///etc/passwd",
    "data:image/png;base64,iVBORw0KGgo=",
  ]) {
    await assert.rejects(() => fetchRemoteImage(url), RemoteImageError);
  }
});

test("refuses a URL that is not a URL at all", async () => {
  await assert.rejects(() => fetchRemoteImage("not a url"), RemoteImageError);
});

test("refuses a loopback address before connecting to it", async () => {
  // Port 9 is discard; nothing listens, so a rejection for any other reason
  // would take a connection timeout rather than returning at once.
  await assert.rejects(
    () => fetchRemoteImage("http://127.0.0.1:9/photo.jpg"),
    (error: Error) => {
      assert.ok(error instanceof RemoteImageError);
      assert.match(error.message, /private|internal|not allowed/i);
      return true;
    },
  );
});

test("refuses the cloud metadata address", async () => {
  await assert.rejects(
    () => fetchRemoteImage("http://169.254.169.254/latest/meta-data/"),
    RemoteImageError,
  );
});

test("refuses a private address written as IPv6", async () => {
  await assert.rejects(() => fetchRemoteImage("http://[::1]:9/photo.jpg"), RemoteImageError);
});
