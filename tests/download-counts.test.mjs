import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const officialMacDownload = "https://membership.musefilm.top/updates/macos/latest.dmg";
const source = await readFile(new URL("../site.js", import.meta.url), "utf8");
const section = source.slice(source.indexOf("const RELEASE_API ="), source.indexOf('document.querySelectorAll("[data-copy-digest]")'));
const release = (count) => ({ tag_name: "MAC3.2.2", assets: [{ name: "MuseFilm.dmg", download_count: count }] });
function harness(fetch) {
  const context = vm.createContext({
    fetch, AbortController, URL, console,
    navigator: { platform: "MacIntel" },
    window: { setTimeout: () => 1, clearTimeout() {} },
    document: { querySelector: () => null, querySelectorAll: () => [] },
    currentLanguage: "zh", translate: (key) => key,
    refreshPlatformDownload: () => {}, refreshReleaseLanguage: () => {},
  });
  vm.runInContext(section + '\nglobalThis.runSync = syncDownloadCounts; globalThis.state = () => JSON.stringify({counts: lastCounts, releases: lastReleaseData?.releases, synced: lastCountsSynced});', context);
  return { runSync: context.runSync, state: () => JSON.parse(context.state()) };
}
const snapshotResponse = (releases, age = 0) => ({ ok: true, json: async () => ({ updatedAt: new Date(Date.now() - age).toISOString(), releases }) });

test("fresh same-origin snapshot restores counts without anonymous GitHub requests", async () => {
  const calls = [];
  const app = harness(async (url) => { calls.push(url); return snapshotResponse([release(94)]); });
  await app.runSync();
  assert.deepEqual(calls, ["./releases.json"]);
  assert.deepEqual(app.state().counts, { windows: 0, mac: 94 });
  assert.equal(app.state().releases.length, 1);
});

test("GitHub rate limiting retains stale snapshot counts and release history", async () => {
  const app = harness(async (url) => url === "./releases.json"
    ? snapshotResponse([release(94)], 3 * 3600000)
    : { ok: false, status: 403 });
  await app.runSync();
  assert.deepEqual(app.state().counts, { windows: 0, mac: 94 });
  assert.equal(app.state().releases.length, 1);
  assert.equal(app.state().synced, false);
});

test("missing snapshot falls back to paginated GitHub and preserves genuine zero counts", async () => {
  let pages = 0;
  const app = harness(async (url) => {
    if (url === "./releases.json") return { ok: false, status: 404 };
    pages += 1;
    return { ok: true, json: async () => pages === 1 ? [release(0)] : [{ tag_name: "Windows", assets: [{ name: "MuseFilm.exe", download_count: 117 }] }], headers: { get: () => pages === 1 ? '<https://api.github.com/repos/Quartzsyr/MuseFilm/releases?page=2>; rel="next"' : null } };
  });
  await app.runSync();
  assert.equal(pages, 2);
  assert.deepEqual(app.state().counts, { windows: 117, mac: 0 });
  assert.equal(app.state().synced, true);
});

test("network failures retain verified initial counts", async () => {
  const app = harness(async () => { throw new Error("offline"); });
  const initialCounts = app.state().counts;
  await app.runSync();
  assert.deepEqual(app.state().counts, initialCounts);
  assert.equal(app.state().synced, false);
});

