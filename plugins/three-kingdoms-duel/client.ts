import type { GameRoom, GameRoomProps } from '../../packages/protocol/index.ts';
import type { BattleView, CardPoolOptions, HeroReleaseYear } from './model.ts';
import { cardPacks, heroPacks, heroPackYearGroups, defaultPackOptions } from './content-packs.ts';
import { registry } from './registry.ts';
import { getMode } from './modes/index.ts';
import { createBattleTable } from './battle-table.ts';
import { createTableFullscreen } from './fullscreen.ts';
import { roomStyle } from './room-style.ts';
import { settlementPanel } from './settlement/panel.ts';
import { settlementStyle } from './settlement/style.ts';
import { waitingRoomStyle } from './waiting-room-style.ts';
import { createBackgroundMusic } from './background-music.ts';
import { createCardVoices, createVoiceTracker } from './card-voices.ts';
import { heroDeathAudioAsset } from './hero-audio.ts';
import { createAudioSettings } from './audio-settings.ts';
import { createInitialLoadGate, createStylesheetLoader, waitForVisibleImages } from './room-readiness.ts';
import { CARD_PRESENTATION_MS, MAX_CARD_PRESENTATION_MS, validCardPresentationMs } from './presentation-settings.ts';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text: string, click: () => void, disabled = false) {
  const node = element('button', text);
  node.type = 'button';
  node.disabled = disabled;
  node.onclick = click;
  return node;
}
function appendLabel(parent: HTMLElement, text: string, input: HTMLElement) {
  const label = element('label', text);
  label.append(input);
  parent.append(label);
}

