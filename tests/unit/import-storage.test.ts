import test from "node:test";
import assert from "node:assert/strict";
import { readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ImportStorageError,
  deleteImportFile,
  readImportFile,
  saveImportFile,
} from "../../src/lib/import-storage.ts";

function csvFile(content: string, name = "products.csv"): File {
  return new File([content], name, { type: "text/csv" });
}

test("rejects a file over 25MB with ImportStorageError", async () => {
  const oversized = new File(
    [new Uint8Array(25 * 1024 * 1024 + 1)],
    "big.csv",
    { type: "text/csv" },
  );
  await assert.rejects(() => saveImportFile(oversized), ImportStorageError);
});

test("rejects a file that is 0 bytes", async () => {
  await assert.rejects(() => saveImportFile(csvFile("")), ImportStorageError);
});

test("rejects a filename that is not .csv", async () => {
  await assert.rejects(
    () => saveImportFile(csvFile("a,b", "orders.xlsx")),
    ImportStorageError,
  );
});

test("round-trips content through save then read", async () => {
  const content = 'ID,Name\r\n1,"Widget, large"\r\n';
  const { storagePath, bytes } = await saveImportFile(csvFile(content));

  assert.equal(bytes, Buffer.byteLength(content));
  assert.equal(await readImportFile(storagePath), content);

  await deleteImportFile(storagePath);
});

test("names the stored file by uuid, not by what the uploader called it", async () => {
  const { storagePath } = await saveImportFile(csvFile("a,b", "../evil.csv"));

  assert.match(path.basename(storagePath), /^[0-9a-f-]{36}\.csv$/);
  await deleteImportFile(storagePath);
});

test("readImportFile refuses a path outside the import root", async () => {
  await assert.rejects(
    () => readImportFile("storage/imports/../../package.json"),
    ImportStorageError,
  );
  await assert.rejects(
    () => readImportFile("../../../etc/passwd"),
    ImportStorageError,
  );
});

test("deleteImportFile tolerates a file that is already gone", async () => {
  const { storagePath } = await saveImportFile(csvFile("a,b"));

  await deleteImportFile(storagePath);
  await deleteImportFile(storagePath);
});

test("deleteImportFile refuses a path outside the import root", async () => {
  const canary = path.join(process.cwd(), "storage", "canary.txt");
  await writeFile(canary, "still here");

  await deleteImportFile("storage/imports/../canary.txt");

  assert.equal(await readFile(canary, "utf8"), "still here");
  await unlink(canary);
});
