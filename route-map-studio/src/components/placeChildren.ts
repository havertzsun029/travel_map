import type { ProjectPreview } from '../cloud';

export type PlaceChildProject = {
  id: string;
  title: string;
  preview?: ProjectPreview;
};

export type PlaceChildren = {
  byNode: ReadonlyMap<string, readonly PlaceChildProject[]>;
  canCreate: boolean;
  onCreate: (nodeId: string) => void;
  onOpen: (childId: string) => void;
  showOverlays?: boolean;
};
