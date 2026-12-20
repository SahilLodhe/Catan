import { type ActionLogEntry, RESOURCES, type ResourceCounts } from '@hex/shared';
import { RES } from './theme';

type Ev = Record<string, unknown>;

const gains = (rc: Partial<ResourceCounts>): string =>
  RESOURCES.filter((r) => (rc[r] ?? 0) > 0)
    .map((r) => `${rc[r]}${RES[r].emoji}`)
    .join(' ');

/** Human-readable lines for one log entry, as the viewer is allowed to know it. */
export function describeEntry(e: ActionLogEntry, name: (id: string) => string): string[] {
  const who = name(e.playerId);
  const a = e.action;
  const lines: string[] = [];
  const ev = (type: string): Ev | undefined => e.events.find((x) => x.type === type) as Ev | undefined;

  switch (a.type) {
    case 'PLACE_SETTLEMENT':
    case 'BUILD_SETTLEMENT':
      lines.push(`${who} built a settlement`);
      break;
    case 'PLACE_ROAD':
    case 'BUILD_ROAD':
      lines.push(`${who} built a road`);
      break;
    case 'BUILD_CITY':
      lines.push(`${who} upgraded to a city`);
      break;
    case 'ROLL_DICE': {
      const d = ev('DICE_ROLLED');
      if (d) lines.push(`${who} rolled ${d.total as number} (${(d.dice as number[]).join('+')})`);
      const p = ev('PRODUCTION');
      if (p) {
        const received = p.received as Record<string, ResourceCounts>;
        const parts = Object.entries(received).map(([id, rc]) => `${name(id)} +${gains(rc)}`);
        lines.push(parts.length ? parts.join(' · ') : 'No one produced anything');
      }
      if (ev('SEVEN_ROLLED')) lines.push('A 7! Hands over 7 cards are halved, then the robber moves');
      break;
    }
    case 'DISCARD': {
      const d = ev('DISCARDED');
      lines.push(`${who} discarded ${(d?.count as number) ?? '?'} cards`);
      break;
    }
    case 'MOVE_ROBBER':
      lines.push(`${who} moved the robber`);
      break;
    case 'STEAL':
      lines.push(`${who} stole a card from ${name(a.victim)}`);
      break;
    case 'BUY_DEV_CARD':
      lines.push(`${who} bought a development card`);
      break;
    case 'PLAY_KNIGHT':
      lines.push(`${who} played a Knight`);
      break;
    case 'PLAY_ROAD_BUILDING':
      lines.push(`${who} played Road Building`);
      break;
    case 'PLAY_YEAR_OF_PLENTY':
      lines.push(`${who} played Year of Plenty`);
      break;
    case 'PLAY_MONOPOLY': {
      const m = ev('MONOPOLY_PLAYED');
      const n = m ? Object.values(m.taken as Record<string, number>).reduce((s, x) => s + x, 0) : 0;
      lines.push(`${who} played Monopoly on ${RES[a.resource].label} and took ${n}`);
      break;
    }
    case 'BANK_TRADE': {
      const b = ev('BANK_TRADED');
      lines.push(`${who} traded ${(b?.ratio as number) ?? '?'}${RES[a.give].emoji} for 1${RES[a.receive].emoji} with the bank`);
      break;
    }
    case 'OFFER_TRADE':
      lines.push(`${who} offered ${gains(a.give)} for ${gains(a.get)}`);
      break;
    case 'ACCEPT_TRADE':
      lines.push(`${who} accepted the trade`);
      break;
    case 'REJECT_TRADE':
      lines.push(`${who} declined the trade`);
      break;
    case 'COUNTER_TRADE':
      lines.push(`${who} countered: you give ${gains(a.give)}, you get ${gains(a.get)}`);
      break;
    case 'CONFIRM_TRADE': {
      const t = ev('TRADE_COMPLETED');
      lines.push(t ? `${who} traded with ${name(a.withPlayer)}` : `${who} confirmed a trade`);
      break;
    }
    case 'CANCEL_TRADE':
      lines.push(`${who} cancelled the trade`);
      break;
    case 'END_TURN':
      lines.push(`${who} ended their turn`);
      break;
    case 'END_SPECIAL_BUILD':
      lines.push(`${who} finished special building`);
      break;
  }

  const road = ev('LONGEST_ROAD_CHANGED');
  if (road) lines.push(road.to ? `🛣 Longest Road: ${name(road.to as string)}` : '🛣 Longest Road is now unclaimed');
  const army = ev('LARGEST_ARMY_CHANGED');
  if (army) lines.push(`⚔ Largest Army: ${name(army.to as string)}`);
  if (ev('SPECIAL_BUILD_STARTED')) lines.push('Special Building Phase begins');
  const won = ev('GAME_WON');
  if (won) lines.push(`🏆 ${name(won.playerId as string)} wins with ${won.victoryPoints as number} VP!`);
  return lines;
}
