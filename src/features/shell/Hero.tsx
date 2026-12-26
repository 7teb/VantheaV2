import "./Hero.css";
import { StartScene } from "./scenes/StartScene.tsx";
import { pick_start_look } from "./start-look.ts";
import { wordmark } from "./wordmark.ts";

const start_look = pick_start_look(Math.random());

export const Hero = () => (
  <div className="hero-stage">
    <h1 className="scene-title" aria-label={wordmark}>
      <StartScene scene={start_look} />
    </h1>
  </div>
);
