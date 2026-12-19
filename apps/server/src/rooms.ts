import { randomUUID } from 'node:crypto';
import type { Json, Mode, Player, RoomSummary, Snapshot } from '@tableforge/protocol';
import type { Plugin } from './plugins.ts';

type Member = Player & { ready: boolean; reconnectBy: number | null; bot: boolean; botTakeover: boolean };
type Room = {
  id: string; name: string; plugin: Plugin; mode: Mode; password: string; hostId: string;
  gameOptions: Json | undefined;
  members: Map<string, Member>; lastResults: Map<string, Json>; match: { id: string; state: Json } | null;
};

export class Rooms {
  private readonly rooms = new Map<string, Room>();
  private readonly memberships = new Map<string, Room>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly notices = new Map<string, string>();
  private readonly botTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; matchId: string; key: string }>();
  private readonly botSteps = new Map<string, number>();
  private readonly botProgressKeys = new Map<string, string>();
  private readonly automaticTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; matchId: string; key: string }>();
  private readonly automaticSteps = new Map<string, number>();

  constructor(
    privatePlugins: Map<string, Plugin>,
    graceMs: number,
    publish: () => void,
  ) {
    this.plugins = privatePlugins;
    this.graceMs = graceMs;
    this.publish = publish;
  }
  private readonly plugins: Map<string, Plugin>;
  private readonly graceMs: number;
  private readonly publish: () => void;
  assetRevision: () => string = () => '';

  private summary(room: Room): RoomSummary {
    return {
      id: room.id, name: room.name, gameId: room.plugin.info.id, modeId: room.mode.id,
      hostNickname: room.members.get(room.hostId)?.nickname,
      count: room.members.size, capacity: room.mode.maxPlayers, locked: !!room.password,
      phase: !room.match ? 'waiting' : this.paused(room) ? 'paused' : 'playing',
    };
  }
  private paused(room: Room): boolean {
    return [...room.members.values()].some(member => member.reconnectBy !== null && (!room.match || !member.botTakeover));
  }
  snapshot(me: Player): Snapshot {
    const room = this.memberships.get(me.id);
    const notice = this.notices.get(me.id) ?? null;
    this.notices.delete(me.id);
    return {
      me,
      games: [...this.plugins.values()].map(plugin => ({ ...plugin.info, assetRevision: this.assetRevision(), botSupported: typeof plugin.rules.botAction === 'function' })),
      rooms: [...this.rooms.values()].map(room => this.summary(room)),
      room: room ? {
        ...this.summary(room), hostId: room.hostId, matchId: room.match?.id ?? null,
        members: [...room.members.values()].map(member => ({ ...member, online: member.reconnectBy === null })),
        gameOptions: room.gameOptions,
        lastResult: room.lastResults.get(me.id) ?? null,
        view: room.match ? room.plugin.rules.view(structuredClone(room.match.state), me.id) : null,
      } : null,
      notice,
    };
  }
  private requireRoom(id: string): Room {
    const room = this.memberships.get(id);
    if (!room) throw new Error('你尚未加入房间');
    return room;
  }
  private requireHost(id: string): Room {
    const room = this.requireRoom(id);
    if (room.hostId !== id) throw new Error('只有房主可以执行此操作');
    return room;
  }
  private mode(plugin: Plugin, id: string): Mode {
    const mode = plugin.info.modes.find(mode => mode.id === id);
    if (!mode) throw new Error('该游戏没有此模式');
    return mode;
  }
  private add(room: Room, player: Player) {
    room.members.set(player.id, { ...player, ready: false, reconnectBy: null, bot: false, botTakeover: false });
    this.memberships.set(player.id, room);
  }
  addBot(id: string) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    if (!room.plugin.rules.botAction) throw new Error('此游戏不支持机器人');
    if (room.members.size >= room.mode.maxPlayers) throw new Error('房间已满');
    const botId = randomUUID();
    const used = new Set([...room.members.values()].map(member => member.nickname));
    let n = 1;
    while (used.has(`机器人 ${n}`)) n++;
    room.members.set(botId, { id: botId, nickname: `机器人 ${n}`, ready: true, reconnectBy: null, bot: true, botTakeover: false });
    this.resetReady(room);
  }
  removeBot(id: string, botId: string) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    if (!room.members.get(botId)?.bot) throw new Error('机器人不存在');
    room.members.delete(botId);
    this.resetReady(room);
  }
  removePlayer(id: string, playerId: string) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    if (playerId === room.hostId) throw new Error('不能移除房主');
    const player = room.members.get(playerId);
    if (!player || player.bot) throw new Error('玩家不存在');
    this.leave(playerId);
    this.notices.set(playerId, '你已被房主移出房间。');
  }
  fillBots(id: string) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    if (!room.plugin.rules.botAction) throw new Error('此游戏不支持机器人');
    while (room.members.size < room.mode.minPlayers) this.addBot(id);
  }
  create(player: Player, name: string, gameId: string, modeId: string, password: string) {
    if (this.memberships.has(player.id)) throw new Error('请先退出当前房间');
    const plugin = this.plugins.get(gameId);
    if (!plugin) throw new Error('该游戏未启用');
    const mode = this.mode(plugin, modeId);
    const room: Room = {
      id: randomUUID(), name, plugin, mode, password, hostId: player.id,
      gameOptions: plugin.rules.configureRoom?.(mode.id),
      members: new Map(), lastResults: new Map(), match: null,
    };
    this.add(room, player);
    this.rooms.set(room.id, room);
  }
  join(player: Player, roomId: string, password: string) {
    if (this.memberships.has(player.id)) throw new Error('请先退出当前房间');
    const room = this.rooms.get(roomId);
    if (!room || room.match || room.members.size >= room.mode.maxPlayers) throw new Error('房间不可加入');
    if (room.password && room.password !== password) throw new Error('房间密码不正确');
    this.add(room, player);
  }
  configure(id: string, modeId: string, name: string, password: string | undefined, gameOptions?: Json) {
    const room = this.requireHost(id);
    if (room.match) throw new Error('对局进行中');
    const mode = this.mode(room.plugin, modeId);
    if (room.members.size > mode.maxPlayers) throw new Error('房间现有人数超过该模式上限');
    const rules = room.plugin.rules;
    if (!rules.configureRoom && gameOptions !== undefined) throw new Error('此游戏没有可配置的选项');
    const options = gameOptions !== undefined || mode.id !== room.mode.id
      ? rules.configureRoom?.(mode.id, gameOptions)
      : room.gameOptions;
    room.mode = mode;
    room.gameOptions = options;
    room.name = name;
    if (password !== undefined) room.password = password;
    this.resetReady(room);
  }
  ready(id: string, ready: boolean) {
    const room = this.requireRoom(id);
    if (room.match) throw new Error('对局进行中');
    room.members.get(id)!.ready = ready;
  }
  start(id: string) {
    const room = this.requireHost(id);
    if (room.match || room.members.size < room.mode.minPlayers || this.paused(room) ||
      [...room.members.values()].some(member => !member.ready)) throw new Error('人数不足或有玩家尚未就绪');
    const players = [...room.members.values()].map(({ id, nickname }) => ({ id, nickname }));
    room.match = { id: randomUUID(), state: room.plugin.rules.create(players, room.mode.id, structuredClone(room.gameOptions)) };
    room.lastResults.clear();
    this.botSteps.set(room.id, 0);
    this.botProgressKeys.delete(room.id);
    this.scheduleAutomatic(room);
    this.scheduleBot(room);
  }
  action(id: string, matchId: string, action: Json) {
    const room = this.requireRoom(id);
    const member = room.members.get(id)!;
    if (member.bot) throw new Error('机器人不能由玩家控制');
    if (member.reconnectBy !== null) throw new Error('玩家尚未恢复连接');
    this.applyAction(room, id, matchId, action);
    this.botSteps.set(room.id, 0);
    this.scheduleAutomatic(room);
    this.scheduleBot(room);
  }
  private applyAction(room: Room, id: string, matchId: string, action: Json) {
    if (!room.match || room.match.id !== matchId) throw new Error('对局已变化，请重试');
    if (this.paused(room)) throw new Error('对局暂停，等待玩家重连');
    const result = room.plugin.rules.apply(structuredClone(room.match.state), id, action);
    this.applyResult(room, result);
  }
  private applyResult(room: Room, result: { state: Json; finished?: boolean }) {
    if (result.finished) {
      const views = [...room.members.keys()].map(playerId => [
        playerId, room.plugin.rules.view(structuredClone(result.state), playerId),
      ] as const);
      room.lastResults = new Map(views);
      this.finish(room);
    } else {
      if (!room.match) throw new Error('对局已结束');
      room.match.state = result.state;
    }
  }
  private resetReady(room: Room) {
    for (const member of room.members.values()) member.ready = member.bot;
  }
  private finish(room: Room) {
    this.cancelAutomatic(room);
    this.automaticSteps.delete(room.id);
    this.cancelBot(room);
    room.match = null;
    for (const member of room.members.values()) member.botTakeover = false;
    this.resetReady(room);
  }
  finishByHost(id: string) {
    const room = this.requireHost(id);
    if (!room.match || this.paused(room)) throw new Error('当前无法结束对局');
    this.finish(room);
  }
  private cancelTimer(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  private close(room: Room, message: string) {
    this.cancelAutomatic(room);
    this.automaticSteps.delete(room.id);
    this.cancelBot(room);
    for (const memberId of room.members.keys()) {
      this.cancelTimer(memberId);
      this.memberships.delete(memberId);
      this.notices.set(memberId, message);
    }
    this.rooms.delete(room.id);
  }
  closeGame(gameId: string, message: string) {
    for (const room of this.rooms.values()) {
      if (room.plugin.info.id === gameId) this.close(room, message);
    }
  }
  leave(id: string) {
    const room = this.requireRoom(id);
    if (id === room.hostId) {
      this.close(room, '房主离开，房间已解散。');
      return;
    }
    this.cancelTimer(id);
    room.members.delete(id);
    room.lastResults.delete(id);
    this.memberships.delete(id);
    if (room.match) {
      this.finish(room);
      for (const memberId of room.members.keys()) {
        this.notices.set(memberId, '有玩家退出，对局已结束。');
      }
    } else {
      this.resetReady(room);
    }
  }
  disconnect(id: string) {
    const room = this.memberships.get(id);
    const member = room?.members.get(id);
    if (!room || !member || member.reconnectBy !== null) return;
    member.reconnectBy = Date.now() + this.graceMs;
    this.cancelAutomatic(room);
    this.cancelBotTimer(room);
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id);
      if (this.memberships.get(id) !== room || member.reconnectBy === null) return;
      if (room.match && room.plugin.rules.botAction) {
        member.botTakeover = true;
        this.scheduleAutomatic(room);
        this.scheduleBot(room);
      }
      this.publish();
    }, this.graceMs).unref());
  }
  reconnect(id: string) {
    const member = this.memberships.get(id)?.members.get(id);
    if (!member || member.reconnectBy === null) return;
    this.cancelTimer(id);
    member.reconnectBy = null;
    member.botTakeover = false;
    this.scheduleAutomatic(this.memberships.get(id)!);
    this.scheduleBot(this.memberships.get(id)!);
  }

  private cancelAutomatic(room: Room) {
    const pending = this.automaticTimers.get(room.id);
    if (pending) clearTimeout(pending.timer);
    this.automaticTimers.delete(room.id);
  }
  private scheduleAutomatic(room: Room) {
    const match = room.match;
    const rules = room.plugin.rules;
    if (!match || this.paused(room) || !rules.nextAutomatic || !rules.advanceAutomatic) {
      this.cancelAutomatic(room); return;
    }
    const next = rules.nextAutomatic(structuredClone(match.state));
    if (!next) { this.cancelAutomatic(room); this.automaticSteps.delete(room.id); return; }
    if (typeof next.key !== 'string' || !next.key || next.key.length > 200 ||
        !Number.isFinite(next.delayMs) || next.delayMs < 0 || next.delayMs > 60_000) {
      throw new Error('自动阶段参数无效');
    }
    const existing = this.automaticTimers.get(room.id);
    if (existing?.matchId === match.id && existing.key === next.key) return;
    this.cancelAutomatic(room);
    const timer = setTimeout(() => {
      this.automaticTimers.delete(room.id);
      if (!room.match || room.match.id !== match.id || this.paused(room) || !this.rooms.has(room.id)) return;
      try {
        const current = rules.nextAutomatic!(structuredClone(room.match.state));
        if (!current || current.key !== next.key) { this.scheduleAutomatic(room); return; }
        const steps = (this.automaticSteps.get(room.id) ?? 0) + 1;
        if (steps > 256) throw new Error('连续自动阶段超过上限');
        this.automaticSteps.set(room.id, steps);
        const state = rules.recordWait ? rules.recordWait(structuredClone(room.match.state), next.delayMs, { kind: 'automatic', key: next.key }) : structuredClone(room.match.state);
        const result = rules.advanceAutomatic!(state, next.key);
        this.applyResult(room, result);
        this.publish();
        this.scheduleAutomatic(room);
        this.scheduleBot(room);
      } catch (error) {
        console.error('自动阶段推进失败：', error);
        this.notices.set(room.hostId, '自动阶段推进失败，对局已停止自动推进。');
        this.publish();
      }
    }, next.delayMs);
    timer.unref();
    this.automaticTimers.set(room.id, { timer, matchId: match.id, key: next.key });
  }

  private cancelBotTimer(room: Room) {
    const pending = this.botTimers.get(room.id);
    if (pending) clearTimeout(pending.timer);
    this.botTimers.delete(room.id);
  }
  private cancelBot(room: Room) {
    this.cancelBotTimer(room);
    this.botSteps.delete(room.id);
    this.botProgressKeys.delete(room.id);
  }
  private scheduleBot(room: Room) {
    if (!room.match || this.paused(room) || !room.plugin.rules.botAction) { this.cancelBotTimer(room); return; }
    if (![...room.members.values()].some(member => member.bot || member.botTakeover)) { this.cancelBotTimer(room); return; }
    const timing = room.plugin.rules.botTiming;
    let selected: { id: string; key: string; delayMs: number } | null = null;
    if (timing) {
      for (const bot of room.members.values()) {
        if (!bot.bot && !bot.botTakeover) continue;
        const next = timing(structuredClone(room.match.state), bot.id);
        if (!next) continue;
        if (typeof next.key !== 'string' || !next.key || next.key.length > 200 || !Number.isFinite(next.delayMs) || next.delayMs < 0 || next.delayMs > 60_000) throw new Error('机器人计时参数无效');
        if (!selected || next.delayMs < selected.delayMs) selected = { id: bot.id, ...next };
      }
      if (!selected) { this.cancelBotTimer(room); return; }
    }
    const matchId = room.match.id;
    const key = selected ? selected.id + ':' + selected.key : 'default';
    const existing = this.botTimers.get(room.id);
    if (existing?.matchId === matchId && existing.key === key) return;
    this.cancelBotTimer(room);
    const timer = setTimeout(() => {
      this.botTimers.delete(room.id);
      if (!room.match || room.match.id !== matchId || this.paused(room) || !this.rooms.has(room.id)) return;
      try {
        if (selected && timing) {
          const current = timing(structuredClone(room.match.state), selected.id);
          if (!current || current.key !== selected.key) { this.scheduleBot(room); return; }
        }
        for (const bot of room.members.values()) {
          if ((!bot.bot && !bot.botTakeover) || (selected && bot.id !== selected.id)) continue;
          const view = room.plugin.rules.view(structuredClone(room.match.state), bot.id);
          const action = room.plugin.rules.botAction!(structuredClone(view), bot.id);
          if (action === null) continue;
          if (room.plugin.rules.recordWait) room.match.state = room.plugin.rules.recordWait(structuredClone(room.match.state), selected?.delayMs ?? 100, { kind: 'bot', key: selected?.key ?? 'default', playerId: bot.id });
          const progress = room.plugin.rules.botProgressKey?.(structuredClone(room.match.state));
          if (progress !== undefined && this.botProgressKeys.get(room.id) !== progress) {
            this.botProgressKeys.set(room.id, progress);
            this.botSteps.set(room.id, 0);
          }
          const steps = (this.botSteps.get(room.id) ?? 0) + 1;
          if (steps > 256) throw new Error('连续行动超过上限');
          this.botSteps.set(room.id, steps);
          this.applyAction(room, bot.id, matchId, action);
          this.publish();
          this.scheduleAutomatic(room);
          this.scheduleBot(room);
          return;
        }
      } catch (error) {
        console.error('机器人行动失败：', error);
        this.notices.set(room.hostId, '机器人行动失败，对局已停止自动推进。');
        this.publish();
      }
    }, selected?.delayMs ?? 100);
    timer.unref();
    this.botTimers.set(room.id, { timer, matchId, key });
  }
}
