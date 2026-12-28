const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const extension = path.resolve("extension");
const sender = { id: "extension-id", frameId: 0, documentId: "document-id", tab: { id: 7 }, url: "https://www.songsterr.com/a/wsa/test" };

function worker({ url = sender.url, point = { x: 10, y: 20, hit: true }, points, errorAt, cancelAt, expireAt, armed = true, pauseAt } = {}) {
  const calls = [];
  let listener;
  let navigation;
  let deadline;
  let resume;
  let paused = false;
  let signalPaused;
  let evaluations = 0;
  const ready = new Promise((resolve) => { signalPaused = resolve; });
  const pause = async (method) => {
    if (method === pauseAt && !paused) {
      paused = true;
      signalPaused();
      await new Promise((resolve) => { resume = resolve; });
    }
  };
  const context = vm.createContext({
    console,
    setTimeout: (fn, delay) => {
      if (delay === 12000) { deadline = fn; return 1; }
      assert.equal(delay, 50);
      queueMicrotask(() => {
        if (cancelAt === "retry") navigation({ tabId: sender.tab.id }, "Page.frameStartedLoading", { frameId: "main" });
        fn();
      });
      return 2;
    },
    clearTimeout: () => { deadline = undefined; },
    chrome: {
      runtime: { id: sender.id, onMessage: { addListener: (fn) => { listener = fn; } } },
      tabs: { sendMessage: async (tabId, message, options) => {
        assert.equal(tabId, sender.tab.id);
        assert.equal(options.documentId, sender.documentId);
        if (errorAt === "arm") throw new Error("content script disconnected");
        return armed;
      } },
      debugger: {
        onEvent: { addListener: (fn) => { navigation = fn; }, removeListener: () => { navigation = undefined; } },
        attach: async (target) => {
          calls.push({ method: "attach", target });
          if (errorAt === "attach") throw new Error("Cannot attach to this target");
        },
        detach: async (target) => {
          calls.push({ method: "detach", target });
          await pause("detach");
          if (errorAt === "detach") throw new Error("Debugger is not attached");
        },
        sendCommand: async (target, method, params) => {
          calls.push({ method, target, params });
          await pause(method);
          if (method === cancelAt) navigation(target, "Page.frameStartedLoading", { frameId: "main" });
          if (method === expireAt) deadline();
          if (method === errorAt) throw new Error("debugger cancelled");
          if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", url } } };
          if (method === "Page.createIsolatedWorld") return { executionContextId: 3 };
          if (method === "Runtime.evaluate") return { result: { value: points ? points[evaluations++] : evaluations++ === 0 ? point : null } };
          return {};
        },
      },
    },
    importScripts: (file) => vm.runInContext(readFileSync(path.join(extension, file), "utf8"), context),
  });
  vm.runInContext(readFileSync(path.join(extension, "background.js"), "utf8"), context);
  const request = (message, origin) => new Promise((resolve) => {
    if (!listener(message, origin, resolve)) resolve(undefined);
  });
  return { calls, request, ready, resume: () => resume() };
}

test("debugger rejects messages outside the top-level Songsterr content script", async () => {
  const { calls, request } = worker();
  for (const origin of [
    { ...sender, id: "another-extension" },
    { ...sender, frameId: 1 },
    { ...sender, documentId: undefined },
    { ...sender, tab: undefined },
    { ...sender, url: "https://www.songsterr.com.evil.example/" },
    { ...sender, url: "http://www.songsterr.com/" },
    { ...sender, url: "chrome-extension://extension-id/page.html" },
  ]) assert.equal(await request("continue", origin), undefined);
  assert.equal(await request({ command: "continue", tabId: 99, x: 100 }, sender), undefined);
  assert.equal(calls.length, 0);
});

test("debugger rechecks origin, target, and finite coordinates before sending input", async () => {
  for (const options of [{ url: "https://example.com/" }, { point: null }, { point: { x: NaN, y: 20 } }, { armed: false }]) {
    const { calls, request } = worker(options);
    await request("continue", sender);
    assert.ok(!calls.some((call) => call.method.startsWith("Input.")));
    assert.ok(calls.filter((call) => call.method === "Runtime.evaluate").length <= 1, "stop on rejected validation");
    assert.equal(calls.at(-1).method, "detach");
  }
});

