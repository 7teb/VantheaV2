export const scene_ids = ["kyoto", "aurora", "orbit", "tokyo", "coast", "rail", "cabin", "alpine", "observatory"] as const;

export type SceneId = (typeof scene_ids)[number];

export type SceneProps = { id: string; lettered: boolean };
