import type { ModelEntry } from "../../../shared/models.ts";

export type ProviderGroup = { name: string; icon: string; models: ModelEntry[] };

export const provider_groups = (models: readonly ModelEntry[], current?: string): ProviderGroup[] => {
  const groups = new Map<string, ProviderGroup>();
  for (const model of models) {
    const known = groups.get(model.provider);
    if (known) {
      known.models.push(model);
    } else {
      groups.set(model.provider, { name: model.provider, icon: model.id.split("/")[0], models: [model] });
    }
  }
  const active = current === undefined ? undefined : groups.get(current);
  if (!active) {
    return [...groups.values()];
  }
  return [active, ...[...groups.values()].filter((group) => group !== active)];
};
