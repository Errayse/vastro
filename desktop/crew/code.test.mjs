import { describe, expect, it } from "vitest";
import { ALPHABET, decodeInvite, encodeInvite, isPlayable, isPublicAddress } from "./code.mjs";

const INVITE = { address: "203.0.113.7", port: 47624, secret: "00a1b2c3d4" };

describe("invite codes", () => {
  it("round-trip through four groups of five unambiguous characters", () => {
    const samples = [
      INVITE,
      { address: "1.0.0.1", port: 1024, secret: "0000000000" },
      { address: "223.255.255.255", port: 65535, secret: "ffffffffff" },
      { address: "192.168.0.10", port: 50000, secret: "123456789a" },
    ];
    for (const sample of samples) {
      const code = encodeInvite(sample);
      expect(code).toMatch(new RegExp(`^(?:[${ALPHABET}]{5}-){3}[${ALPHABET}]{5}$`));
      expect(decodeInvite(code)).toEqual(sample);
      expect(decodeInvite(` ${code.toLowerCase().replaceAll("-", " ")} `)).toEqual(sample);
    }
  });

  it("notice nearly every typing mistake", () => {
    const code = encodeInvite(INVITE).replaceAll("-", "");
    let tried = 0;
    let missed = 0;
    for (let i = 0; i < code.length; i++) {
      for (const letter of ALPHABET) {
        if (letter === code[i]) continue;
        tried++;
        if (decodeInvite(code.slice(0, i) + letter + code.slice(i + 1))) missed++;
      }
    }
    expect(tried).toBe(600);
    expect(missed).toBeLessThan(5);
  });

  it("refuse anything else", () => {
    for (const bad of [undefined, 5, "", "ABCDE", "203.0.113.7:47624", "I".repeat(20), "9".repeat(20), "A".repeat(21), "A".repeat(100)]) {
      expect(decodeInvite(bad)).toBeNull();
    }
  });

  it("cannot name this computer, multicast or a system port", () => {
    for (const address of ["127.0.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255"]) {
      expect(isPlayable(address, 47624)).toBe(false);
      expect(() => encodeInvite({ ...INVITE, address })).toThrow();
    }
    for (const port of [0, 22, 80, 443, 1023, 65536]) expect(isPlayable("192.168.0.2", port)).toBe(false);
    expect(isPlayable("192.168.0.2", 1024)).toBe(true);
  });
});

it("tells public addresses from private and CGNAT ones", () => {
  for (const address of ["10.1.2.3", "100.64.0.1", "100.127.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.1.1", "127.0.0.1", "0.0.0.0", "", "x"]) {
    expect([address, isPublicAddress(address)]).toEqual([address, false]);
  }
  for (const address of ["8.8.8.8", "100.63.255.255", "100.128.0.0", "172.15.0.1", "172.32.0.1", "192.167.1.1", "203.0.113.7"]) {
    expect([address, isPublicAddress(address)]).toEqual([address, true]);
  }
});
