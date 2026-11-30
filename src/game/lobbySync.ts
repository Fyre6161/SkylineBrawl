import { FighterId, LobbyPlayerInfo } from './types';

export interface HostRosterResult {
  players: LobbyPlayerInfo[];
  guestReady: boolean;
  matchedSlot?: number;
}

export function applyPeerJoinedToLobby(
  prevPlayers: LobbyPlayerInfo[],
  hostClientId: string,
  hostFighter: FighterId,
  guestClientId: string,
  guestSlot: number,
  defaultGuestFighter: FighterId,
  guestDefaultReady: boolean
): HostRosterResult {
  const without = prevPlayers.filter(
    (p) => p.clientId !== guestClientId && p.slot !== guestSlot
  );
  const hostEntry: LobbyPlayerInfo = without.find((p) => p.isHost) ?? {
    clientId: hostClientId,
    slot: 0,
    label: 'P1',
    fighter: hostFighter,
    ready: true,
    isHost: true,
  };
  const others = without.filter((p) => !p.isHost);
  others.push({
    clientId: guestClientId,
    slot: guestSlot,
    label: `P${guestSlot + 1}`,
    fighter: defaultGuestFighter,
    ready: guestDefaultReady,
    isHost: false,
    choiceSeq: 0,
  });
  const players = [hostEntry, ...others].sort((a, b) => a.slot - b.slot);
  const guestReady = players.length > 1 && players.slice(1).every((p) => p.ready);
  return { players, guestReady };
}

export function applyPeerLeftToLobby(
  prevPlayers: LobbyPlayerInfo[],
  guestClientId: string
): HostRosterResult {
  const players = prevPlayers
    .filter((p) => p.clientId !== guestClientId)
    .sort((a, b) => a.slot - b.slot);
  const guestReady = players.length > 1 && players.slice(1).every((p) => p.ready);
  return { players, guestReady };
}

export function applyGuestChoiceToLobby(
  prevPlayers: LobbyPlayerInfo[],
  params: {
    clientId?: string;
    slot?: number;
    fighter: FighterId;
    ready: boolean;
    choiceSeq?: number;
  }
): HostRosterResult {
  let matchedSlot = params.slot;
  const players = prevPlayers.map((p) => {
    const matchesClient = Boolean(params.clientId && p.clientId === params.clientId);
    const matchesSlot = params.slot !== undefined && p.slot === params.slot;
    if (!matchesClient && !matchesSlot) {
      return p;
    }
    matchedSlot = p.slot;
    const prevSeq = p.choiceSeq ?? 0;
    const nextSeq = params.choiceSeq ?? prevSeq;
    // Ignore stale out-of-order choices that arrive after a newer choice
    if (params.choiceSeq !== undefined && params.choiceSeq < prevSeq) {
      return {
        ...p,
        clientId: params.clientId ?? p.clientId,
      };
    }
    return {
      ...p,
      clientId: params.clientId ?? p.clientId,
      fighter: params.fighter,
      ready: params.ready,
      choiceSeq: nextSeq,
    };
  });
  const guestReady = players.length > 1 && players.slice(1).every((p) => p.ready);
  return { players, guestReady, matchedSlot };
}

export interface GuestSnapshotReconcileResult {
  localSlot: number;
  myFighter: FighterId;
  myReady: boolean;
  players: LobbyPlayerInfo[];
}

/**
 * Reconciles an incoming Host `lobby` / `welcome` roster snapshot with a Guest's
 * local state so stale in-flight Host broadcasts never snap the player's
 * character selection back to an older or default fighter.
 */
export function reconcileGuestLobbySnapshot(params: {
  incomingPlayers: LobbyPlayerInfo[];
  myClientId: string;
  currentLocalSlot: number;
  localFighter: FighterId;
  localReady: boolean;
  localChoiceSeq: number;
  fallbackP2Fighter?: FighterId;
}): GuestSnapshotReconcileResult {
  const {
    incomingPlayers,
    myClientId,
    currentLocalSlot,
    localFighter,
    localReady,
    localChoiceSeq,
    fallbackP2Fighter,
  } = params;

  const myEntry =
    incomingPlayers.find((p) => p.clientId === myClientId) ??
    incomingPlayers.find((p) => p.slot === (currentLocalSlot || 1));

  const resolvedSlot = myEntry?.slot ?? (currentLocalSlot > 0 ? currentLocalSlot : 1);
  const ackedSeq = myEntry?.choiceSeq ?? 0;
  const preserveLocalChoice = localChoiceSeq > 0 && ackedSeq < localChoiceSeq;

  const myFighter = preserveLocalChoice
    ? localFighter
    : myEntry?.fighter ??
      (resolvedSlot === 1 ? fallbackP2Fighter ?? localFighter : localFighter);
  const myReady = preserveLocalChoice ? localReady : myEntry?.ready ?? localReady;

  const players = incomingPlayers.map((p) => {
    if (p.clientId === myClientId || p.slot === resolvedSlot) {
      return {
        ...p,
        fighter: myFighter,
        ready: myReady,
        choiceSeq: Math.max(p.choiceSeq ?? 0, localChoiceSeq),
      };
    }
    return p;
  });

  return {
    localSlot: resolvedSlot,
    myFighter,
    myReady,
    players,
  };
}