function platformEntry(navigator) {
  const label={},icon={},classes=new Set();
  const link={dataset:{},href:"",target:"_blank",querySelector:selector=>selector.includes("label")?label:icon,classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),toggle(name,force){if(force)classes.add(name);else classes.delete(name)}}};
  const fallback={href:"https://github.com/Quartzsyr/MuseFilm/releases/download/MAC3.2.2/MuseFilm.dmg"};
  const context=vm.createContext({navigator,PAID_MAC_DOWNLOAD:officialMacDownload,RELEASES_URL:"https://github.com/Quartzsyr/MuseFilm/releases",lastReleaseData:null,refreshPlatformDownload:()=>{},translate:key=>key,document:{querySelector:selector=>selector==="[data-platform-download]"?link:fallback}});
  vm.runInContext(source.slice(source.indexOf("function detectDownloadPlatform()"),source.indexOf("function formatBytes("))+"\nrefreshPlatformDownload();",context);
  return {link,label,icon};
}
test("phone and iPad entry points stay on the installer chooser instead of bypassing notifications",()=>{
  for(const navigator of [
    {userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Safari",platform:"iPhone",maxTouchPoints:5},
    {userAgent:"Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit Safari",platform:"iPad",maxTouchPoints:5},
    {userAgent:"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit Safari",platform:"MacIntel",maxTouchPoints:5},
    {userAgent:"Mozilla/5.0 (Linux; Android 15) Chrome",platform:"Linux armv8l",maxTouchPoints:5},
  ]){const {link,label,icon}=platformEntry(navigator);assert.equal(link.href,"#download");assert.equal(link.target,"_self");assert.equal(label.textContent,"hero.downloadReleases");assert.equal(icon.textContent,"↓")}
});
test("Mac opens the official DMG and Windows retains its GitHub installer", () => {
  const mac = platformEntry({userAgent:"Macintosh",platform:"MacIntel",maxTouchPoints:0});
  const windows = platformEntry({userAgent:"Windows NT 10.0",platform:"Win32",maxTouchPoints:0});
  assert.equal(mac.link.href, officialMacDownload);
  assert.equal(mac.icon.textContent, "↓");
  assert.equal(mac.link.target, "_blank");
  assert.match(windows.link.href, /releases\/download\//);
  assert.equal(windows.link.target, "_blank");
});

test("stale GitHub releases cannot overwrite the official Mac card or latest notes", async () => {
  const node = (textContent = "") => ({
    textContent,
    append() {},
    replaceChildren() {},
  });
  const title = node("MuseFilm 5.7.0");
  const digest = node("a".repeat(64));
  const notesTitle = node("MuseFilm 5.7.0");
  const cardLink = { href: officialMacDownload };
  const notesLink = { href: "/app/releases/5.7.0/" };
  const fields = new Map([
    ["[data-release-name]", title],
    ["[data-release-details]", node()],
    ["[data-release-date]", node()],
    ["[data-release-digest]", digest],
    ["[data-current-mac-notes]", notesLink],
  ]);
  const card = {
    dataset: { currentMacBuild: "134", currentMacPublished: "2026-12-06T00:00:00+08:00" },
    querySelector: selector => fields.get(selector),
  };
  const nodes = new Map([
    ['[data-release-card="mac"]', card],
    ["[data-release-notes-title]", notesTitle],
    ["[data-release-notes-date]", node()],
    ["[data-release-notes-body]", node()],
    ["[data-release-notes-link]", notesLink],
  ]);
  let official = null;
  const context = vm.createContext({
    AbortController, URL, console,
    navigator: { platform: "MacIntel" },
    window: { setTimeout: () => 1, clearTimeout() {} },
    document: {
      createElement: () => node(),
      querySelector: selector => nodes.get(selector) ?? null,
      querySelectorAll: selector => {
        if (selector === '[data-release-name="mac"]') return [title];
        if (selector.includes('[data-platform="mac"]')) return [cardLink];
        return [];
      },
    },
    currentLanguage: "zh", translate: key => key,
    refreshPlatformDownload: () => {}, refreshReleaseLanguage: () => {},
    fetch: async url => url === "./releases.json"
      ? snapshotResponse([{...release(265), tag_name:"PAID-MAC5.6.1", name:"MuseFilm 5.6.1", body:"Old GitHub notes",
          assets:[{name:"MuseFilm.dmg",download_count:265,browser_download_url:"https://github.com/Quartzsyr/MuseFilm/releases/download/5.6.1/MuseFilm.dmg"}]}])
      : { ok: Boolean(official), json: async () => official },
  });
  vm.runInContext(section + "\nglobalThis.sync = syncDownloadCounts; globalThis.syncMac = syncPaidMacRelease;", context);
  await context.syncMac();
  await context.sync();
  assert.equal(title.textContent, "MuseFilm 5.7.0");
  assert.equal(notesTitle.textContent, "MuseFilm 5.7.0");
  assert.equal(cardLink.href, officialMacDownload);

  official = {version:"5.6.13",build:"133",length:12345,sha256:"b".repeat(64),publishedAt:"2026-12-05T00:00:00Z"};
  await context.syncMac();
  assert.equal(title.textContent, "MuseFilm 5.7.0");
  assert.equal(digest.textContent, "a".repeat(64));

  official = {...official,version:"5.7.1",build:"135",notes:"New macOS notes"};
  await context.syncMac();
  await context.sync();
  assert.equal(title.textContent, "MuseFilm 5.7.1");
  assert.equal(notesTitle.textContent, "MuseFilm 5.7.1");
  assert.equal(digest.textContent, "b".repeat(64));
  assert.equal(notesLink.href, "/app/releases/5.7.1/");
  assert.equal(cardLink.href, officialMacDownload);
});