function waitingRoom(body: HTMLElement, props: GameRoomProps, drafts: Map<string, CardPoolOptions>, heroViews: Map<string, string>) {
  const { room, game, player, connected, controls } = props;
  const host = player.id === room.hostId;
  const member = room.members.find(member => member.id === player.id)!;
  const mode = game.modes.find(mode => mode.id === room.modeId);
  const modeRules = getMode(room.modeId);
  const activePool = (room.gameOptions as CardPoolOptions | undefined) ?? defaultPackOptions(modeRules);
  const selectedCards = activePool.cardPackIds ?? modeRules.defaultCardPackIds ?? ['example'];
  const selectedHeroes = activePool.heroPackIds ?? (modeRules.chooseHeroes ? heroPacks.map(pack => pack.id) : modeRules.defaultHeroPackIds ?? ['example']);
  const names = (ids: readonly string[], packs: readonly { id: string; label: string }[]) => ids.map(id => packs.find(pack => pack.id === id)?.label ?? id).join('、');
  const heroSummary = selectedHeroes.map(id => {
    const name = heroPacks.find(pack => pack.id === id)?.label ?? id;
    const years = activePool.heroPackYears?.[id];
    return years ? `${name}（${years.map(year => year === null ? '未标注年份' : `${year} 年`).join('、')}）` : name;
  }).join('、');
  const packSummary = element('p', `手牌包：${names(selectedCards, cardPacks)}；武将包：${heroSummary}`);
  packSummary.className = 'room-pack-summary';
  const layout = element('div'); layout.className = 'waiting-layout';
  const tablePanel = element('section'); tablePanel.className = 'waiting-table-panel';
  const panelHeading = element('div'); panelHeading.className = 'waiting-panel-heading';
  panelHeading.append(element('h2', '这一桌的朋友'), element('small', `${room.count} / ${room.capacity} 人`));
  const table = element('div'); table.className = 'waiting-table'; table.dataset.capacity = String(room.capacity);
  const surface = element('div'); surface.className = 'waiting-surface';
  const center = element('div'); center.className = 'waiting-center';
  const centerIcon = element('span', '✳'); centerIcon.className = 'waiting-center-icon'; centerIcon.setAttribute('aria-hidden', 'true');
  const readyButton = button(member.ready ? '取消准备' : '我准备好了', () => controls.ready(!member.ready), !connected);
  readyButton.className = 'waiting-primary';
  center.append(centerIcon, element('strong', '坐好，准备开玩'), element('p', member.ready ? '准备好了，等待其他玩家' : '等大家准备好，就可以开始啦'), readyButton);
  surface.append(center); table.append(surface); tablePanel.append(panelHeading, table);
  const sidebar = element('aside'); sidebar.className = 'waiting-sidebar';
  const settingsPanel = element('section'); settingsPanel.className = 'waiting-settings-panel';
  const settingsTitle = element('div'); settingsTitle.className = 'waiting-settings-title'; settingsTitle.append(element('h2', '本局设置'));
  settingsPanel.append(settingsTitle);
  const settingsList = element('div'); settingsList.className = 'waiting-settings-list';
  function setting(label: string, value: string) {
    const row = element('div'); row.className = 'waiting-setting'; row.append(element('span', label), element('strong', value)); settingsList.append(row);
  }
  setting('游戏', game.name); setting('游戏模式', mode?.label ?? room.modeId);
  setting('手牌包', names(selectedCards, cardPacks)); setting('武将包', heroSummary);
  setting('房间权限', room.locked ? '密码房间' : '公开房间');
  setting('调试模式', activePool.debugMode ? '开启' : '关闭');
  setting('机器人与弃牌展示等待', `${activePool.cardPresentationMs ?? CARD_PRESENTATION_MS} 毫秒`);
  settingsPanel.append(settingsList, packSummary);
  const totalCards = Object.values(activePool.cardCounts).reduce((total, count) => total + count, 0);
  const requiredOpeningCards = room.count * modeRules.openingHand;
  if (totalCards < requiredOpeningCards) {
    const notice = element('p', `当前牌池只有 ${totalCards} 张，不足以为 ${room.count} 名玩家各发 ${modeRules.openingHand} 张起始手牌，请选择更多手牌包。`);
    notice.className = 'pack-notice'; settingsPanel.append(notice);
  }
  if (activePool.debugMode) { const debugNotice = element('p', '调试模式已开启：出牌阶段可从牌堆或弃牌堆取牌。'); debugNotice.className = 'waiting-note'; settingsPanel.append(debugNotice); }
  sidebar.append(settingsPanel); layout.append(tablePanel, sidebar); body.append(layout);
  const players = element('ul');
  players.className = 'lobby-room-players';
  for (const [index, seat] of room.members.entries()) {
    const gear = room.policy && room.policy.limit ? ' · 携带 '+(room.carried?.[seat.id]??0)+' 件':'';
    const status = !seat.online ? '等待重连' : seat.ready ? '已准备' : '待准备';
    const row = element('li'); row.className = `waiting-seat seat-${index}`;
    const badge=room.badges?.[seat.id];
    const avatar = element('span', badge?.avatar ?? Array.from(seat.nickname)[0] ?? '玩');
    avatar.className = 'lobby-room-avatar'; avatar.setAttribute('aria-hidden', 'true');
    const info = element('span'); info.className = 'lobby-room-player-info';
    info.append(element('strong', seat.nickname), element('small', (seat.id === room.hostId ? '房主' : seat.bot ? '机器人' : '玩家')+gear));
    const state = element('span', status); state.className = 'lobby-room-player-status';
    if (seat.ready && seat.online) state.classList.add('ready');
    const view = button('', () => {
      const dialog = element('dialog'); dialog.className = 'waiting-profile';
      const heading = element('h2', '玩家资料');
      const name = element('p', seat.nickname); name.className = 'waiting-profile-name';
      const detail = element('p', `${seat.id === room.hostId ? '房主' : seat.bot ? '机器人' : '玩家'} · ${seat.online ? '在线' : '等待重连'} · ${status}`);
      const close = button('关闭', () => { dialog.close(); dialog.remove(); });
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      dialog.append(heading, name, detail);
      if (badge) dialog.append(element('p','Lv.'+badge.level+'　'+badge.medals.join(' · ')));
      dialog.append(close); body.append(dialog); dialog.showModal();
    });
    view.className = 'waiting-seat-view'; view.setAttribute('aria-label', `查看${seat.nickname}的资料`); view.append(avatar, info, state);
    row.append(view);
    if (host && seat.id !== room.hostId) { const remove = button('移除', () => seat.bot ? controls.removeBot(seat.id) : controls.removePlayer(seat.id), !connected); remove.className = 'waiting-remove'; row.append(remove); }
    players.append(row);
  }
  for (let index = room.members.length; index < room.capacity; index++) {
    const row = element('li', '＋ 等待玩家加入'); row.className = `waiting-seat waiting-seat-open seat-${index}`; players.append(row);
  }
  table.append(players);
  const actions = element('div');
  actions.className = 'actions lobby-room-actions';
  if (host) {
    const canStart = connected && totalCards >= requiredOpeningCards && !!mode && room.count >= mode.minPlayers &&
      room.members.every(seat => seat.online && seat.ready);
    const start = button('开始游戏', controls.start, !canStart); start.className = 'waiting-primary waiting-start'; settingsPanel.append(start);
    if (game.botSupported) {
      actions.append(button('＋ 添加机器人', controls.addBot, !connected || room.count >= room.capacity));
      actions.append(button('补足最低人数', controls.fillBots, !connected || !mode || room.count >= mode.minPlayers));
    }
  }
  const hint = element('span', host ? '点击已入座玩家可查看资料' : '点击玩家查看资料，房主可调整设置'); hint.className = 'waiting-actions-hint'; actions.append(hint);
  tablePanel.append(actions);

  if (host) {
    const settingsDialog = element('dialog'); settingsDialog.className = 'waiting-options-dialog'; settingsDialog.setAttribute('aria-label', '房间设置');
    const settings = element('details');
    settings.className = 'room-options';
    settings.open = true;
    const settingsHeading = element('summary', '房间设置'); settingsHeading.onclick = event => event.preventDefault(); settings.append(settingsHeading);
    const closeTop = button('×', () => settingsDialog.close()); closeTop.className = 'waiting-settings-close-top'; closeTop.setAttribute('aria-label', '关闭房间设置'); settings.append(closeTop);
    const form = element('form');
    const name = element('input');
    name.required = true;
    name.maxLength = 50;
    name.value = room.name;
    appendLabel(form, '房间名', name);
    const select = element('select');
    for (const mode of game.modes) {
      const option = element('option', mode.label);
      option.value = mode.id;
      select.append(option);
    }
    select.value = room.modeId;
    appendLabel(form, '游戏模式', select);
    const editor = element('div');
    editor.className = 'pack-editor';
    const error = element('p'); error.className = 'pack-error'; error.setAttribute('role', 'alert'); error.hidden = true;
    function draft(modeId: string) {
      let pending = drafts.get(modeId);
      if (!pending) {
        const defaults = defaultPackOptions(getMode(modeId));
        pending = modeId === room.modeId ? {
          ...structuredClone(activePool), cardPackIds: [...selectedCards], heroPackIds: [...selectedHeroes],
        } : defaults;
        drafts.set(modeId, pending);
      }
      return pending;
    }
    function populateEditor() {
      const pending = draft(select.value);
      editor.replaceChildren();
      const cardGroup = element('fieldset'); cardGroup.className = 'pack-group pack-card-group'; cardGroup.append(element('legend', '手牌包'));
      const exampleNotice = element('p', '示例牌沿用原有定义，没有花色和点数；与标准牌混用时，判定会按无花色处理。');
      exampleNotice.className = 'pack-notice';
      const updateExampleNotice = () => { exampleNotice.hidden = !pending.cardPackIds!.includes('example') || !pending.cardPackIds!.includes('standard'); };
      updateExampleNotice();
      for (const pack of cardPacks) {
        const input = element('input'); input.type = 'checkbox'; input.dataset.cardPack = pack.id;
        input.checked = pending.cardPackIds!.includes(pack.id);
        input.onchange = () => {
          const selected = pending.cardPackIds!;
          if (input.checked) {
            if (!selected.includes(pack.id)) selected.push(pack.id);
            for (const entry of pack.entries) pending.cardCounts[entry.id] ??= entry.defaultCount;
          } else {
            pending.cardPackIds = selected.filter(id => id !== pack.id);
            for (const entry of pack.entries) delete pending.cardCounts[entry.id];
          }
          error.hidden = true; updateExampleNotice();
        };
        const label = element('label'); label.className = 'pack-option';
        const count = pack.entries.reduce((total, entry) => total + entry.defaultCount, 0);
        const text = element('span', `${pack.label}（${count} 张）`);
        label.append(input, text); cardGroup.append(label);
      }
      cardGroup.append(exampleNotice);
      const heroGroup = element('fieldset'); heroGroup.className = 'pack-group pack-hero-group'; heroGroup.append(element('legend', '武将包'));
      const hint = element('p', '左侧选择武将包，右侧可以按发行年份选择。选择整包会包含以后新增的年份。');
      hint.className = 'pack-hero-hint'; heroGroup.append(hint);
      const browser = element('div'); browser.className = 'pack-hero-browser';
      const nav = element('div'); nav.className = 'pack-hero-nav'; nav.setAttribute('aria-label', '武将包');
      const detail = element('div'); detail.className = 'pack-hero-detail';
      browser.append(nav, detail); heroGroup.append(browser);
      const groups = new Map<string, ReturnType<typeof heroPackYearGroups>>(heroPacks.map(pack => [pack.id, heroPackYearGroups(pack.id, registry)]));
      const rows = new Map<string, { checkbox: HTMLInputElement; tab: HTMLButtonElement; count: HTMLElement }>();
      let displayedPack = heroViews.get(select.value) ?? pending.heroPackIds![0] ?? heroPacks[0].id;
      if (!groups.has(displayedPack)) displayedPack = heroPacks[0].id;
      let yearInputs: { year: HeroReleaseYear; checkbox: HTMLInputElement }[] = [];
      let detailStatus: HTMLElement;
      let selectAll: HTMLButtonElement;
      function yearsFor(id: string): HeroReleaseYear[] {
        if (!pending.heroPackIds!.includes(id)) return [];
        return pending.heroPackYears?.[id] ?? groups.get(id)!.map(group => group.year);
      }
      function removeFilter(id: string) {
        if (!pending.heroPackYears) return;
        delete pending.heroPackYears[id];
        if (!Object.keys(pending.heroPackYears).length) delete pending.heroPackYears;
      }
      function setPack(id: string, checked: boolean) {
        if (checked && !pending.heroPackIds!.includes(id)) pending.heroPackIds!.push(id);
        if (!checked) pending.heroPackIds = pending.heroPackIds!.filter(selected => selected !== id);
        removeFilter(id);
        error.hidden = true;
      }
      function setYear(id: string, year: HeroReleaseYear, checked: boolean) {
        const current = yearsFor(id);
        const next = checked ? [...current.filter(value => value !== year), year] : current.filter(value => value !== year);
        if (!next.length) { setPack(id, false); return; }
        if (!pending.heroPackIds!.includes(id)) pending.heroPackIds!.push(id);
        const ordered = groups.get(id)!.map(group => group.year).filter(value => next.includes(value));
        (pending.heroPackYears ??= {})[id] = ordered;
        error.hidden = true;
      }
      function syncHeroSelector() {
        for (const pack of heroPacks) {
          const row = rows.get(pack.id)!;
          const packGroups = groups.get(pack.id)!;
          const selectedYears = yearsFor(pack.id);
          const count = packGroups.filter(group => selectedYears.includes(group.year)).reduce((sum, group) => sum + group.heroes.length, 0);
          row.checkbox.checked = count === pack.heroIds.length && count > 0;
          row.checkbox.indeterminate = count > 0 && count < pack.heroIds.length;
          row.tab.setAttribute('aria-pressed', String(displayedPack === pack.id));
          row.tab.classList.toggle('active', displayedPack === pack.id);
          row.count.textContent = `已选 ${count} / ${pack.heroIds.length} 名`;
        }
        const selectedYears = yearsFor(displayedPack);
        const allGroups = groups.get(displayedPack)!;
        const fullPack = pending.heroPackIds!.includes(displayedPack) && !pending.heroPackYears?.[displayedPack];
        detailStatus.textContent = fullPack ? '已选择整包，包含后续新增年份' : `按年份选择：${selectedYears.length} / ${allGroups.length} 组`;
        selectAll.disabled = fullPack;
        for (const input of yearInputs) input.checkbox.checked = selectedYears.includes(input.year);
      }
      function showPack(id: string) {
        displayedPack = id; heroViews.set(select.value, id);
        const pack = heroPacks.find(item => item.id === id)!;
        const heading = element('div'); heading.className = 'pack-hero-detail-heading';
        const title = element('div');
        const headingName = element('strong', pack.label);
        detailStatus = element('p'); detailStatus.className = 'pack-hero-status';
        title.append(headingName, detailStatus);
        selectAll = button('选择整包', () => { setPack(id, true); syncHeroSelector(); });
        selectAll.className = 'pack-hero-select-all';
        heading.append(title, selectAll);
        const list = element('div'); list.className = 'pack-year-list';
        yearInputs = [];
        for (const group of groups.get(id)!) {
          const section = element('section'); section.className = 'pack-year';
          const label = element('label'); label.className = 'pack-option pack-year-toggle';
          const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.dataset.heroPackYear = id;
          checkbox.dataset.year = group.year === null ? 'unknown' : String(group.year);
          const yearLabel = group.year === null ? '未标注年份' : `${group.year} 年`;
          checkbox.setAttribute('aria-label', `选择${pack.label}的${yearLabel}`);
          checkbox.onchange = () => { setYear(id, group.year, checkbox.checked); syncHeroSelector(); };
          label.append(checkbox, element('strong', yearLabel), element('span', `${group.heroes.length} 名武将`));
          const heroes = element('ul'); heroes.className = 'pack-hero-names';
          for (const hero of group.heroes) heroes.append(element('li', hero.label));
          section.append(label, heroes); list.append(section);
          yearInputs.push({ year: group.year, checkbox });
        }
        detail.replaceChildren(heading, list);
        syncHeroSelector();
      }
      for (const pack of heroPacks) {
        const row = element('div'); row.className = 'pack-hero-row';
        const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.dataset.heroPack = pack.id;
        checkbox.setAttribute('aria-label', `选择${pack.label}整包`);
        checkbox.onchange = () => { setPack(pack.id, checkbox.checked); syncHeroSelector(); };
        const tab = button('', () => showPack(pack.id)); tab.className = 'pack-hero-tab'; tab.dataset.heroPackView = pack.id;
        const count = element('small'); tab.append(element('strong', pack.label), count);
        row.append(checkbox, tab); nav.append(row); rows.set(pack.id, { checkbox, tab, count });
      }
      showPack(displayedPack);
      editor.append(cardGroup, heroGroup, error);
    }
    select.onchange = populateEditor;
    populateEditor();
    form.append(editor);
    const debug = element('input');
    debug.type = 'checkbox';
    debug.checked = activePool.debugMode === true;
    appendLabel(form, '开启调试模式（所有玩家均可在出牌阶段取牌）', debug);
    const presentation = element('input');
    presentation.type = 'number';
    presentation.min = '0';
    presentation.max = String(MAX_CARD_PRESENTATION_MS);
    presentation.step = '1';
    presentation.required = true;
    presentation.dataset.cardPresentationMs = '';
    presentation.setAttribute('aria-describedby', 'presentation-hint');
    presentation.value = String(draft(select.value).cardPresentationMs ?? CARD_PRESENTATION_MS);
    const presentationError = element('p', `请输入 0–${MAX_CARD_PRESENTATION_MS} 毫秒的整数。`);
    presentationError.className = 'pack-error'; presentationError.setAttribute('role', 'alert'); presentationError.hidden = true;
    presentation.oninput = () => { draft(select.value).cardPresentationMs = presentation.valueAsNumber; presentationError.hidden = true; };
    select.onchange = () => { populateEditor(); presentation.value = String(draft(select.value).cardPresentationMs ?? CARD_PRESENTATION_MS); presentationError.hidden = true; };
    appendLabel(form, '机器人与弃牌展示等待（毫秒）', presentation);
    const presentationHint = element('p', '弃牌阶段展示弃牌时，以及机器人行动、响应或选择前等待；开局选将不受影响。设为 0 表示不额外等待。');
    presentationHint.className = 'waiting-time-hint'; presentationHint.id = 'presentation-hint';
    form.append(presentationHint, presentationError);
    const password = element('input');
    password.type = 'password';
    password.maxLength = 128;
    password.autocomplete = 'new-password';
    appendLabel(form, '新房间密码（留空保持不变）', password);
    const clear = element('input');
    clear.type = 'checkbox';
    if (room.locked) appendLabel(form, '移除原密码', clear);
    const save = element('button', '保存房间设置');
    save.disabled = !connected;
    const closeSettings = button('关闭', () => settingsDialog.close()); closeSettings.className = 'waiting-settings-close';
    form.append(save, closeSettings);
    form.onsubmit = event => {
      event.preventDefault();
      const pending = draft(select.value);
      if (!pending.cardPackIds?.length || !pending.heroPackIds?.length) {
        error.textContent = '请至少选择一个手牌包和一个武将包。'; error.hidden = false; return;
      }
      if (!validCardPresentationMs(presentation.valueAsNumber)) { presentationError.hidden = false; return; }
      controls.configure({
        name: name.value, modeId: select.value,
        password: password.value || (clear.checked ? '' : undefined),
        gameOptions: { ...pending, debugMode: debug.checked, cardPresentationMs: presentation.valueAsNumber },
      });
      password.value = '';
    };
    settings.append(form);
    settingsDialog.append(settings); settingsPanel.append(settingsDialog);
    const edit = button('修改 ›', () => { if (!settingsDialog.open) settingsDialog.showModal(); });
    edit.className = 'waiting-edit'; settingsTitle.append(edit);
  }
}

