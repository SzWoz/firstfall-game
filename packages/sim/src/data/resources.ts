import type { ResourceType, Resources } from '../types';

export interface ResourceDef {
  id: ResourceType;
  name: string;
  /** Raw goods are mined or grown; refined goods come out of processing buildings. */
  tier: 'basic' | 'raw' | 'refined';
}

export const RESOURCES: Record<ResourceType, ResourceDef> = {
  food: { id: 'food', name: 'Food', tier: 'basic' },
  materials: { id: 'materials', name: 'Materials', tier: 'basic' },
  energy: { id: 'energy', name: 'Energy', tier: 'basic' },
  ore: { id: 'ore', name: 'Ore', tier: 'raw' },
  alloys: { id: 'alloys', name: 'Alloys', tier: 'refined' },
};

/** Every resource, in display order. */
export const RESOURCE_IDS = Object.keys(RESOURCES) as ResourceType[];

export function emptyResources(): Resources {
  return { food: 0, materials: 0, energy: 0, ore: 0, alloys: 0 };
}
