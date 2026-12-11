import type { GameRoom, GameRoomProps } from '../../packages/protocol/index.ts';
import type { BattleView, CardPoolOptions } from './model.ts';
import { cardPacks, heroPacks, defaultPackOptions } from './content-packs.ts';
import { getMode } from './modes/index.ts';
import { createBattleTable } from './battle-table.ts';
import { roomStyle } from './room-style.ts';
import { createBackgroundMusic } from './background-music.ts';
import { createCardVoices, createVoiceTracker } from './card-voices.ts';
import { createAudioSettings } from './audio-settings.ts';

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

function waitingRoom(body: HTMLElement, props: GameRoomProps, drafts: Map<string, CardPoolOptions>) {
  const { room, game, player, connected, controls } = props;
  const host = player.id === room.hostId;
  const member = room.members.find(member => member.id === player.id)!;
  const mode = game.modes.find(mode => mode.id === room.modeId);
  const modeRules = getMode(room.modeId);
  const activePool = (room.gameOptions as CardPoolOptions | undefined) ?? defaultPackOptions(modeRules);
  const selectedCards = activePool.cardPackIds ?? modeRules.defaultCardPackIds ?? ['example'];
  const selectedHeroes = activePool.heroPackIds ?? (modeRules.chooseHeroes ? heroPacks.map(pack => pack.id) : modeRules.defaultHeroPackIds ?? ['example']);
  const names = (ids: readonly string[], packs: readonly { id: string; label: string }[]) => ids.map(id => packs.find(pack => pack.id === id)?.label ?? id).join('、');
  const packSummary = element('p', `手牌包：${names(selectedCards, cardPacks)}；武将包：${names(selectedHeroes, heroPacks)}`);
  packSummary.className = 'room-pack-summary';
  body.append(packSummary);
  const totalCards = Object.values(activePool.cardCounts).reduce((total, count) => total + count, 0);
  const requiredOpeningCards = room.count * modeRules.openingHand;
  if (totalCards < requiredOpeningCards) {
    const notice = element('p', `当前牌池只有 ${totalCards} 张，不足以为 ${room.count} 名玩家各发 ${modeRules.openingHand} 张起始手牌，请选择更多手牌包。`);
    notice.className = 'pack-notice'; body.append(notice);
  }
  if (activePool.debugMode) body.append(element('p', '调试模式已开启：出牌阶段可从牌堆或弃牌堆取牌。'));
  const players = element('ul');
  players.className = 'lobby-room-players';
  for (const seat of room.members) {
    const status = !seat.online ? '等待重连' : seat.ready ? '已准备' : '待准备';
    const row = element('li');
    const avatar = element('span', Array.from(seat.nickname)[0] ?? '玩');
    avatar.className = 'lobby-room-avatar'; avatar.setAttribute('aria-hidden', 'true');
    const info = element('span'); info.className = 'lobby-room-player-info';
    info.append(element('strong', seat.nickname), element('small', seat.id === room.hostId ? '房主' : seat.bot ? '机器人' : '玩家'));
    const state = element('span', status); state.className = 'lobby-room-player-status';
    if (seat.ready && seat.online) state.classList.add('ready');
    row.append(avatar, info, state);
    if (host && seat.bot) row.append(button('移除', () => controls.removeBot(seat.id), !connected));
    players.append(row);
  }
  body.append(players);
  const actions = element('div');
  actions.className = 'actions lobby-room-actions';
  actions.append(button(member.ready ? '取消准备' : '准备', () => controls.ready(!member.ready), !connected));
  if (host) {
    const canStart = connected && totalCards >= requiredOpeningCards && !!mode && room.count >= mode.minPlayers &&
      room.members.every(seat => seat.online && seat.ready);
    actions.append(button('开始游戏', controls.start, !canStart));
    if (game.botSupported) {
      actions.append(button('添加机器人', controls.addBot, !connected || room.count >= room.capacity));
      actions.append(button('补足最低人数', controls.fillBots, !connected || !mode || room.count >= mode.minPlayers));
    }
  }
  body.append(actions);

  if (host) {
    const settings = element('details');
    settings.className = 'room-options';
    settings.append(element('summary', '房间设置'));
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
      const cardGroup = element('fieldset'); cardGroup.className = 'pack-group'; cardGroup.append(element('legend', '手牌包'));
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
      const heroGroup = element('fieldset'); heroGroup.className = 'pack-group'; heroGroup.append(element('legend', '武将包'));
      for (const pack of heroPacks) {
        const input = element('input'); input.type = 'checkbox'; input.dataset.heroPack = pack.id;
        input.checked = pending.heroPackIds!.includes(pack.id);
        input.onchange = () => {
          const selected = pending.heroPackIds!;
          pending.heroPackIds = input.checked ? [...selected.filter(id => id !== pack.id), pack.id] : selected.filter(id => id !== pack.id);
          error.hidden = true;
        };
        const label = element('label'); label.className = 'pack-option';
        label.append(input, element('span', `${pack.label}（${pack.heroIds.length} 名武将）`)); heroGroup.append(label);
      }
      editor.append(cardGroup, heroGroup, error);
    }
    select.onchange = populateEditor;
    populateEditor();
    form.append(editor);
    const debug = element('input');
    debug.type = 'checkbox';
    debug.checked = activePool.debugMode === true;
    appendLabel(form, '开启调试模式（所有玩家均可在出牌阶段取牌）', debug);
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
    form.append(save);
    form.onsubmit = event => {
      event.preventDefault();
      const pending = draft(select.value);
      if (!pending.cardPackIds?.length || !pending.heroPackIds?.length) {
        error.textContent = '请至少选择一个手牌包和一个武将包。'; error.hidden = false; return;
      }
      controls.configure({
        name: name.value, modeId: select.value,
        password: password.value || (clear.checked ? '' : undefined),
        gameOptions: { ...pending, debugMode: debug.checked },
      });
      password.value = '';
    };
    settings.append(form);
    body.append(settings);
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
  const drafts = new Map<string, CardPoolOptions>();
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
  const music = createBackgroundMusic(musicAudio, document);
  const voices = createCardVoices(voice => {
    if (!voiceAsset) return;
    const sound = new Audio(voiceAsset(`three-kingdoms-duel.card.${voice.definitionId}.audio.${voice.gender}.mp3`));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  const skills = createVoiceTracker<NonNullable<BattleView['skillVoices']>[number]>(voice => {
    if (!voiceAsset) return;
    const variant = (voice.seq - 1) % voice.variants + 1;
    const sound = new Audio(voiceAsset(`three-kingdoms-duel.skill.${voice.skillId}.audio.${variant}.mp3`));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  const damageSounds = createVoiceTracker<NonNullable<BattleView['damageSounds']>[number]>(event => {
    if (!voiceAsset) return;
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
    if (!voiceAsset) return;
    const sound = new Audio(voiceAsset('three-kingdoms-duel.effect.recover.mp3'));
    sound.volume = audioSettings.get().effects / 100;
    voiceAudio.add(sound);
    const cleanup = () => voiceAudio.delete(sound);
    sound.onended = cleanup;
    sound.onerror = cleanup;
    void sound.play().catch(cleanup);
  });
  return {
    update(props) {
      const { room, game, player, connected, controls, message } = props;
      const key = JSON.stringify([room, connected, message, player.id, game.version, game.assetBase, game.assetRevision]);
      if (last === key) return;
      const asset = (name: string) => JSON.stringify(props.asset(name));
      const nextFontUrl = props.asset('three-kingdoms-duel.font.card.ttf');
      if (nextFontUrl !== fontUrl) {
        if (cardFont) document.fonts.delete(cardFont);
        fontUrl = nextFontUrl;
        const font = new FontFace('TableForgeCard', `url(${JSON.stringify(nextFontUrl)})`);
        cardFont = font;
        document.fonts.add(font);
        void font.load().catch(() => { document.fonts.delete(font); });
      }
      const nextUiFontUrl = props.asset('three-kingdoms-duel.font.ui.ttf');
      if (nextUiFontUrl !== uiFontUrl) {
        if (uiFont) document.fonts.delete(uiFont);
        uiFontUrl = nextUiFontUrl;
        const font = new FontFace('TableForgeUI', `url(${JSON.stringify(nextUiFontUrl)})`);
        uiFont = font;
        document.fonts.add(font);
        void font.load().catch(() => { document.fonts.delete(font); });
      }
      style.textContent = roomStyle + `\n.duel-table { --table-background: url(${asset('main_bg.jpg')}); --hero-detail-background: url(${asset('hero_detail_bg.png')}); --hero-heading-background: url(${asset('hero_heading.png')}); --hero-button-background: url(${asset('hero_button.png')}); --hero-close-background: url(${asset('hero_close.png')}); --hero-story-button: url(${asset('story_button.png')}); --ui-button-background: url(${asset('button_bg.png')}); --equipment-background: url(${asset('eq_bg.png')}); --player-frame: url(${asset('bronze1.png')}); --hand-count-background: url(${asset('card_count.png')}); --player-decoration-top: url(${asset('bronze_d1.png')}); --player-decoration-bottom: url(${asset('bronze_d2.png')}); --card-background: url(${asset('three-kingdoms-duel.layout.card.card_bg.png')}); --card-back-background: url(${asset('card_back_bg.png')}); --card-base-title: url(${asset('three-kingdoms-duel.layout.card.base_type.png')}); --card-trick-title: url(${asset('three-kingdoms-duel.layout.card.trick_type.png')}); --card-equipment-title: url(${asset('three-kingdoms-duel.layout.card.equipment_type.png')}); }`;
      customStyle.href = props.asset('three-kingdoms-duel.layout.card.card.css');
      playerStyle.href = props.asset('players.css');
      lifeStyle.href = props.asset('life.css');
      uiStyle.href = props.asset('ui.css');
      heroDetailStyle.href = props.asset('hero-detail.css');
      const poolKey = JSON.stringify([room.modeId, room.gameOptions]);
      if (poolKey !== savedPool) {
        savedPool = poolKey;
        drafts.clear();
      }
      const settingsOpen = body.querySelector<HTMLDetailsElement>('details.room-options')?.open ?? false;
      const playing = room.phase !== 'waiting';
      music.update(playing, props.asset('three-kingdoms-duel.audio.bg.default.mp3'));
      voiceAsset = props.asset;
      if (playing && room.matchId) {
        voiceMatch = room.matchId;
        voices.update(voiceMatch, (room.view as BattleView).cardVoices ?? []);
        skills.update(voiceMatch, (room.view as BattleView).skillVoices ?? []);
        damageSounds.update(voiceMatch, (room.view as BattleView).damageSounds ?? []);
        recoverySounds.update(voiceMatch, (room.view as BattleView).recoverySounds ?? []);
      } else if (voiceMatch) {
        if (room.lastResult) {
          voices.update(voiceMatch, (room.lastResult as BattleView).cardVoices ?? []);
          skills.update(voiceMatch, (room.lastResult as BattleView).skillVoices ?? []);
          damageSounds.update(voiceMatch, (room.lastResult as BattleView).damageSounds ?? []);
          recoverySounds.update(voiceMatch, (room.lastResult as BattleView).recoverySounds ?? []);
        }
        voiceMatch = null;
        voices.reset();
        skills.reset();
        damageSounds.reset();
        recoverySounds.reset();
      }
      body.classList.toggle('at-table', playing);
      if (playing) {
        body.replaceChildren(table.render(props, room.view as BattleView));
        last = key;
        return;
      }
      const header = element('header');
      header.className = 'lobby-room-header';
      const selected = game.modes.find(mode => mode.id === room.modeId);
      const title = element('div');
      title.append(element('h1', room.name), element('p', `${game.name} · ${selected?.label ?? ''} · ${room.count}/${room.capacity} 人`));
      header.append(title, button(player.id === room.hostId ? '解散房间' : '退出房间', controls.leave, !connected));
      const content = element('div');
      content.className = 'lobby-room-content';
      if (message) {
        const notice = element('p', message);
        notice.setAttribute('role', 'status');
        content.append(notice);
      }
      waitingRoom(content, props, drafts);
      const current = room.lastResult;
      if (current) content.prepend(table.render(props, current as BattleView));
      else table.reset();
      const settings = content.querySelector<HTMLDetailsElement>('details.room-options');
      if (settings) settings.open = settingsOpen;
      body.replaceChildren(header, content);
      last = key;
    },
    dispose() { music.dispose(); for (const sound of voiceAudio) sound.pause(); voiceAudio.clear(); voices.reset(); skills.reset(); damageSounds.reset(); recoverySounds.reset(); if (cardFont) document.fonts.delete(cardFont); if (uiFont) document.fonts.delete(uiFont); drafts.clear(); table.reset(); root.replaceChildren(); },
  };
};