export const mountRoom: GameRoom = target => {
  const root = target.shadowRoot ?? target.attachShadow({ mode: 'open' });
  const style = element('style', roomStyle);
  const customStyle = element('link');
  customStyle.rel = 'stylesheet';
  const playerStyle = element('link');
  playerStyle.rel = 'stylesheet';
  const lifeStyle = element('link');
  lifeStyle.rel = 'stylesheet';
  const uiStyle = element('link');
  uiStyle.rel = 'stylesheet';
  const heroDetailStyle = element('link');
  heroDetailStyle.rel = 'stylesheet';
  const body = element('article');
  const playLayer = element('div');
  playLayer.className = 'duel-play-layer';
  playLayer.setAttribute('aria-hidden', 'true');
  root.replaceChildren(style, customStyle, playerStyle, lifeStyle, uiStyle, heroDetailStyle, body, playLayer);
  let last = '';
  let savedPool = '';
  let fontUrl = '';
  let cardFont: FontFace | null = null;
  let uiFont: FontFace | null = null;
  let uiFontUrl = '';
  let cardFontReady: Promise<unknown> = Promise.resolve();
  let uiFontReady: Promise<unknown> = Promise.resolve();
  let preparing = false;
  const stylesheets = createStylesheetLoader();
  const drafts = new Map<string, CardPoolOptions>();
  const heroViews = new Map<string, string>();
  const musicAudio = new Audio();
  let voiceAsset: GameRoomProps['asset'] | null = null;
  let voiceMatch: string | null = null;
  const voiceAudio = new Set<HTMLAudioElement>();
  let storage: Storage | null = null;
  try { storage = localStorage; } catch { /* Settings still work for this session. */ }
  const audioSettings = createAudioSettings(storage, settings => {
    musicAudio.volume = settings.bgm / 100;
    for (const sound of voiceAudio) sound.volume = settings.effects / 100;
  });
  musicAudio.volume = audioSettings.get().bgm / 100;
  const table = createBattleTable(audioSettings, playLayer);
  const fullscreen = createTableFullscreen(target, root);
  let report: HTMLDialogElement | null = null;
  const music = createBackgroundMusic(musicAudio, document);
  const voices = createCardVoices(voice => {
    if (!voiceAsset || preparing) return;
    const sound = new Audio(voiceAsset(`three-kingdoms-duel.card.${voice.definitionId}.audio.${voice.gender}.mp3`));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  const skills = createVoiceTracker<NonNullable<BattleView['skillVoices']>[number]>(voice => {
    if (!voiceAsset || preparing) return;
    const variant = (voice.seq - 1) % voice.variants + 1;
    const sound = new Audio(voiceAsset(`three-kingdoms-duel.skill.${voice.skillId}.audio.${variant}.mp3`));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  const deaths = createVoiceTracker<NonNullable<BattleView['deathVoices']>[number]>(voice => {
    if (!voiceAsset || preparing) return;
    const sound = new Audio(voiceAsset(heroDeathAudioAsset(voice.heroId)));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  const damageSounds = createVoiceTracker<NonNullable<BattleView['damageSounds']>[number]>(event => {
    if (!voiceAsset || preparing) return;
    for (const name of [event.amount > 1 ? 'damage-heavy' : 'damage', `damage-${event.gender}`]) {
      const sound = new Audio(voiceAsset(`three-kingdoms-duel.effect.${name}.mp3`));
      sound.volume = audioSettings.get().effects / 100;
      voiceAudio.add(sound);
      const cleanup = () => voiceAudio.delete(sound);
      sound.onended = cleanup;
      sound.onerror = cleanup;
      void sound.play().catch(cleanup);
    }
  });
  const recoverySounds = createVoiceTracker<NonNullable<BattleView['recoverySounds']>[number]>(() => {
    if (!voiceAsset || preparing) return;
    const sound = new Audio(voiceAsset('three-kingdoms-duel.effect.recover.mp3'));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  function configureAssets(props: GameRoomProps): Promise<void> {
      const asset = (name: string) => JSON.stringify(props.asset(name));
      const nextFontUrl = props.asset('three-kingdoms-duel.font.card.ttf');
      if (nextFontUrl !== fontUrl) {
        if (cardFont) document.fonts.delete(cardFont);
        fontUrl = nextFontUrl;
        const font = new FontFace('TableForgeCard', `url(${JSON.stringify(nextFontUrl)})`);
        cardFont = font;
        document.fonts.add(font);
        cardFontReady = font.load().catch(() => { document.fonts.delete(font); if (cardFont === font) cardFont = null; });
      }
      const nextUiFontUrl = props.asset('three-kingdoms-duel.font.ui.ttf');
      if (nextUiFontUrl !== uiFontUrl) {
        if (uiFont) document.fonts.delete(uiFont);
        uiFontUrl = nextUiFontUrl;
        const font = new FontFace('TableForgeUI', `url(${JSON.stringify(nextUiFontUrl)})`);
        uiFont = font;
        document.fonts.add(font);
        uiFontReady = font.load().catch(() => { document.fonts.delete(font); if (uiFont === font) uiFont = null; });
      }
      const nextStyle = roomStyle + waitingRoomStyle + `\n.duel-table { --table-background: url(${asset('main_bg.jpg')}); --hero-detail-background: url(${asset('hero_detail_bg.png')}); --hero-heading-background: url(${asset('hero_heading.png')}); --hero-button-background: url(${asset('hero_button.png')}); --hero-close-background: url(${asset('hero_close.png')}); --hero-story-button: url(${asset('story_button.png')}); --ui-button-background: url(${asset('button_bg.png')}); --equipment-background: url(${asset('eq_bg.png')}); --player-frame: url(${asset('bronze1.png')}); --hand-count-background: url(${asset('card_count.png')}); --player-decoration-top: url(${asset('bronze_d1.png')}); --player-decoration-bottom: url(${asset('bronze_d2.png')}); --card-background: url(${asset('three-kingdoms-duel.layout.card.card_bg.png')}); --card-back-background: url(${asset('card_back_bg.png')}); --card-base-title: url(${asset('three-kingdoms-duel.layout.card.base_type.png')}); --card-trick-title: url(${asset('three-kingdoms-duel.layout.card.trick_type.png')}); --card-equipment-title: url(${asset('three-kingdoms-duel.layout.card.equipment_type.png')}); }`;
      const css = nextStyle + settlementStyle;
      if (style.textContent !== css) style.textContent = css;
      const pending = [
        stylesheets.load(customStyle, props.asset('three-kingdoms-duel.layout.card.card.css')),
        stylesheets.load(playerStyle, props.asset('players.css')),
        stylesheets.load(lifeStyle, props.asset('life.css')),
        stylesheets.load(uiStyle, props.asset('ui.css')),
        stylesheets.load(heroDetailStyle, props.asset('hero-detail.css')),
        cardFontReady, uiFontReady,
      ];
      return Promise.allSettled(pending).then(() => {});
  }
  function renderRoom(props: GameRoomProps, isPreparing: boolean) {
      const { room, game, player, connected, controls, message } = props;
      const key = JSON.stringify([room, connected, message, player.id, game.version, game.assetBase, game.assetRevision]);
      if (last === key) return;
      void configureAssets(props);
      const poolKey = JSON.stringify([room.modeId, room.gameOptions]);
      if (poolKey !== savedPool) {
        savedPool = poolKey;
        drafts.clear();
      }
      const settingsOpen = body.querySelector<HTMLDialogElement>('dialog.waiting-options-dialog')?.open ?? false;
      const playing = room.phase !== 'waiting';
      music.update(playing, props.asset('three-kingdoms-duel.audio.bg.default.mp3'));
      voiceAsset = props.asset;
      preparing = isPreparing;
      // 断线期间可能由机器人继续游戏；恢复连接时以最新事件为基准，不补播历史阵亡语音。
      if (!connected) deaths.reset();
      if (playing && room.matchId) {
        voiceMatch = room.matchId;
        voices.update(voiceMatch, (room.view as BattleView).cardVoices ?? []);
        skills.update(voiceMatch, (room.view as BattleView).skillVoices ?? []);
        if (connected) deaths.update(voiceMatch, (room.view as BattleView).deathVoices ?? []);
        damageSounds.update(voiceMatch, (room.view as BattleView).damageSounds ?? []);
        recoverySounds.update(voiceMatch, (room.view as BattleView).recoverySounds ?? []);
      } else if (voiceMatch) {
        if (room.lastResult) {
          voices.update(voiceMatch, (room.lastResult as BattleView).cardVoices ?? []);
          skills.update(voiceMatch, (room.lastResult as BattleView).skillVoices ?? []);
          if (connected) deaths.update(voiceMatch, (room.lastResult as BattleView).deathVoices ?? []);
          damageSounds.update(voiceMatch, (room.lastResult as BattleView).damageSounds ?? []);
          recoverySounds.update(voiceMatch, (room.lastResult as BattleView).recoverySounds ?? []);
        }
        voiceMatch = null;
        voices.reset();
        skills.reset();
        deaths.reset();
        damageSounds.reset();
        recoverySounds.reset();
      }
      preparing = false;
      body.classList.toggle('at-table', playing);
      if (playing || !room.lastResult) {
        report?.remove();
        report = null;
      }
      if (playing) {
        body.replaceChildren(table.render(props, room.view as BattleView, isPreparing, fullscreen.button));
        last = key;
        return;
      }
      fullscreen.reset();
      const header = element('header');
      header.className = 'lobby-room-header';
      const selected = game.modes.find(mode => mode.id === room.modeId);
      const title = element('div');
      const breadcrumb = element('p', 'TableForge  ·  房间'); breadcrumb.className = 'waiting-breadcrumb';
      const back = button(player.id === room.hostId ? '← 解散房间并返回大厅' : '← 返回游戏大厅', controls.leave, !connected); back.className = 'waiting-back';
      title.append(breadcrumb, back, element('h1', room.name), element('p', '一张属于朋友们的桌子，坐下就好。'));
      const badges = element('div'); badges.className = 'waiting-badges';
      const modeTag = element('span', selected?.label ?? room.modeId); modeTag.className = 'waiting-mode-tag';
      const statusTag = element('span', connected ? '● 等待中' : '● 连接中'); statusTag.className = 'waiting-status-tag';
      badges.append(modeTag, statusTag); header.append(title, badges);
      const content = element('div');
      content.className = 'lobby-room-content';
      if (message) {
        const notice = element('p', message);
        notice.setAttribute('role', 'status');
        content.append(notice);
      }
      waitingRoom(content, props, drafts, heroViews);
      const current = room.lastResult as BattleView | null;
      if (current) {
        content.prepend(table.render(props, current, isPreparing));
        if (current.result && current.settlement) {
          const mine = current.settlement.rows.find(row => row.id === player.id);
          const reopen = button(`查看本局结算${mine ? '　我的评分 ' + mine.total : ''}`, () => report?.showModal());
          reopen.className = 'score-reopen';
          content.prepend(reopen);
          if (!report) {
            report = settlementPanel(props, current);
            root.append(report);
            report.showModal();
          }
        }
      }
      else table.reset();
      body.replaceChildren(header, content);
      const settings = content.querySelector<HTMLDialogElement>('dialog.waiting-options-dialog');
      if (settings && settingsOpen) settings.showModal();
      last = key;
  }
  const gate = createInitialLoadGate<GameRoomProps>({
    key: props => props.room.phase === 'waiting' ? null : JSON.stringify([props.room.matchId, props.game.assetBase, props.game.assetRevision]),
    version: props => JSON.stringify([props.room, props.connected, props.message, props.player.id, props.game.version, props.game.assetBase, props.game.assetRevision]),
    prepare: configureAssets,
    render: renderRoom,
    visible: () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())).then(() => waitForVisibleImages(root)),
  });
  return {
    update(props) { return gate.update(props); },
    dispose() { fullscreen.dispose(); gate.dispose(); stylesheets.dispose(); music.dispose(); for (const sound of voiceAudio) sound.pause(); voiceAudio.clear(); voices.reset(); skills.reset(); deaths.reset(); damageSounds.reset(); recoverySounds.reset(); if (cardFont) document.fonts.delete(cardFont); if (uiFont) document.fonts.delete(uiFont); drafts.clear(); table.reset(); root.replaceChildren(); },
  };
};
