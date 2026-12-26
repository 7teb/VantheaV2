import { find_model, flex_base, type ModelCatalog } from "../../../shared/models.ts";
import type { TurnSegment } from "../../state/turn-groups.ts";
import { quiet_answer } from "./quiet-runs.ts";

export type ModelChange = { from: string; to: string };

export const model_changes = (segments: TurnSegment[]): ReadonlyMap<string, ModelChange> => {
  const changes = new Map<string, ModelChange>();
  let current: string | null = null;
  segments.forEach((segment, index) => {
    const answer = segment.kind === "turn" ? segment.members[0] : undefined;
    const asked = segments[index - 1];
    if (!answer?.model || asked?.kind !== "user" || quiet_answer(answer)) {
      return;
    }
    const model = flex_base(answer.model) ?? answer.model;
    if (current && current !== model) {
      changes.set(asked.message.id, { from: current, to: model });
    }
    current = model;
  });
  return changes;
};

export const model_name = (catalog: ModelCatalog | null, id: string): string => find_model(catalog, id)?.label ?? id;
