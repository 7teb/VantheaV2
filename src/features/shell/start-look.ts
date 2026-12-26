import { scene_ids, type SceneId } from "./scenes/scene-types.ts";

export const pick_start_look = (roll: number): SceneId => scene_ids[Math.floor(roll * scene_ids.length)] ?? scene_ids[0];
