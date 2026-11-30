import { PMREMGenerator, WebGLRenderer, type WebGLRenderTarget } from 'three';
import { STUDIO_DEFAULTS } from '@/puzzles/config';
import { StudioEnvironment } from './studio';

type Resources = {
  environment?: WebGLRenderTarget;
  contextLost: boolean;
};

const resources = new WeakMap<WebGLRenderer, Resources>();
let idle: WebGLRenderer | undefined;

function usable(renderer: WebGLRenderer) {
  return !resources.get(renderer)!.contextLost && !renderer.getContext().isContextLost();
}

function dispose(renderer: WebGLRenderer) {
  resources.get(renderer)?.environment?.dispose();
  resources.delete(renderer);
  renderer.dispose();
  if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
}

export function acquireRenderer() {
  if (idle) {
    const renderer = idle;
    idle = undefined;
    if (usable(renderer)) return renderer;
    dispose(renderer);
  }
  const renderer = new WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  const entry: Resources = { contextLost: false };
  resources.set(renderer, entry);
  renderer.domElement.addEventListener('webglcontextlost', () => {
    entry.contextLost = true;
  }, { once: true });
  return renderer;
}

export function releaseRenderer(renderer: WebGLRenderer) {
  if (idle || !usable(renderer)) {
    dispose(renderer);
    return;
  }
  renderer.renderLists.dispose();
  renderer.domElement.style.opacity = '';
  renderer.domElement.style.visibility = '';
  idle = renderer;
  // A puzzle switch unmounts the old viewport and mounts the next in the same commit.
  // A true unmount releases the context as soon as that commit ends.
  queueMicrotask(() => {
    if (idle !== renderer) return;
    idle = undefined;
    dispose(renderer);
  });
}

export function studioEnvironment(renderer: WebGLRenderer) {
  const entry = resources.get(renderer);
  let target = entry?.environment;
  if (!target) {
    const environment = new StudioEnvironment();
    const generator = new PMREMGenerator(renderer);
    try {
      target = generator.fromScene(environment, STUDIO_DEFAULTS.environment.blur);
    } finally {
      environment.dispose();
      generator.dispose();
    }
    if (entry) entry.environment = target;
  }
  return {
    texture: target.texture,
    dispose() {
      if (!entry) target.dispose();
    },
  };
}
