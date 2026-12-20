export type PlaceChildren = {
  byNode: ReadonlyMap<string, readonly { id: string; title: string }[]>;
  canCreate: boolean;
  onCreate: (nodeId: string) => void;
  onOpen: (childId: string) => void;
};
