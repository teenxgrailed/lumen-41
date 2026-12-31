/**
 * Where a CalDAV connection may go. The real client runs against two local
 * servers: 127.0.0.1 stands for a public address, 127.0.0.2 for one inside.
 */
import {
  createCalDAVClient,
  loginToCalDAVServer,
} from "@/app/api/calendar/caldav/utils";
import type { ConnectedAccount } from "@prisma/client";
import { type RequestListener, type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { CalDAVCalendarService } from "@/lib/caldav-calendar";
import { CalDAVTaskProvider } from "@/lib/task-sync/providers/caldav-provider";

jest.mock("@/services/imports/safe-fetch", () => {
  const actual = jest.requireActual("@/services/imports/safe-fetch");
  return {
    ...actual,
    isPrivateAddress: (address: string) =>
      address !== "127.0.0.1" && actual.isPrivateAddress(address),
  };
});
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const servers: Server[] = [];
async function listen(host: string, handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, host, done));
  return `http://${host}:${(server.address() as AddressInfo).port}`;
}

const multistatus = (prop: string) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;

let inside: string;
let insideRequests: number;

beforeEach(async () => {
  insideRequests = 0;
  inside = await listen("127.0.0.2", (_request, response) => {
    insideRequests += 1;
    response.writeHead(401).end();
  });
});
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    })
  );
});

/** A server that names an address inside, by a redirect or in its answer. */
const pointingInside = {
  "a redirect": () =>
    listen("127.0.0.1", (_request, response) => {
      response.writeHead(302, { location: `${inside}/` }).end();
    }),
  "a link in the answer": () =>
    listen("127.0.0.1", (request, response) => {
      if (request.url?.startsWith("/.well-known")) {
        return response.writeHead(404).end();
      }
      response.writeHead(207, { "content-type": "application/xml" });
      response.end(
        multistatus(
          `<d:current-user-principal><d:href>${inside}/me</d:href></d:current-user-principal>`
        )
      );
    }),
};

const account = (caldavUrl: string) =>
  ({
    id: "account-1",
    provider: "CALDAV",
    email: "person@example.com",
    caldavUrl,
    caldavUsername: "person",
    accessToken: "password",
    refreshToken: null,
  }) as unknown as ConnectedAccount;

const connections: Record<string, (url: string) => Promise<unknown>> = {
  "connecting an account": (url) =>
    loginToCalDAVServer(createCalDAVClient(url, "person", "pw"), url, "person"),
  "calendar sync": (url) =>
    (
      new CalDAVCalendarService(account(url)) as unknown as {
        getClient(): Promise<unknown>;
      }
    ).getClient(),
  "task sync": (url) => new CalDAVTaskProvider(account(url)).getTaskLists(),
};

describe.each(Object.keys(connections))("%s", (name) => {
  it.each(Object.keys(pointingInside) as (keyof typeof pointingInside)[])(
    "stays on public addresses with %s",
    async (kind) => {
      const url = await pointingInside[kind]();
      await expect(connections[name](url)).rejects.toThrow();
      expect(insideRequests).toBe(0);
    }
  );
});

it("still signs in to a server on a public address", async () => {
  const url = await listen("127.0.0.1", (request, response) => {
    if (request.url?.startsWith("/.well-known")) {
      return response.writeHead(301, { location: "/" }).end();
    }
    response.writeHead(207, { "content-type": "application/xml" });
    response.end(
      multistatus(
        "<d:current-user-principal><d:href>/me</d:href></d:current-user-principal><c:calendar-home-set><d:href>/home</d:href></c:calendar-home-set>"
      )
    );
  });
  await expect(connections["connecting an account"](url)).resolves.toBe(true);
});
