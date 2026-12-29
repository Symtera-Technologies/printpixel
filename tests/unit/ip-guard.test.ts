import test from "node:test";
import assert from "node:assert/strict";
import { isBlockedAddress } from "../../src/lib/import/ip-guard.ts";

test("blocks IPv4 loopback, private and link-local ranges", () => {
  for (const address of [
    "127.0.0.1",
    "127.1.2.3",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "0.0.0.0",
  ]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test("blocks IPv4 carrier-grade NAT, multicast and reserved space", () => {
  for (const address of ["100.64.0.1", "224.0.0.1", "240.0.0.1", "255.255.255.255"]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test("blocks IPv6 loopback, unique-local and link-local", () => {
  for (const address of ["::1", "fc00::1", "fd12:3456::1", "fe80::1", "::"]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test("blocks IPv4-mapped IPv6 forms of a private address", () => {
  for (const address of ["::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:192.168.0.1"]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test("blocks anything it cannot parse", () => {
  for (const address of ["", "not-an-address", "999.999.999.999", "12"]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test("allows an ordinary public address", () => {
  assert.equal(isBlockedAddress("93.184.216.34"), false);
  assert.equal(isBlockedAddress("8.8.8.8"), false);
  assert.equal(isBlockedAddress("172.32.0.1"), false);
  assert.equal(isBlockedAddress("2606:2800:220:1:248:1893:25c8:1946"), false);
  assert.equal(isBlockedAddress("::ffff:93.184.216.34"), false);
});
