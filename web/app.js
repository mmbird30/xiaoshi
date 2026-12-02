(() => {
  "use strict";

  const goals = {
    handsOff: ["无为而治", "全程不用神之手，度过 300 年。"],
    peace: ["化干戈为玉帛", "让一对原本互相仇视的姓氏变成彼此友好。"],
    founder: ["百年老姓", "让一个开局就有的姓氏连续传到第 300 年。"],
    villages: ["五村并立", "让五个有名字的聚落同时存在。"],
  };
  const eventKinds = {
    found: ["立足", "◈"],
    split: ["迁居", "↗"],
    abandon: ["村落散去", "◇", "loss"],
    kill: ["仇杀", "×", "loss"],
    extinct: ["姓氏消失", "×", "loss"],
    rename: ["改姓", "↻"],
    famine: ["饥荒", "△", "loss"],
    drought: ["旱灾", "☀", "weather"],
    dialect: ["口音变化", "≈"],
    census: ["人口记录", "≡"],
    god: ["神之手", "✦"],
  };
  const tools = {
    bless: ["赐粮", "点地图上的一处，为附近添粮。"],
    weather: ["改天候", "点地图上的一处，为所在地区选择丰雨或大旱。"],
    stranger: ["异乡人", "点地图上的一处，让四位异乡人落脚。"],
    reconcile: ["托梦", "点地图打开名单，选两个姓氏托梦。"],
  };

  function hash(value) {
    let n = 2166136261;
    for (const char of String(value)) {
      n = Math.imul(n ^ char.codePointAt(0), 16777619);
    }
    return n >>> 0;
  }

  function clanColor(clan, dark) {
    return "hsl(" + hash(clan) % 360 + " 64% " + (dark ? 67 : 43) + "%)";
  }

  function createChallenges(world) {
    return {
      founders: world.clanStats().map(({ clan }) => clan),
      feuds: [],
      completed: {},
      handsOff: true,
      bestVillageCount: 0,
    };
  }

  function checkChallenges(world, progress, villageCount, usedPower = false) {
    const earned = [];
    function complete(goal, detail = "") {
      if (progress.completed[goal]) return;
      progress.completed[goal] = { year: world.year, detail };
      earned.push(goal);
    }

    if (usedPower) progress.handsOff = false;
    if (progress.handsOff && world.year >= 300) complete("handsOff");

    progress.bestVillageCount = Math.max(villageCount, progress.bestVillageCount);
    if (villageCount >= 5) complete("villages");

    const clans = world.clanStats().map(({ clan }) => clan).sort();
    const livingClans = new Set(clans);
    if (!progress.completed.founder && progress.founders.length) {
      progress.founders = progress.founders.filter(clan => livingClans.has(clan));
      if (world.year >= 300 && progress.founders.length) complete("founder", progress.founders.join("、") + "姓传到了这一年");
    }

    if (!progress.completed.peace) {
      // 只有出现过低于 -1 的看法，双方的平均看法才可能低于 -1。
      const candidates = new Set();
      for (const person of world.people.values()) {
        for (const [clan, opinion] of Object.entries(person.opinion)) {
          if (opinion < -1 && livingClans.has(clan)) candidates.add([person.clan, clan].sort().join("／"));
        }
      }
      const feuds = new Set(progress.feuds.filter(pair => pair.split("／").every(clan => livingClans.has(clan))));
      for (const pair of candidates) {
        if (feuds.has(pair)) continue;
        const [a, b] = pair.split("／");
        if (world.relation(a, b) < -1 && world.relation(b, a) < -1) feuds.add(pair);
      }
      progress.feuds = [...feuds];
      for (const pair of progress.feuds) {
        const [a, b] = pair.split("／");
        if (world.relation(a, b) > 0 && world.relation(b, a) > 0) {
          complete("peace", a + "家与" + b + "家重归于好");
          break;
        }
      }
    }
    return earned;
  }

  const engine = globalThis.Xiaoshi;
  const byId = id => document.getElementById(id);

  function make(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label !== undefined) node.textContent = label;
    return node;
  }

  function button(className, label, title, onClick) {
    const node = make("button", className, label);
    node.type = "button";
    node.title = title;
    node.addEventListener("click", onClick);
    return node;
  }

  if (!engine) {
    document.body.prepend(make("p", "fatal-error", "世界没能打开。请确认地图所在的文件夹中有完整的小史游戏文件，再重新打开。"));
    return;
  }

  const { W, H, REGIONS, region, World } = engine;
  const SAVE_KEY = "xiaoshi-world-v1";
  const INTRO_KEY = "xiaoshi-intro-v1";
  const MAX_POWER = 5;
  const EVENT_PAGE = 40;
  const theme = matchMedia("(prefers-color-scheme: dark)");
  const canvas = byId("map");
  const frame = byId("map-frame");
  const tooltip = byId("tile-tooltip");
  const context = canvas.getContext("2d");
  const terrain = document.createElement("canvas");
  const introDialog = byId("intro-dialog");
  const worldDialog = byId("world-dialog");
  const godDialog = byId("god-dialog");
  const archive = byId("event-list");
  const tabButtons = [...document.querySelectorAll("[data-tab]")];
  const toolButtons = [...document.querySelectorAll("[data-tool]")];

  let world;
  let seed;
  let progress;
  let power;
  let playing = false;
  let previousFrame = 0;
  let monthCredit = 0;
  let lastSave = 0;
  let lastRender = 0;
  let selectedPerson = null;
  let currentTab = "archive";
  let activeTool = null;
  let godTarget = null;
  let savedWorld = null;
  let offeredSave = false;
  let filter = "";
  let visibleEvents = EVENT_PAGE;
  let archiveKey = "";
  let panelKey = "";
  let highlights = [];
  let layout = null;
  let tiles = new Map();
  let hover = null;
  let cursorTile = null;
  let notice = "";
  let namedSettlements = [];
  let hasStorage = true;

  function readStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      hasStorage = false;
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      hasStorage = false;
      return false;
    }
  }

  function saveWorld() {
    if (!world || !hasStorage) return;
    try {
      if (writeStorage(SAVE_KEY, JSON.stringify({ seed, power, progress, world: world.toJSON() }))) {
        lastSave = performance.now();
        return;
      }
    } catch {
      hasStorage = false;
    }
    toast("这台设备暂时无法保存，当前世界仍可游玩。");
  }

  function loadWorld() {
    try {
      const saved = JSON.parse(readStorage(SAVE_KEY));
      if (!saved || !Number.isSafeInteger(saved.seed) || !saved.progress || !Number.isInteger(saved.power)) return null;
      return { ...saved, world: World.fromJSON(saved.world) };
    } catch {
      return null;
    }
  }

  function enterWorld(nextWorld, nextSeed, nextPower, nextProgress) {
    world = nextWorld;
    seed = nextSeed;
    power = nextPower;
    progress = nextProgress;
    playing = false;
    monthCredit = 0;
    activeTool = null;
    selectedPerson = null;
    highlights = [];
    hover = null;
    cursorTile = null;
    notice = "";
    filter = "";
    visibleEvents = EVENT_PAGE;
    archiveKey = "";
    panelKey = "";
    archive.scrollTop = 0;
    tooltip.hidden = true;
    chooseTab("archive");
    paintTerrain();
    render();
  }

  function getRandomSeed() {
    return Math.floor(Math.random() * 1_000_000_000);
  }

  function openWorldDialog(isStartup) {
    offeredSave = isStartup;
    byId("world-title").textContent = isStartup ? "选择一个世界" : "开辟新世界";
    byId("saved-summary").hidden = !isStartup;
    byId("continue-button").hidden = !isStartup;
    byId("world-cancel").hidden = isStartup;
    byId("seed-error").hidden = true;
    byId("seed").value = getRandomSeed();
    if (isStartup) {
      byId("saved-summary").textContent = "上次游玩：世界 " + savedWorld.seed + " · 第 " + savedWorld.world.year + " 年";
    }
    worldDialog.showModal();
    (isStartup ? byId("continue-button") : byId("seed")).focus();
  }

  function openIntro() {
    introDialog.showModal();
  }

  function toast(message, celebration = false) {
    const item = make("div", celebration ? "toast celebration" : "toast", message);
    const rack = byId("toasts");
    while (rack.childElementCount >= 4) rack.firstElementChild.remove();
    rack.append(item);
    setTimeout(() => item.remove(), celebration ? 6200 : 3500);
  }

  function inspectChallenges(usedPower = false) {
    let villageCount = 0;
    for (const settlement of world.settlements.values()) {
      if (settlement.announced) villageCount++;
    }
    for (const goal of checkChallenges(world, progress, villageCount, usedPower)) {
      toast("✦ 挑战完成 · " + goals[goal][0], true);
    }
  }

  function tick(now) {
    const elapsed = Math.min(120, now - (previousFrame || now));
    previousFrame = now;
    requestAnimationFrame(tick);
    if (!playing || document.querySelector("dialog[open]")) return;

    monthCredit += elapsed / 1000 * Number(byId("speed").value) * 12;
    const deadline = performance.now() + 9;
    let steps = 0;
    while (monthCredit >= 1 && steps < 30) {
      const lastYear = world.year;
      world.step();
      if (world.year !== lastYear && world.year % 25 === 0) power = Math.min(MAX_POWER, power + 1);
      inspectChallenges();
      monthCredit--;
      steps++;
      if (performance.now() >= deadline) break;
    }
    monthCredit = Math.min(30, monthCredit);
    if (steps && now - lastRender >= 80) {
      lastRender = now;
      render();
    }
    if (now - lastSave >= 4000) saveWorld();
  }

  function paintTerrain() {
    const scale = 12;
    const palette = theme.matches
      ? [[114, 106, 85], [105, 113, 82], [86, 111, 77], [65, 100, 73], [44, 79, 58]]
      : [[211, 191, 153], [192, 184, 139], [156, 166, 112], [119, 147, 88], [84, 120, 76]];
    terrain.width = W * scale;
    terrain.height = H * scale;
    const brush = terrain.getContext("2d");
    const image = brush.createImageData(terrain.width, terrain.height);
    for (let py = 0; py < terrain.height; py++) {
      const y = Math.max(0, Math.min(H - 1, (py + 0.5) / scale - 0.5));
      const y0 = Math.floor(y);
      const y1 = Math.min(y0 + 1, H - 1);
      for (let px = 0; px < terrain.width; px++) {
        const x = Math.max(0, Math.min(W - 1, (px + 0.5) / scale - 0.5));
        const x0 = Math.floor(x);
        const x1 = Math.min(x0 + 1, W - 1);
        const top = world.fert[y0][x0] + (world.fert[y0][x1] - world.fert[y0][x0]) * (x - x0);
        const bottom = world.fert[y1][x0] + (world.fert[y1][x1] - world.fert[y1][x0]) * (x - x0);
        const value = top + (bottom - top) * (y - y0);
        const color = value * (palette.length - 1);
        const low = Math.min(palette.length - 2, Math.floor(color));
        const contour = value > .07 && value < .98 && Math.round(value * 48) % 6 === 0 ? -7 : 0;
        const grain = (Math.imul(px ^ (py * 571), 19349663) >>> 3) % 7 - 3;
        const offset = (py * terrain.width + px) * 4;
        for (let channel = 0; channel < 3; channel++) {
          image.data[offset + channel] = palette[low][channel] + (palette[low + 1][channel] - palette[low][channel]) * (color - low) + contour + grain;
        }
        image.data[offset + 3] = 255;
      }
    }
    brush.putImageData(image, 0, 0);
  }

  function weatherLabel(rain) {
    if (rain < .4) return "大旱";
    if (rain < .75) return "少雨";
    if (rain > 1.25) return "丰雨";
    return "雨水如常";
  }

  function drawRegions(width, height) {
    const dark = theme.matches;
    const small = width < 520;
    const fontSize = small ? 10 : 12;
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const index = region(x * W / 2, y * H / 2);
        const rain = world.rain[index];
        const label = weatherLabel(rain);
        const left = x * width / 2;
        const top = y * height / 2;
        const dry = rain < .75;
        const wet = rain > 1.25;
        if (dry || wet) {
          context.fillStyle = dry ? (rain < .4 ? "#c47c4166" : "#c08e4c3b") : "#507f995a";
          context.fillRect(left, top, width / 2, height / 2);
        }
        context.font = "600 " + fontSize + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        context.textBaseline = "middle";
        const text = REGIONS[index] + " · " + label;
        const labelWidth = context.measureText(text).width + 12;
        context.fillStyle = dark ? "#243226de" : "#f4ebd4ed";
        context.beginPath();
        context.roundRect(left + 6, top + 6, labelWidth, fontSize + 7, 4);
        context.fill();
        context.fillStyle = dark ? "#f0ead6" : "#374537";
        context.fillText(text, left + 12, top + 6 + (fontSize + 7) / 2 + .5);
      }
    }
  }

  function drawMap() {
    if (!world || !context) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const pixelsWide = Math.round(width * ratio);
    const pixelsHigh = Math.round(height * ratio);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
    }
    context.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    const tw = width / W;
    const th = height / H;
    layout = { width, height, tw, th };
    context.drawImage(terrain, 0, 0, width, height);

    context.save();
    context.strokeStyle = theme.matches ? "#dbe7ca17" : "#38452c1f";
    context.lineWidth = 1;
    context.beginPath();
    for (let x = 1; x < W; x++) { context.moveTo(x * tw, 0); context.lineTo(x * tw, height); }
    for (let y = 1; y < H; y++) { context.moveTo(0, y * th); context.lineTo(width, y * th); }
    context.stroke();
    context.setLineDash([4, 4]);
    context.strokeStyle = theme.matches ? "#e6e8cf62" : "#38452c61";
    context.beginPath();
    context.moveTo(width / 2, 0);
    context.lineTo(width / 2, height);
    context.moveTo(0, height / 2);
    context.lineTo(width, height / 2);
    context.stroke();
    context.restore();
    drawRegions(width, height);

    tiles = new Map();
    let selectedDot = null;
    const dark = theme.matches;
    const dotRadius = Math.max(1.7, Math.min(3.9, tw * .10));
    for (const person of world.people.values()) {
      // 低差异序列让同一格的居民错开，编号不变时位置也不变。
      const jx = ((person.id + 1) * .754877666) % 1 * .8 + .10;
      const jy = ((person.id + 1) * .569840296) % 1 * .8 + .10;
      const dot = { person, x: (person.x + jx) * tw, y: (person.y + jy) * th };
      const key = person.y * W + person.x;
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(dot);
      context.beginPath();
      context.arc(dot.x, dot.y, dotRadius, 0, Math.PI * 2);
      context.fillStyle = clanColor(person.clan, dark);
      context.fill();
      context.strokeStyle = dark ? "#202923" : "#fff3da";
      context.lineWidth = width < 520 ? .65 : .95;
      context.stroke();
      if (person.id === selectedPerson) selectedDot = dot;
    }

    for (const settlement of namedSettlements) {
      if (!settlement.count) continue;
      const x = settlement.x * tw;
      const y = settlement.y * th;
      const highlighted = highlights.includes(settlement.id);
      if (highlighted) {
        context.beginPath();
        context.arc(x, y, Math.max(12, tw * .8), 0, Math.PI * 2);
        context.strokeStyle = "#ffe291";
        context.lineWidth = 2.25;
        context.stroke();
      }
      const size = width < 520 ? 10 : 13;
      context.font = "700 " + size + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
      context.textBaseline = "middle";
      const labelWidth = context.measureText(settlement.name).width + 10;
      const left = Math.max(2, Math.min(width - labelWidth - 2, x - labelWidth / 2));
      const top = y > 28 ? y - Math.max(th * .86, 17) : y + 8;
      context.fillStyle = highlighted ? "#fff0b6" : dark ? "#26372beb" : "#f8f0dbee";
      context.beginPath();
      context.roundRect(left, top, labelWidth, size + 7, 4);
      context.fill();
      context.fillStyle = highlighted || !dark ? "#304232" : "#f3efdd";
      context.fillText(settlement.name, left + 5, top + (size + 7) / 2 + .5);
    }

    if (selectedDot) {
      context.beginPath();
      context.arc(selectedDot.x, selectedDot.y, dotRadius + 3, 0, Math.PI * 2);
      context.strokeStyle = "#fff1a6";
      context.lineWidth = 2;
      context.stroke();
    }
    const point = hover || (document.activeElement === canvas ? cursorTile : null);
    if (point) {
      context.strokeStyle = "#fff6ddeb";
      context.lineWidth = 1.5;
      context.strokeRect(point.x * tw + 1, point.y * th + 1, tw - 2, th - 2);
    }
  }

  function getSettlements() {
    const settlements = [];
    for (const [id, settlement] of world.settlements) {
      if (!settlement.announced) continue;
      let x = 0, y = 0, count = 0;
      for (const member of settlement.members) {
        const person = world.people.get(member);
        if (!person) continue;
        x += person.x + .5;
        y += person.y + .5;
        count++;
      }
      settlements.push({ id, name: settlement.name, x: count ? x / count : 0, y: count ? y / count : 0, count });
    }
    return settlements;
  }

  function pointerTile(event) {
    if (!layout) return null;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    return {
      x: Math.max(0, Math.min(W - 1, Math.floor(px / layout.tw))),
      y: Math.max(0, Math.min(H - 1, Math.floor(py / layout.th))),
      px, py,
    };
  }

  function updateTooltip() {
    const point = hover || (document.activeElement === canvas ? cursorTile : null);
    if (!point || !layout || activeTool) {
      tooltip.hidden = true;
      return;
    }
    const dots = tiles.get(point.y * W + point.x) || [];
    const names = dots.slice(0, 4).map(({ person }) => person.name).join("、");
    const residents = dots.length ? dots.length + " 位居民 · " + names + (dots.length > 4 ? " 等" : "") : "这里没有居民";
    tooltip.textContent = REGIONS[region(point.x, point.y)] + " · 地上粮食 " + world.food[point.y][point.x].toFixed(1) + "／30\n" + residents;
    tooltip.hidden = false;
    const left = Math.max(4, Math.min(point.px + 12, layout.width - tooltip.offsetWidth - 4));
    const below = point.py + 13;
    const top = below + tooltip.offsetHeight <= layout.height
      ? below : Math.max(4, point.py - tooltip.offsetHeight - 9);
    tooltip.style.left = left + "px";
    tooltip.style.top = top + "px";
  }

  function colorDot(clan) {
    const dot = make("i", "clan-dot");
    dot.style.setProperty("--clan-color", clanColor(clan, theme.matches));
    dot.setAttribute("aria-hidden", "true");
    return dot;
  }

  function updateControls() {
    byId("seed-label").textContent = "世界 " + seed;
    byId("year").textContent = "第 " + world.year + " 年";
    byId("month").textContent = world.month % 12 + 1 + " 月";
    byId("population").textContent = world.people.size;
    byId("settlement-count").textContent = namedSettlements.length;
    byId("play-icon").textContent = playing ? "Ⅱ" : "▶";
    byId("play-label").textContent = playing ? "暂停" : "播放";
    byId("play-button").setAttribute("aria-pressed", String(playing));
    byId("power-label").textContent = "神力 " + power + "／" + MAX_POWER;
    const powerDots = byId("power-dots");
    if (powerDots.dataset.power !== String(power)) {
      powerDots.dataset.power = power;
      powerDots.replaceChildren(...Array.from({ length: MAX_POWER }, (_, index) => make("i", index < power ? "filled" : "")));
    }
    for (const item of toolButtons) {
      item.disabled = power === 0;
      item.setAttribute("aria-pressed", String(item.dataset.tool === activeTool));
    }
    frame.classList.toggle("using-tool", Boolean(activeTool));
    byId("tool-hint").textContent = activeTool ? tools[activeTool][1] : power === 0
      ? "神力用完了，到了第 " + (Math.floor(world.year / 25) + 1) * 25 + " 年会恢复 1 点。"
      : "每次干预用 1 点神力，每过 25 年恢复 1 点。";
  }

  function paintFilters() {
    const filters = byId("event-filters");
    if (!filters.childElementCount) {
      const kinds = [["", ["全部"]], ...Object.entries(eventKinds)];
      for (const [kind, [label]] of kinds) {
        const option = button("", label, kind ? "只显示「" + label + "」事件" : "显示所有历史事件", () => {
          filter = kind;
          visibleEvents = EVENT_PAGE;
          archive.scrollTop = 0;
          paintFilters();
          paintArchive();
        });
        option.dataset.kind = kind;
        filters.append(option);
      }
    }
    for (const item of filters.children) item.setAttribute("aria-pressed", String(item.dataset.kind === filter));
  }

  function locateSettlements(ids) {
    highlights = ids;
    drawMap();
    const smallScreen = matchMedia("(max-width: 800px)").matches;
    if (smallScreen) frame.scrollIntoView({ block: "center" });
  }

  function paintArchive() {
    const available = namedSettlements.filter(settlement => settlement.count);
    const key = JSON.stringify([world.events.length, filter, visibleEvents, available.map(s => [s.id, s.name])]);
    if (archiveKey === key) return;
    archiveKey = key;

    const entries = [];
    for (let i = world.events.length - 1; i >= 0 && entries.length <= visibleEvents; i--) {
      const event = world.events[i];
      if (filter && event.kind !== filter) continue;
      entries.push(event);
    }
    const rows = [];
    for (const event of entries.slice(0, visibleEvents)) {
      const [label, icon, tone = ""] = eventKinds[event.kind] || ["记事", "·"];
      const ids = available.filter(settlement => event.text.includes(settlement.name)).map(settlement => settlement.id);
      const content = ids.length ? button("", "", "在地图上标出事件提到的聚落", () => locateSettlements(ids)) : make("div");
      const meta = make("span", "event-meta");
      const kind = make("span", "event-kind " + tone, icon + " " + label);
      meta.append(kind, make("span", "", "第 " + event.year + " 年"));
      if (ids.length) meta.append(make("span", "event-locate", "⌖ 地图"));
      content.append(meta, make("span", "", event.text));
      const row = make("li", event.kind === "god" ? "event-card god" : "event-card");
      row.append(content);
      rows.push(row);
    }
    if (!rows.length) rows.push(make("li", "empty", filter ? "还没有这类事发生。" : "历史刚刚开始。"));
    if (entries.length > visibleEvents) {
      const row = make("li");
      row.append(button("more-events", "查看更早的记录", "再展开 " + EVENT_PAGE + " 条较早的记录", () => {
        visibleEvents += EVENT_PAGE;
        paintArchive();
      }));
      rows.push(row);
    }
    archive.replaceChildren(...rows);
  }

  function chooseTab(tab) {
    currentTab = tab;
    panelKey = "";
    for (const item of tabButtons) {
      const selected = item.dataset.tab === tab;
      item.tabIndex = selected ? 0 : -1;
      item.setAttribute("aria-selected", String(selected));
      byId("panel-" + item.dataset.tab).hidden = !selected;
    }
    if (world) paintPanel();
  }

  function choosePerson(id, reveal = false) {
    selectedPerson = id;
    notice = "";
    if (reveal) {
      const person = world.people.get(id);
      if (person && layout) cursorTile = {
        x: person.x, y: person.y,
        px: (person.x + .5) * layout.tw, py: (person.y + .5) * layout.th,
      };
    }
    chooseTab("person");
    drawMap();
    if (reveal) revealPersonPanel();
  }

  function revealPersonPanel() {
    if (matchMedia("(max-width: 800px)").matches) byId("tab-person").scrollIntoView({ block: "nearest" });
  }

  function opinionText(clan, score) {
    if (score <= -2) return "恨透了" + clan + "家";
    if (score <= -.5) return "对" + clan + "家有怨";
    if (score < 0) return "对" + clan + "家有些芥蒂";
    if (score >= 2) return "特别感激" + clan + "家";
    if (score >= .5) return "感激" + clan + "家";
    return "对" + clan + "家有好感";
  }

  function paintPerson() {
    const panel = byId("panel-person");
    const person = world.people.get(selectedPerson);
    const deceased = world.dead.get(selectedPerson);
    if (!person && !deceased) {
      panel.replaceChildren(make("p", "empty", notice || "点地图上的彩点，认识一位居民。"));
      return;
    }
    const subject = person || deceased;
    const title = make("h3", "person-title");
    title.append(colorDot(subject.clan), subject.name);
    const summary = make("p", "muted", person
      ? subject.clan + "家 · " + Math.floor(world.age(person)) + " 岁"
      : subject.clan + "家 · 第 " + deceased.died + " 年去世 · " + deceased.cause);
    const info = make("dl", "person-info");

    function add(label, ...values) {
      const detail = make("dd");
      detail.append(...values);
      info.append(make("dt", "", label), detail);
    }

    const parents = subject.parents.map(id => {
      const parent = world.people.get(id);
      const deadParent = world.dead.get(id);
      if (parent) {
        return button("inline-button", parent.name + " · 在世", "查看 " + parent.name + " 的人物卡", () => choosePerson(id, true));
      }
      if (deadParent) {
        const line = deadParent.name + " · 第 " + deadParent.died + " 年" + deadParent.cause;
        return button("inline-button", line, "查看 " + deadParent.name + " 的人物卡", () => choosePerson(id));
      }
      return make("span", "", "没有留下记载");
    });
    add("父母", ...(parents.length ? parents : ["没有留下记载"]));

    if (!person) {
      if (deceased.killer) add("凶手", deceased.killer);
      panel.replaceChildren(title, summary, info);
      return;
    }

    add("口音", person.dialect.join(" · "));
    add("待人", person.generosity < .33 ? "吝啬" : person.generosity < .67 ? "寻常" : "慷慨");
    const opinions = Object.entries(person.opinion).filter(([clan, score]) => clan !== person.clan && Math.abs(score) >= .05);
    const grudges = opinions.filter(([, score]) => score < 0).sort((a, b) => a[1] - b[1]).slice(0, 2);
    const favors = opinions.filter(([, score]) => score > 0).sort((a, b) => b[1] - a[1]).slice(0, 2);
    add("记仇", ...(grudges.length ? grudges.map(([clan, score]) => make("span", "", opinionText(clan, score))) : ["没有挂在心上的仇怨"]));
    add("记恩", ...(favors.length ? favors.map(([clan, score]) => make("span", "", opinionText(clan, score))) : ["没有挂在心上的恩情"]));

    const settlement = [...world.settlements.values()].find(s => s.announced && s.members.has(person.id));
    if (settlement) add("聚落", settlement.name);
    function getNeighbors(village) {
      return village ? [...village.members].filter(id => id !== person.id && world.people.has(id)) : [];
    }
    const hasNeighbors = getNeighbors(settlement).length > 0;
    const action = button("person-action", "认识一位同村人", hasNeighbors ? "随机查看一位同聚落的居民" : "附近没有已命名聚落的其他居民", () => {
      const current = [...world.settlements.values()].find(s => s.announced && s.members.has(person.id));
      const neighbors = getNeighbors(current);
      if (neighbors.length) choosePerson(neighbors[Math.floor(Math.random() * neighbors.length)], true);
      else paintPerson();
    });
    action.disabled = !hasNeighbors;
    panel.replaceChildren(title, summary, info, action);
  }

  function relationText(score) {
    if (score < -1) return "仇视";
    if (score < -.05) return "有怨";
    if (score > .05) return "友好";
    return "来往平常";
  }

  function paintClans() {
    const panel = byId("panel-clans");
    const clans = world.clanStats();
    if (!clans.length) {
      panel.replaceChildren(make("p", "empty", "世上已经没有在世的姓氏。"));
      return;
    }
    const list = make("ul", "clan-list");
    for (const { clan, count } of clans) {
      const row = make("li");
      row.append(colorDot(clan), make("span", "", clan + "家"), make("strong", "", count + " 人"));
      list.append(row);
    }
    const heading = make("h3", "", "姓氏间的关系");
    const description = make("p", "muted clan-legend", "从左往右读。绿为友好，红为有怨，灰色表示来往平常。");
    const previousScroller = panel.querySelector(".relations-scroll");
    const scrollLeft = previousScroller?.scrollLeft || 0;
    const hadFocus = previousScroller && document.activeElement === previousScroller;
    const scroller = make("div", "relations-scroll");
    scroller.tabIndex = 0;
    scroller.setAttribute("aria-label", "姓氏关系，可横向滚动");
    const table = make("table", "relations");
    table.setAttribute("aria-label", "各姓如何看待彼此");
    const head = table.createTHead().insertRow();
    head.append(make("th", "", "→"));
    for (const { clan } of clans) {
      const th = make("th", "", clan);
      th.scope = "col";
      head.append(th);
    }
    const body = table.createTBody();
    for (const { clan: a } of clans) {
      const row = body.insertRow();
      const th = make("th", "", a);
      th.scope = "row";
      row.append(th);
      for (const { clan: b } of clans) {
        const score = world.relation(a, b);
        const cell = row.insertCell();
        cell.title = a === b ? a + "家同姓" : a + "家看" + b + "家 · " + relationText(score);
        cell.setAttribute("aria-label", cell.title);
        cell.textContent = a === b ? "—" : score > .05 ? "+" : score < -.05 ? "−" : "·";
        if (a !== b && Math.abs(score) > .05) {
          const tone = score > 0 ? "--good-cell" : "--bad-cell";
          const intensity = Math.round(36 + Math.min(3, Math.abs(score)) * 20);
          cell.style.setProperty("--cell", "color-mix(in srgb, var(" + tone + ") " + intensity + "%, var(--neutral-cell))");
        }
      }
    }
    scroller.append(table);
    panel.replaceChildren(list, heading, description, scroller);
    scroller.scrollLeft = scrollLeft;
    if (hadFocus) scroller.focus({ preventScroll: true });
  }

  function paintChallenges() {
    const panel = byId("panel-challenges");
    const year = Math.min(300, world.year);
    const feudCount = progress.feuds.length;
    const state = {
      handsOff: [progress.handsOff ? year : 0, 300, progress.handsOff ? year + "／300 年" : "本世界已动用神之手"],
      peace: [feudCount ? 1 : 0, 2, feudCount ? "有 " + feudCount + " 对旧仇，等候和解" : "尚未发现互相仇视的姓氏"],
      founder: [progress.founders.length ? year : 0, 300, progress.founders.length
        ? year + "／300 年 · 仍在延续：" + progress.founders.join("、") + "姓" : "开局的姓氏都已消失"],
      villages: [Math.min(5, namedSettlements.length), 5, namedSettlements.length + "／5 处 · 最多同时有过 " + progress.bestVillageCount + " 处"],
    };
    const cards = [];
    for (const [key, [name, description]] of Object.entries(goals)) {
      const done = progress.completed[key];
      const [value, max, status] = state[key];
      const card = make("article", done ? "challenge complete" : "challenge");
      const bar = make("progress");
      bar.max = max;
      bar.value = done ? max : value;
      bar.setAttribute("aria-label", name + "进度");
      const result = done ? "✦ 第 " + done.year + " 年达成" + (done.detail ? " · " + done.detail : "") : status;
      card.append(make("h3", "", name), make("p", "muted", description), bar, make("p", "challenge-status", result));
      cards.push(card);
    }
    panel.replaceChildren(...cards);
  }

  function paintPanel() {
    switch (currentTab) {
      case "archive":
        paintFilters();
        paintArchive();
        break;
      case "person": {
        const panel = byId("panel-person");
        const key = world.month + "/" + selectedPerson;
        // 玩家在用键盘查看人物时保留当前焦点，主动选人仍会立即更新。
        if (key !== panelKey && (!panelKey || !panel.contains(document.activeElement))) {
          paintPerson();
          panelKey = key;
        }
        break;
      }
      case "clans":
        if (panelKey !== world.month) paintClans();
        panelKey = world.month;
        break;
      case "challenges":
        paintChallenges();
        break;
    }
  }

  function render() {
    namedSettlements = getSettlements();
    updateControls();
    drawMap();
    updateTooltip();
    paintPanel();
  }

  function activateTool(tile) {
    if (!power) return;
    godTarget = tile;
    if (activeTool === "bless" || activeTool === "stranger") {
      applyTool();
      return;
    }
    const isWeather = activeTool === "weather";
    byId("weather-fields").hidden = !isWeather;
    byId("clan-fields").hidden = isWeather;
    byId("god-dialog-title").textContent = tools[activeTool][0];
    if (isWeather) {
      byId("god-dialog-hint").textContent = "为" + REGIONS[region(tile.x, tile.y)] + "选择今年剩下日子的雨水。";
      byId("weather-kind").value = "rain";
    } else {
      const clanOptions = world.clanStats();
      if (clanOptions.length < 2) {
        toast("世上需要至少两个姓氏才能托梦。");
        return;
      }
      byId("god-dialog-hint").textContent = "选两个不同的姓氏，让他们在梦里见到彼此。";
      const first = byId("clan-a");
      first.replaceChildren(...clanOptions.map(({ clan }) => new Option(clan + "家", clan)));
      updateSecondClan();
    }
    godDialog.showModal();
    byId(isWeather ? "weather-kind" : "clan-a").focus();
  }

  function updateSecondClan() {
    const a = byId("clan-a").value;
    const second = byId("clan-b");
    const oldValue = second.value;
    second.replaceChildren(...world.clanStats().filter(({ clan }) => clan !== a).map(({ clan }) => new Option(clan + "家", clan)));
    if ([...second.options].some(option => option.value === oldValue)) second.value = oldValue;
  }

  function applyTool() {
    if (!godTarget || !power) return;
    const { x, y } = godTarget;
    let success = false;
    switch (activeTool) {
      case "bless": success = world.bless(x, y); break;
      case "weather": success = world.weather(region(x, y), byId("weather-kind").value); break;
      case "stranger": success = world.stranger(x, y); break;
      case "reconcile": success = world.reconcile(byId("clan-a").value, byId("clan-b").value); break;
    }
    const label = tools[activeTool][0];
    activeTool = null;
    godTarget = null;
    if (godDialog.open) godDialog.close();
    if (success) {
      power--;
      toast(label + "成功 · 神力 −1");
      inspectChallenges(true);
      saveWorld();
    } else {
      toast("这次没能" + label + "，神力没有减少。");
    }
    panelKey = "";
    render();
  }

  function selectTile(tile) {
    cursorTile = tile;
    if (activeTool) {
      activateTool(tile);
      return;
    }
    const dots = tiles.get(tile.y * W + tile.x) || [];
    if (!dots.length) {
      selectedPerson = null;
      notice = REGIONS[region(tile.x, tile.y)] + "这块地没有居民。地上粮食 " + world.food[tile.y][tile.x].toFixed(1) + "／30。";
      chooseTab("person");
      drawMap();
      revealPersonPanel();
      return;
    }
    let nearest = dots[0], distance = Infinity;
    for (const dot of dots) {
      const next = (dot.x - tile.px) ** 2 + (dot.y - tile.py) ** 2;
      if (next < distance) {
        distance = next;
        nearest = dot;
      }
    }
    choosePerson(nearest.person.id, true);
  }

  byId("help-button").addEventListener("click", openIntro);

  // 史官：网页里没有 AI，就把档案和写作规矩交给玩家，让他们带去任意 AI
  const historianDialog = byId("historian-dialog");
  const historianText = byId("historian-text");
  byId("historian-button").addEventListener("click", () => {
    const from = Math.max(0, world.year - 100);
    const lines = world.events.filter(e => e.year >= from && e.kind !== "census").slice(-150)
      .map(e => `第${e.year}年：${e.text}`);
    historianText.value = [
      `你是一个小世界的史官。下面是第${from}年到第${world.year}年的档案，每一行都是真实发生过的事。`,
      "",
      "请把这段时期写成一章编年史：",
      "- 只能使用档案里的事实，不得编造档案里没有的人物、事件或数字；",
      "- 可以推测原因、指出因果，但推测要用“或许”“看来”之类的措辞；",
      "- 挑最有意味的几件事写，不必面面俱到；",
      "- 用简洁的白话写，语气克制，像史书；300 字以内；只输出正文。",
      "",
      "档案：",
      ...(lines.length ? lines : ["（这段时间没有值得记下的事）"]),
    ].join("\n");
    historianDialog.showModal();
    historianText.select();
  });
  byId("historian-close").addEventListener("click", () => historianDialog.close());
  byId("historian-copy").addEventListener("click", async () => {
    historianText.select();
    try {
      await navigator.clipboard.writeText(historianText.value);
      toast("已复制，粘贴到任意 AI 聊天里吧。");
    } catch {
      toast("没能自动复制，请手动全选文字复制。");
    }
  });
  byId("intro-close").addEventListener("click", () => introDialog.close());
  introDialog.addEventListener("close", () => writeStorage(INTRO_KEY, "1"));
  byId("new-button").addEventListener("click", () => openWorldDialog(false));
  byId("world-cancel").addEventListener("click", () => worldDialog.close());
  byId("world-dialog").addEventListener("cancel", event => {
    if (offeredSave) event.preventDefault();
  });
  byId("random-seed").addEventListener("click", () => {
    byId("seed").value = getRandomSeed();
    byId("seed-error").hidden = true;
    byId("seed").removeAttribute("aria-invalid");
  });
  byId("seed").addEventListener("input", () => {
    byId("seed-error").hidden = true;
    byId("seed").removeAttribute("aria-invalid");
  });
  byId("world-form").addEventListener("submit", event => {
    event.preventDefault();
    const input = byId("seed");
    const value = input.value.trim();
    const number = Number(value);
    if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(number)) {
      byId("seed-error").hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    const next = new World(number);
    enterWorld(next, number, 3, createChallenges(next));
    worldDialog.close();
    saveWorld();
    if (!readStorage(INTRO_KEY)) openIntro();
  });
  byId("continue-button").addEventListener("click", () => {
    enterWorld(savedWorld.world, savedWorld.seed, savedWorld.power, savedWorld.progress);
    savedWorld = null;
    offeredSave = false;
    worldDialog.close();
    if (!readStorage(INTRO_KEY)) openIntro();
  });
  byId("play-button").addEventListener("click", () => {
    playing = !playing;
    monthCredit = 0;
    lastSave = performance.now();
    if (!playing) saveWorld();
    render();
  });
  byId("speed").addEventListener("change", () => { monthCredit = 0; });
  byId("clan-a").addEventListener("change", updateSecondClan);
  byId("god-form").addEventListener("submit", event => {
    event.preventDefault();
    applyTool();
  });
  byId("god-cancel").addEventListener("click", () => godDialog.close());
  godDialog.addEventListener("close", () => {
    godTarget = null;
    activeTool = null;
    render();
  });
  for (const item of toolButtons) {
    item.addEventListener("click", () => {
      activeTool = activeTool === item.dataset.tool ? null : item.dataset.tool;
      updateControls();
      updateTooltip();
    });
  }
  for (const item of tabButtons) {
    item.addEventListener("click", () => chooseTab(item.dataset.tab));
    item.addEventListener("keydown", event => {
      const index = tabButtons.indexOf(item);
      const nextIndex = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabButtons.length - 1 }[event.key];
      if (nextIndex === undefined) return;
      event.preventDefault();
      const next = tabButtons[(nextIndex + tabButtons.length) % tabButtons.length];
      chooseTab(next.dataset.tab);
      next.focus();
    });
  }

  canvas.addEventListener("pointermove", event => {
    if (event.pointerType !== "mouse") return;
    hover = pointerTile(event);
    drawMap();
    updateTooltip();
  });
  canvas.addEventListener("pointerleave", () => {
    hover = null;
    drawMap();
    updateTooltip();
  });
  canvas.addEventListener("click", event => {
    const point = pointerTile(event);
    if (point) selectTile(point);
  });
  canvas.addEventListener("blur", () => {
    drawMap();
    updateTooltip();
  });
  canvas.addEventListener("keydown", event => {
    if (!layout) return;
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = directions[event.key];
    if (step) {
      event.preventDefault();
      const from = cursorTile || { x: Math.floor(W / 2), y: Math.floor(H / 2) };
      const x = Math.max(0, Math.min(W - 1, from.x + step[0]));
      const y = Math.max(0, Math.min(H - 1, from.y + step[1]));
      cursorTile = { x, y, px: (x + .5) * layout.tw, py: (y + .5) * layout.th };
      hover = null;
      drawMap();
      updateTooltip();
    } else if (cursorTile && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      selectTile(cursorTile);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && activeTool && !godDialog.open) {
      activeTool = null;
      updateControls();
      updateTooltip();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && playing) saveWorld();
  });
  theme.addEventListener("change", () => {
    paintTerrain();
    panelKey = "";
    render();
  });
  new ResizeObserver(() => {
    drawMap();
    updateTooltip();
  }).observe(frame);

  savedWorld = loadWorld();
  const number = savedWorld ? savedWorld.seed : getRandomSeed();
  const next = new World(number);
  enterWorld(next, number, 3, createChallenges(next));
  if (savedWorld) {
    openWorldDialog(true);
  } else if (!readStorage(INTRO_KEY)) {
    openIntro();
  }
  if (!hasStorage) toast("这台设备暂时无法保存，当前世界仍可游玩。");
  requestAnimationFrame(tick);
})();
