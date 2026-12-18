import { create } from 'zustand';
import type { WaveformEventSignal } from '../components/ui/DotMatrixWaveform';

export interface ServerLaunchProgress {
  stage: string;
  percent: number;
  message: string;
}

interface ServerEventsState {
  signals: Record<string, WaveformEventSignal>;
  launchProgress: Record<string, ServerLaunchProgress | null>;
  pushEvent: (serverId: string, type: 'join' | 'leave') => void;
  setLaunchProgress: (serverId: string, progress: ServerLaunchProgress | null) => void;
}

let seqCounter = 1;

export const useServerEventsStore = create<ServerEventsState>((set) => ({
  signals: {},
  launchProgress: {},
  pushEvent: (serverId, type) =>
    set(state => ({
      signals: {
        ...state.signals,
        [serverId]: { type, seq: seqCounter++ },
      },
    })),
  setLaunchProgress: (serverId, progress) =>
    set(state => ({
      launchProgress: {
        ...state.launchProgress,
        [serverId]: progress,
      },
    })),
}));
