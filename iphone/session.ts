import type { PhoneCommand, PhoneEvent } from "../web/src/media/bridge.ts";

export function privateOrigin(url: string) {
  const match =
    /^http:\/\/(100\.(?:\d{1,3}\.){2}\d{1,3}):(\d{4,5})(?:\/(?:#.*)?)?$/.exec(
      url,
    );
  if (!match) return;
  const octets = match[1].split(".").map(Number);
  if (
    octets.some((n) => n > 255) ||
    octets[1] < 64 ||
    octets[1] > 127 ||
    octets.join(".") !== match[1]
  )
    return;
  const port = Number(match[2]);
  if (port < 1024 || port > 65535 || String(port) !== match[2]) return;
  return "http://" + match[1] + ":" + port;
}

// Permit the WebView to receive the attachment response. It then passes
// only an explicit download from the current computer to the system browser.
export function isDownload(origin: string | undefined, url: string) {
  if (!origin || !privateOrigin(origin) || !url.startsWith(origin + "/api/"))
    return false;
  try {
    const link = new URL(url);
    if (link.origin !== origin || link.hash) return false;
    return (
      link.pathname === "/api/archive" ||
      link.pathname === "/api/bundle" ||
      ((link.pathname === "/api/file" || link.pathname === "/api/clip-file") &&
        link.searchParams.get("download") === "1")
    );
  } catch {
    return false;
  }
}

export function uploadURL(
  origin: string,
  share: string,
  path: string,
  name: string,
) {
  if (
    !privateOrigin(origin) ||
    !/^[\w-]{1,128}$/.test(share) ||
    typeof path !== "string" ||
    path.length > 16384 ||
    (path && path.split("/").some(invalid)) ||
    invalid(name)
  )
    throw Error("Invalid destination");
  return (
    origin +
    "/api/upload?share=" +
    encodeURIComponent(share) +
    "&path=" +
    encodeURIComponent(path) +
    "&name=" +
    encodeURIComponent(name)
  );
}
function invalid(part: string) {
  return !part || part === "." || part === ".." || /[\x00-\x1f\\/]/.test(part);
}
type Result = Omit<
  Extract<PhoneEvent, { type: "result" }>,
  "index" | "type" | "id"
>;
export type Selection = {
  items: {
    name: string;
    upload: (
      url: string,
      signal: AbortSignal,
      update: (n: number) => void,
    ) => Promise<Result>;
  }[];
  close: () => void;
};
type Current = {
  origin: string;
  pick: Extract<PhoneCommand, { type: "pick" }>;
  signal: AbortController;
  selection?: Selection;
  next: number;
  busy: boolean;
};

// A page can only advance a single selection made on that device. It never
// passes filenames, URLs, PhotoKit identifiers or arbitrary request headers.
export function makeSession(
  choose: (signal: AbortSignal) => Promise<Selection>,
  post: (to: string, event: PhoneEvent) => void,
) {
  let current: Current | undefined;
  function stop() {
    const last = current;
    current = undefined;
    last?.signal.abort();
    last?.selection?.close();
  }
  async function receive(page: string, message: string) {
    const origin = privateOrigin(page);
    if (!origin || message.length > 65536) return;
    let data: PhoneCommand;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    if (
      !data ||
      typeof data.id !== "string" ||
      !/^[a-z0-9-]{1,64}$/.test(data.id)
    )
      return;
    const id = data.id;
    if (data.type === "pick") {
      if (
        current ||
        typeof data.share !== "string" ||
        typeof data.path !== "string"
      )
        return;
      const active: Current = {
        origin,
        pick: data,
        signal: new AbortController(),
        next: 0,
        busy: true,
      };
      current = active;
      try {
        uploadURL(origin, data.share, data.path, "check");
        const selection = await choose(active.signal.signal);
        if (current !== active) {
          selection.close();
          return;
        }
        active.selection = selection;
        active.busy = false;
        post(origin, {
          type: "selection",
          id,
          names: selection.items.map((item) => item.name),
        });
      } catch {
        if (current !== active) return;
        stop();
        post(origin, {
          type: "error",
          id,
          error: "未能读取所选原件，请检查相册权限、iCloud 连接和可用空间。",
        });
      }
      return;
    }
    const active = current;
    if (!active || active.pick.id !== id || active.origin !== origin) return;
    if (data.type === "close") {
      stop();
      return;
    }
    if (data.type !== "upload" || data.index !== active.next || active.busy)
      return;
    const index = data.index;
    const item = active.selection?.items[index];
    if (!item) return;
    active.busy = true;
    const update = (fraction: number) => {
      if (current === active && active.next === index)
        post(origin, { type: "progress", id, index, fraction });
    };
    let result: Result;
    try {
      const url = uploadURL(
        origin,
        active.pick.share,
        active.pick.path,
        item.name,
      );
      result = await item.upload(url, active.signal.signal, update);
    } catch {
      result = {
        size: 0,
        status: 0,
        error: "上传中断，请检查设备连接和可用空间。",
      };
    }
    if (current !== active) return;
    active.busy = false;
    active.next++;
    post(origin, { ...result, type: "result", id, index });
  }
  return { receive, stop };
}