test("debugger uses the sender tab and always detaches after success or error", async () => {
  for (const errorAt of [undefined, "Runtime.evaluate", "arm"]) {
    const { calls, request } = worker({ errorAt });
    const response = await request("continue", sender);
    assert.equal(Boolean(response.error), Boolean(errorAt));
    assert.ok(calls.every((call) => call.target.tabId === sender.tab.id));
    assert.equal(calls.at(-1).method, "detach");
    if (!errorAt) {
      assert.deepEqual(calls.filter((call) => call.method === "Input.dispatchMouseEvent")
        .map((call) => call.params.type), ["mousePressed", "mouseReleased"]);
      assert.equal(calls.find((call) => call.method === "Runtime.evaluate").params.contextId, 3);
    }
  }
});

test("navigation and the worker deadline cancel input after validation", async () => {
  for (const options of [{ cancelAt: "Runtime.evaluate" }, { expireAt: "Runtime.evaluate" }]) {
    const { calls, request } = worker(options);
    const response = await request("continue", sender);
    if (options.expireAt) assert.equal(response.exhausted, true);
    assert.equal(response.error, undefined);
    assert.ok(!calls.some((call) => call.method.startsWith("Input.")));
    assert.equal(calls.filter((call) => call.method === "detach").length, 1);
  }
});

test("a new document waits until the previous request has detached from the same tab", async () => {
  const { calls, request, ready, resume } = worker({ pauseAt: "Runtime.evaluate" });
  const first = request("continue", sender);
  await ready;
  const busy = await request("continue", { ...sender, documentId: "new-document" });
  assert.equal(busy.ok, false);
  assert.equal(calls.filter((call) => call.method === "attach").length, 1);
  resume();
  await first;
  await new Promise(setImmediate);
  await request("continue", sender);
  assert.equal(calls.filter((call) => call.method === "attach").length, 2);
});

test("navigation after mousePressed sends no release into the new document", async () => {
  const { calls, request } = worker({ cancelAt: "Input.dispatchMouseEvent" });
  await request("continue", sender);
  assert.deepEqual(calls.filter((call) => call.method.startsWith("Input.")).map((call) => call.params.type), ["mousePressed"]);
  assert.equal(calls.filter((call) => call.method === "detach").length, 1);
});

test("navigation keeps the tab locked until the original detach promise settles", async () => {
  const { calls, request, ready, resume } = worker({ cancelAt: "Runtime.evaluate", pauseAt: "detach" });
  let finished = false;
  const first = request("continue", sender).then(() => { finished = true; });
  await ready;
  await new Promise(setImmediate);
  assert.equal(finished, false, "the request must await its in-flight detach");
  const busy = await request("continue", { ...sender, documentId: "new-document" });
  assert.equal(busy.ok, false);
  resume();
  await first;
  assert.equal(calls.filter((call) => call.method === "detach").length, 1);
});

test("retries fresh coordinates in one session, including a temporarily covered target", async () => {
  const { calls, request } = worker({ points: [
    { x: 10, y: 20, hit: true },
    { x: 10, y: 20, hit: false },
    { x: 30, y: 40, hit: true },
    null,
  ] });
  await request("continue", sender);
  assert.equal(calls.filter((call) => call.method === "attach").length, 1);
  assert.equal(calls.filter((call) => call.method === "detach").length, 1);
  assert.equal(calls.filter((call) => call.method === "Page.createIsolatedWorld").length, 1);
  assert.deepEqual(calls.filter((call) => call.method === "Input.dispatchMouseEvent")
    .map((call) => [call.params.type, call.params.x, call.params.y]), [
    ["mousePressed", 10, 20], ["mouseReleased", 10, 20],
    ["mousePressed", 30, 40], ["mouseReleased", 30, 40],
  ]);
});

test("navigation while waiting for a retry ends the session without another activation", async () => {
  const { calls, request } = worker({ cancelAt: "retry" });
  const response = await request("continue", sender);
  assert.equal(response.error, undefined);
  assert.equal(calls.filter((call) => call.method === "Runtime.evaluate").length, 1);
  assert.equal(calls.filter((call) => call.method === "Input.dispatchMouseEvent").length, 2);
  assert.equal(calls.filter((call) => call.method === "detach").length, 1);
});

function content(sendMessage) {
  let notify;
  const page = {
    location: new URL(sender.url),
    target: { isConnected: true },
    hasDialog: true,
    now: 0,
    timers: new Map(),
    scheduled: 0,
    warnings: [],
    mutate: (attribute) => notify?.(attribute),
    run() {
      assert.equal(page.timers.size, 1);
      const [[id, { callback, due }]] = page.timers;
      page.timers.delete(id);
      page.now = due;
      return callback();
    },
  };
  vm.runInNewContext(readFileSync(path.join(extension, "content.js"), "utf8"), {
    chrome: { runtime: { onMessage: { addListener() {} }, sendMessage } },
    console: { warn: (...args) => page.warnings.push(args) },
    location: page.location,
    document: {},
    window: { addEventListener() {} },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(_node, options) {
        notify = (attribute) => {
          if (!attribute || (options.attributes && options.attributeFilter.includes(attribute))) this.callback();
        };
      }
      disconnect() { notify = null; }
    },
    findContinueTarget: (onDialogs) => {
      onDialogs?.(page.hasDialog);
      return page.target;
    },
    setTimeout(callback, delay) {
      page.timers.set(++page.scheduled, { callback, due: page.now + delay });
      return page.scheduled;
    },
    clearTimeout: (id) => page.timers.delete(id),
  });
  return page;
}

