import { create } from 'zustand';
import { nextServiceState, type ServiceEvent, type ServiceState } from '../lib/service-gate.logic';

/** Maintenance and connectivity as the app last saw them (published config, API answers, network failures). */
export const useService = create<ServiceState & { note(e: ServiceEvent): void }>((set) => ({
  maintenance: false,
  offline: false,
  note: (e) => set((s) => nextServiceState(s, e)),
}));
