import dgram from "node:dgram";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { parseRoutePrint } from "./networks.mjs";
import { openToInternet } from "./router.mjs";

const cleanup = [];
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
});

const TYPE = "urn:schemas-upnp-org:service:WANIPConnection:1";
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const bind = (socket) => new Promise((resolve) => socket.bind(0, "127.0.0.1", () => resolve(socket.address().port)));

/** A home router on loopback that keeps the mappings it was asked for. */
async function fakeRouter({ external = "203.0.113.7", status = "Connected", refuse = () => 0, controlUrl = "/control", location = (port) => `http://127.0.0.1:${port}/desc.xml` } = {}) {
  const mappings = new Map();
  const calls = [];
  const state = { external };
  const web = http.createServer(async (request, response) => {
    if (request.url === "/desc.xml") {
      response.end(`<?xml version="1.0"?><root><device><serviceList>
        <service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/other</controlURL></service>
        <service><serviceType>${TYPE}</serviceType><controlURL>${controlUrl}</controlURL></service></serviceList></device></root>`);
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const action = /#(\w+)"$/.exec(request.headers.soapaction)?.[1];
    const field = (name) => new RegExp(`<${name}>(.*?)</${name}>`).exec(body)?.[1];
    const port = Number(field("NewExternalPort"));
    const lease = Number(field("NewLeaseDuration"));
    calls.push(action);
    const code = refuse({ action, port, lease });
    if (code) {
      response.writeHead(500).end(`<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>${code}</errorCode></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
      return;
    }
    if (action === "AddPortMapping") mappings.set(port, { client: field("NewInternalClient"), inside: Number(field("NewInternalPort")), protocol: field("NewProtocol"), lease });
    if (action === "DeletePortMapping") mappings.delete(port);
    const results = {
      GetExternalIPAddress: `<NewExternalIPAddress>${state.external}</NewExternalIPAddress>`,
      GetStatusInfo: `<NewConnectionStatus>${status}</NewConnectionStatus>`,
    };
    const result = results[action] ?? "";
    response.end(`<s:Envelope><s:Body><u:${action}Response>${result}</u:${action}Response></s:Body></s:Envelope>`);
  });
  const port = await listen(web);
  const search = dgram.createSocket("udp4");
  search.on("message", (data, from) => {
    if (data.toString().startsWith("M-SEARCH")) search.send(`HTTP/1.1 200 OK\r\nST: ${TYPE}\r\nLOCATION: ${location(port)}\r\n\r\n`, from.port, from.address);
  });
  const ssdp = { address: "127.0.0.1", port: await bind(search) };
  cleanup.push(() => web.close(), () => search.close());
  return { ssdp, mappings, calls, state };
}

const open = (options) => openToInternet({ address: "127.0.0.1", port: 47624, gateway: null, ...options });

describe("UPnP", () => {
  it("opens the port, renews it and gives it back", async () => {
    const router = await fakeRouter();
    const result = await open(router);
    expect(result).toMatchObject({ state: "open", address: "203.0.113.7", port: 47624 });
    expect(router.mappings.get(47624)).toEqual({ client: "127.0.0.1", inside: 47624, protocol: "TCP", lease: 1800 });
    router.mappings.clear();
    expect(await result.renew()).toBe(true);
    expect(router.mappings.size).toBe(1);
    router.state.external = "203.0.113.8";
    expect(await result.renew()).toBe(false);
    await result.close();
    expect(router.mappings.size).toBe(0);
  });

  it("recognises a router without an address of its own and asks it for nothing", async () => {
    for (const external of ["100.70.1.2", "192.168.0.5", "10.0.0.2", "172.20.0.2"]) {
      const router = await fakeRouter({ external });
      expect(await open(router)).toEqual({ state: "cgnat" });
      expect(router.calls).toEqual(["GetExternalIPAddress"]);
    }
  });

  it("also recognises one that is connected but hides its address", async () => {
    expect(await open(await fakeRouter({ external: "" }))).toEqual({ state: "cgnat" });
    expect(await open(await fakeRouter({ external: "", status: "Disconnected" }))).toEqual({ state: "no-upnp" });
  });

  it("takes another port when the first is taken, and a permanent lease when there is no other", async () => {
    const router = await fakeRouter({ refuse: ({ action, port, lease }) => (action !== "AddPortMapping" ? 0 : port === 47624 ? 718 : lease > 0 ? 725 : 0) });
    const result = await open(router);
    expect(result.state).toBe("open");
    expect(result.port).not.toBe(47624);
    expect(router.mappings.get(result.port)).toMatchObject({ inside: 47624, lease: 0 });
  });

  it("gives up on a router that refuses or is not connected", async () => {
    expect(await open(await fakeRouter({ refuse: ({ action }) => (action === "AddPortMapping" ? 606 : 0) }))).toEqual({ state: "no-upnp" });
    expect(await open(await fakeRouter({ external: "0.0.0.0", status: "Disconnected" }))).toEqual({ state: "no-upnp" });
  });

  it("follows only addresses of the device that answered", async () => {
    const asked = [];
    const victim = http.createServer((request, response) => {
      asked.push(request.url);
      response.end();
    });
    const port = await listen(victim);
    cleanup.push(() => victim.close());
    expect(await open(await fakeRouter({ location: () => `http://localhost:${port}/desc.xml` }))).toEqual({ state: "no-upnp" });
    expect(await open(await fakeRouter({ controlUrl: `http://localhost:${port}/control` }))).toEqual({ state: "no-upnp" });
    expect(asked).toEqual([]);
  });
});

describe("NAT-PMP", () => {
  async function fakePmp(external) {
    const socket = dgram.createSocket("udp4");
    const mapped = [];
    socket.on("message", (data, from) => {
      const answer = Buffer.alloc(data[1] === 0 ? 12 : 16);
      answer[1] = data[1] + 128;
      if (data[1] === 0) Buffer.from(external.split(".").map(Number)).copy(answer, 8);
      else {
        mapped.push({ inside: data.readUInt16BE(4), outside: data.readUInt16BE(6), seconds: data.readUInt32BE(8) });
        data.copy(answer, 8, 4, 6);
        answer.writeUInt16BE(50_000, 10);
      }
      socket.send(answer, from.port, from.address);
    });
    const pmpPort = await bind(socket);
    cleanup.push(() => socket.close());
    return { mapped, pmpPort, gateway: "127.0.0.1", ssdp: { address: "127.0.0.1", port: 9 } };
  }

  it("is used when no UPnP router answers", async () => {
    const router = await fakePmp("203.0.113.9");
    const result = await open(router);
    expect(result).toMatchObject({ state: "open", address: "203.0.113.9", port: 50_000 });
    expect(await result.renew()).toBe(true);
    await result.close();
    expect(router.mapped).toEqual([
      { inside: 47624, outside: 47624, seconds: 1800 },
      { inside: 47624, outside: 50_000, seconds: 1800 },
      { inside: 47624, outside: 0, seconds: 0 },
    ]);
  });

  it("also tells about CGNAT", async () => {
    expect(await open(await fakePmp("100.64.3.4"))).toEqual({ state: "cgnat" });
  });
});

it("reads the gateway from a translated Windows route table", () => {
  const table = `
IPv4 таблица маршрута
===========================================================================
Активные маршруты:
Сетевой адрес           Маска сети      Адрес шлюза       Интерфейс  Метрика
          0.0.0.0          0.0.0.0         26.0.0.1     26.10.20.30   9256
          0.0.0.0          0.0.0.0      192.168.1.1    192.168.1.23     25
===========================================================================
Постоянные маршруты:
  Отсутствует
`;
  expect(parseRoutePrint(table, "192.168.1.23")).toBe("192.168.1.1");
  expect(parseRoutePrint(table, "10.0.0.5")).toBeNull();
});