test("a retry cannot restart the previous song's prompt after same-document navigation", async () => {
  const requests = [];
  const page = content(async (message) => {
    requests.push([message, page.location.pathname]);
    page.location.pathname = "/a/wsa/next-tab-s2";
    return { ok: true };
  });

  await page.run();
  await page.run();
  assert.deepEqual(requests, [["continue", "/a/wsa/test"]]);
  page.target = { isConnected: true };
  page.mutate();
  await page.run();
  assert.deepEqual(requests, [["continue", "/a/wsa/test"], ["continue", "/a/wsa/next-tab-s2"]]);
});

for (const [failure, respond] of [
  ["debugger cancellation", () => worker({ errorAt: "Runtime.evaluate" }).request("continue", sender)],
  ["denied attachment", () => worker({ errorAt: "attach" }).request("continue", sender)],
  ["failed detach", () => worker({ errorAt: "detach" }).request("continue", sender)],
  ["message rejection", () => Promise.reject(new Error("Extension context invalidated"))],
  ["no worker response", () => undefined],
]) {
  test(`stops scheduling document scans after ${failure}`, async () => {
    const page = content(() => {
      page.mutate();
      return respond();
    });
    await page.run();
    const pending = page.timers.size;
    const before = page.scheduled;
    for (let i = 0; i < 100; i++) page.mutate();
    assert.deepEqual({ pending, scheduled: page.scheduled - before }, { pending: 0, scheduled: 0 });
    assert.equal(page.warnings.length, 1);
  });
}

test("mutations during a pending continuation leave a replacement prompt for one follow-up scan", async () => {
  const response = Promise.withResolvers();
  let requests = 0;
  const page = content(() => ++requests === 1 ? response.promise : { ok: true });
  const pending = page.run();
  const before = page.scheduled;
  for (let i = 0; i < 100; i++) page.mutate();
  page.target.isConnected = false;
  page.target = { isConnected: true };
  page.mutate();
  assert.equal(page.scheduled, before);
  assert.equal(requests, 1);

  response.resolve({ ok: true, exhausted: true });
  await pending;
  await page.run();
  assert.equal(requests, 2);
  assert.equal(page.now, 0, "a replacement can start immediately after the worker finishes");
});

test("DOM mutations cannot shorten or postpone a busy worker's 50 ms retries", async () => {
  const requests = [];
  const page = content(async () => {
    requests.push(page.now);
    return { ok: requests.length === 3 };
  });
  await page.run();
  for (let retry = 0; retry < 2; retry++) {
    for (let i = 0; i < 4; i++) {
      page.now += 10;
      page.mutate();
    }
    await page.run();
  }
  assert.deepEqual(requests, [0, 50, 100]);
  assert.deepEqual(page.warnings, []);
});

test("idle playback ignores style churn until a dialog appears", async () => {
  for (const change of [undefined, "role", "aria-modal"]) {
    let calls = 0;
    const page = content(async () => { calls++; return { ok: true }; });
    page.hasDialog = false;
    page.target = null;
    await page.run();
    const before = page.scheduled;
    for (let i = 0; i < 100; i++) {
      page.mutate(i % 2 ? "style" : "class");
      if (page.timers.size) await page.run();
    }
    assert.equal(page.scheduled - before, 0);

    page.hasDialog = true;
    page.mutate(change);
    await page.run();
    page.target = { isConnected: true };
    page.mutate("style");
    await page.run();
    assert.equal(calls, 1);
  }
});

test("an existing prompt can become actionable by changing just one attribute", async () => {
  for (const attribute of ["open", "role", "aria-modal", "type"]) {
    let calls = 0;
    const page = content(async () => { calls++; return { ok: true }; });
    page.target = null;
    await page.run();
    page.mutate("data-unrelated");
    assert.equal(page.timers.size, 0);
    page.target = { isConnected: true };
    page.mutate(attribute);
    assert.equal(page.timers.size, 1, attribute);
    await page.run();
    assert.equal(calls, 1, attribute);
  }
});
